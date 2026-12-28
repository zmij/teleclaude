/**
 * The choices exchange (docs/design/runner-extensions.md#the-choices-exchange):
 * what the spawn form asks a runner over its link, and the bounds the
 * switchboard checks every answer against. The form is the switchboard's; the
 * options are the runner's. The core carries the exchange without knowing
 * what a worktree is.
 */
import type {
  ChoiceItem,
  ChoicePage,
  FolderOffer,
  FolderOption,
  Resolved,
} from "../runner-sdk/index.js";
import {
  LOGIN_CODE,
  LOGIN_ID,
  PLAN_NAME,
  PLAN_PROVIDERS,
  type PlanInfo,
  type PlanProvider,
} from "./custody.js";
import { type Capability, isCapability } from "./grants.js";
import {
  MAX_FOLDER_SPEC,
  type ProviderModels,
  parseProviderModels,
  SPAWN_EXTENSION,
  SPAWN_ID,
  SPAWN_LIFETIMES,
  SPAWN_MODEL,
  type SpawnLifetime,
} from "./spawn.js";

/** Items per page of the form's lists (four rows of two buttons), and the most a page may ask. */
export const SPAWN_PAGE = 8;
export const MAX_SPAWN_PAGE = 20;
/** How long the switchboard waits: `options` and `list`, and `resolve`. */
export const SPAWN_QUERY_MS = 10_000;
export const SPAWN_RESOLVE_MS = 15_000;
/** Text bounds of an answer. */
export const MAX_CHOICE_LABEL = 64;
export const MAX_CHOICE_TEXT = 200;
/** The most folder kinds and options an `options` answer lists. */
export const MAX_FOLDER_KINDS = 8;
export const MAX_FOLDER_OPTIONS = 12;

/** What the form asks. */
export type SpawnQuery =
  | { what: "options" }
  /** The runner's sessions: its own and its spawns (protocol 5; the `/sessions` dialogue). */
  | { what: "spawns" }
  /** The folders its ended spawns left, with how each stands (protocol 6; `/spawn clean`). */
  | { what: "leftovers" }
  /** For the runner's user's custodian (protocol 7; the `/plans` dialogue). */
  | CustodyQuery
  /** A folder's earlier conversations, the most recent first (protocol 4). */
  | { what: "sessions"; folder: string; offset: number; limit: number }
  | {
      what: "list";
      extension: string;
      kind: string;
      option: string;
      offset: number;
      limit: number;
    }
  | {
      what: "resolve";
      extension: string;
      kind: string;
      option: string;
      id?: string;
      text?: string;
      /** The owner's typed value for `Resolved.edit` (a branch). */
      edit?: string;
    };

/** A folder kind an extension offers, as `options` lists it. */
export interface SpawnKind extends FolderOffer {
  extension: string;
  kind: string;
}

/** What the form needs to fill its defaults. */
export interface SpawnOptions {
  /** The runner's own folder and its spawn root: absolute, on its host; shown, never used here. */
  folder: string;
  root: string;
  /** `spawn.default`. */
  lifetime: SpawnLifetime;
  /** The runner's own session's roles. */
  roles: string[];
  /** The runner's own model, when its config names one, and its provider. */
  model: { name?: string; provider: string };
  /** The models it offers for spawns, by provider (discovered, filtered). */
  models: ProviderModels[];
  kinds: SpawnKind[];
}

/** The switchboard → runner event. */
export interface SpawnQueryEvent {
  type: "spawn-query";
  request: string;
  query: SpawnQuery;
  /** When an answer is refused (ms since epoch); none: as long as it takes (a login). */
  deadline?: number;
}

/** An answer by what was asked. */
export type SpawnQueryAnswer = SpawnOptions | ChoicePage | Resolved | { error: string };

/** A request's id on the wire. */
export const SPAWN_QUERY_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Option ids and kinds. */
const OPTION_ID = /^[a-z][a-z0-9-]{0,31}$/;

function record(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string, max: number, optional = false): string | undefined {
  if (value === undefined && optional) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > max) {
    throw new Error(`${what} must be a text of up to ${max} characters`);
  }
  return value;
}

