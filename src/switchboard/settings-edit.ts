/**
 * Editing the bot's settings for an extension (docs/design/extensions.md#editing-settings):
 * a list of key edits under the bot's section, written carefully
 * (src/shared/config-edit.ts):
 *
 * - each key is written in the file that holds it: the bot's section of
 *   `config.yaml`, or its settings file (`settings:`) when that has the key's
 *   top-level name; a new top-level key goes to `config.yaml`;
 * - the files are edited as YAML documents, so their comments and layout stay;
 * - the new texts are checked together by the config's own parser (and the
 *   caller's check, an extension's parser) before anything is written: a
 *   refusal leaves every file alone;
 * - a backup of each file is written first, the new text goes in through a
 *   private temporary file and a rename, and the file is read and checked
 *   again; when one doesn't load, every file written is put back.
 *
 * Edits run one at a time. Nothing here logs or returns a file's contents.
 */

import { readFileSync } from "node:fs";
import { type Document, isMap, isScalar, YAMLMap } from "yaml";
import { type BotConfig, botSettingsFile, parseConfig } from "../shared/config.js";
import {
  ConfigEditError,
  documentText,
  readConfigDocument,
  replaceFile,
  writeConfigEdit,
} from "../shared/config-edit.js";

/** One change: keys under the bot's section, and the value (undefined removes the key). */
export interface BotSettingEdit {
  path: readonly string[];
  value?: unknown;
  /** Only where the key is absent. */
  ifAbsent?: boolean;
  /** A new key goes into the bot's settings file, when it has one (else config.yaml). */
  preferSettings?: boolean;
}

export interface SettingsEditorDeps {
  /** The private config file. */
  configFile: string;
  /** The bot's section in it: `telegram` (or `telegram-test`) and its name there. */
  section: readonly [string, string];
  /** The bot's canonical name (`test:<name>` for a test-server bot). */
  bot: string;
  now?: () => number;
  /** Reads a file back after writing it (tests make it fail). */
  readBack?: (file: string) => Promise<string>;
  log?: (line: string) => void;
}

export interface SettingsWritten {
  files: string[];
  backups: string[];
}

/** A file an edit writes. */
interface FileEdit {
  file: string;
  original: string;
  mode: number;
  doc: Document.Parsed;
  text: string;
}

