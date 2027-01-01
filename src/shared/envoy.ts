/**
 * The envoy (docs/design/user-login.md): the files that hold an OS user's Telegram accounts, the
 * states an account is in, and the protocol between the envoy and its clients (`teleclaude
 * envoy`, the runner). Parsed and checked here without side effects; the envoy (src/envoy/) reads
 * the files and talks MTProto.
 *
 * - `~/.config/teleclaude/envoy.yaml` (or under `$XDG_CONFIG_HOME`): the accounts, by name, with
 *   their api_id and the bots each serves. No secret is in it.
 * - `~/.config/teleclaude/envoy/<account>/` (mode 700): the account's api_hash (`api-hash`), the
 *   library's database with the auth key and the envoy's cache (`session.sqlite`), and the audit
 *   log (`audit.jsonl`), each mode 600.
 */
import path from "node:path";
import { type Document, isMap, isSeq, parse, parseDocument, YAMLMap, YAMLSeq } from "yaml";
import { encode } from "./ndjson.js";
import { type TraceContext, traceContextFields } from "./telemetry/traces.js";
import { preservingText, renameKeyInText } from "./yaml-preserve.js";

/** An account's name: a folder's name under `envoy/`, so no dots, slashes or spaces. */
export const ACCOUNT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** A bot's name as the config gives it (`name`, or `test:name` on the test server). */
export const BOT_NAME = /^(test:)?[A-Za-z0-9_]{1,64}$/;

export class EnvoyError extends Error {
  override name = "EnvoyError";
}

export interface EnvoyPaths {
  /** `envoy.yaml`. */
  file: string;
  /** `envoy/`: a folder per account. */
  dir: string;
}

/** Where the envoy's files live: next to the central config. */
export function envoyPaths(home: string, env: NodeJS.ProcessEnv = process.env): EnvoyPaths {
  const base = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "teleclaude");
  return { file: path.join(base, "envoy.yaml"), dir: path.join(base, "envoy") };
}

/** An account's files. */
export interface AccountFiles {
  dir: string;
  /** The api_hash, one line. */
  apiHash: string;
  /** The library's SQLite database: the auth key, the peers, and the envoy's cache. */
  database: string;
  /** The audit log: one JSON line per action on the account (ids only, never texts). */
  audit: string;
}

export function accountFiles(paths: EnvoyPaths, account: string): AccountFiles {
  const dir = path.join(paths.dir, account);
  return {
    dir,
    apiHash: path.join(dir, "api-hash"),
    database: path.join(dir, "session.sqlite"),
    audit: path.join(dir, "audit.jsonl"),
  };
}

/** The envoy's runtime files, in the user's runtime folder (see paths.ts). */
export function envoyRuntimePaths(runtimeDir: string): {
  socket: string;
  lock: string;
  log: string;
} {
  return {
    socket: path.join(runtimeDir, "envoy.sock"),
    lock: path.join(runtimeDir, "envoy.lock"),
    log: path.join(runtimeDir, "envoy.log"),
  };
}

/** An account as `envoy.yaml` names it. */
export interface EnvoyAccount {
  name: string;
  /** The owner's own api_id, from my.telegram.org. */
  apiId: number;
  /** The bots it serves: each must also name it in its config (`envoy: { account }`). */
  bots: string[];
}

export interface EnvoyFile {
  accounts: Map<string, EnvoyAccount>;
  warnings: string[];
}

/** Parses `envoy.yaml`; an empty file has no accounts. */
export function parseEnvoyFile(text: string, file: string): EnvoyFile {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new EnvoyError(`${file}: not valid YAML: ${(error as Error).message}`);
  }
  const fail = (message: string): never => {
    throw new EnvoyError(`${file}: ${message}`);
  };
  const result: EnvoyFile = { accounts: new Map(), warnings: [] };
  if (raw === null || raw === undefined) {
    return result;
  }
  const top = mapping(raw, "the file", fail);
  for (const key of Object.keys(top)) {
    if (key !== "accounts") {
      result.warnings.push(`${file}: unknown key ${key}, ignored`);
    }
  }
  if (top.accounts === undefined || top.accounts === null) {
    return result;
  }
  const servedBy = new Map<string, string>();
  for (const [name, value] of Object.entries(mapping(top.accounts, "accounts", fail))) {
    const where = `accounts.${name}`;
    if (!ACCOUNT_NAME.test(name)) {
      fail(`${where}: "${name}" is not an account name (letters, digits, _ and -, at most 64)`);
    }
    const entry = mapping(value, where, fail);
    for (const key of Object.keys(entry)) {
      if (!["api-id", "bots"].includes(key)) {
        result.warnings.push(`${file}: unknown key ${where}.${key}, ignored`);
      }
    }
    const apiId = entry["api-id"];
    if (!isApiId(apiId)) {
      fail(`${where}.api-id must be the api_id from my.telegram.org (a positive number)`);
    }
    const bots: string[] = [];
    const list = entry.bots ?? [];
    if (!Array.isArray(list)) {
      fail(`${where}.bots must be a list of bot names`);
    }
    for (const bot of list as unknown[]) {
      if (typeof bot !== "string" || !BOT_NAME.test(bot)) {
        fail(`${where}.bots: ${JSON.stringify(bot)} is not a bot's name`);
      }
      const other = servedBy.get(bot as string);
      if (other !== undefined) {
        // A bot names one account (`envoy: { account }`): two serving it is a mistake.
        fail(`${where}.bots: ${String(bot)} is served by account ${other} already`);
      }
      servedBy.set(bot as string, name);
      if (!bots.includes(bot as string)) {
        bots.push(bot as string);
      }
    }
    result.accounts.set(name, { name, apiId: apiId as number, bots });
  }
  return result;
}