function required(value: unknown, what: string, max: number): string {
  return text(value, what, max) as string;
}

function absolute(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 4096) {
    throw new Error(`${what} must be an absolute path`);
  }
  return value;
}

function pageBounds(query: Record<string, unknown>): { offset: number; limit: number } {
  const { offset, limit } = query;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("query.offset must be a whole number from 0");
  }
  if (
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_SPAWN_PAGE
  ) {
    throw new Error(`query.limit must be 1 to ${MAX_SPAWN_PAGE}`);
  }
  return { offset, limit };
}

/**
 * What the `/plans` dialogue asks a runner for its user's custodian (protocol 7): its plans (no
 * secret), deleting one, a model tool on or off in a plan's `allow:`.
 */
export type CustodyQuery =
  | { what: "custody-plans" }
  | { what: "custody-delete"; plan: string }
  | { what: "custody-allow"; plan: string; capability: Capability; on: boolean }
  /** Protocol 8: a login to a new plan, by the switchboard's id for it. */
  | { what: "custody-login-start"; login: string; provider: PlanProvider; plan: string }
  | { what: "custody-login-code"; login: string; code: string }
  | { what: "custody-login-wait"; login: string }
  | { what: "custody-login-cancel"; login: string };

/** Whether a query is for the runner's user's custodian. */
export function isCustodyQuery(query: SpawnQuery): query is CustodyQuery {
  return query.what.startsWith("custody-");
}

/** Where the owner signs in for a login, and a Codex device code to enter there. */
export interface CustodyLoginPrompt {
  url: string;
  code?: string;
}

/** The custodian's plans as a runner answers `custody-plans`. */
export interface CustodyPlansAnswer {
  plans: PlanInfo[];
  warnings: string[];
}

function custodyQueryOf(query: Record<string, unknown>): CustodyQuery | undefined {
  if (query.what === "custody-plans") {
    return { what: "custody-plans" };
  }
  if (
    query.what === "custody-login-start" ||
    query.what === "custody-login-code" ||
    query.what === "custody-login-wait" ||
    query.what === "custody-login-cancel"
  ) {
    if (typeof query.login !== "string" || !LOGIN_ID.test(query.login)) {
      throw new Error("query.login must be a login's id");
    }
    if (query.what === "custody-login-code") {
      if (typeof query.code !== "string" || !LOGIN_CODE.test(query.code)) {
        throw new Error("query.code must be one word");
      }
      return { what: query.what, login: query.login, code: query.code };
    }
    if (query.what !== "custody-login-start") {
      return { what: query.what, login: query.login };
    }
    if (!(PLAN_PROVIDERS as readonly unknown[]).includes(query.provider)) {
      throw new Error(`query.provider must be one of ${PLAN_PROVIDERS.join(", ")}`);
    }
    if (typeof query.plan !== "string" || !PLAN_NAME.test(query.plan)) {
      throw new Error("query.plan must be a plan's name");
    }
    return {
      what: query.what,
      login: query.login,
      provider: query.provider as PlanProvider,
      plan: query.plan,
    };
  }
  if (query.what !== "custody-delete" && query.what !== "custody-allow") {
    return undefined;
  }
  if (typeof query.plan !== "string" || !PLAN_NAME.test(query.plan)) {
    throw new Error("query.plan must be a plan's name");
  }
  if (query.what === "custody-delete") {
    return { what: "custody-delete", plan: query.plan };
  }
  if (!isCapability(query.capability)) {
    throw new Error("query.capability must be a model tool");
  }
  if (typeof query.on !== "boolean") {
    throw new Error("query.on must be a boolean");
  }
  return { what: "custody-allow", plan: query.plan, capability: query.capability, on: query.on };
}

