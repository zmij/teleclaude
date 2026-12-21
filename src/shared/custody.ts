/**
 * Credential custody (docs/design/credential-custody.md): the files that hold an OS user's
 * plans, and the protocol between the custodian and its clients (the runner). Parsed and
 * checked here without side effects; the custodian (src/custodian/) reads the files, the
 * runner (src/runner/custody.ts) asks it.
 *
 * - `~/.config/teleclaude/custody.yaml` (or under `$XDG_CONFIG_HOME`): the plans, by name,
 *   with their provider, kind and when they were made. No secret is in it.
 * - `~/.config/teleclaude/custody/<plan>/`: a plan's secret, `setup-token` for a Claude plan,
 *   `access-token` for a Codex plan of that kind.
 */
import path from "node:path";
import { parse } from "yaml";
import { encode } from "./ndjson.js";

/** A plan's name: a folder's name under `custody/`, so no dots, slashes or spaces. */
export const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The providers a plan may name. */
export const PLAN_PROVIDERS = ["claude", "codex"] as const;
export type PlanProvider = (typeof PLAN_PROVIDERS)[number];

/** A Claude plan's kind: a one-year token from `claude setup-token`. */
export const SETUP_TOKEN = "setup-token";

/** A Codex plan's kind: a Codex access token, made in the ChatGPT workspace's settings. */
export const ACCESS_TOKEN = "access-token";

/**
 * The kinds of plan the custodian serves: their provider, and the file in the plan's folder
 * that holds the secret (a token on one line). A kind not here is read, but not served.
 */
export const SERVED_KINDS: readonly { provider: PlanProvider; kind: string; file: string }[] = [
  { provider: "claude", kind: SETUP_TOKEN, file: SETUP_TOKEN },
  { provider: "codex", kind: ACCESS_TOKEN, file: ACCESS_TOKEN },
];

/** How the custodian serves a plan's kind; undefined when it doesn't. */
export function servedKind(
  plan: Pick<CustodyPlan, "provider" | "kind">,
): (typeof SERVED_KINDS)[number] | undefined {
  return SERVED_KINDS.find((each) => each.provider === plan.provider && each.kind === plan.kind);
}

/** One plan as `custody.yaml` lists it (its secret is in its own folder). */
export interface CustodyPlan {
  name: string;
  provider: PlanProvider;
  kind: string;
  /** When its credentials were made (`YYYY-MM-DD`), as written. */
  created?: string;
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
      if (!["provider", "kind", "created"].includes(key)) {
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
    });
  }
  return custody;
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

/** What a client asks the custodian. */
export type CustodianRequest =
  /** A plan's credentials, for a harness's launch. */
  | { id: number; type: "credentials"; plan: string }
  /** The plans and whether each is ready, without a secret. */
  | { id: number; type: "plans" }
  /** The plugin version the custodian runs from (a runner of another version restarts it). */
  | { id: number; type: "version" }
  /** A plan's limits as a session's turn read them: kept, the newest wins, and listed. */
  | { id: number; type: "reading"; plan: string; reading: PlanReading }
  /** Stop the custodian, once no request is in flight. */
  | { id: number; type: "stop" };

/** A plan's limits as a turn read them: used up or not, and when the limit lifts. */
export interface PlanReading {
  limited: boolean;
  /** When a limit lifts, ms since the epoch. */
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

/** What the custodian answers. `token` is only ever in the answer to `credentials`. */
export type CustodianReply =
  | PlanCredentials
  | { id: number; ok: true; type: "plans"; plans: PlanInfo[]; warnings: string[] }
  | { id: number; ok: true; type: "version"; version: string }
  | { id: number; ok: true; type: "reading" }
  | { id: number; ok: true; type: "stop" }
  | { id: number; ok: false; error: string };

/** Checks a request read off the socket; undefined when it is not one. */
export function parseCustodianRequest(value: unknown): CustodianRequest | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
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
    case "plans":
    case "version":
    case "stop":
      return { id, type: raw.type };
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
    case "stop":
      return { id: raw.id, ok: true, type: "stop" };
    case "reading":
      return { id: raw.id, ok: true, type: "reading" };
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
    (raw.reading === undefined || planReadingOf(raw.reading) !== undefined)
  );
}

/** One line of the protocol. */
export function custodyLine(message: CustodianRequest | CustodianReply): string {
  return encode(message);
}