/** What {@link addAccountToEnvoyFile} asks for: the account, the bot it serves, its api_id. */
export interface AccountAddition {
  account: string;
  bot: string;
  /** The api_id of a new account; none: the account must be in the file already. */
  apiId?: number;
}

/**
 * `envoy.yaml`'s text with an account added, or a bot added to an account's `bots`: edited as a
 * YAML document, so its comments, layout and other accounts stay. Throws an {@link EnvoyError}
 * when the file doesn't load, the account is there with another api_id, a new account has no
 * api_id, or another account serves the bot. `created`: the account is new; `changed`: the text
 * differs.
 */
export function addAccountToEnvoyFile(
  text: string,
  file: string,
  addition: AccountAddition,
): { text: string; created: boolean; changed: boolean } {
  const { account, bot, apiId } = addition;
  if (!ACCOUNT_NAME.test(account)) {
    throw new EnvoyError(`"${account}" is not an account name (letters, digits, _ and -)`);
  }
  if (!BOT_NAME.test(bot)) {
    throw new EnvoyError(`${JSON.stringify(bot)} is not a bot's name`);
  }
  if (apiId !== undefined && !isApiId(apiId)) {
    throw new EnvoyError("the api_id must be a positive number");
  }
  const current = parseEnvoyFile(text, file);
  const held = current.accounts.get(account);
  for (const other of current.accounts.values()) {
    if (other.name !== account && other.bots.includes(bot)) {
      throw new EnvoyError(
        `${bot} is served by account ${other.name} already (${file}): one account per bot`,
      );
    }
  }
  if (held !== undefined && apiId !== undefined && held.apiId !== apiId) {
    throw new EnvoyError(
      `account ${account} is in ${file} with another api_id (${held.apiId}): choose another name, or edit the file`,
    );
  }
  if (held === undefined && apiId === undefined) {
    throw new EnvoyError(`there is no account ${account} in ${file}, and no api_id to add it with`);
  }
  if (held?.bots.includes(bot) === true) {
    return { text, created: false, changed: false };
  }
  const doc: Document = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new EnvoyError(`${file}: not valid YAML`);
  }
  if (!isMap(doc.contents)) {
    doc.contents = new YAMLMap();
  }
  if (!isMap(doc.getIn(["accounts"], true))) {
    doc.setIn(["accounts"], new YAMLMap());
  }
  const list = (): YAMLSeq => {
    const bots = new YAMLSeq();
    bots.flow = true;
    bots.add(bot);
    return bots;
  };
  if (held === undefined) {
    const entry = new YAMLMap();
    entry.set("api-id", apiId);
    entry.set("bots", list());
    doc.setIn(["accounts", account], entry);
  } else {
    const bots = doc.getIn(["accounts", account, "bots"], true);
    if (isSeq(bots)) {
      bots.add(bot);
    } else {
      doc.setIn(["accounts", account, "bots"], list());
    }
  }
  const written = preservingText(text, doc);
  // The new text must load as the envoy reads it, with the bot served by the account.
  const check = parseEnvoyFile(written, file).accounts.get(account);
  if (check === undefined || !check.bots.includes(bot)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return { text: written, created: held === undefined, changed: true };
}

/**
 * `envoy.yaml`'s text with an account's key renamed (docs/envoy.md#the-accounts-name), edited as a
 * YAML document so its comments, layout and other accounts stay. Throws an {@link EnvoyError} when
 * the file doesn't load, `from` isn't in it, or `to` is taken.
 */