/** A `custody-plans` answer, checked: plans and warnings without a secret, texts bounded. */
export function parseCustodyPlans(value: unknown): CustodyPlansAnswer {
  const answer = record(value, "the plans");
  if (!Array.isArray(answer.plans) || answer.plans.length > 100) {
    throw new Error("plans must be a list (up to 100)");
  }
  const plans = answer.plans.map((item): PlanInfo => {
    const plan = record(item, "plans[]");
    if (typeof plan.name !== "string" || !PLAN_NAME.test(plan.name)) {
      throw new Error("plans[].name must be a plan's name");
    }
    if (!(PLAN_PROVIDERS as readonly unknown[]).includes(plan.provider)) {
      throw new Error(`plans[].provider must be one of ${PLAN_PROVIDERS.join(", ")}`);
    }
    const created = text(plan.created, "plans[].created", 40, true);
    const problem = text(plan.problem, "plans[].problem", 1000, true);
    if (
      plan.allow !== undefined &&
      !(Array.isArray(plan.allow) && plan.allow.every(isCapability))
    ) {
      throw new Error("plans[].allow must be a list of model tools");
    }
    return {
      name: plan.name,
      provider: plan.provider as PlanProvider,
      kind: required(plan.kind, "plans[].kind", 40),
      ...(created !== undefined && { created }),
      ...(problem !== undefined && { problem }),
      ...(Array.isArray(plan.allow) && plan.allow.length > 0 && { allow: plan.allow }),
    };
  });
  const warnings = Array.isArray(answer.warnings)
    ? answer.warnings
        .filter((line): line is string => typeof line === "string")
        .slice(0, 20)
        .map((line) => clip(line, 1000))
    : [];
  return { plans, warnings };
}

/** A `custody-allow` answer, checked: the plan's `allow:` as it is now. */
export function parseCustodyAllow(value: unknown): Capability[] {
  const answer = record(value, "the answer");
  if (!Array.isArray(answer.allow) || !answer.allow.every(isCapability)) {
    throw new Error("allow must be a list of model tools");
  }
  return answer.allow;
}

/** A `custody-login-start` answer, checked: an https address, and a short code. */
export function parseCustodyLoginPrompt(value: unknown): CustodyLoginPrompt {
  const answer = record(value, "the answer");
  if (
    typeof answer.url !== "string" ||
    answer.url.length > 4000 ||
    !/^https:\/\/\S+$/.test(answer.url)
  ) {
    throw new Error("url must be an https address");
  }
  const code = text(answer.code, "code", 100, true);
  return { url: answer.url, ...(code !== undefined && { code }) };
}

/** A `custody-login-wait` answer, checked: the plan the login made. */
export function parseCustodyLoginDone(value: unknown): { plan: string; provider: PlanProvider } {
  const answer = record(value, "the answer");
  if (typeof answer.plan !== "string" || !PLAN_NAME.test(answer.plan)) {
    throw new Error("plan must be a plan's name");
  }
  if (!(PLAN_PROVIDERS as readonly unknown[]).includes(answer.provider)) {
    throw new Error(`provider must be one of ${PLAN_PROVIDERS.join(", ")}`);
  }
  return { plan: answer.plan, provider: answer.provider as PlanProvider };
}

/** A query off the wire (the runner checks what the switchboard sends). */
export function parseSpawnQuery(value: unknown): SpawnQuery {
  const query = record(value, "query");
  if (query.what === "options") {
    return { what: "options" };
  }
  const custody = custodyQueryOf(query);
  if (custody !== undefined) {
    return custody;
  }
  if (query.what === "spawns") {
    return { what: "spawns" };
  }
  if (query.what === "leftovers") {
    return { what: "leftovers" };
  }
  if (query.what === "sessions") {
    const { offset, limit } = pageBounds(query);
    return { what: "sessions", folder: absolute(query.folder, "query.folder"), offset, limit };
  }
  if (query.what !== "list" && query.what !== "resolve") {
    throw new Error("query.what must be options, spawns, leftovers, sessions, list or resolve");
  }
  const { extension, kind, option } = query;
  if (typeof extension !== "string" || !SPAWN_EXTENSION.test(extension)) {
    throw new Error("query.extension must be an extension's name");
  }
  if (typeof kind !== "string" || !OPTION_ID.test(kind)) {
    throw new Error("query.kind must be a folder kind");
  }
  if (typeof option !== "string" || !OPTION_ID.test(option)) {
    throw new Error("query.option must be an option's id");
  }
  if (query.what === "list") {
    const { offset, limit } = pageBounds(query);
    return { what: "list", extension, kind, option, offset, limit };
  }
  const id = text(query.id, "query.id", 4096, true);
  const typed = text(query.text, "query.text", 4096, true);
  const edit = text(query.edit, "query.edit", 4096, true);
  return {
    what: "resolve",
    extension,
    kind,
    option,
    ...(id !== undefined && { id }),
    ...(typed !== undefined && { text: typed }),
    ...(edit !== undefined && { edit }),
  };
}

