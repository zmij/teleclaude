import { chmod, chown, mkdir, open, stat } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import {
  BOT_NAME,
  type BotConfig,
  type Config,
  ConfigError,
  invalidBotError,
  parseConfig,
  remoteBot,
  withRemoteFromEnv,
} from "../shared/config.js";
import {
  ConfigEditError,
  documentText,
  readConfigDocument,
  writeConfigEdit,
} from "../shared/config-edit.js";
import type { StatusResult } from "../shared/protocol.js";
import {
  DEFAULT_RELAY_COMMAND,
  folderGivesGroup,
  type RemoteConfig,
  relayCommand,
  SHARE_DIR_MODE,
  type ShareDirFacts,
  SSH_DESTINATION,
  shareDirFacts,
  shareDirProblems,
  thisHostName,
} from "../shared/share.js";

/**
 * `teleclaude share <bot>` and `teleclaude join <bot> --socket <path>` (#225,
 * step 12; docs/multi-user-and-hosts.md): the two sides of sharing a bot's
 * switchboard with sessions of other OS users on the same host. Both check what
 * they can, fix what the user may fix, and print what needs root or the
 * other user. Neither rewrites a config.yaml that exists: they print the
 * lines to add instead.
 */

/** The group a shared switchboard uses unless told otherwise. */
export const DEFAULT_SHARE_GROUP = "teleclaude";
/** The shared folder unless told otherwise: made once with sudo, then the owner's. */
export const DEFAULT_SHARE_DIR = "/srv/teleclaude";

export interface ShareArgs {
  bot: string;
  socket?: string;
  group?: string;
  users?: string[];
  /** Users whose sessions get the owner's rights (`share.trusted`); `["*"]`: everyone let in. */
  trusted?: string[];
}

/** `join <bot> --socket <path>` (this host) or `join <bot> --ssh <[user@]host> [--command]`. */
export type JoinArgs =
  | { bot: string; socket: string; ssh?: undefined; command?: undefined }
  | { bot: string; ssh: string; command?: string; socket?: undefined };

/** What share and join need from the system (tests replace every part). */
export interface ShareDeps {
  /** This user's config (the owner's for share), or undefined when there is no file. */
  loadConfig: () => Promise<Config | undefined>;
  configFile: string;
  uid: number;
  userName: string;
  /** This host's name, for the remote side's `join --ssh` line. */
  hostName?: string;
  groupId: (name: string) => Promise<number | undefined>;
  ownGroups: () => Promise<number[]>;
  dirFacts?: (dir: string) => Promise<ShareDirFacts | undefined>;
  /** The running switchboard's status (never starts one); undefined when none answers. */
  status: (bot: BotConfig) => Promise<StatusResult | undefined>;
  out: (line: string) => void;
}

/** The share socket's file name for a bot. */
function socketName(bot: BotConfig): string {
  return `${bot.fileKey}.sock`;
}

/** The YAML lines for a bot's section, under its environment's section. */
function snippet(bot: BotConfig, entry: Record<string, unknown>): string {
  const section = bot.environment === "test" ? "telegram-test" : "telegram";
  return stringify({ [section]: { [bot.configName]: entry } });
}