export function renameAccountInEnvoyFile(
  text: string,
  file: string,
  from: string,
  to: string,
): string {
  if (!ACCOUNT_NAME.test(to)) {
    throw new EnvoyError(`"${to}" is not an account name (letters, digits, _ and -)`);
  }
  const current = parseEnvoyFile(text, file);
  if (!current.accounts.has(from)) {
    throw new EnvoyError(`there is no account ${from} in ${file}`);
  }
  if (current.accounts.has(to)) {
    throw new EnvoyError(`account ${to} is in ${file} already`);
  }
  // The key's text alone changes: the entry's comments, place and value stay.
  const written = renameKeyInText(text, ["accounts"], from, to);
  if (written === undefined) {
    throw new EnvoyError(`there is no account ${from} in ${file}`);
  }
  const check = parseEnvoyFile(written, file).accounts;
  if (check.has(from) || !check.has(to)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return written;
}

/**
 * `envoy.yaml`'s text without an account (its comments, layout and other accounts kept); the text
 * as it was when the account isn't in it.
 */
export function removeAccountFromEnvoyFile(text: string, file: string, account: string): string {
  const current = parseEnvoyFile(text, file);
  if (!current.accounts.has(account)) {
    return text;
  }
  const doc: Document = parseDocument(text);
  doc.deleteIn(["accounts", account]);
  const written = preservingText(text, doc);
  if (parseEnvoyFile(written, file).accounts.has(account)) {
    throw new EnvoyError(`${file}: the edit didn't take`);
  }
  return written;
}

/**
 * `envoy.yaml`'s text with account `from` merged into `into` (one Telegram user, one account):
 * `from` removed, its bots added to `into`'s. The text as it was when `from` is gone already.
 */
export function mergeAccountInEnvoyFile(
  text: string,
  file: string,
  from: string,
  into: string,
): string {
  const current = parseEnvoyFile(text, file);
  const merged = current.accounts.get(from);
  if (merged === undefined) {
    return text;
  }
  if (!current.accounts.has(into)) {
    throw new EnvoyError(`there is no account ${into} in ${file}`);
  }
  let written = removeAccountFromEnvoyFile(text, file, from);
  for (const bot of merged.bots) {
    written = addAccountToEnvoyFile(written, file, { account: into, bot }).text;
  }
  return written;
}

/**
 * A rename or merge under way (docs/design/user-login.md#one-account-per-telegram-user), as the
 * envoy's journal (`envoy/renames.json`) keeps it until every bot it concerns was told: written
 * before the first step, so an envoy that stopped midway finishes it when it starts again.
 */
export interface RenameRecord {
  from: string;
  to: string;
  /** `from` was a second account of `to`'s Telegram user, merged into it. */
  merged: boolean;
  /** The bots not told yet (`account-renamed`). */
  bots: string[];
}

/** The journal's file, in the envoy's folder (a dot in its name: never an account's folder). */
export function renamesFile(paths: EnvoyPaths): string {
  return path.join(paths.dir, "renames.json");
}

/** The journal's records, checked; a record that isn't one is dropped. */
export function parseRenames(text: string): RenameRecord[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const list = (raw as { renames?: unknown } | null)?.renames;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.flatMap((item): RenameRecord[] => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item as Record<string, unknown>;
    return isAccount(record.from) &&
      isAccount(record.to) &&
      typeof record.merged === "boolean" &&
      Array.isArray(record.bots) &&
      record.bots.every((bot) => typeof bot === "string" && BOT_NAME.test(bot))
      ? [{ from: record.from, to: record.to, merged: record.merged, bots: record.bots as string[] }]
      : [];
  });
}

/** The journal's text. */
export function formatRenames(records: readonly RenameRecord[]): string {
  return `${JSON.stringify({ renames: records }, null, 2)}\n`;
}

/**
 * The name an account takes from its Telegram user's username once logged in: lowercased, as
 * `envoy.yaml` names accounts; none when it has no username (or one the rule refuses).
 */
