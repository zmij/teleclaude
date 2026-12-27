import { type BudgetFact, budgetSummary, budgetText, parseBudgetFact } from "./budget.js";

/**
 * A session's facts (docs/design/session-metadata.md, step 1): what it is and
 * where it runs, reported on attach, never typed by anyone. Metadata, never
 * authentication: a session could misreport them, which only routes work to
 * it that it then can't do.
 *
 * - `os`, `arch`, `osVersion`: from the session's host (ctl runs there).
 * - `harness`: the agent harness and its version, e.g. `claude-code 2.1.341`, `codex 0.179.0`.
 * - `mode`: `interactive`, `headless` (the teleclaude runner) or
 *   `remote-control`.
 * - `service`: the service manager running it (`systemd`, `launchd`), if any.
 * - `model`: the session's model, as its plugin (the runner, for Codex) reports it for attribution.
 * - `capabilities`: what the running instance has at hand (`codex`, `xcode`),
 *   declared in its config (the plugin's `capabilities` option, the runner
 *   config's `capabilities:`), never probed.
 * - `via`: how it reaches the switchboard (`local`, `shared-socket`, `ssh`): the
 *   switchboard's own knowledge, never the session's claim.
 * - `reportedAt`: when the switchboard took the report (the attach), ms since epoch.
 *
 * Plus the periodic facts ({@link PeriodicFacts}), each with when it was measured.
 */
export interface SessionFacts extends PeriodicFacts {
  os?: string;
  arch?: string;
  osVersion?: string;
  harness?: string;
  mode?: SessionMode;
  service?: string;
  model?: string;
  capabilities?: string[];
  via?: SessionVia;
  reportedAt?: number;
}

/**
 * The periodic facts: measured by the session's bridge on its host when it
 * registers, when the session attaches and every few minutes after (`facts:`
 * in the bot config; docs/configuration.md). Only the latest of each is kept,
 * with when it was measured (`at`, ms since epoch).
 *
 * - `load`: the 5-minute load average and the number of CPUs sharing it.
 * - `disk`: free and total bytes on the filesystem holding the session's directory.
 * - `dirSize`: bytes the session's directory takes on disk; `complete: false`
 *   when the count stopped short (out of time, or entries it could not read),
 *   so `bytes` is a lower bound.
 * - `budget`: the account's subscription windows ({@link BudgetFact}), from the
 *   session's usage reports and the bridge's own poll (`budget-every`).
 */
export interface PeriodicFacts {
  load?: LoadFact;
  disk?: DiskFact;
  dirSize?: DirSizeFact;
  budget?: BudgetFact;
}

export interface LoadFact {
  avg5: number;
  cpus: number;
  at: number;
}

export interface DiskFact {
  free: number;
  total: number;
  at: number;
}

export interface DirSizeFact {
  bytes: number;
  complete: boolean;
  at: number;
}

export type SessionMode = "interactive" | "headless" | "remote-control";
export const SESSION_MODES: readonly SessionMode[] = ["interactive", "headless", "remote-control"];

export type SessionVia = "local" | "shared-socket" | "ssh";

/** The facts a session reports itself (`via` is the switchboard's). */
export type ReportedFacts = Pick<
  SessionFacts,
  "os" | "arch" | "osVersion" | "harness" | "mode" | "service" | "model" | "capabilities"
>;

/** Each fact is a short string. */
export const MAX_FACT = 64;

/** At most this many capabilities. */
export const MAX_CAPABILITIES = 32;

/** A capability's name: lower-case letters, digits, `.`, `_` and `-`, up to 32. */
export const CAPABILITY_NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/**
 * Capabilities as declared (`codex, xcode`, or a list): trimmed, lower-cased,
 * without repeats, in the order given. Throws with what is wrong.
 */
export function parseCapabilities(value: unknown, where = "capabilities"): string[] {
  let items: unknown[];
  if (typeof value === "string") {
    items = value.split(",");
  } else if (Array.isArray(value)) {
    items = value;
  } else {
    throw new Error(`${where} must be a list of names, or names separated by commas`);
  }
  const names: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") {
      throw new Error(`${where} must be a list of names`);
    }
    const name = item.trim().toLowerCase();
    if (name === "") {
      continue;
    }
    if (!CAPABILITY_NAME.test(name)) {
      throw new Error(
        `${where}: "${item.trim()}" is not a capability (lower-case letters, digits, ., _ and -, up to 32)`,
      );
    }
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  if (names.length > MAX_CAPABILITIES) {
    throw new Error(`${where}: at most ${MAX_CAPABILITIES} capabilities`);
  }
  return names;
}

