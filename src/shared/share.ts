import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstat, open, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Sharing a bot's switchboard with sessions of other OS users on the same host
 * (#225, step 12; docs/multi-user-and-hosts.md).
 *
 * The switchboard listens on a second socket, in a folder owned by the switchboard's
 * user and a group (`share: { socket, group, users }`). The folder is
 * `rwxrws--T`-ish: the group may enter it and create files, others may not
 * enter it at all, and the sticky bit keeps one user from removing another's
 * files (the socket among them). The socket is `0660`, so the filesystem
 * lets only the switchboard's user and the group's members connect.
 *
 * Node has no `SO_PEERCRED` (nor `getpeereid`), and every way around it
 * without a native module is worse: `ss -xp` shows other users' processes
 * only to root, and `/proc/net/unix` has no uids. So a connection proves its
 * user with the filesystem instead, the same on Linux and macOS: the switchboard
 * hands it a random nonce, the client creates `.proof-<nonce>` in the shared
 * folder, and the switchboard reads the file's owner. Only the process holding
 * the connection knows the nonce, and a file is owned by whoever created it
 * (a hard link to someone else's file is refused by its link count). A
 * session on another host (step 13) dials in over SSH: `teleclaude relay`
 * proves the account ssh logged into, then the session names its own user
 * and host (`auth-remote`), and is that user.
 */

const run = promisify(execFile);

/** A bot's shared socket, in the switchboard's config (`share:`). */
export interface ShareConfig {
  /** The shared socket's absolute path; its folder is the shared folder. */
  socket: string;
  /** The group whose members may connect (and own the folder). */
  group: string;
  /**
   * When set, only these users may connect, besides the switchboard's own. Each is
   * a {@link SHARE_ENTRY}: `user`, `user@host`, `*` in either part.
   */
  users?: readonly string[];
  /**
   * Users whose sessions get the owner's rights: owner-level requests, and
   * the front desk by themselves. Files: the same rule as for other users.
   * `"*"`: everyone the share lets in (the group, narrowed by `users`).
   */
  trusted?: readonly string[] | "*";
}

/**
 * An entry of `share.users` or `share.trusted`: `user` (from any host),
 * `user@host`, with `*` standing for anything in either part (`alice@*`,
 * `*@laptop`, `*`). A local session is `user@<this host>`; a session on
 * another host is the user and host it named.
 */
export const SHARE_ENTRY =
  /^[A-Za-z0-9_*][A-Za-z0-9_.*-]{0,63}(?:@[A-Za-z0-9*][A-Za-z0-9.*-]{0,252})?$/;

function globMatches(pattern: string, value: string, flags = ""): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.\-\\^$+?()[\]{}|]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, flags).test(value);
}

/** Whether a {@link SHARE_ENTRY} takes `user` on `host` (host names ignore case). */
export function matchesShareEntry(entry: string, user: string, host: string): boolean {
  const at = entry.indexOf("@");
  const userPattern = at < 0 ? entry : entry.slice(0, at);
  const hostPattern = at < 0 ? "*" : entry.slice(at + 1);
  return globMatches(userPattern, user) && globMatches(hostPattern, host, "i");
}

/** Whether any entry of a list takes `user` on `host`. */
export function matchesShareList(list: readonly string[], user: string, host: string): boolean {
  return list.some((entry) => matchesShareEntry(entry, user, host));
}

/**
 * Whether every session a `share.trusted` entry without `*` names is let in by
 * `share.users` (a config check; entries with `*` are not checked).
 */
export function coveredByUsers(entry: string, users: readonly string[]): boolean {
  const at = entry.indexOf("@");
  const user = at < 0 ? entry : entry.slice(0, at);
  const host = at < 0 ? undefined : entry.slice(at + 1);
  return users.some((candidate) => {
    const cut = candidate.indexOf("@");
    const userPattern = cut < 0 ? candidate : candidate.slice(0, cut);
    const hostPattern = cut < 0 ? "*" : candidate.slice(cut + 1);
    if (!globMatches(userPattern, user)) {
      return false;
    }
    return hostPattern === "*" || (host !== undefined && globMatches(hostPattern, host, "i"));
  });
}

/** This host's name, as sessions name their host (`[A-Za-z0-9.-]`). */
export function thisHostName(name: string): string {
  const host = name
    .replace(/[^A-Za-z0-9.-]/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 253);
  return host || "localhost";
}

/** What `share.trusted` says, for people: the names, or everyone the share lets in. */
export function describeTrusted(trusted: readonly string[] | "*"): string {
  return trusted === "*" ? "everyone the share lets in" : trusted.join(", ");
}

