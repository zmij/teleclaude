/**
 * Runtime settings and `settings save` (docs/configuration.md#saving-runtime-settings).
 *
 * The owner changes some of the bot's settings at runtime, kept in its store,
 * and those win over the config: the group watch (`all_watch`, the store's
 * `all_watches`, over `watch: all:`), budget alerts (`/budget_alert`, the
 * store's `bot_settings`, over `budget-alert`) and secretary chats
 * (`/secretary`, the `secretary` tool's `set`, the store's `bot_settings`,
 * over `secretary.chats`, and `*` over `secretary.default`), and secretary exclusions (the
 * "Manage bot" card, the store's `bot_settings`, over `secretary.exclude.chats`). This lists them next to what
 * the config says, and saves them: writes them into the owner's config (its
 * comments and layout kept, a backup first, read back and put back when it
 * doesn't load; src/shared/config-edit.ts), then drops them from the store
 * and takes the written values as the config in force, so the config alone
 * decides. Not state (what the owner was already told) and not what a session
 * sets and re-sends itself (tag watches, delegation, widget handlers).
 *
 * Only the switchboard's own OS user's config is written, and only the bot's own
 * section of it (or the bot's settings file, for a key kept there).
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { type Document, isMap, isScalar, isSeq, YAMLMap, YAMLSeq } from "yaml";
import {
  type BotConfig,
  botSettingsFile,
  ENVIRONMENT_SECTIONS,
  parseConfig,
} from "../shared/config.js";
import {
  ConfigEditError,
  documentText,
  readConfigDocument,
  replaceFile,
  writeConfigEdit,
} from "../shared/config-edit.js";
import {
  parseSecretaryChatKey,
  SECRETARY_UNLISTED,
  type SecretaryChatSetting,
  type SecretaryConfig,
  type SecretaryExcludeSetting,
  type SecretarySwitches,
  secretaryChatExcluded,
  secretaryChatOf,
  secretarySwitchesOf,
} from "../shared/secretary.js";
import type { SettingsOverride, SettingsReport } from "../shared/settings.js";
import type { AllWatch } from "./all-watch.js";

/** One runtime setting that differs from the config, as saved. */
export type RuntimeOverride =
  | { kind: "all-watch"; chatId: number; watched: boolean }
  | { kind: "budget-alert"; on: boolean }
  | { kind: "secretary-default"; route: boolean; reply: boolean }
  | { kind: "secretary-chat"; key: string; route: boolean; reply: boolean }
  | { kind: "secretary-exclude"; key: string; excluded: boolean };

/** The secretary chats' runtime settings over the config's `secretary.chats`. */
export interface SecretaryChatsSetting {
  /** The config's `secretary:` in force (none: no secretary mode, nothing to save). */
  configured(): SecretaryConfig | undefined;
  /** The config was written: its `secretary:` in force now. */
  adoptConfig(secretary: SecretaryConfig | undefined): void;
  overrides(): SecretaryChatSetting[];
  /** The owner's runtime default of the chats not listed (`*`), over `secretary.default`. */
  defaultOverride(): SecretarySwitches | undefined;
  /** The chats excluded (or let in) at runtime, over `secretary.exclude.chats`. */
  excludeOverrides?(): SecretaryExcludeSetting[];
  /** Drops the chats' runtime settings, exclusions and the runtime default. */
  clear(): void;
}

/** The budget alert setting: the config's value in force, and the owner's choice. */
export interface BudgetAlertSetting {
  configured(): boolean;
  /** The config was written: its value in force now. */
  adoptConfig(on: boolean): void;
  override(): boolean | undefined;
  clear(): void;
}

export interface RuntimeSettingsDeps {
  bot: Pick<BotConfig, "name" | "configName" | "environment" | "managedBy">;
  /** The owner's config file (config.yaml). */
  configFile: string;
  allWatch: AllWatch;
  budgetAlert: BudgetAlertSetting;
  secretaryChats?: SecretaryChatsSetting;
  /** A group's title, when known. */
  groupTitle?: (chatId: number) => string | undefined;
  now?: () => number;
  /** Reads a file back after writing it (tests make it fail). */
  readBack?: (file: string) => Promise<string>;
  log?: (line: string) => void;
}