/** The reported facts' keys, in the order they are shown. */
const REPORTED_KEYS = ["os", "arch", "osVersion", "harness", "mode", "service", "model"] as const;

/**
 * Validates the facts an attach claims (the identity claim's `facts`): known
 * keys only, each a 1-64 character string; unknown keys are dropped, so a
 * newer plugin's facts don't break an older switchboard. Throws with what is wrong.
 */
export function parseReportedFacts(value: unknown, where = "facts"): ReportedFacts {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be an object`);
  }
  const record = value as Record<string, unknown>;
  const facts: ReportedFacts = {};
  if (record.capabilities !== undefined) {
    const capabilities = parseCapabilities(record.capabilities, `${where}.capabilities`);
    if (capabilities.length > 0) {
      facts.capabilities = capabilities;
    }
  }
  for (const key of REPORTED_KEYS) {
    const text = record[key];
    if (text === undefined) {
      continue;
    }
    if (typeof text !== "string" || text.trim() === "" || text.length > MAX_FACT) {
      throw new Error(`${where}.${key} must be 1-${MAX_FACT} characters`);
    }
    if (key === "mode") {
      if (!(SESSION_MODES as readonly string[]).includes(text)) {
        throw new Error(`${where}.mode must be one of ${SESSION_MODES.join(", ")}`);
      }
      facts.mode = text as SessionMode;
    } else {
      facts[key] = text.trim();
    }
  }
  return facts;
}

/**
 * Validates periodic facts (the `session-facts` request): each known fact
 * whole or not at all; unknown keys are dropped. Throws with what is wrong.
 */
export function parsePeriodicFacts(value: unknown, where = "facts"): PeriodicFacts {
  const record = objectOf(value, where);
  const facts: PeriodicFacts = {};
  if (record.load !== undefined) {
    const load = objectOf(record.load, `${where}.load`);
    facts.load = {
      avg5: number(load.avg5, `${where}.load.avg5`),
      cpus: count(load.cpus, `${where}.load.cpus`, 1),
      at: count(load.at, `${where}.load.at`),
    };
  }
  if (record.disk !== undefined) {
    const disk = objectOf(record.disk, `${where}.disk`);
    facts.disk = {
      free: count(disk.free, `${where}.disk.free`),
      total: count(disk.total, `${where}.disk.total`),
      at: count(disk.at, `${where}.disk.at`),
    };
  }
  if (record.dirSize !== undefined) {
    const size = objectOf(record.dirSize, `${where}.dirSize`);
    if (typeof size.complete !== "boolean") {
      throw new Error(`${where}.dirSize.complete must be true or false`);
    }
    facts.dirSize = {
      bytes: count(size.bytes, `${where}.dirSize.bytes`),
      complete: size.complete,
      at: count(size.at, `${where}.dirSize.at`),
    };
  }
  if (record.budget !== undefined) {
    facts.budget = parseBudgetFact(record.budget, `${where}.budget`);
  }
  return facts;
}

/**
 * Facts as the store keeps them (JSON): what still parses. A value an older or
 * newer version wrote that doesn't is left out, never an error.
 */
export function parseStoredFacts(text: string): SessionFacts {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const facts: SessionFacts = {};
  for (const key of [...REPORTED_KEYS, "capabilities"] as const) {
    try {
      Object.assign(facts, parseReportedFacts({ [key]: record[key] }));
    } catch {
      // A fact that no longer parses: the rest still count.
    }
  }
  for (const key of ["load", "disk", "dirSize", "budget"] as const) {
    try {
      Object.assign(facts, parsePeriodicFacts({ [key]: record[key] }));
    } catch {
      // Likewise.
    }
  }
  if (record.via === "local" || record.via === "shared-socket" || record.via === "ssh") {
    facts.via = record.via;
  }
  if (typeof record.reportedAt === "number" && Number.isSafeInteger(record.reportedAt)) {
    facts.reportedAt = record.reportedAt;
  }
  return facts;
}

function objectOf(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function number(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${where} must be a number, 0 or more`);
  }
  return value;
}

function count(value: unknown, where: string, min = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) {
    throw new Error(`${where} must be a whole number, ${min} or more`);
  }
  return value;
}

/** What {@link collectFacts} reads of the host. */
export interface FactSources {
  platform: string;
  arch: string;
  release: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The plugin's `capabilities` option, as given (`codex, xcode`). */
  capabilities?: string;
}

