/**
 * Credential custody (docs/design/credential-custody.md): the files that hold an OS user's
 * plans, and the protocol between the custodian and its clients (the runner). Parsed and
 * checked here without side effects; the custodian (src/custodian/) reads the files, the
 * runner (src/runner/custody.ts) asks it.
 *
 * - `~/.config/teleclaude/custody.yaml` (or under `$XDG_CONFIG_HOME`): the plans, by name,
 *   with their provider, kind and when they were made. No secret is in it.
 * - `~/.config/teleclaude/custody/<plan>/`: a plan's secret, `setup-token` for a Claude plan,
 *   `access-token` for a Codex plan of that kind; for a Codex plan of kind `codex-home`, a Codex
 *   CLI sign-in (`auth.json`): the folder is the `CODEX_HOME` the runner's model calls run with
 *   (docs/design/model-tools.md#the-opt-in-on-the-plan), and the sign-in a Codex session's own
 *   `CODEX_HOME` links to (src/runner/codex-home.ts).
 *
 * A plan may also say which model tools its account may be spent on (`allow:`, by the grants'
 * capability names); none without it.
 */
import path from "node:path";
import { parse } from "yaml";
import { CAPABILITIES, type Capability, isCapability } from "./grants.js";
import { encode } from "./ndjson.js";
import type { LimitWindow } from "./protocol.js";
import { type TraceContext, traceContextFields } from "./telemetry/traces.js";

/** A plan's name: a folder's name under `custody/`, so no dots, slashes or spaces. */
export const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * The providers a plan may name. A `codex` plan is an {@link ACCESS_TOKEN}, for sessions in
 * Codex's harness, or a {@link CODEX_HOME_KIND}, a Codex CLI sign-in, for those sessions and for
 * model calls.
 */
export const PLAN_PROVIDERS = ["claude", "codex"] as const;
export type PlanProvider = (typeof PLAN_PROVIDERS)[number];

/** A Claude plan's kind: a one-year token from `claude setup-token`. */
export const SETUP_TOKEN = "setup-token";

/**
 * A Codex plan's kind: a Codex CLI sign-in in the plan's folder (`custody/<plan>/auth.json`,
 * made with `CODEX_HOME=<folder> codex login`). The runner gives `codex app-server` the folder as
 * its `CODEX_HOME` for model calls, and a Codex session (`harness.name: codex`) a `CODEX_HOME` of
 * its own whose `auth.json` and `auth.lock` link to the folder's (src/runner/codex-home.ts): the
 * CLI follows the links, so every process refreshes the one file, under the same locks.
 */
export const CODEX_HOME_KIND = "codex-home";

/** The sign-in file in a {@link CODEX_HOME_KIND} plan's folder. */
export const CODEX_AUTH_FILE = "auth.json";

/** A Codex plan's kind: a Codex access token, made in the ChatGPT workspace's settings. */
export const ACCESS_TOKEN = "access-token";

/** A kind of plan the custodian serves. */
export interface ServedKind {
  provider: PlanProvider;
  kind: string;
  /** The file in the plan's folder that holds the secret. */
  file: string;
  /**
   * What the custodian gives: the file's token (one line), or the plan's folder (a sign-in the
   * harness started there reads and refreshes itself).
   */
  gives: "token" | "folder";
}

/** The kinds of plan the custodian serves. A kind not here is read, but not served. */
export const SERVED_KINDS: readonly ServedKind[] = [
  { provider: "claude", kind: SETUP_TOKEN, file: SETUP_TOKEN, gives: "token" },
  { provider: "codex", kind: ACCESS_TOKEN, file: ACCESS_TOKEN, gives: "token" },
  { provider: "codex", kind: CODEX_HOME_KIND, file: CODEX_AUTH_FILE, gives: "folder" },
];

/** How the custodian serves a plan's kind; undefined when it doesn't. */
export function servedKind(plan: Pick<CustodyPlan, "provider" | "kind">): ServedKind | undefined {
  return SERVED_KINDS.find((each) => each.provider === plan.provider && each.kind === plan.kind);
}