export function accountNameOf(username: string | undefined): string | undefined {
  const name = username?.toLowerCase();
  return name !== undefined && ACCOUNT_NAME.test(name) ? name : undefined;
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

/**
 * What an account is (docs/design/user-login.md#requests-and-events): `logged-out` (no login, or
 * logged out), `logged-in`, `revoked` (the session was ended from another device, or expired),
 * `deactivated` (the account is deleted), `frozen` (read-only, for a breach of Telegram's terms),
 * `flood-wait` (Telegram asked to wait, `until`), and `unavailable` (the envoy can't run it: its
 * files, the library, or a failed connection; the envoy's status says why).
 */
export const ACCOUNT_STATES = [
  "logged-out",
  "logged-in",
  "revoked",
  "deactivated",
  "frozen",
  "flood-wait",
  "unavailable",
] as const;
export type AccountStateName = (typeof ACCOUNT_STATES)[number];

export interface AccountState {
  state: AccountStateName;
  /** `flood-wait`: until when, ms since the epoch. */
  until?: number;
}

export function isAccountState(value: unknown): value is AccountStateName {
  return (ACCOUNT_STATES as readonly unknown[]).includes(value);
}

/** The key of an envoy's link to a switchboard: one per account. */
export const ENVOY_LINK_KEY = /^envoy:[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function envoyLinkKey(account: string): string {
  return `envoy:${account}`;
}

// The protocol: one JSON object per line each way, a reply per request, matched by `id`.

/** How a login goes: a QR code scanned in a logged-in app, or the phone number and a code. */
export const LOGIN_METHODS = ["qr", "phone"] as const;
export type LoginMethod = (typeof LOGIN_METHODS)[number];

/** What a login asks the person for: each a secret, read without echo. */
export const LOGIN_ASKS = ["api-hash", "phone", "code", "password"] as const;
export type LoginAsk = (typeof LOGIN_ASKS)[number];

/** A login's id: the client's, one per login under way. */
export const LOGIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** An api_hash, as my.telegram.org gives it: 32 hex digits. */
export const API_HASH = /^[0-9a-fA-F]{32}$/;

/** An answer to a login's question: printable, one line. */
export const LOGIN_ANSWER = /^[\x20-\x7e]{1,256}$/;

/** A login's next step, as the envoy tells it. */
export type LoginStep =
  /** Show this `tg://login` link as a QR code, until `expires` (ms since the epoch). */
  | { kind: "qr"; url: string; expires: number }
  /**
   * Answer this question. `hint`: the password's hint the owner set, or how the code was sent
   * (`app`, `sms`, ...); never a secret.
   */
  | { kind: "ask"; ask: LoginAsk; hint?: string; retry?: boolean }
  /**
   * Logged in, as this Telegram user. `account`: the name the account has now, when the login
   * renamed it to the user's username or merged it into the user's other account (`merged`);
   * `kept`: why it kept its name (`no-username`, `taken`).
   */
  | {
      kind: "done";
      userId: number;
      account?: string;
      merged?: boolean;
      kept?: "no-username" | "taken";
    }
  /** The login ended without logging in. */
  | { kind: "failed"; error: string };

/**
 * What a client asks the envoy, with the W3C trace context of the caller's span of the request
 * (docs/observability.md#traces), whose child the envoy's span of it is.
 */
export type EnvoyRequest = EnvoyRequestKind & Partial<TraceContext>;

type EnvoyRequestKind =
  | { id: number; type: "version" }
  /** The accounts and their states, the library, the links to switchboards; never a secret. */
  | { id: number; type: "status" }
  | { id: number; type: "stop" }
  | { id: number; type: "login-start"; login: string; account: string; method: LoginMethod }
  /** The login's next step, once there is one (no deadline: it waits for Telegram or the person). */
  | { id: number; type: "login-next"; login: string }
  /** The answer to the login's question (a secret in transit: never logged or echoed). */
  | { id: number; type: "login-answer"; login: string; answer: string }
  | { id: number; type: "login-cancel"; login: string }
  /** Logs the account out of Telegram and deletes its database. */
  | { id: number; type: "logout"; account: string }
  /**
   * The owner's setup from a bot's `/envoy` (docs/envoy.md#setting-it-up): the account named in
   * `envoy.yaml` with this api_id (none: it must be there already) and this bot among its `bots`,
   * the file's other content kept. Answered once the account's link to the bot is made or refused.
   */
  | { id: number; type: "account-add"; account: string; bot: string; apiId?: number }
  /**
   * The owner's removal of an account that isn't logged in (a login never finished) from a bot's
   * `/envoy`: its folder and its entry in `envoy.yaml` go, and the bots it served are told.
   */
  | { id: number; type: "account-remove"; account: string; bot: string };

/** A switchboard link of an account, as the status tells it. */
export interface LinkInfo {
  bot: string;
  /** `linked`; `waiting` (its switchboard isn't running); `refused` (`reason`: the switchboard's or the envoy's). */
  state: "linked" | "waiting" | "refused";
  reason?: string;
}

export interface AccountInfo {
  name: string;
  apiId: number;
  bots: string[];
  state: AccountStateName;
  until?: number;
  /** The Telegram user it is logged in as. */
  userId?: number;
  /** That user's username, when it has one. */
  username?: string;
  /** Why it is unavailable. */
  problem?: string;
  links: LinkInfo[];
}

export type EnvoyReply =
  | { id: number; ok: true; type: "version"; version: string }
  | {
      id: number;
      ok: true;
      type: "status";
      version: string;
      /** Why the library (mtcute) can't be loaded; absent: it loads. */
      library?: string;
      accounts: AccountInfo[];
      warnings: string[];
    }
  | { id: number; ok: true; type: "stop" }
  | { id: number; ok: true; type: "login-step"; login: string; step: LoginStep }
  | { id: number; ok: true; type: "login-answered"; login: string }
  | { id: number; ok: true; type: "login-cancelled"; login: string }
  | { id: number; ok: true; type: "logged-out"; account: string }
  /** `created`: the account is new in the file; `link`: its link to the bot, as it settled. */
  | {
      id: number;
      ok: true;
      type: "account-added";
      account: string;
      created: boolean;
      link: LinkInfo;
    }
  | { id: number; ok: true; type: "account-removed"; account: string }
  | { id: number; ok: false; error: string };

const REQUEST_TYPES = [
  "version",
  "status",
  "stop",
  "login-start",
  "login-next",
  "login-answer",
  "login-cancel",
  "logout",
  "account-add",
  "account-remove",
] as const satisfies readonly EnvoyRequest["type"][];

/** Checks a request read off the socket; undefined when it is not one. */
export function parseEnvoyRequest(value: unknown): EnvoyRequest | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const request = parseRequestKind(raw);
  return request === undefined ? undefined : { ...request, ...traceContextFields(raw) };
}

function isLogin(value: unknown): value is string {
  return typeof value === "string" && LOGIN_ID.test(value);
}

function isAccount(value: unknown): value is string {
  return typeof value === "string" && ACCOUNT_NAME.test(value);
}

function parseRequestKind(raw: Record<string, unknown>): EnvoyRequestKind | undefined {
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    return undefined;
  }
  switch (raw.type) {
    case "version":
    case "status":
    case "stop":
      return { id, type: raw.type };
    case "login-start":
      return isLogin(raw.login) &&
        isAccount(raw.account) &&
        (LOGIN_METHODS as readonly unknown[]).includes(raw.method)
        ? {
            id,
            type: "login-start",
            login: raw.login,
            account: raw.account,
            method: raw.method as LoginMethod,
          }
        : undefined;
    case "login-next":
    case "login-cancel":
      return isLogin(raw.login) ? { id, type: raw.type, login: raw.login } : undefined;
    case "login-answer":
      return isLogin(raw.login) && typeof raw.answer === "string" && LOGIN_ANSWER.test(raw.answer)
        ? { id, type: "login-answer", login: raw.login, answer: raw.answer }
        : undefined;
    case "logout":
      return isAccount(raw.account) ? { id, type: "logout", account: raw.account } : undefined;
    case "account-add":
      return isAccount(raw.account) &&
        typeof raw.bot === "string" &&
        BOT_NAME.test(raw.bot) &&
        (raw.apiId === undefined || isApiId(raw.apiId))
        ? {
            id,
            type: "account-add",
            account: raw.account,
            bot: raw.bot,
            ...(raw.apiId !== undefined && { apiId: raw.apiId as number }),
          }
        : undefined;
    case "account-remove":
      return isAccount(raw.account) && typeof raw.bot === "string" && BOT_NAME.test(raw.bot)
        ? { id, type: "account-remove", account: raw.account, bot: raw.bot }
        : undefined;
    default:
      return undefined;
  }
}

