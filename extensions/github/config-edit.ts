/**
 * Adds a GitHub App the extension created to the bot's `extensions.github.apps`
 * in the private config file (README.md#creating-an-app), carefully
 * (src/shared/config-edit.ts):
 *
 * - the file is edited as a YAML document, so its comments and layout stay;
 * - an App of the same name is refused, and so is a result the config parser
 *   would refuse (nothing is written then);
 * - a backup (`config.yaml.bak-<time>`, mode 600) is written first, the new
 *   text goes in through a private temporary file and a rename, and the file
 *   is read and checked again: if it doesn't load, the backup goes back.
 *
 * With the App go what the `/github_app` form chose (docs/design/github-app-form.md):
 * "For"'s binding (a sandbox profile's or a creator's `github-app`) and the
 * repositories, added to `extensions.github.repos` and to the profile's or
 * creator's `repos`. `creators:` and `sandboxes:` may be in the bot's
 * settings file: they are edited in the file that holds them.
 *
 * The entry names files, never secrets; nothing here logs or returns one.
 */

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  type Document,
  isMap,
  isScalar,
  isSeq,
  type ParsedNode,
  parseDocument,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import { botSettingsFile, parseConfig } from "../../src/shared/config.js";
import {
  ConfigEditError,
  documentText,
  readConfigDocument,
  replaceFile,
  writeConfigEdit,
  writeExclusive,
} from "../../src/shared/config-edit.js";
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
  /** Whom the App is for: the bot (nothing more), a sandbox profile or a creator. */
  binding?: AppBinding;
  /** Repositories (owner/name) added to `extensions.github.repos` and the binding's `repos`. */
  repos?: readonly string[];
  /** Configured repositories the owner chose to remove from both. */
  removeRepos?: readonly string[];
}

/** Whom an App is made for (the form's "For"). */
export type AppBinding =
  | { kind: "bot" }
  | { kind: "profile"; profile: string }
  | { kind: "creator"; creator: number };

export interface AddAppResult {
  /** The copy of the file as it was. */
  backup: string;
  /** The settings file's backup, when it was edited too (creators: or sandboxes: there). */
  settingsBackup?: string;
  /** Whether `webhooks.github.secret-file` was set to the App's secret. */
  webhookSecret: "set" | "kept" | "none";
}

export { ConfigEditError, writeExclusive };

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

/** The bot as the config files have it now, for the form (never a secret). */
export interface BotSetup {
  /** The names of `extensions.github.apps`. */
  apps: string[];
  /** `extensions.github.repos`, lower-case. */
  repos: string[];
  profiles: { name: string; repos: string[]; githubApp?: string }[];
  creators: { id: number; name: string; sandbox: string; repos: string[]; githubApp?: string }[];
}

