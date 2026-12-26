/**
 * `teleclaude setup`: the guided setup of a session as a service
 * (docs/design/service-setup.md, issue #201), for owners who don't want to
 * follow docs/running-as-a-service.md by hand. It strings together what is
 * already there: the bot in config.yaml (the token read without echo, the owner
 * found by their /start), the plugin (`claude plugin`, as the runner's plugin
 * commands run it), the `teleclaude` launcher (`/teleclaude install-cli`'s), a
 * runner config, and `teleclaude service install`.
 *
 * Idempotent: what is already right is left alone, and nothing that exists is
 * replaced without asking. It never prints a token; the token stays in a
 * Secret until it goes into config.yaml or to the Bot API.
 *
 * Everything outside (files, prompts, Telegram, `claude`, the service manager)
 * goes through `SetupDeps`, so tests run it with fakes.
 */
import path from "node:path";
import { Document, parseDocument, Scalar, stringify } from "yaml";
import type { LauncherResult } from "../shared/cli-launcher.js";
import { type BotConfig, type Config, Secret } from "../shared/config.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import { listPlugins, type PluginCli } from "./harness-commands.js";
import { DEFAULT_RUNNER_CONFIG, parseRunnerConfig } from "./runner-config.js";
import {
  isOurs,
  launchdPlistPath,
  managerOf,
  type ServiceArgs,
  serviceNameOf,
  shellLine,
  systemdUnitPath,
  validServiceName,
} from "./service.js";

export const SETUP_ACTIONS = ["install", "status", "uninstall"] as const;
export type SetupAction = (typeof SETUP_ACTIONS)[number];

export interface SetupArgs {
  action: SetupAction;
  /** The service's name (uninstall; install: instead of the folder's). */
  name?: string;
  /** install: the project folder, instead of asking. */
  dir?: string;
}

/** The plugin, as the marketplace names it. */
export const PLUGIN_ID = "teleclaude@teleclaude";
export const MARKETPLACE_NAME = "teleclaude";
export const MARKETPLACE_SOURCE = "zmij/teleclaude";

/** The first line of a runner config written here: only such a file is replaced or removed. */
export const SETUP_MARKER = "# written by teleclaude setup";

/** The permission modes setup offers; the rest can go into the runner config by hand. */
export const PERMISSION_MODES = ["acceptEdits", "auto", "default"] as const;

/** A Telegram update, as far as setup reads it. */
export interface SetupUpdate {
  update_id: number;
  message?: {
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string; last_name?: string; username?: string };
  };
}

