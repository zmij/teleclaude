import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * A session's identity on a bot (#225, docs/design/multi-session.md, Identity):
 * a UUIDv7 the switchboard assigns when a harness first attaches. Watches, settings
 * and the rest a session holds hang off it, not off the harness's own session
 * id, so a restart or `/clear` that comes back with the same identity keeps
 * them. The harness keeps its identity in a small file per bot, project and
 * name (written by `ctl`, which every harness attaches through).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether a string is a UUID in canonical lowercase form. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/**
 * A UUIDv7 (RFC 9562): 48 bits of Unix milliseconds, version 7, then random
 * bits with the variant set. Sorts by creation time.
 */
export function uuidv7(now = Date.now(), random: Buffer = randomBytes(10)): string {
  const bytes = Buffer.alloc(16);
  bytes.writeUIntBE(Math.max(0, Math.floor(now)) % 2 ** 48, 0, 6);
  random.copy(bytes, 6, 0, 10);
  bytes[6] = 0x70 | ((bytes[6] ?? 0) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What a session says about itself when it attaches: metadata, never authentication. */
export interface IdentityMeta {
  /** The session's name: the runner's `--name`, else the project folder's name. */
  name: string;
  /** The project folder. */
  project?: string;
  /** The host the session runs on. */
  host?: string;
  /** The OS user it runs as. */
  user?: string;
}

/** The identity a switchboard answered an attach with. */
export interface AttachIdentity {
  id: string;
  name: string;
  /** True when the switchboard made it just now (no stored identity, or one it did not know). */
  fresh: boolean;
}

export const MAX_IDENTITY_NAME = 64;

/**
 * Set by the runner, with TELECLAUDE_NAME, when the session's name was given explicitly
 * (`--name`, or `name:` in its config; not the folder's): the runner's start, in ms since the
 * epoch. The attach claims the name with it, so it replaces a name the session gave itself
 * before that start (docs/running-as-a-service.md).
 */
export const NAME_GIVEN_AT_ENV = "TELECLAUDE_NAME_GIVEN_AT";

/** The time NAME_GIVEN_AT_ENV holds, if it holds one. */
export function nameGivenAtOf(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d{1,16}$/.test(value)) {
    return undefined;
  }
  const at = Number(value);
  return Number.isSafeInteger(at) && at > 0 ? at : undefined;
}

/**
 * The name a session goes by: the one given (the runner's TELECLAUDE_NAME),
 * else the project folder's name, else "session"; trimmed to a short line.
 */
export function sessionName(given: string | undefined, project: string | undefined): string {
  const raw = given?.trim() || (project === undefined ? "" : path.basename(project)) || "session";
  return raw.replace(/\s+/g, " ").slice(0, MAX_IDENTITY_NAME);
}

/** The status marks the switchboard puts after a session topic's name (🟢 online, ⏳ waiting, 🔴 offline). */
const TOPIC_MARKS = /(?:\s*(?:🟢|⏳|🔴))+\s*$/u;

/**
 * A name a session is given on purpose (#231), checked and tidied: one line,
 * no control characters, 1 to MAX_IDENTITY_NAME characters. A status mark at
 * its end (the owner renaming a session's topic in Telegram keeps it there)
 * is dropped, and runs of spaces become one. Throws with the reason.
 */
export function cleanSessionName(raw: string): string {
  if (/[\p{Cc}\u2028\u2029]/u.test(raw.replace(/[ \t]/g, ""))) {
    throw new Error("a session name is one line without control characters");
  }
  const name = raw.replace(TOPIC_MARKS, "").replace(/\s+/g, " ").trim();
  if (name === "" || name.length > MAX_IDENTITY_NAME) {
    throw new Error(`a session name is 1 to ${MAX_IDENTITY_NAME} characters`);
  }
  return name;
}

/** The folder identity files live in: `$XDG_STATE_HOME/teleclaude/identities`. */
export function identityDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_STATE_HOME || path.join(homedir(), ".local", "state");
  return path.join(base, "teleclaude", "identities");
}

/**
 * The file holding a session's identity on a bot: one per bot, project and
 * name, so two sessions of one project with different names are different
 * sessions, and the same name in the same project is the same one.
 */
export function identityPath(dir: string, bot: string, project: string, name: string): string {
  const key = createHash("sha256").update(`${bot}\0${project}\0${name}`).digest("hex").slice(0, 16);
  const safe = (text: string) => text.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 40);
  return path.join(dir, `${safe(bot)}-${safe(name)}-${key}.json`);
}

/** The stored identity, or undefined when there is none (or the file is not one). */
export async function readIdentity(file: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return undefined;
  }
  try {
    const value = JSON.parse(text) as { id?: unknown };
    return isUuid(value.id) ? value.id : undefined;
  } catch {
    return undefined;
  }
}

/** Stores an identity (private to the user, like the rest of the state folder). */
export async function writeIdentity(
  file: string,
  identity: { id: string; bot: string; project: string; name: string },
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, `${JSON.stringify(identity)}\n`, { mode: 0o600 });
}

/** Deletes a stored identity (`forget`); nothing when there is none. */
export async function deleteIdentity(file: string): Promise<void> {
  await rm(file, { force: true });
}
