/**
 * `teleclaude migrate`: brings what earlier releases left behind up to the
 * rename of the sidecar to the switchboard and the wrapper to the runner
 * (docs/troubleshooting.md#after-the-rename-to-switchboard-and-runner).
 *
 * TO BE REMOVED about 50 releases after the rename, together with
 * src/shared/legacy-names.ts and the refusal of the old keys in
 * src/shared/config.ts (`RENAMED_KEYS`): by then every config has been
 * migrated. It is self-contained: args.ts parses nothing of it and main.ts
 * only calls {@link migrate}, so removing it is deleting this file, its test
 * and those two lines (and the usage text).
 *
 * What it does, each step reported, `--dry-run` writing and stopping nothing:
 *
 * - renames the old keys in the central config (`sidecar:` at the top and in
 *   a bot's section, a bot's `wrapper:`), in `managed-bots.yaml`, in every
 *   bot's settings file (`settings:`) and in the runner configs it is given
 *   or finds through the central config's `projects` (`.teleclaude.yaml`;
 *   no key of a runner config was renamed, so they are only checked). Only
 *   the keys' own text changes, so comments and layout stay; a backup
 *   (`<file>.bak-<time>`) is written first (src/shared/config-edit.ts). A
 *   file that has both the old and the new key is left alone, with an error;
 * - renames the runner's state files (`wrapper-<key>.json` in
 *   `~/.local/state/teleclaude`) to `runner-<key>.json`;
 * - unless `--no-stop`: stops a sidecar still running for a configured bot,
 *   and any `teleclaude-sidecar-*.scope` left, then removes a bot's lock
 *   whose process is gone and a socket nothing serves.
 *
 * Running it again changes nothing: it is safe on every release.
 */

import { readFileSync } from "node:fs";
import { lstat, readdir, readFile, rename, rm } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { isMap, isScalar, parseDocument, type YAMLMap } from "yaml";
import {
  type BotEnvironment,
  botFileKey,
  botSettingsFile,
  canonicalBotName,
  defaultConfigPath,
  managedBotsPath,
  parseConfig,
} from "../shared/config.js";
import { ConfigEditError, writeConfigEdit } from "../shared/config-edit.js";
import {
  findLegacySidecar,
  type LegacyHost,
  realLegacyHost,
  stopLegacySidecar,
} from "../shared/legacy-names.js";
import { botPaths, runtimeDir } from "../shared/paths.js";
import { lockPid } from "../shared/restart.js";

export const MIGRATE_USAGE = `Usage:
  teleclaude migrate [--dry-run] [--no-stop] [--config <runner config>]... [<runner config or folder>]...

Brings configs and processes left by releases before the rename of the sidecar to the
switchboard and the wrapper to the runner up to date, and says what it changed:
  - renames sidecar: to switchboard: (at the top and in a bot's section) and a bot's
    wrapper: to runner:, in the central config, managed-bots.yaml and every bot's settings
    file; comments and layout stay, and a backup (<file>.bak-<time>) is written first;
  - checks the runner configs named (a file, or a folder with .teleclaude.yaml) and those
    of the central config's projects;
  - renames the runner's state files (wrapper-*.json to runner-*.json);
  - stops a sidecar still running for a configured bot and any teleclaude-sidecar-*.scope
    left, and removes a stale lock or socket.

Options:
  --dry-run          show what would change; write and stop nothing
  --no-stop          leave running processes alone (the configs and state files only)
  --config <path>    a runner config to check (repeatable), as teleclaude run --config takes it

Running it again changes nothing.`;

export interface MigrateArgs {
  dryRun: boolean;
  stop: boolean;
  /** Runner configs, or folders whose `.teleclaude.yaml` is one. */
  runnerConfigs: string[];
}

export type MigrateParsed =
  | { kind: "migrate"; migrate: MigrateArgs }
  | { kind: "help"; usage: string }
  | { kind: "error"; message: string; usage: string };

export function parseMigrateArgs(argv: readonly string[]): MigrateParsed {
  const args: MigrateArgs = { dryRun: false, stop: true, runnerConfigs: [] };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === "--help" || arg === "-h") {
      return { kind: "help", usage: MIGRATE_USAGE };
    }
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--no-stop") {
      args.stop = false;
    } else if (arg === "--config" || arg.startsWith("--config=")) {
      const value = arg === "--config" ? argv[++index] : arg.slice("--config=".length);
      if (value === undefined || value === "") {
        return { kind: "error", message: "--config takes a path", usage: MIGRATE_USAGE };
      }
      args.runnerConfigs.push(value);
    } else if (arg.startsWith("-")) {
      return { kind: "error", message: `unknown option ${arg}`, usage: MIGRATE_USAGE };
    } else {
      args.runnerConfigs.push(arg);
    }
  }
  return { kind: "migrate", migrate: args };
}