/** A failed Bot API call: `code` is Telegram's error code, when it answered. */
export class TelegramCallError extends Error {
  readonly code: number | undefined;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

/** The Bot API calls setup makes, with the token it is given. */
export interface SetupTelegram {
  /** The bot's username; throws a TelegramCallError. */
  getMe(token: Secret): Promise<{ username: string }>;
  /** A long poll (`timeout` seconds) for messages after `offset`; throws a TelegramCallError. */
  getUpdates(token: Secret, offset: number | undefined, timeout: number): Promise<SetupUpdate[]>;
}

/**
 * Setup's Bot API calls in client spans as the switchboard's (`telegram <method>`,
 * `telegram.method`): a refusal fails one with Telegram's code (`telegram.error_code`), no answer
 * with `network`; never the token, the description or what was received.
 */
export function tracedSetupTelegram(tracer: () => Tracer, api: SetupTelegram): SetupTelegram {
  const traced = async <T>(method: string, call: () => Promise<T>): Promise<T> => {
    const traces = tracer();
    if (!traces.enabled) {
      return call();
    }
    const span = traces.start(`telegram ${method}`, {
      kind: "client",
      attributes: { "telegram.method": method },
    });
    try {
      return await traces.run(span, call);
    } catch (error) {
      const code = error instanceof TelegramCallError ? error.code : undefined;
      span.setAttributes({
        "telegram.error_code": code,
        "error.type": code === undefined ? "network" : String(code),
      });
      span.fail(code === undefined ? "network" : String(code));
      throw error;
    } finally {
      span.end();
    }
  };
  return {
    getMe: (token) => traced("getMe", () => api.getMe(token)),
    getUpdates: (token, offset, timeout) =>
      traced("getUpdates", () => api.getUpdates(token, offset, timeout)),
  };
}

/** The terminal. */
export interface SetupIO {
  /** A line of input. */
  line(question: string): Promise<string>;
  /** A line of input that isn't echoed (the token). */
  secret(question: string): Promise<string>;
  out(text: string): void;
  err(line: string): void;
}

export interface SetupDeps {
  platform: NodeJS.Platform;
  home: string;
  cwd: string;
  /** The running node's version (process.versions.node). */
  nodeVersion: string;
  /** config.yaml's path. */
  configFile: string;
  /** A file's text and mode, or undefined when there is none. */
  readFile(file: string): Promise<{ text: string; mode: number } | undefined>;
  /** Whether a folder exists. */
  isDir(dir: string): Promise<boolean>;
  /** Creates a new file readable by the user alone (its folder too), never replacing one. */
  createPrivate(file: string, text: string): Promise<void>;
  /** Edits an existing config: a backup first, the mode kept, the result checked; the backup's path. */
  editConfig(edit: { file: string; original: string; mode: number; text: string }): Promise<string>;
  /** Writes a file (making its folder), replacing it. */
  writeFile(file: string, text: string): Promise<void>;
  removeFile(file: string): Promise<void>;
  listDir(dir: string): Promise<string[]>;
  chmod(file: string, mode: number): Promise<void>;
  /** Parses config.yaml's text (as teleclaude loads it); throws on errors, which never hold secrets. */
  parseConfig(text: string, file: string): Config;
  /** claude's absolute path, if found. */
  claudePath(): Promise<string | undefined>;
  /** `claude plugin ...` for the user. */
  plugins: PluginCli;
  /** Whether Claude Code trusts the folder (its trust prompt was accepted there or above). */
  isTrusted(dir: string): Promise<boolean>;
  /** Runs claude interactively in the folder (to answer its trust prompt); its exit code. */
  openClaude(dir: string): Promise<number>;
  /** Whether ~/.local/bin/teleclaude is the current launcher, an old one, missing or not ours. */
  launcherState(): Promise<"current" | "outdated" | "missing" | "foreign">;
  installLauncher(): Promise<LauncherResult>;
  /** `teleclaude service ...`; its exit code. */
  service(args: ServiceArgs): Promise<number>;
  telegram: SetupTelegram;
  sleep(ms: number): Promise<void>;
  io: SetupIO;
}

/** Runs `teleclaude setup <action>`; the exit code. */
export async function setup(args: SetupArgs, deps: SetupDeps): Promise<number> {
  if (managerOf(deps.platform) === undefined) {
    deps.io.err(`teleclaude setup: ${deps.platform} isn't supported (Linux and macOS are)`);
    return 1;
  }
  switch (args.action) {
    case "install":
      return install(args, deps);
    case "status":
      return status(deps);
    case "uninstall":
      return uninstall(args, deps);
  }
}

/** A yes-or-no question; Enter takes the default. */
async function confirm(io: SetupIO, question: string, byDefault: boolean): Promise<boolean> {
  const answer = (await io.line(`${question} ${byDefault ? "[Y/n]" : "[y/N]"} `)).trim();
  if (answer === "") {
    return byDefault;
  }
  return /^y(es)?$/i.test(answer);
}

/** Where setup keeps the runner configs it writes: next to config.yaml. */
export function runnerConfigDir(configFile: string): string {
  return path.join(path.dirname(configFile), "services");
}

export function runnerConfigPath(configFile: string, name: string): string {
  return path.join(runnerConfigDir(configFile), `${name}.yaml`);
}

/** The runner config setup writes for a project. */
export function runnerConfigText(options: {
  name: string;
  dir: string;
  bot: string;
  permissionMode: string;
}): string {
  const body = stringify(
    {
      dir: options.dir,
      harness: { args: ["--permission-mode", options.permissionMode] },
      teleclaude: { bots: { [options.bot]: {} } },
    },
    { lineWidth: 0 },
  );
  return `${SETUP_MARKER}; \`teleclaude setup uninstall ${options.name}\` removes it\n${body}`;
}

/**
 * config.yaml's text with the bot in it: added under `telegram:`, or its
 * token and owner set, keeping everything else (comments too). `text`
 * undefined: a new file.
 */
export function configWithBot(
  text: string | undefined,
  bot: { name: string; token?: Secret; ownerId?: number },
): string {
  const doc =
    text === undefined || text.trim() === ""
      ? new Document({})
      : parseDocument(text, { keepSourceTokens: false });
  if (doc.errors.length > 0) {
    throw new Error("config.yaml has YAML errors; fix them first");
  }
  if (bot.token !== undefined) {
    const token = new Scalar(bot.token.reveal());
    token.type = Scalar.QUOTE_DOUBLE;
    doc.setIn(["telegram", bot.name, "api-key"], token);
  }
  if (bot.ownerId !== undefined) {
    doc.setIn(["telegram", bot.name, "owner-id"], bot.ownerId);
  }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

const TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;

/**
 * The production bots config.yaml holds with their own token (not remote or managed ones, nor
 * bots on another Bot API root such as tenants: setup asks Telegram itself, with a bot token).
 */
function ownBots(config: Config): BotConfig[] {
  return [...config.bots.values()].filter(
    (bot) =>
      bot.environment === "production" &&
      bot.remote === undefined &&
      bot.managedBy === undefined &&
      bot.telegram?.apiRoot === undefined &&
      bot.token.reveal() !== "",
  );
}

interface ConfigState {
  text: string | undefined;
  mode: number;
  config: Config | undefined;
}

async function readConfig(deps: SetupDeps): Promise<ConfigState | { error: string }> {
  const file = deps.configFile;
  const read = await deps.readFile(file);
  if (read === undefined) {
    return { text: undefined, mode: 0o600, config: undefined };
  }
  try {
    return { text: read.text, mode: read.mode, config: deps.parseConfig(read.text, file) };
  } catch (error) {
    return { error: `${file}: ${(error as Error).message}` };
  }
}

/** The step's header. */
function header(io: SetupIO, text: string): void {
  io.out(`\n== ${text}\n`);
}

async function install(args: SetupArgs, deps: SetupDeps): Promise<number> {
  const { io } = deps;
  const written: string[] = [];

  header(io, "Checks");
  const major = Number(deps.nodeVersion.split(".")[0]);
  if (!(major >= 24)) {
    io.err(
      `Node.js ${deps.nodeVersion} is too old: install Node.js 24 or later, then run this again.`,
    );
    return 1;
  }
  const claude = await deps.claudePath();
  if (claude === undefined) {
    io.err(
      "Claude Code isn't installed (no claude on PATH or in ~/.local/bin): install it, run `claude` once to log in, then run this again.",
    );
    return 1;
  }
  io.out(`Node.js ${deps.nodeVersion}, Claude Code at ${claude}: fine.\n`);

  // The bot and its owner.
  header(io, "The bot");
  const state = await readConfig(deps);
  if ("error" in state) {
    io.err(`${state.error}\nFix it (or move it aside) and run this again.`);
    return 1;
  }
  if (state.text !== undefined && (state.mode & 0o077) !== 0) {
    io.out(`${deps.configFile} can be read by other users, and teleclaude refuses it so.\n`);
    if (!(await confirm(io, "Make it readable by you only (chmod 600)?", true))) {
      io.err("teleclaude won't start with it as it is; stopping here.");
      return 1;
    }
    await deps.chmod(deps.configFile, 0o600);
    io.out(`${deps.configFile}: readable by you only now.\n`);
  }
  const bot = await chooseBot(state, deps);
  if (bot === undefined) {
    return 1;
  }
  let ownerId: number | undefined;
  if (bot.ownerKnown) {
    io.out(`@${bot.name} has its owner set already.\n`);
  } else {
    ownerId = await findOwner(bot.name, bot.token, deps);
    if (ownerId === undefined) {
      return 1;
    }
  }
  if (bot.newToken !== undefined || ownerId !== undefined) {
    const text = configWithBot(state.text, {
      name: bot.name,
      ...(bot.newToken !== undefined && { token: bot.newToken }),
      ...(ownerId !== undefined && { ownerId }),
    });
    if (state.text === undefined) {
      await deps.createPrivate(deps.configFile, text);
      io.out(`Wrote ${deps.configFile} (readable by you only).\n`);
    } else {
      const backup = await deps.editConfig({
        file: deps.configFile,
        original: state.text,
        mode: state.mode,
        text,
      });
      io.out(`Updated ${deps.configFile} (the old one is in ${backup}).\n`);
    }
    written.push(deps.configFile);
  }

  header(io, "The plugin");
  if (!(await ensurePlugin(deps))) {
    return 1;
  }
  const launcher = await ensureLauncher(deps);
  if (launcher === false) {
    return 1;
  }
  if (launcher !== undefined) {
    written.push(launcher);
  }

  header(io, "The project");
  const project = await chooseProject(args, bot.name, deps);
  if (project === undefined) {
    return 1;
  }
  if (project.written) {
    written.push(project.config);
  }
  await ensureTrust(project.dir, deps);

  header(io, "The service");
  const installed = await installService(project.name, project.config, deps);
  if (installed === undefined) {
    return 1;
  }
  if (installed !== "") {
    written.push(installed);
  }

  header(io, "Done");
  io.out(
    written.length === 0
      ? "Everything was set up already; nothing changed.\n"
      : `Files written:\n${written.map((file) => `  ${file}\n`).join("")}`,
  );
  io.out(
    `Write to @${bot.name} in Telegram: the session for ${project.name} answers there.\n` +
      `teleclaude setup status shows how things stand; teleclaude setup uninstall ${project.name} removes the service.\n`,
  );
  return 0;
}

interface ChosenBot {
  name: string;
  token: Secret;
  /** A token to write into config.yaml (a new bot, or a replaced token). */
  newToken?: Secret;
  ownerKnown: boolean;
}

async function chooseBot(state: ConfigState, deps: SetupDeps): Promise<ChosenBot | undefined> {
  const { io } = deps;
  const bots = state.config === undefined ? [] : ownBots(state.config);
  if (bots.length > 0) {
    let picked: BotConfig | undefined;
    if (bots.length === 1) {
      const only = bots[0] as BotConfig;
      if (await confirm(io, `Use @${only.configName}, already in ${deps.configFile}?`, true)) {
        picked = only;
      }
    } else {
      io.out(`${deps.configFile} has these bots:\n`);
      for (const [index, bot] of bots.entries()) {
        io.out(`  ${index + 1}) @${bot.configName}\n`);
      }
      for (;;) {
        const answer = (await io.line("Which one? (a number, or Enter for a new bot) ")).trim();
        if (answer === "") {
          break;
        }
        const index = Number(answer);
        if (Number.isInteger(index) && index >= 1 && index <= bots.length) {
          picked = bots[index - 1];
          break;
        }
        io.out(`Type a number from 1 to ${bots.length}, or just Enter.\n`);
      }
    }
    if (picked !== undefined) {
      return { name: picked.configName, token: picked.token, ownerKnown: !picked.setupMode };
    }
  }
  io.out(
    "Make a bot with @BotFather in Telegram (/newbot) if you have none yet; it gives you the bot's token.\n",
  );
  for (;;) {
    const token = new Secret((await io.secret("The bot's token (not shown as you type): ")).trim());
    if (token.reveal() === "") {
      io.err("No token given; stopping here.");
      return undefined;
    }
    if (!TOKEN.test(token.reveal())) {
      io.out("That doesn't look like a bot token (digits, a colon, then letters); try again.\n");
      continue;
    }
    let username: string;
    try {
      username = (await deps.telegram.getMe(token)).username;
    } catch (error) {
      const code = error instanceof TelegramCallError ? error.code : undefined;
      if (code === 401 || code === 404) {
        io.out("Telegram doesn't know this token; check it in @BotFather and try again.\n");
        continue;
      }
      io.err(`Couldn't reach Telegram: ${(error as Error).message}`);
      return undefined;
    }
    io.out(`The token is @${username}'s.\n`);
    const existing = bots.find((bot) => bot.configName === username);
    const elsewhere = state.config?.bots.get(username);
    if (existing === undefined && elsewhere?.telegram?.apiRoot !== undefined) {
      // Its api-key is for its own Bot API root (a tenant's key for its router): not replaced.
      io.err(
        `${deps.configFile} has @${username} with telegram.api-root ${elsewhere.telegram.apiRoot}; setup leaves it as it is.`,
      );
      return undefined;
    }
    if (existing === undefined) {
      return { name: username, token, newToken: token, ownerKnown: false };
    }
    if (existing.token.reveal() === token.reveal()) {
      return { name: username, token, ownerKnown: !existing.setupMode };
    }
    if (
      !(await confirm(
        io,
        `${deps.configFile} has @${username} with another token. Replace it with this one?`,
        false,
      ))
    ) {
      return { name: username, token: existing.token, ownerKnown: !existing.setupMode };
    }
    return { name: username, token, newToken: token, ownerKnown: !existing.setupMode };
  }
}

/** How long Telegram holds each poll open, in seconds (Telegram's long polling, not a limit). */
const POLL_SECONDS = 50;
/** The pause before polling again after a network error. */
const RETRY_MS = 5_000;

/** Finds the owner's id from their /start; undefined when it can't. Waits until it comes. */
async function findOwner(
  name: string,
  token: Secret,
  deps: SetupDeps,
): Promise<number | undefined> {
  const { io } = deps;
  io.out(
    `Now open Telegram and send /start to @${name} (https://t.me/${name}).\nWaiting for it; Ctrl-C stops.\n`,
  );
  let offset: number | undefined;
  for (;;) {
    let updates: SetupUpdate[];
    try {
      updates = await deps.telegram.getUpdates(token, offset, POLL_SECONDS);
    } catch (error) {
      const code = error instanceof TelegramCallError ? error.code : undefined;
      if (code === 409) {
        io.err(
          `Something else is reading @${name}'s messages (a running teleclaude switchboard, or a webhook). ` +
            "Stop it and run this again, or put your Telegram id into config.yaml as owner-id by hand.",
        );
        return undefined;
      }
      if (code === 401) {
        io.err(`Telegram refuses @${name}'s token now; check it in @BotFather.`);
        return undefined;
      }
      io.out(`Telegram didn't answer (${(error as Error).message}); trying again.\n`);
      await deps.sleep(RETRY_MS);
      continue;
    }
    for (const update of updates) {
      offset = update.update_id + 1;
      const message = update.message;
      if (
        message?.from === undefined ||
        message.chat.type !== "private" ||
        !/^\/start(@\w+)?(\s|$)/.test(message.text ?? "")
      ) {
        continue;
      }
      const who = [message.from.first_name, message.from.last_name].filter(Boolean).join(" ");
      const handle = message.from.username === undefined ? "" : ` (@${message.from.username})`;
      if (await confirm(io, `/start came from ${who || "someone"}${handle}. Is this you?`, true)) {
        // Mark it read, so the switchboard doesn't take it again.
        await deps.telegram.getUpdates(token, offset, 0).catch(() => []);
        io.out(`You are the owner of @${name} (Telegram id ${message.from.id}).\n`);
        return message.from.id;
      }
      io.out(`Then send /start to @${name} yourself; still waiting.\n`);
    }
  }
}

async function ensurePlugin(deps: SetupDeps): Promise<boolean> {
  const { io } = deps;
  let plugins: Awaited<ReturnType<typeof listPlugins>>;
  try {
    plugins = await listPlugins(deps.plugins);
  } catch (error) {
    io.err(`Couldn't list Claude Code's plugins: ${(error as Error).message}`);
    return false;
  }
  const ours = plugins.find((plugin) => plugin.id.startsWith("teleclaude@"));
  if (ours !== undefined) {
    if (ours.enabled) {
      io.out(`The teleclaude plugin is installed (${ours.version}).\n`);
      return true;
    }
    if (!(await confirm(io, `The plugin ${ours.id} is installed but disabled. Enable it?`, true))) {
      io.err("Sessions need the plugin; stopping here.");
      return false;
    }
    return runPlugin(deps, ["plugin", "enable", ours.id]);
  }
  if (!(await confirm(io, "Install the teleclaude plugin for Claude Code now?", true))) {
    io.err(
      `Sessions need the plugin; install it with: claude plugin marketplace add ${MARKETPLACE_SOURCE} && claude plugin install ${PLUGIN_ID}`,
    );
    return false;
  }
  const marketplaces = await deps.plugins.run(["plugin", "marketplace", "list", "--json"]);
  let known = false;
  try {
    const list = JSON.parse(marketplaces.stdout) as unknown;
    known =
      Array.isArray(list) &&
      list.some((entry) => (entry as { name?: unknown } | null)?.name === MARKETPLACE_NAME);
  } catch {
    // no list: add it; an existing one makes add fail, and the message says so
  }
  if (!known && !(await runPlugin(deps, ["plugin", "marketplace", "add", MARKETPLACE_SOURCE]))) {
    return false;
  }
  return runPlugin(deps, ["plugin", "install", PLUGIN_ID]);
}

async function runPlugin(deps: SetupDeps, args: string[]): Promise<boolean> {
  deps.io.out(`running: ${shellLine(["claude", ...args])}\n`);
  const result = await deps.plugins.run(args);
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    deps.io.err(`  failed (exit ${result.code})${detail === "" ? "" : `: ${detail}`}`);
    return false;
  }
  return true;
}

/** The launcher the service runs; its path when written, undefined when it was right, false on failure. */
async function ensureLauncher(deps: SetupDeps): Promise<string | undefined | false> {
  const { io } = deps;
  const state = await deps.launcherState();
  if (state === "current") {
    io.out("The teleclaude command is in ~/.local/bin.\n");
    return undefined;
  }
  if (state === "foreign") {
    io.err(
      "~/.local/bin/teleclaude exists and isn't teleclaude's launcher; move it aside and run this again.",
    );
    return false;
  }
  if (
    !(await confirm(
      io,
      state === "missing"
        ? "Put the teleclaude command in ~/.local/bin? The service runs it, and it follows plugin updates."
        : "~/.local/bin/teleclaude is an older launcher. Update it?",
      true,
    ))
  ) {
    io.err(
      "The service needs it; stopping here (/teleclaude install-cli in a session writes it too).",
    );
    return false;
  }
  const result = await deps.installLauncher();
  if (!result.ok) {
    io.err(result.message);
    return false;
  }
  io.out(
    `Wrote ${result.path}.${result.onPath ? "" : ` Its folder isn't on your PATH; add ${path.dirname(result.path)} to use it by name.`}\n`,
  );
  return result.path;
}

function expandHome(value: string, home: string, cwd: string): string {
  const expanded =
    value === "~" ? home : value.startsWith("~/") ? path.join(home, value.slice(2)) : value;
  return path.resolve(cwd, expanded);
}

interface Project {
  name: string;
  dir: string;
  config: string;
  written: boolean;
}

async function chooseProject(
  args: SetupArgs,
  bot: string,
  deps: SetupDeps,
): Promise<Project | undefined> {
  const { io } = deps;
  let dir: string;
  for (;;) {
    const answer =
      args.dir ??
      ((await io.line(`The project's folder, where the session works [${deps.cwd}]: `)).trim() ||
        deps.cwd);
    dir = expandHome(answer, deps.home, deps.cwd);
    if (await deps.isDir(dir)) {
      break;
    }
    if (args.dir !== undefined) {
      io.err(`${dir} isn't a folder.`);
      return undefined;
    }
    io.out(`${dir} isn't a folder; try again.\n`);
  }
  const name = args.name ?? serviceNameOf(dir);
  if (!validServiceName(name)) {
    io.err(`"${name}" can't be a service name: letters, digits, ".", "_" and "-".`);
    return undefined;
  }
  // The project's own runner config, if it has one.
  const own = path.join(dir, DEFAULT_RUNNER_CONFIG);
  if ((await deps.readFile(own)) !== undefined) {
    if (await confirm(io, `Use the project's runner config ${own}?`, true)) {
      return { name, dir, config: own, written: false };
    }
  }
  const file = runnerConfigPath(deps.configFile, name);
  const existing = await deps.readFile(file);
  if (existing !== undefined) {
    if (!existing.text.startsWith(SETUP_MARKER)) {
      io.err(`${file} exists and wasn't written by teleclaude setup; leaving it alone.`);
      return undefined;
    }
    const same = sameProject(existing.text, file, deps.home, dir, bot);
    if (same) {
      io.out(`The session's config ${file} is set up already.\n`);
      return { name, dir, config: file, written: false };
    }
    if (
      !(await confirm(
        io,
        `${file} is set up for another folder or bot. Replace it (for ${dir} and @${bot})?`,
        false,
      ))
    ) {
      io.err("Leaving it alone; stopping here.");
      return undefined;
    }
  }
  const permissionMode = await askPermissionMode(io);
  await deps.writeFile(file, runnerConfigText({ name, dir, bot, permissionMode }));
  io.out(`Wrote ${file}.\n`);
  return { name, dir, config: file, written: true };
}

function sameProject(text: string, file: string, home: string, dir: string, bot: string): boolean {
  try {
    const config = parseRunnerConfig(text, file, home);
    return config.dir === dir && [...config.bots.keys()][0] === bot;
  } catch {
    return false;
  }
}

async function askPermissionMode(io: SetupIO): Promise<string> {
  io.out(
    "What may the session do without asking you? It asks you in Telegram for the rest.\n" +
      "  acceptEdits: edit files; commands ask (a good start)\n" +
      "  auto: a classifier lets through what it considers safe\n" +
      "  default: everything but reading asks\n",
  );
  for (;;) {
    const answer = (await io.line("Permission mode [acceptEdits]: ")).trim();
    if (answer === "") {
      return "acceptEdits";
    }
    if ((PERMISSION_MODES as readonly string[]).includes(answer)) {
      return answer;
    }
    io.out(`One of ${PERMISSION_MODES.join(", ")}, please.\n`);
  }
}

async function ensureTrust(dir: string, deps: SetupDeps): Promise<void> {
  const { io } = deps;
  if (await deps.isTrusted(dir)) {
    return;
  }
  io.out(
    `Claude Code asks once whether you trust ${dir}, and a service has nobody to answer it.\n`,
  );
  if (
    !(await confirm(
      io,
      "Open Claude Code there now, so you can answer it (then type /exit)?",
      true,
    ))
  ) {
    io.out(`Then run \`claude\` in ${dir} once yourself, before the session needs it.\n`);
    return;
  }
  await deps.openClaude(dir);
  if (!(await deps.isTrusted(dir))) {
    io.out(`Claude Code doesn't trust ${dir} yet; run \`claude\` there once to answer it.\n`);
  }
}

type ServiceState = "none" | "ours" | "foreign";

function serviceFileOf(deps: SetupDeps, name: string): string {
  return managerOf(deps.platform) === "systemd"
    ? systemdUnitPath(deps.home, name)
    : launchdPlistPath(deps.home, name);
}

async function serviceState(deps: SetupDeps, name: string): Promise<ServiceState> {
  const manager = managerOf(deps.platform);
  const read = await deps.readFile(serviceFileOf(deps, name));
  if (read === undefined || manager === undefined) {
    return "none";
  }
  return isOurs(manager, name, read.text) ? "ours" : "foreign";
}

/** Installs the service; its file when written, "" when left as it was, undefined on failure. */
async function installService(
  name: string,
  config: string,
  deps: SetupDeps,
): Promise<string | undefined> {
  const { io } = deps;
  const file = serviceFileOf(deps, name);
  const state = await serviceState(deps, name);
  if (state === "foreign") {
    io.err(`${file} exists and wasn't written by teleclaude; leaving it alone.`);
    return undefined;
  }
  if (
    state === "ours" &&
    !(await confirm(
      io,
      `The service ${name} is installed already. Write it again and restart it?`,
      false,
    ))
  ) {
    io.out(`Leaving the service ${name} as it is.\n`);
    return "";
  }
  const code = await deps.service({
    action: "install",
    name,
    config,
    remoteControl: false,
    dryRun: false,
    // Codex models are `teleclaude service install --codex`'s: not a first-setup question.
    codex: false,
    extraArgs: [],
  });
  return code === 0 ? file : undefined;
}

async function status(deps: SetupDeps): Promise<number> {
  const { io } = deps;
  header(io, "Configuration");
  const state = await readConfig(deps);
  if ("error" in state) {
    io.out(`${state.error}\n`);
  } else if (state.text === undefined) {
    io.out(`${deps.configFile}: none yet (teleclaude setup writes it)\n`);
  } else {
    const open = (state.mode & 0o077) !== 0;
    io.out(
      `${deps.configFile}${open ? ": readable by others, so teleclaude refuses it (chmod 600 it)" : ""}\n`,
    );
    const bots = state.config === undefined ? [] : ownBots(state.config);
    if (bots.length === 0) {
      io.out("  no bots\n");
    }
    for (const bot of bots) {
      io.out(`  @${bot.configName}: ${bot.setupMode ? "no owner set" : "owner set"}\n`);
    }
  }

  header(io, "Plugin");
  try {
    const ours = (await listPlugins(deps.plugins)).find((plugin) =>
      plugin.id.startsWith("teleclaude@"),
    );
    io.out(
      ours === undefined
        ? "not installed\n"
        : `${ours.id} ${ours.version}${ours.enabled ? "" : " (disabled)"}\n`,
    );
  } catch (error) {
    io.out(`couldn't list Claude Code's plugins: ${(error as Error).message}\n`);
  }
  const launcher = await deps.launcherState();
  io.out(
    `~/.local/bin/teleclaude: ${
      {
        current: "installed",
        outdated: "an older launcher (teleclaude setup updates it)",
        missing: "missing",
        foreign: "not teleclaude's launcher",
      }[launcher]
    }\n`,
  );

  header(io, "Services");
  const code = await deps.service({
    action: "list",
    remoteControl: false,
    dryRun: false,
    extraArgs: [],
  });
  const configs = await setupConfigs(deps);
  if (configs.length > 0) {
    io.out(`session configs written by setup (in ${runnerConfigDir(deps.configFile)}):\n`);
    for (const name of configs) {
      io.out(`  ${name}${(await serviceState(deps, name)) === "ours" ? "" : " (no service)"}\n`);
    }
  }
  return code;
}

/** The names of the runner configs setup wrote. */
async function setupConfigs(deps: SetupDeps): Promise<string[]> {
  const dir = runnerConfigDir(deps.configFile);
  const names: string[] = [];
  for (const entry of (await deps.listDir(dir)).sort()) {
    if (!entry.endsWith(".yaml")) {
      continue;
    }
    const read = await deps.readFile(path.join(dir, entry));
    if (read?.text.startsWith(SETUP_MARKER) === true) {
      names.push(entry.slice(0, -".yaml".length));
    }
  }
  return names;
}

async function uninstall(args: SetupArgs, deps: SetupDeps): Promise<number> {
  const { io } = deps;
  let name = args.name;
  if (name === undefined) {
    const configs = await setupConfigs(deps);
    if (configs.length !== 1) {
      io.err(
        configs.length === 0
          ? "teleclaude setup uninstall: which service? (teleclaude service list names them)"
          : `teleclaude setup uninstall: which service? ${configs.join(", ")}`,
      );
      return 2;
    }
    name = configs[0] as string;
  }
  if (!validServiceName(name)) {
    io.err(`teleclaude setup uninstall: "${name}" isn't a service name`);
    return 2;
  }
  const state = await serviceState(deps, name);
  const file = runnerConfigPath(deps.configFile, name);
  const config = await deps.readFile(file);
  const ourConfig = config?.text.startsWith(SETUP_MARKER) === true;
  if (state === "none" && !ourConfig) {
    io.err(`teleclaude setup uninstall: there is no service ${name}`);
    return 1;
  }
  if (state !== "none") {
    if (!(await confirm(io, `Stop the service ${name} and remove it?`, true))) {
      return 0;
    }
    const code = await deps.service({
      action: "uninstall",
      name,
      remoteControl: false,
      dryRun: false,
      extraArgs: [],
    });
    if (code !== 0) {
      return code;
    }
  }
  if (ourConfig && (await confirm(io, `Remove its session config ${file} too?`, true))) {
    await deps.removeFile(file);
    io.out(`removed ${file}\n`);
  }
  io.out(
    `${deps.configFile}, the plugin and the conversation stay; claude plugin uninstall ${PLUGIN_ID} removes the plugin.\n`,
  );
  return 0;
}