/** An api_id, as my.telegram.org gives it: a positive number. */
export function isApiId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * An api_id as the owner types it: digits only (spaces around them dropped); undefined when it
 * isn't one.
 */
export function parseApiId(text: string): number | undefined {
  const digits = text.trim();
  if (!/^[0-9]{1,15}$/.test(digits)) {
    return undefined;
  }
  const value = Number(digits);
  return isApiId(value) ? value : undefined;
}

/**
 * A request of a type this envoy doesn't know (a newer client's): its id and type, to answer it
 * with an error. Undefined for anything else.
 */
export function unknownEnvoyRequestOf(value: unknown): { id: number; type: string } | undefined {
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

/** Whether a value is a login's step, as the envoy tells it (to a client, or on a link). */
export function isLoginStep(value: unknown): value is LoginStep {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value as Record<string, unknown>;
  switch (raw.kind) {
    case "qr":
      return typeof raw.url === "string" && typeof raw.expires === "number";
    case "ask":
      return (
        (LOGIN_ASKS as readonly unknown[]).includes(raw.ask) &&
        (raw.hint === undefined || typeof raw.hint === "string") &&
        (raw.retry === undefined || typeof raw.retry === "boolean")
      );
    case "done":
      return (
        typeof raw.userId === "number" &&
        (raw.account === undefined || isAccount(raw.account)) &&
        (raw.merged === undefined || typeof raw.merged === "boolean") &&
        (raw.kept === undefined || raw.kept === "no-username" || raw.kept === "taken")
      );
    case "failed":
      return typeof raw.error === "string";
    default:
      return false;
  }
}

function isLinkInfo(value: unknown): value is LinkInfo {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.bot === "string" &&
    ["linked", "waiting", "refused"].includes(raw.state as string) &&
    (raw.reason === undefined || typeof raw.reason === "string")
  );
}

function isAccountInfo(value: unknown): value is AccountInfo {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.name === "string" &&
    typeof raw.apiId === "number" &&
    Array.isArray(raw.bots) &&
    raw.bots.every((bot) => typeof bot === "string") &&
    isAccountState(raw.state) &&
    (raw.until === undefined || typeof raw.until === "number") &&
    (raw.userId === undefined || typeof raw.userId === "number") &&
    (raw.username === undefined || typeof raw.username === "string") &&
    (raw.problem === undefined || typeof raw.problem === "string") &&
    Array.isArray(raw.links) &&
    raw.links.every(isLinkInfo)
  );
}

/** Checks a reply read off the socket; undefined when it is not one. */
export function parseEnvoyReply(value: unknown): EnvoyReply | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const id = raw.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    return undefined;
  }
  if (raw.ok === false) {
    return typeof raw.error === "string" ? { id, ok: false, error: raw.error } : undefined;
  }
  if (raw.ok !== true) {
    return undefined;
  }
  switch (raw.type) {
    case "version":
      return typeof raw.version === "string"
        ? { id, ok: true, type: "version", version: raw.version }
        : undefined;
    case "status":
      return typeof raw.version === "string" &&
        (raw.library === undefined || typeof raw.library === "string") &&
        Array.isArray(raw.accounts) &&
        raw.accounts.every(isAccountInfo) &&
        Array.isArray(raw.warnings) &&
        raw.warnings.every((each) => typeof each === "string")
        ? {
            id,
            ok: true,
            type: "status",
            version: raw.version,
            ...(raw.library !== undefined && { library: raw.library as string }),
            accounts: raw.accounts,
            warnings: raw.warnings,
          }
        : undefined;
    case "stop":
      return { id, ok: true, type: "stop" };
    case "login-step":
      return isLogin(raw.login) && isLoginStep(raw.step)
        ? { id, ok: true, type: "login-step", login: raw.login, step: raw.step }
        : undefined;
    case "login-answered":
    case "login-cancelled":
      return isLogin(raw.login) ? { id, ok: true, type: raw.type, login: raw.login } : undefined;
    case "logged-out":
    case "account-removed":
      return isAccount(raw.account)
        ? { id, ok: true, type: raw.type, account: raw.account }
        : undefined;
    case "account-added":
      return isAccount(raw.account) && typeof raw.created === "boolean" && isLinkInfo(raw.link)
        ? {
            id,
            ok: true,
            type: "account-added",
            account: raw.account,
            created: raw.created,
            link: raw.link,
          }
        : undefined;
    default:
      return undefined;
  }
}

/** One line of the protocol. */
export function envoyLine(message: EnvoyRequest | EnvoyReply): string {
  return encode(message);
}

/**
 * What a switchboard asks of the envoy on an account's link
 * (docs/design/user-login.md#requests-and-events), pushed as events: the owner's login and logout
 * from the bot's dialogue. The envoy answers a login's steps with `account-login` requests on the
 * same link. `answer` is a secret in transit (a code, the 2FA password, the api_hash, the phone
 * number): never logged, echoed or put on a span.
 */