/** Whether `share.trusted` trusts `user` on `host`. */
export function isTrustedUser(
  trusted: readonly string[] | "*" | undefined,
  user: string,
  host: string,
): boolean {
  return trusted === "*" || (trusted !== undefined && matchesShareList(trusted, user, host));
}

/**
 * A bot whose switchboard another OS user runs, or that runs on another host
 * (`remote:` in the session user's config): exactly one of `socket` and `ssh`.
 */
export interface RemoteConfig {
  /** The switchboard's shared socket, on this host. */
  socket?: string;
  /**
   * `socket` is a sandbox profile's socket, named here (docs/design/sandboxes.md): inside
   * the profile's container, where the switchboard knows the link by that socket alone, so
   * nothing is proved on it, and files travel as contents.
   */
  sandbox?: string;
  /** The switchboard's host, reached over SSH through `teleclaude relay` (#225, step 13). */
  ssh?: SshRemote;
}

/** How a session on another host reaches the switchboard: `ssh <destination> <command> relay <bot>`. */
export interface SshRemote {
  /** ssh's destination: `[user@]host`, or a Host from the user's ~/.ssh/config. */
  destination: string;
  /** How to run teleclaude on the switchboard's host (the remote shell runs it). */
  command: string;
}

/** Where `/teleclaude install-cli` puts the launcher: the default relay command. */
export const DEFAULT_RELAY_COMMAND = "~/.local/bin/teleclaude";

/** An ssh destination: `[user@]host` (or a Host alias); never an option. */
export const SSH_DESTINATION = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;

/**
 * The command line ssh runs on the switchboard's host for a bot; with a sandbox profile,
 * the relay to that profile's socket (an `authorized_keys` entry may force it anyway).
 */
export function relayCommand(ssh: SshRemote, bot: string, sandbox?: string): string {
  return `${ssh.command} relay ${bot}${sandbox === undefined ? "" : ` --sandbox ${sandbox}`}`;
}

/**
 * ssh's arguments for a relay: no terminal, never a prompt (the bridge and
 * ctl have nobody to answer one), and keepalives for the long-lived bridge.
 */
export function sshArgs(ssh: SshRemote, bot: string, sandbox?: string): string[] {
  return [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "ServerAliveInterval=30",
    ssh.destination,
    relayCommand(ssh, bot, sandbox),
  ];
}

/** How long a challenge stays good: a proof is made right away. */
export const PROOF_TTL_MS = 30_000;

/** The proof file for a nonce, in the shared socket's folder. */
export function proofPath(socket: string, nonce: string): string {
  return path.join(path.dirname(socket), `.proof-${nonce}`);
}

/** A new challenge nonce. */
export function newNonce(): string {
  return randomBytes(16).toString("hex");
}

/**
 * The client's half: creates the proof file (never following or replacing
 * anything already there). The caller removes it once the proof is checked.
 */
export async function writeProof(socket: string, nonce: string): Promise<string> {
  if (!/^[0-9a-f]{32}$/.test(nonce)) {
    throw new Error("the switchboard sent an invalid challenge");
  }
  const file = proofPath(socket, nonce);
  const handle = await open(file, "wx", 0o600);
  await handle.close();
  return file;
}

/**
 * The switchboard's half: the uid that owns the proof file for a nonce, which
 * it then removes. Throws when there is no proof, or the file is not one.
 */
export async function readProof(socket: string, nonce: string): Promise<number> {
  const file = proofPath(socket, nonce);
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(file);
  } catch {
    throw new Error("no proof file: create it in the shared folder first");
  }
  try {
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error("the proof is not a plain file");
    }
    if (info.nlink !== 1) {
      throw new Error("the proof file has other links");
    }
    return info.uid;
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** An OS user's name by uid (`id -nu`, on Linux and macOS); undefined when unknown. */
export async function userName(uid: number): Promise<string | undefined> {
  try {
    const { stdout } = await run("id", ["-nu", String(uid)], { timeout: 5000 });
    const name = stdout.trim();
    return name === "" ? undefined : name;
  } catch {
    return undefined;
  }
}

/** A group's id by name (`getent` on Linux, `dscl` on macOS); undefined when unknown. */
export async function groupId(name: string): Promise<number | undefined> {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(name)) {
    return undefined;
  }
  try {
    const { stdout } = await run("getent", ["group", name], { timeout: 5000 });
    const gid = Number(stdout.split(":")[2]);
    return Number.isSafeInteger(gid) ? gid : undefined;
  } catch {
    // Not Linux, or no such group: try macOS's directory service.
  }
  try {
    const { stdout } = await run("dscl", [".", "-read", `/Groups/${name}`, "PrimaryGroupID"], {
      timeout: 5000,
    });
    const gid = Number(stdout.split(":")[1]?.trim());
    return Number.isSafeInteger(gid) ? gid : undefined;
  } catch {
    return undefined;
  }
}