/** A key to rename: in the map at `at` (`*` for each key of a map), `from` becomes `to`. */
interface KeyRename {
  at: readonly string[];
  from: string;
  to: string;
}

const BOT_SECTIONS = ["telegram", "telegram-test"] as const;

const BOT_KEYS: readonly KeyRename[] = BOT_SECTIONS.flatMap((section) => [
  { at: [section, "*"], from: "sidecar", to: "switchboard" },
  { at: [section, "*"], from: "wrapper", to: "runner" },
]);

/** The central config: the top-level `sidecar:`, and each bot's keys. */
export const CENTRAL_KEYS: readonly KeyRename[] = [
  { at: [], from: "sidecar", to: "switchboard" },
  ...BOT_KEYS,
];

/** `managed-bots.yaml`: each bot's keys. */
export const MANAGED_KEYS: readonly KeyRename[] = BOT_KEYS;

/** A bot's settings file: its keys, at the top. */
export const SETTINGS_KEYS: readonly KeyRename[] = [
  { at: [], from: "sidecar", to: "switchboard" },
  { at: [], from: "wrapper", to: "runner" },
];

/** A runner config: no key of it was renamed; checked so every config file is covered. */
export const RUNNER_CONFIG_KEYS: readonly KeyRename[] = [];

export interface KeyChange {
  /** The key's path after the change, e.g. `telegram.my_bot.runner`. */
  path: string;
  from: string;
  line: number;
}

/**
 * Renames the keys in a YAML text, changing only the keys' own characters.
 * Throws a ConfigEditError on YAML errors, or when a map has both the old and
 * the new key.
 */
export function renameKeys(
  text: string,
  renames: readonly KeyRename[],
  file: string,
): { text: string; changes: KeyChange[] } {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new ConfigEditError(`${file} has YAML errors; fix them first`);
  }
  const edits: { start: number; end: number; to: string; change: KeyChange }[] = [];
  for (const rename of renames) {
    for (const { map, at } of mapsAt(doc.contents, rename.at, [])) {
      for (const pair of map.items) {
        const key = pair.key;
        if (!isScalar(key) || key.value !== rename.from || !key.range) {
          continue;
        }
        const where = [...at, rename.to].join(".");
        if (map.items.some((other) => isScalar(other.key) && other.key.value === rename.to)) {
          throw new ConfigEditError(
            `${file}: both ${[...at, rename.from].join(".")} and ${where} are set; merge them by hand`,
          );
        }
        const [start, end] = key.range;
        edits.push({
          start,
          end,
          to: rename.to,
          change: { path: where, from: rename.from, line: lineOf(text, start) },
        });
      }
    }
  }
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.to + out.slice(edit.end);
  }
  return { text: out, changes: edits.map((edit) => edit.change).reverse() };
}