/** The top-level keys of a bot's section the overrides are written to. */
const KEYS = {
  "all-watch": "watch",
  "budget-alert": "budget-alert",
  "secretary-default": "secretary",
  "secretary-chat": "secretary",
  "secretary-exclude": "secretary",
} as const;

export class RuntimeSettings {
  readonly #deps: RuntimeSettingsDeps;
  /** Saves, one at a time. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(deps: RuntimeSettingsDeps) {
    this.#deps = deps;
  }

  /** The runtime settings that differ from the config, the group watch first. */
  overrides(): RuntimeOverride[] {
    const { allWatch, budgetAlert } = this.#deps;
    const configured = new Set(allWatch.configured());
    const overrides: RuntimeOverride[] = allWatch
      .changes()
      .filter((change) => configured.has(change.chatId) !== change.watched)
      .map((change) => ({ kind: "all-watch", chatId: change.chatId, watched: change.watched }));
    const on = budgetAlert.override();
    if (on !== undefined && on !== budgetAlert.configured()) {
      overrides.push({ kind: "budget-alert", on });
    }
    const secretary = this.#deps.secretaryChats;
    const secretaryConfig = secretary?.configured();
    if (secretary !== undefined && secretaryConfig !== undefined) {
      const configuredDefault = secretaryConfig.default ?? SECRETARY_UNLISTED;
      const runtimeDefault = secretary.defaultOverride();
      if (
        runtimeDefault !== undefined &&
        (runtimeDefault.route !== configuredDefault.route ||
          runtimeDefault.reply !== configuredDefault.reply)
      ) {
        overrides.push({ kind: "secretary-default", ...runtimeDefault });
      }
      // A chat's setting is weighed against what it has once saved: its config
      // entry, else the default as a save leaves it (the runtime one, written too).
      const savedDefault = runtimeDefault ?? configuredDefault;
      for (const setting of secretary.overrides()) {
        const chat = parseSecretaryChatKey(setting.key);
        const base =
          chat === undefined ? undefined : (secretaryChatOf(secretaryConfig, chat) ?? savedDefault);
        if (base !== undefined && (base.route !== setting.route || base.reply !== setting.reply)) {
          overrides.push({ kind: "secretary-chat", ...setting });
        }
      }
      for (const setting of secretary.excludeOverrides?.() ?? []) {
        const chat = parseSecretaryChatKey(setting.key);
        if (
          chat !== undefined &&
          secretaryChatExcluded(secretaryConfig, chat) !== setting.excluded
        ) {
          overrides.push({ kind: "secretary-exclude", ...setting });
        }
      }
    }
    return overrides;
  }