/** Reads what the form needs from the bot's section and its settings file. */
export async function readBotSetup(
  file: string,
  section: readonly [string, string],
): Promise<BotSetup> {
  const doc = parseDocument(await readFile(file, "utf8"));
  const bot = doc.getIn(section, true);
  const access = accessPath(bot, section);
  const accessValue = (doc.getIn(access, true) as ParsedNode | undefined)?.toJSON?.() as unknown;
  const github = isPlain(accessValue) ? accessValue : {};
  let holder = isMap(bot) ? (bot.toJSON() as Record<string, unknown>) : {};
  const settings = botSettingsFile(holder, section.join("."), file);
  if (settings !== undefined) {
    const values = parseDocument(await readFile(settings, "utf8")).toJSON() as unknown;
    if (isPlain(values)) {
      holder = { ...holder, ...values };
    }
  }
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const app = (value: unknown) => (typeof value === "string" ? { githubApp: value } : {});
  const profiles = isPlain(holder.sandboxes) ? holder.sandboxes : {};
  const creators = isPlain(holder.creators) ? holder.creators : {};
  return {
    apps: Array.isArray(github.apps)
      ? github.apps.flatMap((entry) =>
          isPlain(entry) && typeof entry.name === "string" ? [entry.name] : [],
        )
      : [],
    repos: strings(github.repos).map((repo) => repo.toLowerCase()),
    profiles: Object.entries(profiles).map(([name, value]) => {
      const profile = isPlain(value) ? value : {};
      return {
        name,
        repos: strings(profile.repos).map((repo) => repo.toLowerCase()),
        ...app(profile["github-app"]),
      };
    }),
    creators: Object.entries(creators).flatMap(([key, value]) => {
      const creator = isPlain(value) ? value : {};
      const id = Number(key);
      if (!Number.isSafeInteger(id) || typeof creator.sandbox !== "string") {
        return [];
      }
      return [
        {
          id,
          name: typeof creator.name === "string" ? creator.name : key,
          sandbox: creator.sandbox,
          repos: strings(creator.repos).map((repo) => repo.toLowerCase()),
          ...app(creator["github-app"]),
        },
      ];
    }),
  };
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A file being edited: its document as read, and the text it will get. */
interface FileEdit {
  file: string;
  original: string;
  mode: number;
  doc: Document.Parsed;
  text: string;
}

/**
 * Checks config texts as the switchboard would load them (the settings file's
 * text given, when it is edited too), and the bot's GitHub section.
 */
function check(
  text: string,
  file: string,
  section: readonly [string, string],
  settings?: { file: string; text: string },
): void {
  let bots: ReturnType<typeof parseConfig>;
  try {
    bots = parseConfig(text, file, undefined, {
      readFile: (read) =>
        settings !== undefined && read === settings.file
          ? settings.text
          : readFileSync(read, "utf8"),
    });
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

/** The map at a path, made (or a null or scalar there made a map) when missing. */
function mapAt(doc: Document, at: readonly unknown[]): YAMLMap {
  const node = doc.getIn(at, true);
  if (isMap(node)) {
    return node as YAMLMap;
  }
  doc.setIn(at, doc.createNode({}));
  return doc.getIn(at, true) as YAMLMap;
}

/** Adds repositories to the list at a path (made when missing), and takes others out. */
function editRepos(
  doc: Document,
  at: readonly unknown[],
  add: readonly string[],
  remove: readonly string[],
): void {
  const node = doc.getIn(at, true);
  if (node !== undefined && node !== null && !isSeq(node) && !isNullScalar(node)) {
    throw new ConfigEditError(`${at.join(".")} isn't a list; fix it first`);
  }
  const drop = new Set(remove.map((repo) => repo.toLowerCase()));
  const has = (item: unknown): string | undefined => {
    const value = isScalar(item) ? item.value : item;
    return typeof value === "string" ? value.toLowerCase() : undefined;
  };
  let list = isSeq(node) ? (node as YAMLSeq) : undefined;
  if (list !== undefined) {
    list.items = list.items.filter((item) => !drop.has(has(item) ?? ""));
  }
  const present = new Set((list?.items ?? []).map(has));
  const missing = [...new Set(add.map((repo) => repo.toLowerCase()))].filter(
    (repo) => !present.has(repo) && !drop.has(repo),
  );
  if (missing.length === 0) {
    return;
  }
  if (list === undefined) {
    doc.setIn(at, doc.createNode(missing));
    list = doc.getIn(at, true) as YAMLSeq;
    return;
  }
  for (const repo of missing) {
    list.add(doc.createNode(repo));
  }
}

function isNullScalar(node: unknown): boolean {
  return isScalar(node) && node.value === null;
}

/** The key a creator is written under (a number, or a quoted id). */
function creatorKey(creators: unknown, id: number): unknown {
  if (!isMap(creators)) {
    return undefined;
  }
  for (const pair of (creators as YAMLMap).items) {
    const key = isScalar(pair.key) ? pair.key.value : pair.key;
    if (Number(key) === id) {
      return key;
    }
  }
  return undefined;
}

/**
 * Adds the App's entry, with "For"'s binding and the repositories; throws a
 * ConfigEditError when it can't (every file as it was).
 */
export async function addGithubApp(input: AddAppInput): Promise<AddAppResult> {
  const { file, section, entry } = input;
  const config = await readConfigDocument(file);
  const doc = config.doc;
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
  const add = input.repos ?? [];
  const remove = input.removeRepos ?? [];
  // Removing takes a repository out of the target's own list: the bot's, or the binding's.
  const binding = input.binding ?? { kind: "bot" };
  if (add.length > 0 || (remove.length > 0 && binding.kind === "bot")) {
    editRepos(doc, [...access, "repos"], add, binding.kind === "bot" ? remove : []);
  }
  const edits: FileEdit[] = [{ file, ...config, text: "" }];
  if (binding.kind !== "bot") {
    const key = binding.kind === "profile" ? "sandboxes" : "creators";
    // The key's file: the bot's section, or its settings file when that holds it.
    const bot = doc.getIn(section, true);
    let target: { edit: FileEdit; base: unknown[] } = {
      edit: edits[0] as FileEdit,
      base: [...section],
    };
    if (!isMap(bot) || !(bot as YAMLMap).has(key)) {
      const settings = isMap(bot)
        ? botSettingsFile((bot as YAMLMap).toJSON(), section.join("."), file)
        : undefined;
      if (settings === undefined) {
        throw new ConfigEditError(`${section.join(".")} has no ${key}:`);
      }
      const read = await readConfigDocument(settings);
      if (!isMap(read.doc.contents) || !(read.doc.contents as YAMLMap).has(key)) {
        throw new ConfigEditError(`${section.join(".")} has no ${key}: (nor ${settings})`);
      }
      const edit: FileEdit = { file: settings, ...read, text: "" };
      edits.push(edit);
      target = { edit, base: [] };
    }
    const holder = target.edit.doc;
    let at: unknown[];
    if (binding.kind === "profile") {
      if (
        !isMap(holder.getIn([...target.base, "sandboxes"], true)) ||
        !(holder.getIn([...target.base, "sandboxes"], true) as YAMLMap).has(binding.profile)
      ) {
        throw new ConfigEditError(`there is no sandbox profile ${binding.profile}`);
      }
      at = [...target.base, "sandboxes", binding.profile];
    } else {
      const creatorAt = creatorKey(
        holder.getIn([...target.base, "creators"], true),
        binding.creator,
      );
      if (creatorAt === undefined) {
        throw new ConfigEditError(`there is no creator ${binding.creator}`);
      }
      at = [...target.base, "creators", creatorAt];
    }
    const node = mapAt(holder, at);
    node.set("github-app", entry.name);
    // A creator's own list leaves out what their profile has already.
    const sandbox = binding.kind === "creator" ? node.get("sandbox") : undefined;
    const shared = holder.getIn([...target.base, "sandboxes", sandbox, "repos"]) as unknown;
    const fromProfile = new Set(
      typeof sandbox === "string" && isSeq(shared)
        ? shared.items.flatMap((item) => {
            const value = isScalar(item) ? item.value : item;
            return typeof value === "string" ? [value.toLowerCase()] : [];
          })
        : [],
    );
    const own = add.filter((repo) => !fromProfile.has(repo.toLowerCase()));
    if (own.length > 0 || remove.length > 0) {
      editRepos(holder, [...at, "repos"], own, remove);
    }
  }
  for (const edit of edits) {
    edit.text = documentText(edit.doc);
  }
  const [main, settings] = edits as [FileEdit, FileEdit | undefined];
  const settingsText =
    settings === undefined ? undefined : { file: settings.file, text: settings.text };
  // Checked before anything is written: a refusal leaves the files alone.
  check(main.text, file, section, settingsText);
  const backup = await writeConfigEdit({
    file,
    original: main.original,
    mode: main.mode,
    text: main.text,
    check: (written) => check(written, file, section, settingsText),
    ...(input.now !== undefined && { now: input.now }),
    ...(input.readBack !== undefined && { readBack: input.readBack }),
  });
  if (settings === undefined) {
    return { backup, webhookSecret };
  }
  let settingsBackup: string;
  try {
    settingsBackup = await writeConfigEdit({
      file: settings.file,
      original: settings.original,
      mode: settings.mode,
      text: settings.text,
      check: () => check(main.text, file, section),
      ...(input.now !== undefined && { now: input.now }),
      ...(input.readBack !== undefined && { readBack: input.readBack }),
    });
  } catch (error) {
    // The settings file was left (or put back) as it was: so is config.yaml.
    await replaceFile(file, main.original, main.mode);
    throw new ConfigEditError(`${(error as Error).message}; ${file} was put back from ${backup}`);
  }
  return { backup, settingsBackup, webhookSecret };
}
