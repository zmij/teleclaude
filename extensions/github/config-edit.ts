/**
 * Adds a GitHub App the extension created to the bot's `extensions.github.apps`
 * in the private config file (README.md#creating-an-app). The first place
 * teleclaude edits config.yaml, so it goes carefully:
 *
 * - the file is edited as a YAML document, so its comments and layout stay;
 * - an App of the same name is refused, and so is a result the config parser
 *   would refuse (nothing is written then);
 * - a backup (`config.yaml.bak-<time>`, mode 600) is written first, the new
 *   text goes in through a private temporary file and a rename, and the file
 *   is read and checked again: if it doesn't load, the backup goes back.
 *
 * The entry names files, never secrets; nothing here logs or returns one.
 */

import { randomBytes } from "node:crypto";
import { chmod, open, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isMap, isScalar, isSeq, type ParsedNode, parseDocument, type YAMLMap } from "yaml";
import { parseConfig } from "../../src/shared/config.js";
import { parseGithubAccess } from "./access.js";

/** An App's entry in `apps`, as written. */
export interface AppEntry {
  name: string;
  "app-id": number;
  key: string;
  "client-id"?: string;
  "client-secret-file"?: string;
}

export interface AddAppInput {
  /** The private config file. */
  file: string;
  /** The bot's section: `telegram` (or `telegram-test`) and its name. */
  section: readonly [string, string];
  entry: AppEntry;
  /**
   * The file holding the App's webhook secret: set as the bot's
   * `webhooks.github.secret-file` when the bot has `webhooks:` without one.
   */
  webhookSecretFile?: string;
  now?: () => number;
  /** Reads the file back after writing it (tests make it fail). */
  readBack?: (file: string) => Promise<string>;
}

export interface AddAppResult {
  /** The copy of the file as it was. */
  backup: string;
  /** Whether `webhooks.github.secret-file` was set to the App's secret. */
  webhookSecret: "set" | "kept" | "none";
}

/** A refusal: the file was left as it was (or put back); the message says why. */
export class ConfigEditError extends Error {}

/** The names of the Apps already in the bot's section, as the file has it now. */
export async function configuredAppNames(
  file: string,
  section: readonly [string, string],
): Promise<string[]> {
  const doc = parseDocument(await readFile(file, "utf8"));
  const access = accessPath(doc.getIn(section, true), section);
  const apps = doc.getIn([...access, "apps"], true);
  return isSeq(apps) ? apps.items.flatMap((item) => nameOf(item)) : [];
}

function nameOf(item: unknown): string[] {
  if (!isMap(item)) {
    return [];
  }
  const name = item.get("name");
  return typeof name === "string" ? [name] : [];
}

/**
 * Where the bot's GitHub access is written: `extensions.github`, or the older
 * bot-level `github:` when the section still has it (both at once is refused
 * by the config, so the App goes where the access already is).
 */
function accessPath(bot: unknown, section: readonly [string, string]): string[] {
  if (!isMap(bot)) {
    throw new ConfigEditError(
      `${section.join(".")} isn't in the config file (a bot from managed-bots.yaml can't take Apps)`,
    );
  }
  const legacy = bot.get("github", true);
  if (legacy !== undefined && legacy !== null && !(isScalar(legacy) && legacy.value === null)) {
    return [...section, "github"];
  }
  return [...section, "extensions", "github"];
}

/** `YYYYMMDD-HHMMSS` (UTC), for the backup's name. */
function stamp(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/\.\d{3}Z$/, "")
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace("T", "-");
}

/** Checks a config text as the sidecar would load it, and the bot's GitHub section. */
function check(text: string, file: string, section: readonly [string, string]): void {
  let bots: ReturnType<typeof parseConfig>;
  try {
    bots = parseConfig(text, file);
  } catch (error) {
    throw new ConfigEditError(`the config wouldn't load: ${(error as Error).message}`);
  }
  const canonical = section[0] === "telegram-test" ? `test:${section[1]}` : section[1];
  const invalid = bots.invalidBots?.get(canonical);
  if (invalid !== undefined) {
    throw new ConfigEditError(`the bot's section wouldn't load: ${invalid}`);
  }
  const doc = parseDocument(text);
  const at = accessPath(doc.getIn(section, true), section);
  const node = doc.getIn(at, true);
  try {
    parseGithubAccess(isMap(node) ? node.toJSON() : {}, at.join("."), (f) => f);
  } catch (error) {
    throw new ConfigEditError(
      `the bot's GitHub section wouldn't load: ${(error as Error).message}`,
    );
  }
}

/** Writes text through a private temporary file and a rename, keeping the file's mode. */
async function replaceFile(file: string, text: string, mode: number): Promise<void> {
  const temp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temp, mode & 0o777);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** Writes a new private file; never replaces one. */
export async function writeExclusive(file: string, text: string): Promise<void> {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Adds the App's entry; throws a ConfigEditError when it can't (the file as it was). */
export async function addGithubApp(input: AddAppInput): Promise<AddAppResult> {
  const { file, section, entry } = input;
  const original = await readFile(file, "utf8");
  const info = await stat(file);
  const doc = parseDocument(original, { keepSourceTokens: false });
  if (doc.errors.length > 0) {
    throw new ConfigEditError(`${file} has YAML errors; fix them first`);
  }
  const access = accessPath(doc.getIn(section, true), section);
  const accessNode = doc.getIn(access, true);
  if (accessNode !== undefined && !isMap(accessNode)) {
    // `github: true` or `github: {}` written as a scalar: on with nothing set, now a map.
    doc.setIn(access, doc.createNode({}));
  }
  const apps = doc.getIn([...access, "apps"], true);
  if (apps !== undefined && apps !== null && !isSeq(apps)) {
    throw new ConfigEditError(`${[...access, "apps"].join(".")} isn't a list; fix it first`);
  }
  if (isSeq(apps)) {
    if (apps.items.some((item) => nameOf(item).includes(entry.name))) {
      throw new ConfigEditError(`the bot already has a GitHub App named ${entry.name}`);
    }
    apps.add(doc.createNode(entry));
  } else {
    doc.setIn([...access, "apps"], doc.createNode([entry]));
  }
  let webhookSecret: AddAppResult["webhookSecret"] = "none";
  if (input.webhookSecretFile !== undefined) {
    const webhooks = doc.getIn([...section, "webhooks"], true) as ParsedNode | undefined;
    if (isMap(webhooks)) {
      const github = (webhooks as YAMLMap).get("github", true);
      if (github === undefined || github === null || (isScalar(github) && github.value === null)) {
        doc.setIn(
          [...section, "webhooks", "github"],
          doc.createNode({ "secret-file": input.webhookSecretFile }),
        );
        webhookSecret = "set";
      } else {
        webhookSecret = "kept";
      }
    }
  }
  const text = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  // Checked before anything is written: a refusal leaves the file alone.
  check(text, file, section);
  const backup = `${file}.bak-${stamp((input.now ?? Date.now)())}`;
  try {
    await writeExclusive(backup, original);
  } catch (error) {
    throw new ConfigEditError(
      `couldn't write the backup ${backup}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
    );
  }
  await replaceFile(file, text, info.mode);
  try {
    check(await (input.readBack ?? ((f) => readFile(f, "utf8")))(file), file, section);
  } catch (error) {
    await replaceFile(file, original, info.mode);
    throw new ConfigEditError(
      `${(error as Error).message}; the config was put back from ${backup}`,
    );
  }
  return { backup, webhookSecret };
}