  /** The overrides next to the config's values, and where a save writes them. */
  async report(): Promise<SettingsReport> {
    const overrides = this.overrides();
    const report: SettingsReport = {
      overrides: overrides.map((override) => this.#describe(override)),
      fingerprint: fingerprint(overrides),
      files: [],
    };
    if (overrides.length === 0) {
      return report;
    }
    try {
      const plan = await this.#plan(overrides);
      report.files = plan.map((edit) => edit.file);
    } catch (error) {
      report.cannotSave = (error as Error).message;
    }
    return report;
  }

  /**
   * Writes the overrides into the config and drops them from the store. The
   * fingerprint is the one the owner saw: when the overrides changed since,
   * nothing is written and a ConfigEditError says so.
   */
  save(expected: string): Promise<SettingsReport> {
    const run = this.#queue.then(() => this.#save(expected));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #save(expected: string): Promise<SettingsReport> {
    const overrides = this.overrides();
    if (fingerprint(overrides) !== expected) {
      throw new ConfigEditError("the runtime settings changed since they were shown; look again");
    }
    if (overrides.length === 0) {
      return { overrides: [], fingerprint: expected, files: [], saved: { files: [], backups: [] } };
    }
    const plan = await this.#plan(overrides);
    // The new texts, checked together before anything is written.
    this.#check(plan.find((edit) => edit.file === this.#deps.configFile)?.text, plan, overrides);
    const described = overrides.map((override) => this.#describe(override));
    const written: Edit[] = [];
    const backups: string[] = [];
    try {
      for (const edit of plan) {
        backups.push(
          await writeConfigEdit({
            file: edit.file,
            original: edit.original,
            mode: edit.mode,
            text: edit.text,
            // Read back: the whole config loads, with this file as written.
            check: (text) => {
              if (edit.file === this.#deps.configFile) {
                this.#loadBot(text, undefined);
              } else {
                this.#loadBot(undefined, { file: edit.file, text });
              }
            },
            ...(this.#deps.now !== undefined && { now: this.#deps.now }),
            ...(this.#deps.readBack !== undefined && { readBack: this.#deps.readBack }),
          }),
        );
        written.push(edit);
      }
    } catch (error) {
      await this.#restore(written);
      throw error;
    }
    let bot: BotConfig;
    try {
      bot = this.#loadBot(await readFile(this.#deps.configFile, "utf8"), undefined);
      verify(bot, overrides);
    } catch (error) {
      await this.#restore(written);
      throw new ConfigEditError(
        `${(error as Error).message}; the config was put back from ${backups.join(", ")}`,
      );
    }
    // The config decides now: what it says is in force, and the overrides go.
    const { allWatch, budgetAlert } = this.#deps;
    if (overrides.some((override) => override.kind === "all-watch")) {
      allWatch.adoptConfig(bot.watch?.all ?? []);
    }
    if (overrides.some((override) => override.kind === "budget-alert")) {
      budgetAlert.adoptConfig(bot.budgetAlert === true);
      budgetAlert.clear();
    }
    if (
      overrides.some(
        (override) =>
          override.kind === "secretary-chat" ||
          override.kind === "secretary-default" ||
          override.kind === "secretary-exclude",
      )
    ) {
      this.#deps.secretaryChats?.adoptConfig(bot.secretary);
      this.#deps.secretaryChats?.clear();
    }
    this.#deps.log?.(
      `settings saved to ${plan.map((edit) => edit.file).join(", ")}: ${overrides.length} runtime setting(s)`,
    );
    return {
      overrides: described,
      fingerprint: expected,
      files: plan.map((edit) => edit.file),
      saved: { files: plan.map((edit) => edit.file), backups },
    };
  }

  async #restore(written: readonly Edit[]): Promise<void> {
    for (const edit of written) {
      try {
        await replaceFile(edit.file, edit.original, edit.mode);
      } catch (error) {
        this.#deps.log?.(`putting ${edit.file} back failed: ${(error as Error).message}`);
      }
    }
  }

  #describe(override: RuntimeOverride): SettingsOverride {
    if (override.kind === "secretary-exclude") {
      const chat = parseSecretaryChatKey(override.key);
      const configured =
        chat !== undefined && secretaryChatExcluded(this.#deps.secretaryChats?.configured(), chat);
      return {
        setting: `secretary.exclude.chats.${override.key}`,
        by: "Manage bot",
        config: configured ? "excluded" : "not listed",
        runtime: override.excluded ? "excluded" : "not excluded",
      };
    }
    if (override.kind === "secretary-default") {
      const configured = this.#deps.secretaryChats?.configured()?.default;
      return {
        setting: "secretary.default",
        by: "/secretary",
        config: configured === undefined ? "not set" : switches(configured),
        runtime: switches(override),
      };
    }
    if (override.kind === "secretary-chat") {
      const chat = parseSecretaryChatKey(override.key);
      const entry =
        chat === undefined
          ? undefined
          : secretaryChatOf(this.#deps.secretaryChats?.configured(), chat);
      return {
        setting: `secretary.chats.${override.key}`,
        by: "/secretary",
        config: entry === undefined ? "not set" : switches(entry),
        runtime: switches(override),
      };
    }
    if (override.kind === "budget-alert") {
      return {
        setting: "budget-alert",
        by: "/budget_alert",
        config: String(this.#deps.budgetAlert.configured()),
        runtime: String(override.on),
      };
    }
    const title = this.#deps.groupTitle?.(override.chatId);
    const configured = this.#deps.allWatch.configured().includes(override.chatId);
    return {
      setting: `watch.all.${override.chatId}`,
      by: "all_watch",
      ...(title !== undefined && { title }),
      config: configured ? "true" : "not set",
      runtime: String(override.watched),
    };
  }

  /** The bot's section path in config.yaml. */
  #section(): [string, string] {
    const { bot } = this.#deps;
    if (bot.managedBy !== undefined) {
      throw new ConfigEditError(
        `${bot.name} is managed by ${bot.managedBy} (managed-bots.yaml), with no section of its own in the config`,
      );
    }
    const section = ENVIRONMENT_SECTIONS.find(([, env]) => env === bot.environment)?.[0];
    if (section === undefined) {
      throw new ConfigEditError(`${bot.name} has no section in the config`);
    }
    return [section, bot.configName];
  }

  /**
   * The edits a save makes: the bot's section in config.yaml, and its
   * settings file for a key kept there. Throws when they can't be made.
   */
  async #plan(overrides: readonly RuntimeOverride[]): Promise<Edit[]> {
    const section = this.#section();
    const configFile = this.#deps.configFile;
    const config = await readConfigDocument(configFile);
    const entry = config.doc.getIn(section, true);
    if (!isMap(entry)) {
      throw new ConfigEditError(`${section.join(".")} isn't in ${configFile}`);
    }
    let settings: (Awaited<ReturnType<typeof readConfigDocument>> & { file: string }) | undefined;
    const settingsFile = botSettingsFile(entry.toJSON(), section.join("."), configFile);
    if (settingsFile !== undefined) {
      settings = { file: settingsFile, ...(await readConfigDocument(settingsFile)) };
    }
    const edits = new Map<string, Edit>();
    const target = (key: string): { edit: Edit; base: string[] } => {
      const inSettings =
        settings !== undefined && isMap(settings.doc.contents) && settings.doc.contents.has(key);
      const source =
        inSettings && settings !== undefined ? settings : { file: configFile, ...config };
      let edit = edits.get(source.file);
      if (edit === undefined) {
        edit = {
          file: source.file,
          original: source.original,
          mode: source.mode,
          doc: source.doc,
          text: "",
        };
        edits.set(source.file, edit);
      }
      return { edit, base: inSettings ? [] : [...section] };
    };
    // The default as the save leaves it: a chat with both switches off is listed only when it differs.
    const runtimeDefault = overrides.find((override) => override.kind === "secretary-default");
    const savedDefault =
      runtimeDefault ?? this.#deps.secretaryChats?.configured()?.default ?? SECRETARY_UNLISTED;
    for (const override of overrides) {
      const { edit, base } = target(KEYS[override.kind]);
      if (override.kind === "budget-alert") {
        setScalar(edit.doc, [...base, "budget-alert"], override.on);
      } else if (override.kind === "secretary-default") {
        ensureParents(edit.doc, [...base, "secretary", "default"]);
        const node = edit.doc.createNode({ route: override.route, reply: override.reply });
        node.flow = true;
        edit.doc.setIn([...base, "secretary", "default"], node);
      } else if (override.kind === "secretary-chat") {
        setSecretaryChat(edit.doc, [...base, "secretary", "chats"], override, savedDefault);
      } else if (override.kind === "secretary-exclude") {
        setSecretaryExclude(edit.doc, [...base, "secretary", "exclude", "chats"], override);
      } else {
        const all = mapAt(edit.doc, [...base, "watch", "all"]);
        const pair = all.items.find(
          (item) => isScalar(item.key) && Number(item.key.value) === override.chatId,
        );
        if (pair !== undefined && isScalar(pair.value)) {
          pair.value.value = override.watched;
        } else if (pair !== undefined) {
          pair.value = edit.doc.createNode(override.watched);
        } else {
          all.add(edit.doc.createPair(override.chatId, override.watched));
        }
      }
    }
    for (const edit of edits.values()) {
      edit.text = documentText(edit.doc, edit.original);
    }
    // config.yaml first, then the settings file.
    return [...edits.values()].sort(
      (a, b) => Number(b.file === configFile) - Number(a.file === configFile),
    );
  }

  /** Checks the planned texts load and say what the overrides say. */
  #check(
    configText: string | undefined,
    plan: readonly Edit[],
    overrides: readonly RuntimeOverride[],
  ): void {
    const settings = plan.find((edit) => edit.file !== this.#deps.configFile);
    let bot: BotConfig;
    try {
      bot = this.#loadBot(configText, settings);
    } catch (error) {
      throw new ConfigEditError(`the config wouldn't load: ${(error as Error).message}`);
    }
    verify(bot, overrides);
  }

  /** The bot as the config would load it: from the given texts, else the files on disk. */
  #loadBot(
    configText: string | undefined,
    settings: Pick<Edit, "file" | "text"> | undefined,
  ): BotConfig {
    const { configFile, bot: own } = this.#deps;
    // Synchronous reads, as the config parser reads settings files.
    const text = configText ?? readFileSyncUtf8(configFile);
    const bots = parseConfig(text, configFile, undefined, {
      readFile: (file) =>
        settings !== undefined && file === settings.file ? settings.text : readFileSyncUtf8(file),
    });
    const invalid = bots.invalidBots?.get(own.name);
    if (invalid !== undefined) {
      throw new ConfigEditError(`the bot's section wouldn't load: ${invalid}`);
    }
    const bot = bots.bots.get(own.name);
    if (bot === undefined) {
      throw new ConfigEditError(`${own.name} isn't in the config`);
    }
    return bot;
  }
}

/** A file a save writes. */
interface Edit {
  file: string;
  original: string;
  mode: number;
  doc: Document.Parsed;
  text: string;
}

/** Names a list of overrides: what the owner saw, so a save of something else is refused. */
export function fingerprint(overrides: readonly RuntimeOverride[]): string {
  return createHash("sha256").update(JSON.stringify(overrides)).digest("hex").slice(0, 16);
}

/** Throws unless the loaded bot says what each override says. */
function verify(bot: BotConfig, overrides: readonly RuntimeOverride[]): void {
  for (const override of overrides) {
    if (override.kind === "secretary-default") {
      const written = bot.secretary?.default ?? SECRETARY_UNLISTED;
      if (written.route !== override.route || written.reply !== override.reply) {
        throw new ConfigEditError(
          `the written config doesn't say secretary.default: ${switches(override)}`,
        );
      }
      continue;
    }
    if (override.kind === "secretary-exclude") {
      const chat = parseSecretaryChatKey(override.key);
      if (chat === undefined || secretaryChatExcluded(bot.secretary, chat) !== override.excluded) {
        throw new ConfigEditError(
          `the written config doesn't say secretary.exclude.chats ${override.excluded ? "has" : "lacks"} ${override.key}`,
        );
      }
      continue;
    }
    if (override.kind === "secretary-chat") {
      const chat = parseSecretaryChatKey(override.key);
      const entry = chat === undefined ? undefined : secretarySwitchesOf(bot.secretary, chat);
      if (entry === undefined || entry.route !== override.route || entry.reply !== override.reply) {
        throw new ConfigEditError(
          `the written config doesn't say secretary.chats.${override.key}: ${switches(override)}`,
        );
      }
      continue;
    }
    const actual =
      override.kind === "budget-alert"
        ? bot.budgetAlert === true
        : (bot.watch?.all ?? []).includes(override.chatId);
    const wanted = override.kind === "budget-alert" ? override.on : override.watched;
    if (actual !== wanted) {
      const key =
        override.kind === "budget-alert" ? "budget-alert" : `watch.all.${override.chatId}`;
      throw new ConfigEditError(`the written config doesn't say ${key}: ${wanted}`);
    }
  }
}

/** A chat's two switches in words. */
function switches(chat: { route: boolean; reply: boolean }): string {
  return `route ${chat.route ? "on" : "off"}, reply ${chat.reply ? "on" : "off"}`;
}

/**
 * Writes a chat's switches into `secretary.chats` (a list): its entry
 * replaced, or added; dropped when both are off and so is the default
 * (`savedDefault`, what a chat not listed has once saved), else kept.
 */
function setSecretaryChat(
  doc: Document,
  keys: readonly string[],
  setting: { key: string; route: boolean; reply: boolean },
  savedDefault: SecretarySwitches,
): void {
  const chat = parseSecretaryChatKey(setting.key);
  if (chat === undefined) {
    throw new ConfigEditError(`secretary.chats: ${setting.key} isn't a user id or an @username`);
  }
  ensureParents(doc, keys);
  let list = doc.getIn(keys, true);
  if (list === undefined || (isScalar(list) && list.value === null)) {
    list = new YAMLSeq();
    doc.setIn(keys, list);
  }
  if (!isSeq(list)) {
    throw new ConfigEditError(`${keys.join(".")} isn't a list; fix it first`);
  }
  const matches = (value: unknown): boolean => {
    if ("id" in chat) {
      return value === chat.id;
    }
    return typeof value === "string" && value.toLowerCase() === `@${chat.username}`;
  };
  const index = list.items.findIndex((item) => {
    if (isScalar(item)) {
      return matches(item.value);
    }
    if (isMap(item)) {
      const named = item.get("chat", true);
      return isScalar(named) && matches(named.value);
    }
    return false;
  });
  const named = "id" in chat ? chat.id : `@${chat.username}`;
  if (!setting.route && !setting.reply && !savedDefault.route && !savedDefault.reply) {
    if (index >= 0) {
      list.items.splice(index, 1);
    }
    return;
  }
  const node = doc.createNode({ chat: named, route: setting.route, reply: setting.reply });
  node.flow = true;
  if (index >= 0) {
    list.items[index] = node;
  } else {
    list.items.push(node);
  }
}

/**
 * Writes a chat's exclusion into `secretary.exclude.chats` (a list of ids and `@usernames`): added
 * when excluded and not there, every entry naming it (by the key's id or username) taken out when
 * let in.
 */
function setSecretaryExclude(
  doc: Document,
  keys: readonly string[],
  setting: { key: string; excluded: boolean },
): void {
  const chat = parseSecretaryChatKey(setting.key);
  if (chat === undefined) {
    throw new ConfigEditError(
      `secretary.exclude.chats: ${setting.key} isn't a user id or an @username`,
    );
  }
  ensureParents(doc, keys);
  let list = doc.getIn(keys, true);
  if (list === undefined || (isScalar(list) && list.value === null)) {
    list = new YAMLSeq();
    doc.setIn(keys, list);
  }
  if (!isSeq(list)) {
    throw new ConfigEditError(`${keys.join(".")} isn't a list; fix it first`);
  }
  const matches = (item: unknown): boolean => {
    if (!isScalar(item)) {
      return false;
    }
    if ("id" in chat) {
      return item.value === chat.id;
    }
    return typeof item.value === "string" && item.value.toLowerCase() === `@${chat.username}`;
  };
  if (setting.excluded) {
    if (!list.items.some(matches)) {
      list.items.push(doc.createNode("id" in chat ? chat.id : `@${chat.username}`));
    }
    return;
  }
  list.items = list.items.filter((item) => !matches(item));
}

/** Sets a scalar, in place when there is one (its comment stays). */
function setScalar(doc: Document, keys: readonly string[], value: unknown): void {
  const node = doc.getIn(keys, true);
  if (isScalar(node)) {
    node.value = value;
  } else {
    ensureParents(doc, keys.slice(0, -1));
    doc.setIn(keys, value);
  }
}

/** The map at `keys`, made when absent or empty (`~`); throws when something else is there. */
function mapAt(doc: Document, keys: readonly string[]): YAMLMap {
  ensureParents(doc, keys);
  const node = doc.getIn(keys, true);
  if (isMap(node)) {
    if (node.flow === true && node.items.length === 0) {
      // `all: {}`: written as a block, like the rest of the file.
      node.flow = false;
    }
    return node;
  }
  if (node === undefined || (isScalar(node) && node.value === null)) {
    const map = new YAMLMap();
    doc.setIn(keys, map);
    return map;
  }
  throw new ConfigEditError(`${keys.join(".")} isn't a map; fix it first`);
}

/** Makes the maps along `keys` (all but the last) where they are absent or `~`. */
function ensureParents(doc: Document, keys: readonly string[]): void {
  for (let length = 1; length < keys.length; length++) {
    const at = keys.slice(0, length);
    const node = doc.getIn(at, true);
    if (node === undefined || (isScalar(node) && node.value === null)) {
      doc.setIn(at, new YAMLMap());
    } else if (!isMap(node)) {
      throw new ConfigEditError(`${at.join(".")} isn't a map; fix it first`);
    }
  }
}

function readFileSyncUtf8(file: string): string {
  return readFileSync(file, "utf8");
}