export type EnvoyLinkEvent =
  | { type: "envoy-login"; account: string; login: string; method: LoginMethod }
  | { type: "envoy-login-answer"; login: string; answer: string }
  | { type: "envoy-login-cancel"; login: string }
  | { type: "envoy-logout"; account: string }
  /**
   * The owner's backfill (docs/design/user-login.md#1-history-backfill-of-private-chats): these
   * private chats' history, sent at or after `since` (ms; none: all of it), told back in
   * `account-history` requests of the same `run`. `lookups`: a lazy run's chats, each with the
   * person's new message that started it (as secretary mode's record keeps it), for the one
   * lookup by that message a chat whose peer the account's session doesn't have takes
   * (docs/design/user-login.md#the-backfill-as-built); the owner's runs carry none.
   */
  | {
      type: "envoy-history";
      account: string;
      run: string;
      chats: number[];
      since?: number;
      lookups?: HistoryLookup[];
    }
  | { type: "envoy-history-cancel"; run: string }
  /**
   * A file of a message a backfill fetched (a voice or video note to transcribe; a photo,
   * document, video, audio, animation or sticker for the secretary role's download: the kinds
   * {@link ENVOY_MEDIA_KINDS}), downloaded into `file` (an absolute path the switchboard made for
   * it; created, never replaced), told back with `account-media`.
   */
  | {
      type: "envoy-media";
      account: string;
      request: string;
      chatId: number;
      messageId: number;
      file: string;
    }
  /**
   * The owner's press on a spam flag's ⛔ Block and report
   * (docs/design/spam-filter.md#the-request): these actions on the owner's private chat with a
   * user, in the envoy's order (report, block, delete the chat, unblock), told back with
   * `account-peer-action` of the same `request`. When the account's session doesn't know the
   * chat, decision 23's one targeted lookup: `messageId`, a message of the other side's in the
   * chat as secretary mode's record keeps it (the flagged one), for `messages.getMessages`; else
   * `username`, the other side's username as the record keeps it, for `contacts.resolveUsername`.
   * `by`: the press, for the audit.
   */
  | {
      type: "envoy-peer-action";
      account: string;
      request: string;
      chatId: number;
      actions: PeerActionName[];
      revoke?: boolean;
      messageId?: number;
      username?: string;
      by: { press: string; userId: number };
    };

/** A lazy backfill's chat and the person's message that started it. */
export interface HistoryLookup {
  chatId: number;
  messageId: number;
}

/** What a block-and-report press asks the envoy to do with a private chat's other side. */
export const PEER_ACTIONS = ["report-spam", "block", "delete-history", "unblock"] as const;
export type PeerActionName = (typeof PEER_ACTIONS)[number];

/** How one of a peer action's steps went, as the envoy tells it (`account-peer-action`). */
export interface PeerActionResult {
  action: PeerActionName;
  /** `refused`: not tried (the account, the chat); `failed`: Telegram refused, or the call failed. */
  outcome: "done" | "refused" | "failed";
  /** Telegram's error code (`PEER_ID_INVALID`), or the envoy's (`UNKNOWN_PEER`). */
  code?: string;
  /** The method that did it: a report's `messages.reportSpam` or `account.reportPeer`. */
  method?: string;
  /** Why, in words (no one's text). */
  error?: string;
}

/** A Telegram username as the record keeps it: 4-32 letters, digits and underscores. */
const USERNAME = /^[A-Za-z0-9_]{4,32}$/;

/** A press's id as the audit keeps it (a callback query's id, or the switchboard's own). */
const PRESS_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A peer action's steps, checked: known, each once, `block` and `unblock` not together, put in
 * the envoy's order (a report comes before a block: blocking may change what the peer settings
 * offer). Undefined when it isn't one.
 */
export function orderPeerActions(value: unknown): PeerActionName[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > PEER_ACTIONS.length) {
    return undefined;
  }
  if (!value.every((each) => (PEER_ACTIONS as readonly unknown[]).includes(each))) {
    return undefined;
  }
  const asked = new Set(value as PeerActionName[]);
  if (asked.size !== value.length || (asked.has("block") && asked.has("unblock"))) {
    return undefined;
  }
  return PEER_ACTIONS.filter((each) => asked.has(each));
}

/** A peer action's results, checked; undefined when they aren't. */
export function parsePeerActionResults(value: unknown): PeerActionResult[] | undefined {
  if (!Array.isArray(value) || value.length > PEER_ACTIONS.length) {
    return undefined;
  }
  const results: PeerActionResult[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) {
      return undefined;
    }
    const raw = item as Record<string, unknown>;
    if (
      !(PEER_ACTIONS as readonly unknown[]).includes(raw.action) ||
      !["done", "refused", "failed"].includes(raw.outcome as string) ||
      !optionalString(raw.code) ||
      !optionalString(raw.method) ||
      !optionalString(raw.error)
    ) {
      return undefined;
    }
    results.push({
      action: raw.action as PeerActionName,
      outcome: raw.outcome as PeerActionResult["outcome"],
      ...(raw.code !== undefined && { code: (raw.code as string).slice(0, 64) }),
      ...(raw.method !== undefined && { method: (raw.method as string).slice(0, 64) }),
      ...(raw.error !== undefined && { error: (raw.error as string).slice(0, 500) }),
    });
  }
  return results;
}

/** The kinds of message whose file the envoy downloads (`envoy-media`), as secretary mode names kinds. */
export const ENVOY_MEDIA_KINDS: readonly string[] = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
];

/** A backfill's or a download's id (`run`, `request`): as a login's. */
export const RUN_ID = LOGIN_ID;