/**
 * The facts a session can know about itself cheaply, without probes: the host
 * from Node, the rest from the environment the harness and the runner give
 * its processes. Anything not known is left out.
 */
export function collectFacts(sources: FactSources): ReportedFacts {
  const { env } = sources;
  const facts: ReportedFacts = {};
  const put = (
    key: Exclude<keyof ReportedFacts, "mode" | "capabilities">,
    value: string | undefined,
  ): void => {
    const text = value?.trim();
    if (text !== undefined && text !== "") {
      facts[key] = text.slice(0, MAX_FACT);
    }
  };
  put("os", sources.platform);
  put("arch", sources.arch);
  put("osVersion", sources.release);
  put("harness", harnessOf(env));
  const mode = modeOf(env);
  if (mode !== undefined) {
    facts.mode = mode;
  }
  put("service", serviceOf(env));
  const capabilities = capabilitiesOf(env, sources.capabilities);
  if (capabilities.length > 0) {
    facts.capabilities = capabilities;
  }
  return facts;
}

/**
 * The instance's capabilities: the runner's (its config's `capabilities:`,
 * given to its session as `TELECLAUDE_CAPABILITIES`) and the plugin's option,
 * together. A malformed name is left out rather than failing the attach.
 */
function capabilitiesOf(env: FactSources["env"], given: string | undefined): string[] {
  const names: string[] = [];
  for (const part of [env.TELECLAUDE_CAPABILITIES ?? "", given ?? ""].join(",").split(",")) {
    try {
      for (const name of parseCapabilities(part)) {
        if (!names.includes(name) && names.length < MAX_CAPABILITIES) {
          names.push(name);
        }
      }
    } catch {
      // Not a capability's name: skipped.
    }
  }
  return names;
}

/**
 * The harness and its version: Claude Code gives its child processes
 * `AI_AGENT=claude-code_<major>-<minor>-<patch>_agent` and
 * `CLAUDE_CODE_EXECPATH=…/versions/<version>`; `CLAUDECODE=1` alone says
 * which harness, not its version. A harness the runner attaches itself (Codex) is named by
 * the runner in its ctl's `TELECLAUDE_HARNESS` (`codex 0.179.0`).
 */
function harnessOf(env: FactSources["env"]): string | undefined {
  const named = env.TELECLAUDE_HARNESS?.trim();
  if (named !== undefined && named !== "") {
    return named;
  }
  const agent = /^claude-code_(\d+)-(\d+)-(\d+)/.exec(env.AI_AGENT ?? "");
  if (agent !== null) {
    return `claude-code ${agent[1]}.${agent[2]}.${agent[3]}`;
  }
  const exec = /(?:^|[/\\])(\d+\.\d+\.\d+[\w.-]*)$/.exec(env.CLAUDE_CODE_EXECPATH ?? "");
  if (exec !== null) {
    return `claude-code ${exec[1]}`;
  }
  return env.CLAUDECODE === "1" ? "claude-code" : undefined;
}

/**
 * How the session runs: the teleclaude runner marks its sessions
 * (`TELECLAUDE_RUNNER=1`, or `sandbox` for a sandbox profile's); a remote-control session's processes run in
 * Claude Code's bridge environment (`CLAUDE_CODE_ENVIRONMENT_KIND=bridge`);
 * any other Claude Code session is interactive.
 */
function modeOf(env: FactSources["env"]): SessionMode | undefined {
  if (env.TELECLAUDE_RUNNER === "1" || env.TELECLAUDE_RUNNER === "sandbox") {
    return "headless";
  }
  if (env.CLAUDE_CODE_ENVIRONMENT_KIND === "bridge") {
    return "remote-control";
  }
  return env.CLAUDECODE === "1" ? "interactive" : undefined;
}

/**
 * The service manager: `teleclaude service` writes `TELECLAUDE_SERVICE` into
 * the unit or agent; a hand-written systemd unit still shows by the
 * `INVOCATION_ID` systemd gives every service; launchd names its jobs in
 * `XPC_SERVICE_NAME` (an app started from a GUI has `0` or `application.…`).
 */
function serviceOf(env: FactSources["env"]): string | undefined {
  const given = env.TELECLAUDE_SERVICE?.trim();
  if (given !== undefined && given !== "") {
    return given;
  }
  if ((env.INVOCATION_ID ?? "") !== "") {
    return "systemd";
  }
  const xpc = env.XPC_SERVICE_NAME ?? "";
  if (xpc !== "" && xpc !== "0" && !xpc.startsWith("application.")) {
    return "launchd";
  }
  return undefined;
}