function mapsAt(
  node: unknown,
  at: readonly string[],
  where: string[],
): { map: YAMLMap<unknown, unknown>; at: string[] }[] {
  if (!isMap(node)) {
    return [];
  }
  if (at.length === 0) {
    return [{ map: node, at: where }];
  }
  const [head, ...rest] = at as [string, ...string[]];
  return node.items.flatMap((pair) => {
    if (!isScalar(pair.key) || typeof pair.key.value !== "string") {
      return [];
    }
    if (head !== "*" && pair.key.value !== head) {
      return [];
    }
    return mapsAt(pair.value, rest, [...where, pair.key.value]);
  });
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

export interface MigrateDeps {
  env: NodeJS.ProcessEnv;
  home: string;
  out: (line: string) => void;
  err: (line: string) => void;
  now?: () => number;
  /** The machine, for stopping old sidecars and scopes (a fake in tests). */
  host?: LegacyHost;
  /** The runtime folder of sockets and locks (default: the user's). */
  runtimeDir?: string;
  /** Whether something serves a socket (a fake in tests). */
  serving?: (socket: string) => Promise<boolean>;
}

/** One config file to migrate, and the renames that apply to it. */
interface Target {
  file: string;
  label: string;
  renames: readonly KeyRename[];
}

/** Runs `teleclaude migrate`. Resolves the exit code: 1 when something could not be done. */
export async function migrate(args: MigrateArgs, deps: MigrateDeps): Promise<number> {
  const { out, err } = deps;
  const dry = args.dryRun;
  let failed = false;
  const fail = (line: string) => {
    failed = true;
    err(`teleclaude migrate: ${line}`);
  };
  if (dry) {
    out("Dry run: nothing is written or stopped.");
  }

  const central = defaultConfigPath(deps.env);
  const managed = managedBotsPath(central);
  const centralText = await readFile(central, "utf8").catch(() => undefined);
  const managedText = await readFile(managed, "utf8").catch(() => undefined);
  if (centralText === undefined) {
    out(`${central}: no central config`);
  }

  // The files to look at, from the central config and managed-bots.yaml as they are.
  const targets: Target[] = [];
  const bots: { environment: BotEnvironment; name: string; remote: boolean }[] = [];
  const projects: string[] = [];
  if (centralText !== undefined) {
    targets.push({ file: central, label: "central config", renames: CENTRAL_KEYS });
  }
  if (managedText !== undefined) {
    targets.push({ file: managed, label: "managed bots", renames: MANAGED_KEYS });
  }
  for (const [text, source] of [
    [centralText, central],
    [managedText, managed],
  ] as const) {
    const root = plainYaml(text);
    if (root === undefined) {
      continue;
    }
    for (const section of BOT_SECTIONS) {
      const entries = root[section];
      if (entries === null || typeof entries !== "object" || Array.isArray(entries)) {
        continue;
      }
      for (const [name, entry] of Object.entries(entries as Record<string, unknown>)) {
        const environment: BotEnvironment = section === "telegram-test" ? "test" : "production";
        bots.push({
          environment,
          name,
          remote: typeof entry === "object" && entry !== null && "remote" in entry,
        });
        let settings: string | undefined;
        try {
          settings = botSettingsFile(entry, `${section}.${name}`, source);
        } catch (error) {
          fail(`${source}: ${section}.${name}.settings: ${(error as Error).message}`);
        }
        if (settings !== undefined && !targets.some((t) => t.file === settings)) {
          targets.push({
            file: settings,
            label: `settings of ${canonicalBotName(environment, name)}`,
            renames: SETTINGS_KEYS,
          });
        }
      }
    }
    const listed = root.projects;
    if (source === central && listed !== null && typeof listed === "object") {
      for (const dir of Object.keys(listed as Record<string, unknown>)) {
        projects.push(expandHome(dir, deps.home));
      }
    }
  }

  // Runner configs: as given, then the projects' (only when they have one).
  for (const given of args.runnerConfigs) {
    const resolved = path.resolve(expandHome(given, deps.home));
    const info = await lstat(resolved).catch(() => undefined);
    const file = info?.isDirectory() === true ? path.join(resolved, ".teleclaude.yaml") : resolved;
    if ((await lstat(file).catch(() => undefined)) === undefined) {
      fail(`${file}: no such runner config`);
      continue;
    }
    addRunnerConfig(targets, file);
  }
  for (const dir of projects) {
    const file = path.join(dir, ".teleclaude.yaml");
    if ((await lstat(file).catch(() => undefined))?.isFile() === true) {
      addRunnerConfig(targets, file);
    }
  }

  // The keys.
  const migrated = new Map<string, string>();
  for (const target of targets) {
    let text: string;
    try {
      text = await readFile(target.file, "utf8");
    } catch (error) {
      fail(
        `${target.file} (${target.label}): ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
      );
      continue;
    }
    let result: { text: string; changes: KeyChange[] };
    try {
      result = renameKeys(text, target.renames, target.file);
    } catch (error) {
      fail((error as Error).message);
      continue;
    }
    if (result.changes.length === 0) {
      out(`${target.file} (${target.label}): nothing to change`);
      continue;
    }
    migrated.set(target.file, result.text);
    const changes = result.changes.map((c) => `${c.from} → ${c.path} (line ${c.line})`).join("; ");
    if (dry) {
      out(`${target.file} (${target.label}): would rename ${changes}`);
      continue;
    }
    try {
      const backup = await writeConfigEdit({
        file: target.file,
        original: text,
        mode: (await lstat(target.file)).mode,
        text: result.text,
        check: (written) => {
          if (renameKeys(written, target.renames, target.file).changes.length > 0) {
            throw new ConfigEditError("the old keys are still there");
          }
        },
        ...(deps.now !== undefined && { now: deps.now }),
      });
      out(`${target.file} (${target.label}): renamed ${changes}; backup ${backup}`);
    } catch (error) {
      fail(`${target.file}: ${(error as Error).message}`);
    }
  }

  // Whether the config loads now (as written, or as it would be).
  const newCentral = migrated.get(central) ?? centralText;
  if (newCentral !== undefined) {
    try {
      const newManaged = migrated.get(managed) ?? managedText;
      const config = parseConfig(
        newCentral,
        central,
        newManaged === undefined ? undefined : { text: newManaged, source: managed },
        { readFile: (file) => migrated.get(file) ?? readFileSync(file, "utf8") },
      );
      for (const [name, reason] of config.invalidBots ?? []) {
        out(`note: bot ${name} is still set aside: ${reason}`);
      }
    } catch (error) {
      out(
        `note: the config doesn't load ${dry ? "even then" : "yet"}: ${(error as Error).message}`,
      );
    }
  }

  // The runner's state files.
  const stateDir = path.join(deps.home, ".local", "state", "teleclaude");
  for (const name of (await readdir(stateDir).catch(() => [] as string[])).sort()) {
    const match = /^wrapper-(.+\.json)$/.exec(name);
    if (match === null) {
      continue;
    }
    const from = path.join(stateDir, name);
    const to = path.join(stateDir, `runner-${match[1]}`);
    if ((await lstat(to).catch(() => undefined)) !== undefined) {
      out(`${from}: left alone, ${path.basename(to)} is there already`);
      continue;
    }
    if (dry) {
      out(`${from}: would rename to ${path.basename(to)}`);
      continue;
    }
    try {
      await rename(from, to);
      out(`${from}: renamed to ${path.basename(to)}`);
    } catch (error) {
      fail(`${from}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
    }
  }

  // Old processes and runtime files.
  if (!args.stop) {
    out("Running processes left alone (--no-stop).");
    return failed ? 1 : 0;
  }
  const host = deps.host ?? realLegacyHost();
  const runtime = deps.runtimeDir ?? runtimeDir(deps.env);
  const serving = deps.serving ?? socketServes;
  for (const bot of bots) {
    if (bot.remote) {
      continue; // Another user's or host's: never stopped from here.
    }
    const name = canonicalBotName(bot.environment, bot.name);
    const paths = botPaths(botFileKey(bot.environment, bot.name), runtime);
    try {
      if (dry) {
        const found = await findLegacySidecar(paths.lock, host);
        if (found !== undefined) {
          out(`would stop the old sidecar of ${name} (pid ${found.pid})`);
        }
      } else {
        const stopped = await stopLegacySidecar(name, paths, host);
        if (stopped !== undefined) {
          out(stopped);
        }
      }
    } catch (error) {
      fail(`the old sidecar of ${name}: ${(error as Error).message}`);
    }
    await removeStale(name, paths, { dry, host, serving, out });
  }
  for (const unit of await host.legacyScopes()) {
    if (dry) {
      out(`would stop ${unit}`);
    } else if (await host.stopScope(unit)) {
      out(`stopped ${unit}`);
    } else {
      fail(`could not stop ${unit}; stop it with systemctl --user stop '${unit}'`);
    }
  }
  if (!failed) {
    out(dry ? "Dry run done." : "Done.");
  }
  return failed ? 1 : 0;
}

function addRunnerConfig(targets: Target[], file: string): void {
  if (!targets.some((target) => target.file === file)) {
    targets.push({ file, label: "runner config", renames: RUNNER_CONFIG_KEYS });
  }
}

/** A bot's lock whose process is gone, and its socket when nothing serves it. */
async function removeStale(
  name: string,
  paths: { socket: string; lock: string },
  ctx: {
    dry: boolean;
    host: LegacyHost;
    serving: (socket: string) => Promise<boolean>;
    out: (line: string) => void;
  },
): Promise<void> {
  const lockThere = (await lstat(paths.lock).catch(() => undefined)) !== undefined;
  const pid = lockThere ? await lockPid(paths.lock) : undefined;
  // A lock without a PID may be one being written: only a dead holder's goes.
  const staleLock = lockThere && pid !== undefined && !ctx.host.alive(pid);
  if (staleLock) {
    if (!ctx.dry) {
      await rm(paths.lock, { force: true });
    }
    ctx.out(
      `${ctx.dry ? "would remove" : "removed"} the stale lock of ${name} (pid ${pid} is gone)`,
    );
  }
  const socketThere = (await lstat(paths.socket).catch(() => undefined)) !== undefined;
  if (socketThere && (!lockThere || staleLock) && !(await ctx.serving(paths.socket))) {
    if (!ctx.dry) {
      await rm(paths.socket, { force: true });
    }
    ctx.out(`${ctx.dry ? "would remove" : "removed"} the stale socket of ${name}`);
  }
}

function socketServes(socket: string): Promise<boolean> {
  return new Promise((resolve) => {
    const connection = connect(socket);
    const done = (serving: boolean) => {
      clearTimeout(timer);
      connection.destroy();
      resolve(serving);
    };
    const timer = setTimeout(() => done(false), 500);
    connection.once("connect", () => done(true));
    connection.once("error", () => done(false));
  });
}

function plainYaml(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) {
    return undefined;
  }
  try {
    const value = parseDocument(text).toJS() as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function expandHome(file: string, home: string): string {
  return file === "~" || file.startsWith("~/") ? path.join(home, file.slice(1)) : file;
}

/** The deps of the real command. */
export function migrateDeps(): MigrateDeps {
  return {
    env: process.env,
    home: homedir(),
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  };
}