function parseOption(value: unknown): FolderOption {
  const option = record(value, "an option");
  const { id, takes } = option;
  if (typeof id !== "string" || !OPTION_ID.test(id)) {
    throw new Error("an option's id must be a-z, 0-9 and -");
  }
  if (takes !== "none" && takes !== "list" && takes !== "text") {
    throw new Error("an option takes none, list or text");
  }
  let typed: FolderOption["typed"];
  if (option.typed !== undefined) {
    const raw = record(option.typed, "an option's typed");
    typed = {
      ask: required(raw.ask, "typed.ask", MAX_CHOICE_TEXT),
      placeholder: required(raw.placeholder, "typed.placeholder", MAX_CHOICE_LABEL),
    };
  }
  return {
    id,
    label: required(option.label, "an option's label", MAX_CHOICE_LABEL),
    about: required(option.about, "an option's about", MAX_CHOICE_TEXT),
    takes,
    ...(typed !== undefined && { typed }),
    ...(option.across === true && { across: true as const }),
  };
}

/** An `options` answer, checked. */
export function parseSpawnOptions(value: unknown): SpawnOptions {
  const answer = record(value, "the options");
  const lifetime = answer.lifetime;
  if (!(SPAWN_LIFETIMES as readonly unknown[]).includes(lifetime)) {
    throw new Error(`lifetime must be one of ${SPAWN_LIFETIMES.join(", ")}`);
  }
  if (
    !Array.isArray(answer.roles) ||
    answer.roles.length > 32 ||
    !answer.roles.every((role) => typeof role === "string" && role.length <= MAX_CHOICE_LABEL)
  ) {
    throw new Error("roles must be a list of role names");
  }
  const model = record(answer.model, "model");
  const name = text(model.name, "model.name", 100, true);
  const provider = required(model.provider, "model.provider", 32);
  if (!Array.isArray(answer.kinds) || answer.kinds.length > MAX_FOLDER_KINDS) {
    throw new Error(`kinds must be a list (up to ${MAX_FOLDER_KINDS})`);
  }
  const kinds = answer.kinds.map((item): SpawnKind => {
    const kind = record(item, "kinds[]");
    if (typeof kind.extension !== "string" || !SPAWN_EXTENSION.test(kind.extension)) {
      throw new Error("kinds[].extension must be an extension's name");
    }
    if (typeof kind.kind !== "string" || !OPTION_ID.test(kind.kind)) {
      throw new Error("kinds[].kind must be a folder kind");
    }
    if (!Array.isArray(kind.options) || kind.options.length > MAX_FOLDER_OPTIONS) {
      throw new Error(`kinds[].options must be a list (up to ${MAX_FOLDER_OPTIONS})`);
    }
    const scope = text(kind.scope, "kinds[].scope", MAX_CHOICE_TEXT, true);
    return {
      extension: kind.extension,
      kind: kind.kind,
      label: required(kind.label, "kinds[].label", MAX_CHOICE_LABEL),
      about: required(kind.about, "kinds[].about", MAX_CHOICE_TEXT),
      ...(kind.default === true && { default: true as const }),
      ...(scope !== undefined && { scope }),
      options: kind.options.map(parseOption),
    };
  });
  return {
    folder: absolute(answer.folder, "folder"),
    root: absolute(answer.root, "root"),
    lifetime: lifetime as SpawnLifetime,
    roles: answer.roles as string[],
    model: { ...(name !== undefined && { name }), provider },
    models: parseProviderModels(answer.models),
    kinds,
  };
}