/** One plan as `custody.yaml` lists it (its secret is in its own folder). */
export interface CustodyPlan {
  name: string;
  provider: PlanProvider;
  kind: string;
  /** When its credentials were made (`YYYY-MM-DD`), as written. */
  created?: string;
  /** The model tools its account may be spent on (`allow:`); empty: none. */
  allow: Capability[];
}

export interface Custody {
  plans: Map<string, CustodyPlan>;
  /** Keys it doesn't know, ignored (a file written for a newer teleclaude). */
  warnings: string[];
}

export class CustodyError extends Error {
  override name = "CustodyError";
}

export interface CustodyPaths {
  /** `custody.yaml`. */
  file: string;
  /** `custody/`: a folder per plan. */
  dir: string;
}

/** Where custody lives: next to the central config, `$XDG_CONFIG_HOME/teleclaude` or `~/.config/teleclaude`. */
export function custodyPaths(home: string, env: NodeJS.ProcessEnv = process.env): CustodyPaths {
  const base = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "teleclaude");
  return { file: path.join(base, "custody.yaml"), dir: path.join(base, "custody") };
}

/** A plan's folder. */
export function planDir(paths: CustodyPaths, plan: string): string {
  return path.join(paths.dir, plan);
}

/** The sign-in file of a {@link CODEX_HOME_KIND} plan. */
export function codexAuthFile(paths: CustodyPaths, plan: string): string {
  return path.join(planDir(paths, plan), CODEX_AUTH_FILE);
}

/** The file that holds a Claude plan's `setup-token`. */
export function setupTokenFile(paths: CustodyPaths, plan: string): string {
  return path.join(planDir(paths, plan), SETUP_TOKEN);
}

/** The file that holds a served plan's secret. */
export function secretFile(paths: CustodyPaths, plan: string, file: string): string {
  return path.join(planDir(paths, plan), file);
}

/** The custodian's runtime files, in the user's runtime folder (see paths.ts). */
export function custodianPaths(runtimeDir: string): { socket: string; lock: string; log: string } {
  return {
    socket: path.join(runtimeDir, "custodian.sock"),
    lock: path.join(runtimeDir, "custodian.lock"),
    log: path.join(runtimeDir, "custodian.log"),
  };
}

/** Parses `custody.yaml`; an empty file has no plans. */
export function parseCustody(text: string, file: string): Custody {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new CustodyError(`${file}: not valid YAML: ${(error as Error).message}`);
  }
  const fail = (message: string): never => {
    throw new CustodyError(`${file}: ${message}`);
  };
  const custody: Custody = { plans: new Map(), warnings: [] };
  if (raw === null || raw === undefined) {
    return custody;
  }
  const top = mapping(raw, "the file", fail);
  for (const key of Object.keys(top)) {
    if (key !== "plans") {
      custody.warnings.push(`${file}: unknown key ${key}, ignored`);
    }
  }
  if (top.plans === undefined || top.plans === null) {
    return custody;
  }
  for (const [name, value] of Object.entries(mapping(top.plans, "plans", fail))) {
    const where = `plans.${name}`;
    if (!PLAN_NAME.test(name)) {
      fail(`${where}: "${name}" is not a plan name (letters, digits, _ and -, at most 64)`);
    }
    const entry = mapping(value, where, fail);
    for (const key of Object.keys(entry)) {
      if (!["provider", "kind", "created", "allow"].includes(key)) {
        custody.warnings.push(`${file}: unknown key ${where}.${key}, ignored`);
      }
    }
    const provider = entry.provider;
    if (typeof provider !== "string" || !(PLAN_PROVIDERS as readonly string[]).includes(provider)) {
      fail(`${where}.provider takes ${PLAN_PROVIDERS.join(", ")}`);
    }
    const kind = entry.kind;
    if (typeof kind !== "string" || kind === "") {
      fail(`${where}.kind must be a non-empty string`);
    }
    if (provider === "claude" && kind !== SETUP_TOKEN) {
      fail(`${where}.kind: a claude plan is a ${SETUP_TOKEN}, not "${String(kind)}"`);
    }
    const created = createdOf(entry.created, `${where}.created`, fail);
    custody.plans.set(name, {
      name,
      provider: provider as PlanProvider,
      kind: kind as string,
      ...(created !== undefined && { created }),
      allow: allowOf(entry.allow, `${where}.allow`, fail),
    });
  }
  return custody;
}