/** The owner's side; returns the exit code (0 ready, 1 something to do). */
export async function share(args: ShareArgs, deps: ShareDeps): Promise<number> {
  const { out } = deps;
  const config = await deps.loadConfig();
  const invalid = config === undefined ? undefined : invalidBotError(config, args.bot);
  if (invalid !== undefined) {
    out(invalid.message);
    return 1;
  }
  const bot = config?.bots.get(args.bot);
  if (bot === undefined) {
    out(`no bot "${args.bot}" in ${deps.configFile}`);
    return 1;
  }
  if (bot.remote !== undefined) {
    out(`${bot.name} is a remote bot: only its switchboard's owner shares it`);
    return 1;
  }
  const group = args.group ?? bot.share?.group ?? DEFAULT_SHARE_GROUP;
  const socket = args.socket ?? bot.share?.socket ?? path.join(DEFAULT_SHARE_DIR, socketName(bot));
  if (!path.isAbsolute(socket)) {
    out("--socket must be an absolute path");
    return 1;
  }
  if (Buffer.byteLength(socket) > 100) {
    out("--socket: the path is longer than 100 bytes, too long for a Unix socket");
    return 1;
  }
  const dir = path.dirname(socket);
  const users = args.users ?? bot.share?.users;
  const trusted: readonly string[] | "*" | undefined =
    args.trusted?.includes("*") === true ? "*" : (args.trusted ?? bot.share?.trusted);
  let todo = 0;
  out(`Sharing ${bot.name} with the group ${group}, on ${socket}.`);

  // 1. The group, with this user in it.
  const gid = await deps.groupId(group);
  if (gid === undefined) {
    out(`\n✗ There is no group ${group}. As root:`);
    out(`    sudo groupadd ${group}`);
    out(`    sudo usermod -aG ${group} ${deps.userName}`);
    out("  then log in again (or run newgrp) and run this again.");
    return 1;
  }
  // Without the membership (a login, or a systemd user manager, from before
  // usermod) a folder that already gives the group is enough; see step 2.
  const member = (await deps.ownGroups()).includes(gid);
  const notMember = (): void => {
    out(`\n✗ ${deps.userName} is not in ${group} (in this login). As root:`);
    out(`    sudo usermod -aG ${group} ${deps.userName}`);
    out("  then log in again (or run newgrp) and run this again.");
  };
  if (member) {
    out(`✓ the group ${group} exists and ${deps.userName} is in it`);
  }

  // 2. The folder: this user's and the group's, closed to others, sticky.
  const factsOf = deps.dirFacts ?? shareDirFacts;
  let facts = await factsOf(dir);
  if (!member && (facts === undefined || !folderGivesGroup(facts, deps.uid, gid))) {
    notMember();
    return 1;
  }
  if (!member) {
    out(
      `✓ the group ${group} exists; ${deps.userName} is not in it in this login, but ${dir} is setgid to it, so the socket gets the group anyway`,
    );
  }
  if (facts === undefined) {
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      facts = await factsOf(dir);
    } catch {
      out(`\n✗ ${dir} does not exist, and ${deps.userName} may not make it. As root:`);
      out(
        `    sudo install -d -o ${deps.userName} -g ${group} -m ${SHARE_DIR_MODE.toString(8)} ${dir}`,
      );
      out("  then run this again.");
      return 1;
    }
  }
  if (facts !== undefined && facts.uid === deps.uid && !facts.isSymbolicLink && facts.isDirectory) {
    // This user's own folder: give it to the group and set its mode.
    if (facts.gid !== gid) {
      await chown(dir, deps.uid, gid);
    }
    if (facts.mode !== SHARE_DIR_MODE) {
      await chmod(dir, SHARE_DIR_MODE);
    }
    facts = await factsOf(dir);
  }
  const problems =
    facts === undefined ? ["does not exist"] : shareDirProblems(facts, deps.uid, gid);
  if (problems.length > 0) {
    out(`\n✗ ${dir} ${problems.join("; ")}. As root:`);
    out(`    sudo chown ${deps.userName}:${group} ${dir}`);
    out(`    sudo chmod ${SHARE_DIR_MODE.toString(8)} ${dir}`);
    return 1;
  }
  out(`✓ ${dir} is ${deps.userName}'s and ${group}'s, closed to others, sticky`);
  const parent = path.dirname(dir);
  const parentInfo = await stat(parent).catch(() => undefined);
  if (parentInfo !== undefined && (parentInfo.mode & 0o001) === 0 && parentInfo.uid !== deps.uid) {
    out(`! ${parent} may not let other users through: they need to enter it to reach ${dir}`);
  }

  // 3. The config: share: on the bot.
  const wanted = {
    socket,
    group,
    ...(users !== undefined && { users }),
    ...(trusted !== undefined && { trusted }),
  };
  const configured =
    bot.share !== undefined &&
    bot.share.socket === socket &&
    bot.share.group === group &&
    (bot.share.users ?? []).join(",") === (users ?? []).join(",") &&
    String(bot.share.trusted ?? "") === String(trusted ?? "");
  if (!configured) {
    try {
      const backup = await setBotKey(deps.configFile, bot, "share", wanted);
      out(`✓ set share: on ${bot.configName} in ${deps.configFile} (backup ${backup})`);
    } catch (error) {
      if (!(error instanceof ConfigEditError)) {
        throw error;
      }
      todo++;
      out(`✗ couldn't set share: on ${bot.configName} in ${deps.configFile}: ${error.message}`);
    }
  } else {
    out("✓ the config shares the bot (share:)");
  }

  // 4. The running switchboard listens on it.
  const status = await deps.status(bot).catch(() => undefined);
  if (status === undefined) {
    todo++;
    out(
      "\n→ The switchboard is not running. Start a session on the bot (or run it as a service): " +
        "other users can't start it, and a shared switchboard stays up once started.",
    );
  } else if (status.sharedSocket !== socket && status.sharedSocketError !== undefined) {
    todo++;
    out(
      `\n→ Shared socket not open: ${status.sharedSocketError}. The switchboard tries again every` +
        " minute; fix that and it opens by itself.",
    );
  } else if (status.sharedSocket !== socket) {
    todo++;
    out(
      `\n→ The running switchboard does not listen on ${socket}: /teleclaude restart ${bot.name}` +
        ` after the config change (then /teleclaude doctor ${bot.name}).`,
    );
  } else {
    out(`✓ the switchboard listens on ${socket}`);
  }

  // 5. The other users' steps.
  // The logins on this host among users: (no patterns, no other hosts).
  const here = thisHostName(deps.hostName ?? "");
  const logins = [
    ...new Set(
      (users ?? [])
        .filter((entry) => !entry.includes("*"))
        .filter(
          (entry) =>
            !entry.includes("@") || entry.split("@")[1]?.toLowerCase() === here.toLowerCase(),
        )
        .map((entry) => entry.split("@")[0] ?? entry),
    ),
  ];
  const who = logins.length > 0 ? logins.join(" ") : "<user>";
  out("\nFor each OS user whose sessions should use the bot:");
  // usermod takes one login at a time.
  const add =
    logins.length > 1
      ? `for u in ${who}; do sudo usermod -aG ${group} "$u"; done`
      : `sudo usermod -aG ${group} ${who}`;
  out(`  1. As root: ${add}  (they log in again afterwards)`);
  out("  2. As that user, with the teleclaude plugin installed in their Claude Code:");
  out(`       teleclaude join ${bot.name} --socket ${socket}`);
  out(`  3. In their sessions: /teleclaude connect ${bot.name}`);
  printRemoteSteps(bot, deps);
  return todo === 0 ? 0 : 1;
}