/** A `list` answer, checked: at most `limit` items. */
export function parseChoicePage(value: unknown, limit: number): ChoicePage {
  const page = record(value, "the page");
  if (!Array.isArray(page.items) || page.items.length > limit) {
    throw new Error(`items must be a list of up to ${limit}`);
  }
  if (typeof page.more !== "boolean") {
    throw new Error("more must be a boolean");
  }
  const total = page.total;
  if (
    total !== undefined &&
    (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0)
  ) {
    throw new Error("total must be a whole number");
  }
  const asOf = text(page.asOf, "asOf", 40, true);
  if (asOf !== undefined && !Number.isFinite(Date.parse(asOf))) {
    throw new Error("asOf must be an ISO time");
  }
  const note = text(page.note, "note", MAX_CHOICE_TEXT, true);
  const items = page.items.map((value): ChoiceItem => {
    const item = record(value, "items[]");
    const detail = text(item.detail, "items[].detail", MAX_CHOICE_TEXT, true);
    const unavailable = text(item.unavailable, "items[].unavailable", MAX_CHOICE_TEXT, true);
    const path = item.path === undefined ? undefined : absolute(item.path, "items[].path");
    return {
      id: required(item.id, "items[].id", 4096),
      label: required(item.label, "items[].label", MAX_CHOICE_LABEL),
      ...(detail !== undefined && { detail }),
      ...(unavailable !== undefined && { unavailable }),
      ...(path !== undefined && { path }),
    };
  });
  return {
    items,
    more: page.more,
    ...(total !== undefined && { total: total as number }),
    ...(asOf !== undefined && { asOf }),
    ...(note !== undefined && { note }),
  };
}

/** A `resolve` answer, checked: the spec up to 4 KB of JSON, or why not. */
export function parseResolved(value: unknown): Resolved | { error: string } {
  const answer = record(value, "the resolved value");
  if (answer.error !== undefined) {
    return { error: required(answer.error, "error", MAX_CHOICE_TEXT) };
  }
  let size: number | undefined;
  try {
    size = JSON.stringify(answer.spec ?? null).length;
  } catch {
    size = undefined;
  }
  if (answer.spec === undefined || size === undefined || size > MAX_FOLDER_SPEC) {
    throw new Error("spec must be JSON of up to 4 KB");
  }
  const suggestName = text(answer.suggestName, "suggestName", MAX_CHOICE_LABEL, true);
  let edit: Resolved["edit"];
  if (answer.edit !== undefined) {
    const raw = record(answer.edit, "edit");
    edit = {
      label: required(raw.label, "edit.label", MAX_CHOICE_LABEL),
      value: required(raw.value, "edit.value", MAX_CHOICE_TEXT),
      ask: required(raw.ask, "edit.ask", MAX_CHOICE_TEXT),
      placeholder: required(raw.placeholder, "edit.placeholder", MAX_CHOICE_LABEL),
    };
  }
  return {
    spec: answer.spec,
    summary: required(answer.summary, "summary", MAX_CHOICE_TEXT),
    ...(suggestName !== undefined && { suggestName }),
    ...(edit !== undefined && { edit }),
  };
}