/** A voice or video note's file, as the envoy fetched it. */
export interface HistoryNote {
  kind: "voice" | "video_note";
  /** Seconds. */
  duration?: number;
  /** Bytes. */
  size?: number;
  mime?: string;
}

/**
 * A message of the owner's private chat as the envoy fetched it (`messages.getHistory`):
 * untrusted, the other side's words.
 */
export interface HistoryMessage {
  /** The other side's user id. */
  chatId: number;
  messageId: number;
  /** When it was sent, ms since the epoch. */
  at: number;
  /** The owner's side. */
  outgoing: boolean;
  chatName?: string;
  chatUsername?: string;
  /** The other side is a bot. */
  chatBot?: boolean;
  from?: { id: number; name?: string; username?: string; bot?: boolean };
  /** text, photo, voice, video_note, sticker, ... (as secretary mode's kinds). */
  kind: string;
  /** The text or caption; empty for media without one. */
  text: string;
  /** When it was last edited, ms since the epoch. */
  editedAt?: number;
  note?: HistoryNote;
}

/** A backfill's step, as the envoy tells it to the switchboard in `account-history`. */
export type HistoryStep =
  /** A page of a chat's messages, from the envoy's cache or fetched from Telegram. */
  | { kind: "messages"; chatId: number; messages: HistoryMessage[]; cached: boolean }
  /** A chat is done: how many messages came from the cache and from Telegram. */
  | { kind: "chat-done"; chatId: number; cached: number; fetched: number }
  /** A chat couldn't be read (Telegram's error code, or what went wrong): the run goes on. */
  | { kind: "chat-failed"; chatId: number; error: string }
  /** Telegram asked to wait: the envoy waits that long, then goes on. */
  | { kind: "flood-wait"; seconds: number }
  | { kind: "done" }
  | { kind: "failed"; error: string };

const NOTE_KINDS = ["voice", "video_note"] as const;

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function optionalCount(value: unknown): value is number | undefined {
  return value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0);
}

function isUserId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

/** A lazy run's lookups: each of a chat of the run, once, by a message id. */
function historyLookups(value: unknown, chats: readonly number[]): value is HistoryLookup[] {
  if (!Array.isArray(value)) {
    return false;
  }
  const seen = new Set<number>();
  for (const each of value as unknown[]) {
    if (typeof each !== "object" || each === null) {
      return false;
    }
    const { chatId, messageId } = each as Record<string, unknown>;
    if (!isUserId(chatId) || !isUserId(messageId) || !chats.includes(chatId) || seen.has(chatId)) {
      return false;
    }
    seen.add(chatId);
  }
  return true;
}

function parseHistoryNote(value: unknown): HistoryNote | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (
    !(NOTE_KINDS as readonly unknown[]).includes(raw.kind) ||
    !optionalCount(raw.duration) ||
    !optionalCount(raw.size) ||
    !optionalString(raw.mime)
  ) {
    return undefined;
  }
  return {
    kind: raw.kind as HistoryNote["kind"],
    ...(raw.duration !== undefined && { duration: raw.duration }),
    ...(raw.size !== undefined && { size: raw.size }),
    ...(raw.mime !== undefined && { mime: raw.mime }),
  };
}

/** A fetched message, checked field by field; undefined when it isn't one. */
export function parseHistoryMessage(value: unknown): HistoryMessage | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const from = raw.from as Record<string, unknown> | undefined;
  if (
    !isUserId(raw.chatId) ||
    !Number.isSafeInteger(raw.messageId) ||
    !Number.isSafeInteger(raw.at) ||
    typeof raw.outgoing !== "boolean" ||
    !optionalString(raw.chatName) ||
    !optionalString(raw.chatUsername) ||
    !(raw.chatBot === undefined || typeof raw.chatBot === "boolean") ||
    typeof raw.kind !== "string" ||
    !/^[a-z_]{1,32}$/.test(raw.kind) ||
    typeof raw.text !== "string" ||
    !(raw.editedAt === undefined || Number.isSafeInteger(raw.editedAt)) ||
    !(
      from === undefined ||
      (typeof from === "object" &&
        from !== null &&
        Number.isSafeInteger(from.id) &&
        optionalString(from.name) &&
        optionalString(from.username) &&
        (from.bot === undefined || typeof from.bot === "boolean"))
    )
  ) {
    return undefined;
  }
  const note = raw.note === undefined ? undefined : parseHistoryNote(raw.note);
  if (raw.note !== undefined && note === undefined) {
    return undefined;
  }
  return {
    chatId: raw.chatId,
    messageId: raw.messageId as number,
    at: raw.at as number,
    outgoing: raw.outgoing,
    ...(raw.chatName !== undefined && { chatName: raw.chatName }),
    ...(raw.chatUsername !== undefined && { chatUsername: raw.chatUsername }),
    ...(raw.chatBot !== undefined && { chatBot: raw.chatBot }),
    ...(from !== undefined && {
      from: {
        id: from.id as number,
        ...(from.name !== undefined && { name: from.name as string }),
        ...(from.username !== undefined && { username: from.username as string }),
        ...(from.bot !== undefined && { bot: from.bot as boolean }),
      },
    }),
    kind: raw.kind,
    text: raw.text,
    ...(raw.editedAt !== undefined && { editedAt: raw.editedAt as number }),
    ...(note !== undefined && { note }),
  };
}