/** The session user's side; returns the exit code. */
export async function join(
  args: JoinArgs,
  deps: Pick<ShareDeps, "loadConfig" | "configFile" | "out" | "status"> & {
    /** Connects as this user and says who the switchboard takes it for. */
    whoAmI: (bot: BotConfig) => Promise<string | undefined>;
  },
): Promise<number> {
  const { out } = deps;
  const environment = args.bot.startsWith("test:") ? "test" : "production";
  const name = environment === "test" ? args.bot.slice(5) : args.bot;
  if (!BOT_NAME.test(name)) {
    out("bot names may contain only letters, digits, _ and -");
    return 1;
  }
  let remote: RemoteConfig;
  let entry: { remote: Record<string, string> };
  if (args.ssh !== undefined) {
    if (!SSH_DESTINATION.test(args.ssh)) {
      out("--ssh takes ssh's destination: [user@]host");
      return 1;
    }
    if (
      args.command !== undefined &&
      (args.command.trim() === "" || /[\n\r\0]/.test(args.command))
    ) {
      out("--command must be a command on one line");
      return 1;
    }
    remote = { ssh: { destination: args.ssh, command: args.command ?? DEFAULT_RELAY_COMMAND } };
    entry = {
      remote: { ssh: args.ssh, ...(args.command !== undefined && { command: args.command }) },
    };
  } else {
    if (!path.isAbsolute(args.socket)) {
      out("--socket must be an absolute path");
      return 1;
    }
    try {
      // The checks the config makes of a remote bot (such as the socket path's length).
      withRemoteFromEnv(undefined, { TELECLAUDE_SOCKET: args.socket, TELECLAUDE_BOT: args.bot });
    } catch (error) {
      out(`✗ ${(error as Error).message}`);
      return 1;
    }
    remote = { socket: args.socket };
    entry = { remote: { socket: args.socket } };
  }
  const bot = remoteBot(environment, name, remote);
  const where = args.ssh !== undefined ? `ssh ${args.ssh}` : args.socket;
  let config: Config | undefined;
  try {
    config = await deps.loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
    out(`✗ ${(error as Error).message}`);
    return 1;
  }
  if (config === undefined) {
    await writeNewConfig(deps.configFile, snippet(bot, entry));
    out(`✓ wrote ${deps.configFile} with ${bot.name} as a remote bot`);
  } else {
    const existing = config.bots.get(bot.name);
    const same =
      args.ssh !== undefined
        ? existing?.remote?.ssh?.destination === args.ssh &&
          existing.remote.ssh.command === (args.command ?? DEFAULT_RELAY_COMMAND)
        : existing?.remote?.socket === args.socket;
    if (same) {
      out(`✓ ${deps.configFile} has ${bot.name} as a remote bot`);
    } else if (existing !== undefined && existing.remote === undefined) {
      out(`✗ ${deps.configFile} has ${bot.name} as a bot of your own (with its token).`);
      out("  Remove its section there first if this user should use the shared one instead.");
      return 1;
    } else {
      try {
        const backup = await setBotKey(deps.configFile, bot, "remote", entry.remote);
        out(
          `✓ ${existing === undefined ? "added" : "updated"} ${bot.name} as a remote bot in ${deps.configFile} (backup ${backup})`,
        );
      } catch (error) {
        if (!(error instanceof ConfigEditError)) {
          throw error;
        }
        out(`✗ ${error.message}`);
        return 1;
      }
    }
  }
  let user: string | undefined;
  try {
    user = await deps.whoAmI(bot);
  } catch (error) {
    out(`✗ the switchboard (${where}) refused: ${(error as Error).message}`);
    if (args.ssh !== undefined) {
      out(`  Check that \`ssh ${args.ssh}\` logs in without a prompt (a key, or ssh-agent),`);
      out(
        `  and that \`${relayCommandFor(bot, args.command)}\` works there (teleclaude share on the switchboard's host says how).`,
      );
    } else {
      out("  The switchboard's owner checks share.users in the bot's config.");
    }
    return 1;
  }
  if (user === undefined) {
    out(`✗ nothing answers on ${where}.`);
    out("  Check you are in the share group in this login (id -Gn), and ask the owner");
    out("  whether the switchboard runs (teleclaude share on their side says).");
    return 1;
  }
  const status = await deps.status(bot).catch(() => undefined);
  out(
    `✓ connected as ${user}` +
      (status?.version === undefined ? "" : `; the switchboard runs teleclaude ${status.version}`),
  );
  out(`\nNow, in a Claude Code session: /teleclaude connect ${bot.name}`);
  out(`or headless: teleclaude run --bot ${bot.name}`);
  return 0;
}