/** A group's name by id (`getent` on Linux, `dscl` on macOS); undefined when unknown. */
export async function groupName(gid: number): Promise<string | undefined> {
  if (!Number.isSafeInteger(gid) || gid < 0) {
    return undefined;
  }
  try {
    const { stdout } = await run("getent", ["group", String(gid)], { timeout: 5000 });
    const name = stdout.split(":")[0]?.trim();
    return name !== undefined && name !== "" ? name : undefined;
  } catch {
    // Not Linux, or no such group: try macOS's directory service.
  }
  try {
    const { stdout } = await run(
      "dscl",
      [".", "-search", "/Groups", "PrimaryGroupID", String(gid)],
      { timeout: 5000 },
    );
    const name = stdout.split(/\s+/)[0]?.trim();
    return name !== undefined && name !== "" ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The groups the current user is in, by id (`id -G`). */
export async function ownGroups(): Promise<number[]> {
  try {
    const { stdout } = await run("id", ["-G"], { timeout: 5000 });
    return stdout
      .trim()
      .split(/\s+/)
      .map(Number)
      .filter((gid) => Number.isSafeInteger(gid));
  } catch {
    return [];
  }
}

/** What a shared folder must be: the switchboard user's, the group's, closed to others, sticky. */
export interface ShareDirFacts {
  isDirectory: boolean;
  isSymbolicLink: boolean;
  uid: number;
  gid: number;
  mode: number;
}

/** Names for {@link shareDirProblems}' messages, when known. */
export interface ShareDirNames {
  /** The configured group's name. */
  group?: string;
  /** The name of the group the folder has. */
  foundGroup?: string;
}

/**
 * The problems of a shared folder for a switchboard run by `uid` sharing with
 * group `gid`. A wrong owner or group names both sides, found and expected,
 * so a log line says what the switchboard saw.
 */
export function shareDirProblems(
  facts: ShareDirFacts,
  uid: number,
  gid: number,
  names: ShareDirNames = {},
): string[] {
  if (facts.isSymbolicLink || !facts.isDirectory) {
    return ["is not a folder"];
  }
  const problems: string[] = [];
  if (facts.uid !== uid) {
    problems.push(
      `belongs to another user (uid ${facts.uid}, not the switchboard's uid ${uid}; the switchboard's user must own it)`,
    );
  }
  if (facts.gid !== gid) {
    const found =
      names.foundGroup !== undefined ? `${names.foundGroup} (${facts.gid})` : `gid ${facts.gid}`;
    const expected = names.group !== undefined ? `${names.group} (${gid})` : `gid ${gid}`;
    problems.push(`belongs to another group (${found}, not ${expected})`);
  }
  if ((facts.mode & 0o070) !== 0o070) {
    problems.push("does not let the group enter it and create files (g+rwx)");
  }
  if ((facts.mode & 0o007) !== 0) {
    problems.push("is open to users outside the group (o-rwx)");
  }
  if ((facts.mode & 0o1000) === 0) {
    problems.push("is not sticky, so members could remove each other's files (+t)");
  }
  return problems;
}

/**
 * Whether a socket made in the folder gets the group without the switchboard's
 * user being in it (in this login): the folder is that user's, the group's,
 * and setgid, so new files take the group, and the owner of a file may keep
 * it in its current group.
 */
export function folderGivesGroup(facts: ShareDirFacts, uid: number, gid: number): boolean {
  return (
    facts.isDirectory &&
    !facts.isSymbolicLink &&
    facts.uid === uid &&
    facts.gid === gid &&
    (facts.mode & 0o2000) !== 0
  );
}

/** The mode a shared folder gets: owner and group rwx, setgid (new files get the group), sticky. */
export const SHARE_DIR_MODE = 0o3770;

/** A shared folder's facts, or undefined when it doesn't exist. */
export async function shareDirFacts(dir: string): Promise<ShareDirFacts | undefined> {
  try {
    const info = await lstat(dir);
    return {
      isDirectory: info.isDirectory(),
      isSymbolicLink: info.isSymbolicLink(),
      uid: info.uid,
      gid: info.gid,
      mode: info.mode & 0o7777,
    };
  } catch {
    return undefined;
  }
}