/** `allow:`: the grants' capability names, each once. */
function allowOf(value: unknown, where: string, fail: (message: string) => never): Capability[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    return fail(`${where} must be a list of model tools (${CAPABILITIES.join(", ")})`);
  }
  const allow: Capability[] = [];
  for (const entry of value) {
    if (!isCapability(entry)) {
      return fail(
        `${where}: ${JSON.stringify(entry)} is not a model tool (${CAPABILITIES.join(", ")})`,
      );
    }
    if (!allow.includes(entry)) {
      allow.push(entry);
    }
  }
  return allow;
}

/** `created:` as written: a date YAML may have read as a string or a Date. */
function createdOf(
  value: unknown,
  where: string,
  fail: (message: string) => never,
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "string" && value !== "") {
    return value;
  }
  return fail(`${where} must be a date (YYYY-MM-DD)`);
}

function mapping(
  value: unknown,
  where: string,
  fail: (message: string) => never,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(`${where} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

// The protocol: one JSON object per line each way, a reply per request, matched by `id`.

/**
 * What a client asks the custodian, with the W3C trace context of the caller's span of the request
 * (docs/observability.md#traces), whose child the custodian's span of it is. Older custodians
 * ignore it.
 */
export type CustodianRequest = CustodianRequestKind & Partial<TraceContext>;

type CustodianRequestKind =
  /** A plan's credentials, for a harness's launch. */
  | { id: number; type: "credentials"; plan: string }
  /** The plans and whether each is ready, without a secret. */
  | { id: number; type: "plans" }
  /** The plugin version the custodian runs from (a runner of another version restarts it). */
  | { id: number; type: "version" }
  /** Remove a plan: its entry in `custody.yaml` and its folder, secret and all (`/plans`). */
  | { id: number; type: "delete"; plan: string }
  /** Turns one model tool on or off in a plan's `allow:` (`/plans`). */
  | { id: number; type: "allow"; plan: string; capability: Capability; on: boolean }
  /**
   * Starts a login to a new plan (`/plans`): `login` is the caller's id for it. Answered once the
   * provider's flow gave its URL (and a Codex device code); the plan is made when it completes.
   */
  | { id: number; type: "login-start"; login: string; provider: PlanProvider; plan: string }
  /** The code the owner got from the provider's page, for a Claude login waiting for it. */
  | { id: number; type: "login-code"; login: string; code: string }
  /** Waits for a login to end: answered with the plan made, or why it failed. */
  | { id: number; type: "login-wait"; login: string }
  /** Cancels a login: its process killed, its half-made plan folder removed. */
  | { id: number; type: "login-cancel"; login: string }
  /** A plan's limits as a session's turn read them: kept, the newest wins, and listed. */
  | { id: number; type: "reading"; plan: string; reading: PlanReading }
  /**
   * Reads a plan's limits now, from its provider's own source (no model request), as after a
   * model call on it: kept as its newest reading, and answered. Requests for a plan while one is
   * read share reads (the custodian's `LimitReads`).
   */
  | { id: number; type: "read-limits"; plan: string }
  /** Stop the custodian, once no request is in flight. */
  | { id: number; type: "stop" };

/** A login's id, as the caller names it. */
export const LOGIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A provider's one-time code as the owner sends it: one word of printable characters. */
export const LOGIN_CODE = /^[\x21-\x7e]{1,2000}$/;

/** A plan's limits as a turn read them: used up or not, and when the limit lifts. */
export interface PlanReading {
  limited: boolean;
  /** When a limit lifts, ms since the epoch. */
  resetsAt?: number;
  /** When it was read, ms since the epoch. */
  at: number;
}

/**
 * A plan's limits as the custodian read them (`read-limits`): their windows, used up or not, when
 * the limit lifts, and when it read them.
 */
export interface PlanLimits {
  windows: LimitWindow[];
  limited: boolean;
  /** When a limit lifts, ms since the epoch; only when limited. */
  resetsAt?: number;
  /** When it was read, ms since the epoch. */
  at: number;
}

/** Whether a reading says its plan is used up at `now`: limited, and not reset since. */
export function readingOut(reading: PlanReading | undefined, now: number): boolean {
  if (reading?.limited !== true) {
    return false;
  }
  return reading.resetsAt === undefined || reading.resetsAt > now;
}

/** A plan as the custodian lists it: never its secret. */
export interface PlanInfo {
  name: string;
  provider: PlanProvider;
  kind: string;
  created?: string;
  /** Why its credentials can't be given now (no file, a loose mode, ...); undefined when they can. */
  problem?: string;
  /** The model tools its account may be spent on; absent: none. */
  allow?: Capability[];
  /** Its newest reading of limits, from any runner's session on it; none yet. */
  reading?: PlanReading;
}

/** A plan's credentials, as the custodian gives them: its provider and kind say what `token` is. */
export interface PlanCredentials {
  id: number;
  ok: true;
  type: "credentials";
  plan: string;
  provider: PlanProvider;
  kind: string;
  token: string;
}

/**
 * What the custodian answers. `token` is only ever in the answer to `credentials`. A Codex plan's
 * credentials are where its sign-in is (`codexHome`, a folder only its user can enter), never the
 * sign-in itself.
 */
export type CustodianReply =
  | PlanCredentials
  | {
      id: number;
      ok: true;
      type: "credentials";
      plan: string;
      provider: "codex";
      codexHome: string;
    }
  | { id: number; ok: true; type: "plans"; plans: PlanInfo[]; warnings: string[] }
  | { id: number; ok: true; type: "version"; version: string }
  | { id: number; ok: true; type: "deleted"; plan: string }
  | { id: number; ok: true; type: "allowed"; plan: string; allow: Capability[] }
  | { id: number; ok: true; type: "reading" }
  /** A plan's limits as read now; none when the custodian can't read that plan's (or failed). */
  | { id: number; ok: true; type: "limits"; plan: string; limits?: PlanLimits }
  | { id: number; ok: true; type: "stop" }
  /** A login under way: where the owner signs in, and a Codex device code to enter there. */
  | { id: number; ok: true; type: "login"; login: string; url: string; code?: string }
  /** A login's code was typed in; `login-wait` tells how it ends. */
  | { id: number; ok: true; type: "login-code"; login: string }
  /** A login ended with its plan made (written into `custody.yaml`). */
  | {
      id: number;
      ok: true;
      type: "login-done";
      login: string;
      plan: string;
      provider: PlanProvider;
    }
  | { id: number; ok: true; type: "login-cancelled"; login: string }
  | { id: number; ok: false; error: string };

/** Checks a request read off the socket; undefined when it is not one. */
export function parseCustodianRequest(value: unknown): CustodianRequest | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const request = parseRequestKind(raw);
  return request === undefined ? undefined : { ...request, ...traceContextFields(raw) };
}

function parseRequestKind(raw: Record<string, unknown>): CustodianRequestKind | undefined {
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    return undefined;
  }
  switch (raw.type) {
    case "credentials":
      return typeof raw.plan === "string" && PLAN_NAME.test(raw.plan)
        ? { id, type: "credentials", plan: raw.plan }
        : undefined;
    case "reading": {
      const reading = planReadingOf(raw.reading);
      return typeof raw.plan === "string" && PLAN_NAME.test(raw.plan) && reading !== undefined
        ? { id, type: "reading", plan: raw.plan, reading }
        : undefined;
    }
    case "read-limits":
      return typeof raw.plan === "string" && PLAN_NAME.test(raw.plan)
        ? { id, type: "read-limits", plan: raw.plan }
        : undefined;
    case "plans":
    case "version":
    case "stop":
      return { id, type: raw.type };
    case "delete":
      return typeof raw.plan === "string" && PLAN_NAME.test(raw.plan)
        ? { id, type: "delete", plan: raw.plan }
        : undefined;
    case "allow":
      return typeof raw.plan === "string" &&
        PLAN_NAME.test(raw.plan) &&
        isCapability(raw.capability) &&
        typeof raw.on === "boolean"
        ? { id, type: "allow", plan: raw.plan, capability: raw.capability, on: raw.on }
        : undefined;
    case "login-start":
      return typeof raw.login === "string" &&
        LOGIN_ID.test(raw.login) &&
        (PLAN_PROVIDERS as readonly unknown[]).includes(raw.provider) &&
        typeof raw.plan === "string" &&
        PLAN_NAME.test(raw.plan)
        ? {
            id,
            type: "login-start",
            login: raw.login,
            provider: raw.provider as PlanProvider,
            plan: raw.plan,
          }
        : undefined;
    case "login-code":
      return typeof raw.login === "string" &&
        LOGIN_ID.test(raw.login) &&
        typeof raw.code === "string" &&
        LOGIN_CODE.test(raw.code)
        ? { id, type: "login-code", login: raw.login, code: raw.code }
        : undefined;
    case "login-wait":
    case "login-cancel":
      return typeof raw.login === "string" && LOGIN_ID.test(raw.login)
        ? { id, type: raw.type, login: raw.login }
        : undefined;
    default:
      return undefined;
  }
}

/** Checks a reply read off the socket; undefined when it is not one. */
export function parseCustodianReply(value: unknown): CustodianReply | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "number") {
    return undefined;
  }
  if (raw.ok === false) {
    return typeof raw.error === "string" ? { id: raw.id, ok: false, error: raw.error } : undefined;
  }
  if (raw.ok !== true) {
    return undefined;
  }
  switch (raw.type) {
    case "credentials":
      // A Codex sign-in's folder; any other plan's answer is its token.
      if (raw.provider === "codex" && raw.codexHome !== undefined) {
        return typeof raw.plan === "string" &&
          typeof raw.codexHome === "string" &&
          path.isAbsolute(raw.codexHome)
          ? {
              id: raw.id,
              ok: true,
              type: "credentials",
              plan: raw.plan,
              provider: "codex",
              codexHome: raw.codexHome,
            }
          : undefined;
      }
      return typeof raw.plan === "string" &&
        (PLAN_PROVIDERS as readonly string[]).includes(raw.provider as string) &&
        typeof raw.token === "string" &&
        raw.token !== ""
        ? {
            id: raw.id,
            ok: true,
            type: "credentials",
            plan: raw.plan,
            provider: raw.provider as PlanProvider,
            // A custodian before Codex plans named no kind: its plans were all setup-tokens.
            kind: typeof raw.kind === "string" ? raw.kind : SETUP_TOKEN,
            token: raw.token,
          }
        : undefined;
    case "plans":
      return Array.isArray(raw.plans)
        ? {
            id: raw.id,
            ok: true,
            type: "plans",
            plans: raw.plans.filter(isPlanInfo),
            warnings: Array.isArray(raw.warnings)
              ? raw.warnings.filter((line): line is string => typeof line === "string")
              : [],
          }
        : undefined;
    case "version":
      return typeof raw.version === "string" && raw.version !== ""
        ? { id: raw.id, ok: true, type: "version", version: raw.version }
        : undefined;
    case "deleted":
      return typeof raw.plan === "string"
        ? { id: raw.id, ok: true, type: "deleted", plan: raw.plan }
        : undefined;
    case "allowed":
      return typeof raw.plan === "string" &&
        Array.isArray(raw.allow) &&
        raw.allow.every(isCapability)
        ? { id: raw.id, ok: true, type: "allowed", plan: raw.plan, allow: raw.allow }
        : undefined;
    case "stop":
      return { id: raw.id, ok: true, type: "stop" };
    case "login":
      return typeof raw.login === "string" &&
        typeof raw.url === "string" &&
        /^https:\/\/\S+$/.test(raw.url) &&
        (raw.code === undefined || typeof raw.code === "string")
        ? {
            id: raw.id,
            ok: true,
            type: "login",
            login: raw.login,
            url: raw.url,
            ...(typeof raw.code === "string" && { code: raw.code }),
          }
        : undefined;
    case "login-code":
    case "login-cancelled":
      return typeof raw.login === "string"
        ? { id: raw.id, ok: true, type: raw.type, login: raw.login }
        : undefined;
    case "login-done":
      return typeof raw.login === "string" &&
        typeof raw.plan === "string" &&
        (PLAN_PROVIDERS as readonly unknown[]).includes(raw.provider)
        ? {
            id: raw.id,
            ok: true,
            type: "login-done",
            login: raw.login,
            plan: raw.plan,
            provider: raw.provider as PlanProvider,
          }
        : undefined;
    case "reading":
      return { id: raw.id, ok: true, type: "reading" };
    case "limits": {
      if (typeof raw.plan !== "string") {
        return undefined;
      }
      if (raw.limits === undefined) {
        return { id: raw.id, ok: true, type: "limits", plan: raw.plan };
      }
      const limits = planLimitsOf(raw.limits);
      return limits === undefined
        ? undefined
        : { id: raw.id, ok: true, type: "limits", plan: raw.plan, limits };
    }
    default:
      return undefined;
  }
}

/** A reading off the socket; undefined when it is not one. */
export function planReadingOf(value: unknown): PlanReading | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.limited !== "boolean" ||
    typeof raw.at !== "number" ||
    !Number.isFinite(raw.at) ||
    (raw.resetsAt !== undefined &&
      (typeof raw.resetsAt !== "number" || !Number.isFinite(raw.resetsAt)))
  ) {
    return undefined;
  }
  return {
    limited: raw.limited,
    ...(typeof raw.resetsAt === "number" && { resetsAt: raw.resetsAt }),
    at: raw.at,
  };
}

/** At most this many windows in a reading (as the switchboard takes them in `model-call-result`). */
const MAX_WINDOWS = 8;

/** A plan's limits off the socket; undefined when they are not. */
export function planLimitsOf(value: unknown): PlanLimits | undefined {
  const reading = planReadingOf(value);
  if (reading === undefined) {
    return undefined;
  }
  const raw = (value as Record<string, unknown>).windows;
  if (!Array.isArray(raw) || raw.length > MAX_WINDOWS) {
    return undefined;
  }
  const windows: LimitWindow[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) {
      return undefined;
    }
    const { kind, percentUsed, resetsAt } = item as Record<string, unknown>;
    if (
      typeof kind !== "string" ||
      kind === "" ||
      kind.length > 40 ||
      typeof percentUsed !== "number" ||
      !Number.isFinite(percentUsed) ||
      percentUsed < 0 ||
      (resetsAt !== undefined &&
        (typeof resetsAt !== "number" || !Number.isSafeInteger(resetsAt) || resetsAt <= 0))
    ) {
      return undefined;
    }
    windows.push({ kind, percentUsed, ...(typeof resetsAt === "number" && { resetsAt }) });
  }
  return { windows, ...reading };
}

/** The types of request this custodian knows. */
const REQUEST_TYPES = [
  "credentials",
  "plans",
  "version",
  "delete",
  "allow",
  "login-start",
  "login-code",
  "login-wait",
  "login-cancel",
  "reading",
  "read-limits",
  "stop",
] as const satisfies readonly CustodianRequest["type"][];

/**
 * A request of a type this custodian doesn't know (a newer client's): its id and type, to answer
 * it with an error, so the client learns it isn't served instead of losing the connection.
 * Undefined for anything else (a known type with bad fields, or not a request at all).
 */
export function unknownRequestOf(value: unknown): { id: number; type: string } | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const { id, type } = value as Record<string, unknown>;
  return typeof id === "number" &&
    Number.isSafeInteger(id) &&
    typeof type === "string" &&
    !(REQUEST_TYPES as readonly string[]).includes(type)
    ? { id, type: type.slice(0, 40) }
    : undefined;
}

function isPlanInfo(value: unknown): value is PlanInfo {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.name === "string" &&
    (PLAN_PROVIDERS as readonly string[]).includes(raw.provider as string) &&
    typeof raw.kind === "string" &&
    (raw.created === undefined || typeof raw.created === "string") &&
    (raw.problem === undefined || typeof raw.problem === "string") &&
    (raw.allow === undefined || (Array.isArray(raw.allow) && raw.allow.every(isCapability))) &&
    (raw.reading === undefined || planReadingOf(raw.reading) !== undefined)
  );
}

/** One line of the protocol. */
export function custodyLine(message: CustodianRequest | CustodianReply): string {
  return encode(message);
}