/**
 * Sessions on other hosts (#225, step 13): they dial in over SSH to an
 * account here, whose `teleclaude relay` connects as that account would.
 */
function printRemoteSteps(
  bot: BotConfig,
  deps: Pick<ShareDeps, "out" | "userName" | "hostName">,
): void {
  const { out } = deps;
  const host = deps.hostName ?? "<this host>";
  out("\nFor sessions on other hosts (they dial in over SSH):");
  out("  1. Pick the account here they log in as: yours, or one of the users above.");
  out("     It needs the teleclaude plugin installed and /teleclaude install-cli run once");
  out(`     (the relay runs ${DEFAULT_RELAY_COMMAND}); another user than you also needs the`);
  out("     join step above. Put the remote user's SSH key in that account's authorized_keys.");
  out("  2. On the other host, as the session's user, with the plugin installed:");
  out(`       teleclaude join ${bot.name} --ssh ${deps.userName}@${host}`);
  out("     (or <account>@<host> for another account here).");
  out(`  3. In their sessions: /teleclaude connect ${bot.name}`);
}

/** The command ssh runs on the switchboard's host for a bot. */
function relayCommandFor(bot: BotConfig, command: string | undefined): string {
  return relayCommand({ destination: "", command: command ?? DEFAULT_RELAY_COMMAND }, bot.name);
}

/**
 * Sets one key of a bot's section (`remote:`, `share:`) in the config that exists, carefully:
 * comments and layout stay, a backup is written first, and the file is put back if the result
 * doesn't load (src/shared/config-edit.ts). Returns the backup's path.
 */
async function setBotKey(
  file: string,
  bot: BotConfig,
  name: "remote" | "share",
  value: Record<string, unknown>,
): Promise<string> {
  const { original, mode, doc } = await readConfigDocument(file);
  const key = [bot.environment === "test" ? "telegram-test" : "telegram", bot.configName, name];
  // The key goes as a whole: a remote: of another kind (socket or ssh), share: lists.
  if (doc.hasIn(key)) {
    doc.deleteIn(key);
  }
  doc.setIn(key, doc.createNode(value));
  const text = documentText(doc, original);
  const check = (written: string): void => {
    try {
      parseConfig(written, file);
    } catch (error) {
      throw new ConfigEditError(`the edited config doesn't load: ${(error as Error).message}`);
    }
  };
  check(text);
  return writeConfigEdit({ file, original, mode, text, check });
}

/** A new config file: private, in a private folder. */
async function writeNewConfig(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(
      `# Written by teleclaude join: a bot whose switchboard another OS user runs.\n${text}`,
    );
  } finally {
    await handle.close();
  }
}