export class SettingsEditor {
  readonly #deps: SettingsEditorDeps;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(deps: SettingsEditorDeps) {
    this.#deps = deps;
  }

  /**
   * Writes the edits; `check` gets the bot as the new texts load (throws to
   * refuse). Rejects with a ConfigEditError, every file as it was.
   */
  edit(
    edits: readonly BotSettingEdit[],
    check?: (bot: BotConfig) => void,
  ): Promise<SettingsWritten> {
    const run = this.#queue.then(() => this.#edit(edits, check));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #edit(
    edits: readonly BotSettingEdit[],
    check: ((bot: BotConfig) => void) | undefined,
  ): Promise<SettingsWritten> {
    const { configFile, section } = this.#deps;
    const config = await readConfigDocument(configFile);
    const entry = config.doc.getIn(section, true);
    if (!isMap(entry)) {
      throw new ConfigEditError(
        `${section.join(".")} isn't in ${configFile} (a bot from managed-bots.yaml has no section to edit)`,
      );
    }
    const settingsFile = botSettingsFile(entry.toJSON(), section.join("."), configFile);
    const settings =
      settingsFile === undefined
        ? undefined
        : { file: settingsFile, ...(await readConfigDocument(settingsFile)) };
    const files = new Map<string, FileEdit>();
    const target = (key: string, prefer: boolean): { edit: FileEdit; base: string[] } => {
      const settingsMap = settings !== undefined && isMap(settings.doc.contents);
      // A key goes where it is; a new one to config.yaml, or (preferSettings) the settings file.
      const inSettings =
        settingsMap && ((settings.doc.contents as YAMLMap).has(key) || (prefer && !entry.has(key)));
      const source =
        inSettings && settings !== undefined ? settings : { file: configFile, ...config };
      let edit = files.get(source.file);
      if (edit === undefined) {
        edit = { ...source, text: "" };
        files.set(source.file, edit);
      }
      return { edit, base: inSettings ? [] : [...section] };
    };
    for (const change of edits) {
      const [top] = change.path;
      if (top === undefined) {
        throw new ConfigEditError("an edit names no key");
      }
      const { edit, base } = target(top, change.preferSettings === true);
      apply(edit.doc, [...base, ...change.path], change);
    }
    const plan = [...files.values()];
    for (const edit of plan) {
      edit.text = documentText(edit.doc, edit.original);
    }
    const changed = plan
      .filter((edit) => edit.text !== edit.original)
      // config.yaml first, then the settings file.
      .sort((a, b) => Number(b.file === configFile) - Number(a.file === configFile));
    if (changed.length === 0) {
      return { files: [], backups: [] };
    }
    const texts = new Map(changed.map((edit) => [edit.file, edit.text]));
    // Checked together before anything is written.
    const verify = (written: ReadonlyMap<string, string>): void => {
      const bot = this.#load(written);
      check?.(bot);
    };
    try {
      verify(texts);
    } catch (error) {
      throw error instanceof ConfigEditError
        ? error
        : new ConfigEditError(`the config wouldn't load: ${(error as Error).message}`);
    }
    const written: FileEdit[] = [];
    const backups: string[] = [];
    try {
      for (const edit of changed) {
        backups.push(
          await writeConfigEdit({
            file: edit.file,
            original: edit.original,
            mode: edit.mode,
            text: edit.text,
            // Read back: the whole config loads, with this file as written.
            check: (text) => verify(new Map([...texts, [edit.file, text]])),
            ...(this.#deps.now !== undefined && { now: this.#deps.now }),
            ...(this.#deps.readBack !== undefined && { readBack: this.#deps.readBack }),
          }),
        );
        written.push(edit);
      }
    } catch (error) {
      for (const edit of written) {
        try {
          await replaceFile(edit.file, edit.original, edit.mode);
        } catch (restore) {
          this.#deps.log?.(`putting ${edit.file} back failed: ${(restore as Error).message}`);
        }
      }
      throw error instanceof ConfigEditError
        ? error
        : new ConfigEditError((error as Error).message);
    }
    this.#deps.log?.(`settings edited in ${changed.map((edit) => edit.file).join(", ")}`);
    return { files: changed.map((edit) => edit.file), backups };
  }

  /** The bot as the config would load it, with these texts in place of their files. */
  #load(texts: ReadonlyMap<string, string>): BotConfig {
    const { configFile, bot: name } = this.#deps;
    const read = (file: string): string => texts.get(file) ?? readFileSync(file, "utf8");
    let bots: ReturnType<typeof parseConfig>;
    try {
      bots = parseConfig(read(configFile), configFile, undefined, { readFile: read });
    } catch (error) {
      throw new ConfigEditError(`the config wouldn't load: ${(error as Error).message}`);
    }
    const invalid = bots.invalidBots?.get(name);
    if (invalid !== undefined) {
      throw new ConfigEditError(`the bot's section wouldn't load: ${invalid}`);
    }
    const bot = bots.bots.get(name);
    if (bot === undefined) {
      throw new ConfigEditError(`${name} isn't in the config`);
    }
    return bot;
  }
}

/** Applies one edit to a document: set (a scalar in place, keeping its comment), or remove. */
function apply(doc: Document, keys: readonly string[], change: BotSettingEdit): void {
  if (change.value === undefined) {
    if (doc.hasIn(keys)) {
      doc.deleteIn(keys);
    }
    return;
  }
  if (change.ifAbsent === true && doc.hasIn(keys)) {
    const node = doc.getIn(keys, true);
    if (!(isScalar(node) && node.value === null)) {
      return;
    }
  }
  ensureParents(doc, keys);
  const node = doc.getIn(keys, true);
  const scalar =
    change.value === null || ["string", "number", "boolean"].includes(typeof change.value);
  if (isScalar(node) && scalar) {
    node.value = change.value;
    return;
  }
  doc.setIn(keys, doc.createNode(change.value));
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

/** Whether a dotted key pattern (`roles.*.github-app`) covers a path. */
export function settingPatternCovers(pattern: string, keys: readonly string[]): boolean {
  const parts = pattern.split(".");
  return parts.length === keys.length && parts.every((part, i) => part === "*" || part === keys[i]);
}