/** Text clipped to a bound, for a runner making its answer fit. */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** The longest session name a `spawns` answer or a control names (a runner's own may be any). */
export const MAX_SESSION_NAME = 128;

/**
 * One of a runner's sessions, as a `spawns` answer lists it (docs/design/spawning.md#the-owners-control):
 * its own session (`own`) or a spawn.
 */
export interface SpawnEntry {
  name: string;
  /** The runner's own session. */
  own?: true;
  /** A spawn's lifetime; absent for the runner's own session. */
  lifetime?: SpawnLifetime;
  /** Its claude runs now. */
  running: boolean;
  /** The owner stopped it: kept, not running, until started. */
  stopped?: true;
  /** A turn runs. */
  busy?: true;
  /** The model it runs (or its next launch takes), when known. */
  model?: string;
  /** Who answers it: anthropic, or codex in Codex's harness. */
  provider: string;
  /** Its folder: absolute, on the runner's host; shown, never used here. */
  folder: string;
  /** What its folder provider calls the folder ("worktree on feat/292"). */
  label?: string;
}

/** A `spawns` answer, checked. */
export function parseSpawnEntries(value: unknown): SpawnEntry[] {
  const answer = record(value, "the sessions");
  if (!Array.isArray(answer.sessions)) {
    throw new Error("sessions must be a list");
  }
  return answer.sessions.map((item): SpawnEntry => {
    const entry = record(item, "sessions[]");
    const lifetime = entry.lifetime;
    if (lifetime !== undefined && !(SPAWN_LIFETIMES as readonly unknown[]).includes(lifetime)) {
      throw new Error(`sessions[].lifetime must be one of ${SPAWN_LIFETIMES.join(", ")}`);
    }
    if (typeof entry.running !== "boolean") {
      throw new Error("sessions[].running must be a boolean");
    }
    const model = text(entry.model, "sessions[].model", 100, true);
    const label = text(entry.label, "sessions[].label", MAX_CHOICE_TEXT, true);
    return {
      name: required(entry.name, "sessions[].name", MAX_SESSION_NAME),
      ...(entry.own === true && { own: true as const }),
      ...(lifetime !== undefined && { lifetime: lifetime as SpawnLifetime }),
      running: entry.running,
      ...(entry.stopped === true && { stopped: true as const }),
      ...(entry.busy === true && { busy: true as const }),
      ...(model !== undefined && { model }),
      provider: required(entry.provider, "sessions[].provider", 32),
      folder: absolute(entry.folder, "sessions[].folder"),
      ...(label !== undefined && { label }),
    };
  });
}

/**
 * What the owner can do to a runner's session from the `/sessions` dialogue, `clean`: remove
 * the folder an ended spawn left (`/spawn clean`, protocol 6), and `restart-runner`: restart the
 * whole runner (the `runner_restart` tool, protocol 9).
 */
export const SPAWN_CONTROL_ACTIONS = [
  "end",
  "stop",
  "start",
  "restart",
  "clear",
  "model",
  "clean",
  "restart-runner",
] as const;
export type SpawnControlAction = (typeof SPAWN_CONTROL_ACTIONS)[number];

/** The owner's control of one of a runner's sessions (protocol 5). */
export interface SpawnControl {
  /** The session's name: the runner's own, or a spawn's (`clean`: the ended spawn's). */
  name: string;
  action: SpawnControlAction;
  /** The model to switch to (`model` only). */
  model?: string;
  /** `clean` only: the folder to remove, as the `leftovers` answer listed it. */
  folder?: string;
  /** `clean` only: the owner confirmed removing a dirty or bare folder. */
  force?: true;
  /** `restart-runner` only: once every session is idle (the default), or at once. */
  when?: "idle" | "now";
  /** `restart-runner` only: who asked, for the runner's log ("session dev"). */
  by?: string;
}

/** How a leftover folder stands: a provider's or the core's {@link FolderState}, or unknown. */
export const LEFTOVER_STATES = ["empty", "clean", "dirty", "bare", "missing", "unknown"] as const;
export type LeftoverState = (typeof LEFTOVER_STATES)[number];

/** The folder an ended spawn left, as a `leftovers` answer lists it (protocol 6). */
export interface LeftoverEntry {
  /** The ended spawn's name. */
  name: string;
  /** Its folder: absolute, on the runner's host. */
  folder: string;
  /** What its folder provider called it ("worktree on feat/292"). */
  label?: string;
  state: LeftoverState;
  /** Why it is `unknown`, or why it can't be removed now. */
  why?: string;
  /** A session runs in it now: it can't be removed. */
  inUse?: string;
  /** When the spawn ended (ISO). */
  at?: string;
}

/** A `leftovers` answer, checked. */
export function parseLeftovers(value: unknown): LeftoverEntry[] {
  const answer = record(value, "the leftovers");
  if (!Array.isArray(answer.folders)) {
    throw new Error("folders must be a list");
  }
  return answer.folders.map((item): LeftoverEntry => {
    const entry = record(item, "folders[]");
    if (!(LEFTOVER_STATES as readonly unknown[]).includes(entry.state)) {
      throw new Error(`folders[].state must be one of ${LEFTOVER_STATES.join(", ")}`);
    }
    const label = text(entry.label, "folders[].label", MAX_CHOICE_TEXT, true);
    const why = text(entry.why, "folders[].why", MAX_CHOICE_TEXT, true);
    const inUse = text(entry.inUse, "folders[].inUse", MAX_CHOICE_TEXT, true);
    const at = text(entry.at, "folders[].at", 40, true);
    return {
      name: required(entry.name, "folders[].name", MAX_SESSION_NAME),
      folder: absolute(entry.folder, "folders[].folder"),
      state: entry.state as LeftoverState,
      ...(label !== undefined && { label }),
      ...(why !== undefined && { why }),
      ...(inUse !== undefined && { inUse }),
      ...(at !== undefined && Number.isFinite(Date.parse(at)) && { at }),
    };
  });
}

/** The switchboard → runner event; answered with `spawn-query-answer`, as the queries are. */
export interface SpawnControlEvent {
  type: "spawn-control";
  request: string;
  control: SpawnControl;
  /** When an answer is refused (ms since epoch). */
  deadline: number;
}

/**
 * What the runner did: `ended` is the id of the spawn an `end` ended, when it had one;
 * `restart`, what a `restart-runner` did: restarting `now`, `later` once every session is idle,
 * or it was `stopping` already.
 */
export interface SpawnControlAnswer {
  ok: boolean;
  reason?: string;
  ended?: string;
  restart?: "now" | "later" | "stopping";
}

/** A control off the wire (the runner checks what the switchboard sends). */
export function parseSpawnControl(value: unknown): SpawnControl {
  const control = record(value, "control");
  const name = required(control.name, "control.name", MAX_SESSION_NAME);
  if (name.trim() === "") {
    throw new Error("control.name must name a session");
  }
  const action = control.action;
  if (!(SPAWN_CONTROL_ACTIONS as readonly unknown[]).includes(action)) {
    throw new Error(`control.action must be one of ${SPAWN_CONTROL_ACTIONS.join(", ")}`);
  }
  if (action === "model") {
    if (typeof control.model !== "string" || !SPAWN_MODEL.test(control.model)) {
      throw new Error("control.model must be a model's name");
    }
    return { name, action, model: control.model };
  }
  if (control.model !== undefined) {
    throw new Error("control.model goes only with the model action");
  }
  if (action === "restart-runner") {
    if (control.when !== undefined && control.when !== "idle" && control.when !== "now") {
      throw new Error("control.when must be idle or now");
    }
    const by = text(control.by, "control.by", MAX_CHOICE_TEXT, true);
    if (control.folder !== undefined || control.force !== undefined) {
      throw new Error("control.folder and control.force go only with the clean action");
    }
    return {
      name,
      action,
      when: control.when === "now" ? "now" : "idle",
      ...(by !== undefined && { by }),
    };
  }
  if (control.when !== undefined || control.by !== undefined) {
    throw new Error("control.when and control.by go only with the restart-runner action");
  }
  if (action === "clean") {
    if (control.force !== undefined && control.force !== true) {
      throw new Error("control.force must be true when given");
    }
    return {
      name,
      action,
      folder: absolute(control.folder, "control.folder"),
      ...(control.force === true && { force: true as const }),
    };
  }
  if (control.folder !== undefined || control.force !== undefined) {
    throw new Error("control.folder and control.force go only with the clean action");
  }
  return { name, action: action as SpawnControlAction };
}

/** A control's answer, checked. */
export function parseSpawnControlAnswer(value: unknown): SpawnControlAnswer {
  const answer = record(value, "the answer");
  if (typeof answer.ok !== "boolean") {
    throw new Error("ok must be a boolean");
  }
  const reason = text(answer.reason, "reason", MAX_CHOICE_TEXT, true);
  const ended = answer.ended;
  if (ended !== undefined && (typeof ended !== "string" || !SPAWN_ID.test(ended))) {
    throw new Error("ended must be a spawn's id");
  }
  const restart = answer.restart;
  if (restart !== undefined && restart !== "now" && restart !== "later" && restart !== "stopping") {
    throw new Error("restart must be now, later or stopping");
  }
  return {
    ok: answer.ok,
    ...(reason !== undefined && { reason }),
    ...(ended !== undefined && { ended: ended as string }),
    ...(restart !== undefined && { restart }),
  };
}