/** A backfill's step, checked; undefined when it isn't one. */
export function parseHistoryStep(value: unknown): HistoryStep | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  switch (raw.kind) {
    case "messages": {
      if (
        !isUserId(raw.chatId) ||
        typeof raw.cached !== "boolean" ||
        !Array.isArray(raw.messages)
      ) {
        return undefined;
      }
      const messages: HistoryMessage[] = [];
      for (const item of raw.messages) {
        const message = parseHistoryMessage(item);
        if (message === undefined || message.chatId !== raw.chatId) {
          return undefined;
        }
        messages.push(message);
      }
      return { kind: "messages", chatId: raw.chatId, messages, cached: raw.cached };
    }
    case "chat-done":
      return isUserId(raw.chatId) &&
        Number.isSafeInteger(raw.cached) &&
        Number.isSafeInteger(raw.fetched)
        ? {
            kind: "chat-done",
            chatId: raw.chatId,
            cached: raw.cached as number,
            fetched: raw.fetched as number,
          }
        : undefined;
    case "chat-failed":
      return isUserId(raw.chatId) && typeof raw.error === "string"
        ? { kind: "chat-failed", chatId: raw.chatId, error: raw.error.slice(0, 500) }
        : undefined;
    case "flood-wait":
      return Number.isSafeInteger(raw.seconds) && (raw.seconds as number) >= 0
        ? { kind: "flood-wait", seconds: raw.seconds as number }
        : undefined;
    case "done":
      return { kind: "done" };
    case "failed":
      return typeof raw.error === "string"
        ? { kind: "failed", error: raw.error.slice(0, 500) }
        : undefined;
    default:
      return undefined;
  }
}

/** Checks an event a switchboard pushed on a link; undefined when it is not one of the envoy's. */
export function parseEnvoyLinkEvent(value: unknown): EnvoyLinkEvent | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  switch (raw.type) {
    case "envoy-login":
      return isAccount(raw.account) &&
        isLogin(raw.login) &&
        (LOGIN_METHODS as readonly unknown[]).includes(raw.method)
        ? {
            type: "envoy-login",
            account: raw.account,
            login: raw.login,
            method: raw.method as LoginMethod,
          }
        : undefined;
    case "envoy-login-answer":
      return isLogin(raw.login) && typeof raw.answer === "string" && LOGIN_ANSWER.test(raw.answer)
        ? { type: "envoy-login-answer", login: raw.login, answer: raw.answer }
        : undefined;
    case "envoy-login-cancel":
      return isLogin(raw.login) ? { type: "envoy-login-cancel", login: raw.login } : undefined;
    case "envoy-logout":
      return isAccount(raw.account) ? { type: "envoy-logout", account: raw.account } : undefined;
    case "envoy-history":
      return isAccount(raw.account) &&
        isLogin(raw.run) &&
        Array.isArray(raw.chats) &&
        raw.chats.length > 0 &&
        raw.chats.every(isUserId) &&
        (raw.since === undefined || Number.isSafeInteger(raw.since)) &&
        (raw.lookups === undefined || historyLookups(raw.lookups, raw.chats as number[]))
        ? {
            type: "envoy-history",
            account: raw.account,
            run: raw.run,
            chats: raw.chats as number[],
            ...(raw.since !== undefined && { since: raw.since as number }),
            ...(raw.lookups !== undefined && {
              lookups: (raw.lookups as HistoryLookup[]).map((each) => ({
                chatId: each.chatId,
                messageId: each.messageId,
              })),
            }),
          }
        : undefined;
    case "envoy-history-cancel":
      return isLogin(raw.run) ? { type: "envoy-history-cancel", run: raw.run } : undefined;
    case "envoy-media":
      return isAccount(raw.account) &&
        isLogin(raw.request) &&
        isUserId(raw.chatId) &&
        Number.isSafeInteger(raw.messageId) &&
        typeof raw.file === "string" &&
        raw.file.startsWith("/") &&
        !raw.file.split("/").includes("..")
        ? {
            type: "envoy-media",
            account: raw.account,
            request: raw.request,
            chatId: raw.chatId,
            messageId: raw.messageId as number,
            file: raw.file,
          }
        : undefined;
    case "envoy-peer-action": {
      const actions = orderPeerActions(raw.actions);
      const by = raw.by as Record<string, unknown> | undefined;
      return isAccount(raw.account) &&
        isLogin(raw.request) &&
        isUserId(raw.chatId) &&
        actions !== undefined &&
        (raw.revoke === undefined || typeof raw.revoke === "boolean") &&
        (raw.messageId === undefined ||
          (typeof raw.messageId === "number" &&
            Number.isSafeInteger(raw.messageId) &&
            raw.messageId > 0)) &&
        (raw.username === undefined ||
          (typeof raw.username === "string" && USERNAME.test(raw.username))) &&
        typeof by === "object" &&
        by !== null &&
        typeof by.press === "string" &&
        PRESS_ID.test(by.press) &&
        isUserId(by.userId)
        ? {
            type: "envoy-peer-action",
            account: raw.account,
            request: raw.request,
            chatId: raw.chatId,
            actions,
            ...(raw.revoke === true && { revoke: true }),
            ...(raw.messageId !== undefined && { messageId: raw.messageId as number }),
            ...(raw.username !== undefined && { username: raw.username as string }),
            by: { press: by.press, userId: by.userId },
          }
        : undefined;
    }
    default:
      return undefined;
  }
}
