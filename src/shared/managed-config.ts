import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "yaml";
import {
  BOT_NAME,
  type BotEnvironment,
  ConfigError,
  ENVIRONMENT_SECTIONS,
  managedBotsPath,
  type Secret,
  TOKEN,
} from "./config.js";

/**
 * Writes `managed-bots.yaml`: the bots a manager bot created, with their
 * tokens. teleclaude owns this file (the hand-written config.yaml is never
 * rewritten), writes it whole through a private temporary file and a rename,
 * and keeps it readable by its owner only. Nothing here returns or logs a token.
 */

const HEADER =
  "# Written by teleclaude for bots a manager bot created (Bot Management Mode).\n" +
  "# Holds bot tokens: keep it private (chmod 600). A bot of the same name in\n" +
  "# config.yaml wins over the one here.\n";

export interface ManagedEntry {
  environment: BotEnvironment;
  /** The bot's name in the config (its username). */
  name: string;
  token: Secret;
  ownerId: number;
  /** The manager bot's canonical name. */
  managedBy: string;
}

function sectionOf(environment: BotEnvironment): string {
  const found = ENVIRONMENT_SECTIONS.find(([, env]) => env === environment);
  if (found === undefined) {
    throw new ConfigError(`no config section for ${environment}`);
  }
  return found[0];
}

async function readMaps(file: string): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    throw new ConfigError(`cannot read ${file}: ${(error as Error).message}`);
  }
  let raw: unknown;
  try {
    raw = parse(text);
  } catch {
    // No excerpt: the file holds tokens.
    throw new ConfigError(`${file}: invalid YAML; fix or remove it`);
  }
  if (raw === null || raw === undefined) {
    return {};
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConfigError(`${file} must be a mapping`);
  }
  return raw as Record<string, unknown>;
}

/** Writes text to a file atomically (temporary file in the same directory, then rename), 0600. */
async function writePrivate(file: string, text: string): Promise<void> {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temp, 0o600);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/**
 * Whether the hand-written config names a bot in this environment's section,
 * in which case a managed entry of that name would be ignored.
 */
export async function namedInConfig(
  configFile: string,
  environment: BotEnvironment,
  name: string,
): Promise<boolean> {
  const root = await readMaps(configFile);
  const section = root[sectionOf(environment)];
  return (
    section !== null &&
    typeof section === "object" &&
    !Array.isArray(section) &&
    Object.hasOwn(section, name)
  );
}

/** Adds a managed bot to the file, or replaces its entry (a new token). */
export async function writeManagedBot(
  entry: ManagedEntry,
  file = managedBotsPath(),
): Promise<void> {
  if (!BOT_NAME.test(entry.name)) {
    throw new ConfigError(`"${entry.name}" cannot be a bot name in the config`);
  }
  const token = entry.token.reveal();
  if (!TOKEN.test(token)) {
    throw new ConfigError("Telegram returned something that is not a bot token");
  }
  const root = await readMaps(file);
  const sectionName = sectionOf(entry.environment);
  const current = root[sectionName];
  const section =
    current !== null && typeof current === "object" && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  section[entry.name] = {
    "api-key": token,
    "owner-id": entry.ownerId,
    "managed-by": entry.managedBy,
  };
  root[sectionName] = section;
  await writePrivate(file, HEADER + stringify(root));
}

async function managedEntry(
  environment: BotEnvironment,
  name: string,
  file: string,
): Promise<Record<string, unknown> | undefined> {
  const section = (await readMaps(file))[sectionOf(environment)];
  if (section === null || typeof section !== "object" || Array.isArray(section)) {
    return undefined;
  }
  const entry = (section as Record<string, unknown>)[name];
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    ? (entry as Record<string, unknown>)
    : undefined;
}

/** Whether the file has an entry for this bot. */
export async function hasManagedBot(
  environment: BotEnvironment,
  name: string,
  file = managedBotsPath(),
): Promise<boolean> {
  return (await managedEntry(environment, name, file)) !== undefined;
}

/** Whether the file already holds exactly this token for the bot (nothing to write). */
export async function holdsToken(
  environment: BotEnvironment,
  name: string,
  token: Secret,
  file = managedBotsPath(),
): Promise<boolean> {
  const entry = await managedEntry(environment, name, file);
  return entry !== undefined && entry["api-key"] === token.reveal();
}