/**
 * The facts as `key: value` lines, in a fixed order (the design's names), the
 * periodic ones with how long ago they were measured. `timeZone` is for tests.
 */
export function factLines(facts: SessionFacts, now: number, timeZone?: string): string[] {
  const lines: string[] = [];
  const os = [facts.os, facts.osVersion].filter((part) => part !== undefined).join(" ");
  if (os !== "") {
    lines.push(`os: ${os}${facts.arch !== undefined ? ` (${facts.arch})` : ""}`);
  } else if (facts.arch !== undefined) {
    lines.push(`arch: ${facts.arch}`);
  }
  if (facts.harness !== undefined) {
    lines.push(`harness: ${facts.harness}`);
  }
  if (facts.mode !== undefined) {
    lines.push(`mode: ${facts.mode}`);
  }
  if (facts.service !== undefined) {
    lines.push(`service: ${facts.service}`);
  }
  if (facts.model !== undefined) {
    lines.push(`model: ${facts.model}`);
  }
  if (facts.capabilities !== undefined && facts.capabilities.length > 0) {
    lines.push(`capabilities: ${facts.capabilities.join(", ")}`);
  }
  if (facts.via !== undefined) {
    lines.push(`via: ${facts.via}`);
  }
  if (facts.load !== undefined) {
    lines.push(`load: ${loadText(facts.load)}, ${ago(facts.load.at, now)}`);
  }
  if (facts.disk !== undefined) {
    lines.push(
      `disk: ${bytesText(facts.disk.free)} free of ${bytesText(facts.disk.total)}, ${ago(facts.disk.at, now)}`,
    );
  }
  if (facts.dirSize !== undefined) {
    lines.push(`directory: ${dirSizeText(facts.dirSize)}, ${ago(facts.dirSize.at, now)}`);
  }
  if (facts.budget !== undefined) {
    const source = facts.budget.source === "claude" ? "" : ` (${facts.budget.source})`;
    lines.push(
      `budget${source}: ${budgetText(facts.budget, now, timeZone)}, ${ago(facts.budget.at, now)}`,
    );
  }
  if (facts.reportedAt !== undefined) {
    lines.push(`reported: ${ago(facts.reportedAt, now)}`);
  }
  return lines;
}

/**
 * The facts on one line, for lists:
 * `linux 6.8.0 x64 · claude-code 2.1.341 · headless · systemd · load 19% · 120.3 GiB free · week 41%`
 * (the budget's fullest window, or `out of usage until 14:00`).
 */
export function factsSummary(facts: SessionFacts, now = Date.now(), timeZone?: string): string {
  return [
    [facts.os, facts.osVersion, facts.arch].filter((part) => part !== undefined).join(" "),
    facts.harness,
    facts.mode,
    facts.service,
    facts.model,
    facts.capabilities !== undefined && facts.capabilities.length > 0
      ? facts.capabilities.join(", ")
      : undefined,
    facts.load !== undefined ? `load ${loadShare(facts.load)}` : undefined,
    facts.disk !== undefined ? `${bytesText(facts.disk.free)} free` : undefined,
    facts.budget !== undefined ? budgetSummary(facts.budget, now, timeZone) : undefined,
  ]
    .filter((part): part is string => part !== undefined && part !== "")
    .join(" · ");
}

/** `1.52 over 5 min on 8 CPUs (19%)`. */
function loadText(load: LoadFact): string {
  const cpus = `${load.cpus} CPU${load.cpus === 1 ? "" : "s"}`;
  return `${load.avg5.toFixed(2)} over 5 min on ${cpus} (${loadShare(load)})`;
}

/** The load as a share of the CPUs: `19%` (over 100% when work queues). */
function loadShare(load: LoadFact): string {
  return `${Math.round((load.avg5 / Math.max(load.cpus, 1)) * 100)}%`;
}

function dirSizeText(size: DirSizeFact): string {
  return size.complete
    ? bytesText(size.bytes)
    : `at least ${bytesText(size.bytes)} (the count stopped short)`;
}

/** Bytes in binary units: `512 B`, `3.4 GiB`. */
export function bytesText(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

/** How long ago: `just now`, `4 min ago`, `3 h ago`, `2 d ago`. */
export function ago(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) {
    return "just now";
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours} h ago`;
  }
  return `${Math.floor(hours / 24)} d ago`;
}
