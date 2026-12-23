/**
 * Mini Apps (#153; this part #154): small web apps a session publishes and
 * the switchboard serves on the webhook listener, and permanent apps declared in
 * the config. Pure rules shared by the config parser, the IPC protocol and
 * the switchboard: mounts, ids, file names, the manifest, access and the CSP.
 * See docs/apps.md (and the design, docs/design/apps-sdk.md).
 */

import { DEFAULT_CODE_RATE, DEFAULT_CODE_TIMEOUT_MS } from "./code-commands.js";
import type { OneShotLinksConfig } from "./one-shot-links.js";
import { parseRouteRole, parseRouteSession } from "./routes.js";

/**
 * Who may open an app (apart from the owner, who always may): the owner alone; `any` Telegram
 * user Telegram signs in (a Mini App launch, or an entry link); `public` (unidentified visitors,
 * files and GET static-json only); or the people a map names: `users`, members of `chats`,
 * everyone with DM (`dm`) or group (`group`) access, and with `app` everyone with app-level
 * access or more (docs/apps.md#who-may-open-an-app).
 */
export type AppAccess =
  | "owner"
  | "any"
  | "public"
  | { users: number[]; dm: boolean; group: boolean; app?: true; chats: number[] };

/**
 * How an app is kept apart from the other apps on the origin: `path` (the
 * default: path-scoped CSP and cookies) or `sandbox` (an opaque origin, a
 * bearer token instead of cookies; #160). `origin` comes later.
 */
export type AppIsolation = "path" | "sandbox";

/** Extra CSP sources an app's manifest asks for. */
export interface AppCsp {
  connect: string[];
  img: string[];
  media: string[];
  font: string[];
  style: string[];
  script: string[];
  frame: string[];
  inlineStyles: boolean;
  inlineScripts: boolean;
}

export const CSP_DIRECTIVES = [
  "connect",
  "img",
  "media",
  "font",
  "style",
  "script",
  "frame",
] as const;
type CspDirective = (typeof CSP_DIRECTIVES)[number];

/**
 * Who may use a namespace's reads or writes from a page: the owner; `members`, people with DM or
 * group access to the bot (standing owner, creator, dm, group or both; not app-level people);
 * `access`, everyone the app lets in; or nobody.
 */
export type StorageRight = "owner" | "members" | "access" | "none";

/**
 * A storage namespace an app declares: `app` (one set of keys shared by
 * everyone), `user` (a set per person) or `chat` (a set per chat the app is
 * opened from, and per topic when its link names one: see chatScopeKey).
 */
export interface StorageNamespace {
  scope: "app" | "user" | "chat";
  read: StorageRight;
  write: StorageRight;
  /** Keys per scope (the app, each person, or each chat). */
  maxKeys: number;
  /** Bytes of one value, as JSON. */
  maxValue: number;
  /** Writes emit a `storage` event to open pages that may read it (#157). */
  notify: boolean;
}

/**
 * Which chat a `chat` namespace's keys are for: the chat's id, and its topic
 * when the link the app was opened by names one; or, when only that is known,
 * Telegram's `chat_instance` for it (not the chat's id: the two never meet).
 */
export type StorageChat = { chat: number; thread?: number } | { chatInstance: string };

/** Telegram's `chat_instance`: an integer, possibly negative, as text. */
export const CHAT_INSTANCE = /^-?\d{1,20}$/;

/**
 * A `chat` namespace's scope key: `c<chat>` or `c<chat>/<topic>` for a chat
 * the app was opened from (a link's token or Telegram's launch data), else
 * `i<chat_instance>` (a direct link Telegram reported only that for);
 * undefined when the run knows no chat at all.
 */
export function chatScopeKey(where: {
  chatId?: number;
  threadId?: number;
  chatInstance?: string;
}): string | undefined {
  if (where.chatId !== undefined) {
    return where.threadId === undefined ? `c${where.chatId}` : `c${where.chatId}/${where.threadId}`;
  }
  return where.chatInstance === undefined ? undefined : `i${where.chatInstance}`;
}

/** The chat a `chat` namespace's scope key names (as chatScopeKey made it). */
export function chatOfScopeKey(key: string): StorageChat | undefined {
  const byId = /^c(-?\d{1,20})(?:\/(\d{1,12}))?$/.exec(key);
  if (byId !== null) {
    return {
      chat: Number(byId[1]),
      ...(byId[2] !== undefined && { thread: Number(byId[2]) }),
    };
  }
  return key.startsWith("i") && CHAT_INSTANCE.test(key.slice(1))
    ? { chatInstance: key.slice(1) }
    : undefined;
}

export const STORAGE_OPS = ["get", "set", "delete", "list", "incr", "append"] as const;
export type StorageOp = (typeof STORAGE_OPS)[number];
/** Operations that change storage: never on GET. */
export const STORAGE_WRITES: readonly StorageOp[] = ["set", "delete", "incr", "append"];

/**
 * Narrows who may call a route (or see a named channel): the app's people; `members`, those of
 * them with DM or group access to the bot (as the storage right); the owner; or listed ids (and
 * the owner).
 */
export type RouteAccess = "app" | "members" | "owner" | number[];

export interface RouteLimits {
  /** Bytes of a request body. */
  bodyBytes: number;
  /** Requests per person in a window. */
  rate: { count: number; windowMs: number };
  /** How long a sync model route waits for its answer; deterministic routes answer at once. */
  timeoutMs: number;
}

/** Who answers a model route, in the shared route vocabulary (docs/delegation.md#answer-modes). */
export type ModelRouteType = "triage" | "delegate" | "agent";
export const MODEL_ROUTE_TYPES: readonly ModelRouteType[] = ["triage", "delegate", "agent"];

/**
 * A route a model answers (#156): `triage` (a small model, from the
 * instructions), `delegate` (a helper agent with only `app_answer`) or
 * `agent` (the main session). `sync` routes answer in the HTTP response
 * within their timeout; `async` ones answer 202 with a request id at once,
 * and the page collects the answer later (`_tc/requests/<id>`).
 */
export interface ModelHandler {
  type: ModelRouteType;
  /** What the requests mean and how to answer them: guidance from the manifest, never the request. */
  instructions?: string;
  /** Or one of the app's files holding them, read from the version served. */
  instructionsFile?: string;
  /** The helper's model (triage and delegate); default haiku. */
  model?: string;
  mode: "sync" | "async";
  /** The session its requests go to, by name (`session:`); unset: the app's session, or the front desk. */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/**
 * A route the app's own server code answers (docs/apps.md#server-code): `run`,
 * a `.mjs` or `.js` file of the app's published folder, which the switchboard runs
 * with its own Node.js for each request, as it runs code commands.
 */
export interface CodeRouteHandler {
  type: "code";
  run: string;
}

/**
 * A chat (and topic) an app's server code may post to, besides the one the app
 * was opened from: a whole chat, or one topic of it.
 */
export interface AppSendTarget {
  chat: number;
  topic?: number;
}

/** A route an app declares. */
export interface AppRoute {
  method: "GET" | "POST";
  access: RouteAccess;
  limits: RouteLimits;
  handler:
    | { type: "static-json"; file: string }
    | { type: "storage"; ns: string; op: StorageOp }
    /**
     * A route type an extension registered (docs/design/extensions.md#app-route-types):
     * its name, and the params the extension checked.
     */
    | { type: "extension"; routeType: string; params: Record<string, unknown> }
    | CodeRouteHandler
    | ModelHandler;
}

/** What parsing a manifest needs to know of a route type an extension registered. */
export interface ExtensionRouteType {
  /** The methods its routes answer (the first is the default); default GET. */
  methods?: readonly ("GET" | "POST")[];
  /** What is wrong with a route's handler params; none when fine. */
  check: (params: Record<string, unknown>) => string[];
}

/** Whether a route is answered by a model. */
export function isModelHandler(handler: AppRoute["handler"]): handler is ModelHandler {
  return (MODEL_ROUTE_TYPES as readonly string[]).includes(handler.type);
}

/** An app's settings, as validated from its manifest and the publish request. */
export interface AppSpec {
  id: string;
  title: string;
  entry: string;
  /** File patterns from the manifest; absent: every allowed file. */
  files?: string[];
  /** When it is discarded (ms since epoch), if it has a fixed expiry. */
  expiresAt?: number;
  csp: AppCsp;
  access: AppAccess;
  isolation: AppIsolation;
  routes: Record<string, AppRoute>;
  /** Declared storage namespaces. */
  storage: Record<string, StorageNamespace>;
  /** The app's own storage cap, when lower than the config's `storage-bytes`. */
  storageBytes?: number;
  /**
   * The extensions' event sources its live events follow (`follow`,
   * docs/apps.md#following-an-extensions-events), by source name: every
   * target, or only those listed.
   */
  follow?: Record<string, AppFollow>;
  /**
   * It uses image generation (`"images": true`, docs/design/model-tools.md#the-app-method):
   * only then may its pages call `app.images`.
   */
  images?: true;
  /**
   * Files published with the app for its server code only, never served
   * (`server-files`, patterns as `files`). Code routes' `run` files are such
   * files too, whether listed or not.
   */
  serverFiles?: string[];
  /** Chats and topics its server code may post to (`send`), besides the one it was opened from. */
  send?: AppSendTarget[];
}

/** What an app follows of one event source: its targets (every one when absent). */
export interface AppFollow {
  targets?: string[];
}

/** A permanent app in the config (`apps.permanent`). */
export interface PermanentAppConfig {
  id: string;
  mount: string;
  /** The folder its snapshot is taken from (absolute). */
  dir: string;
  title?: string;
  access: AppAccess;
  /**
   * `manifest:`: a JSON merge patch (RFC 7386) over the folder's `app.json`,
   * such as a route's repository; the result is validated like any manifest.
   */
  manifest?: Record<string, unknown>;
  /** `files:`: JSON files the config supplies, by name, over or next to the folder's (their text). */
  files?: Record<string, string>;
}

/** `apps:` of a bot (private config or its settings file); needs `webhooks:` on the same bot. */
export interface AppsConfig {
  /** What the tunnel serves `<base-path>` as, e.g. https://wip.bandf.team/tlc (no trailing slash). */
  publicUrl: string;
  /** Scratch apps at once. */
  maxApps: number;
  /** Bytes of one version's files. */
  maxAppBytes: number;
  /** Scratch apps nobody opened (or republished) for this long are discarded. */
  unusedAfterMs: number;
  /** Storage bytes per app (keys and values); default DEFAULT_STORAGE_BYTES. */
  storageBytes?: number;
  /**
   * Direct links that open apps from groups: `main-app` (DIRECT_LINK_MAIN)
   * for the bot's main Mini App, linked as `t.me/<bot>?startapp=...`, or the
   * short name of a Mini App from BotFather's `/newapp`, linked as
   * `t.me/<bot>/<name>?startapp=...`. Either way the Mini App's URL is
   * `<public-url>/_tc/launch`.
   */
  directLink?: string;
  permanent: PermanentAppConfig[];
  /** One-shot upload and secret links (`links:`, docs/one-shot-links.md); defaults when absent. */
  links?: OneShotLinksConfig;
}

/** A BotFather Mini App short name. */
export const DIRECT_LINK_NAME = /^[A-Za-z0-9_]{3,30}$/;

/**
 * `direct-link: main-app`: the bot's main Mini App (BotFather, Bot Settings,
 * Configure Mini App), opened by `t.me/<bot>?startapp=...`. A short name can't
 * hold a `-`, so this can't be taken for one (`main` could be).
 */
export const DIRECT_LINK_MAIN = "main-app";

/** Whether a `direct-link` value is the main Mini App or a valid short name. */
export function isDirectLink(value: string): boolean {
  return value === DIRECT_LINK_MAIN || DIRECT_LINK_NAME.test(value);
}

export const DEFAULT_MAX_APPS = 30;
export const DEFAULT_MAX_APP_BYTES = 20 * 1024 * 1024;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_UNUSED_AFTER_MS = 7 * DAY_MS;
/** Files in one version. */
export const MAX_APP_FILES = 500;
/** How deep an app folder is walked. */
export const MAX_APP_DEPTH = 8;
/** Routes an app may declare. */
export const MAX_APP_ROUTES = 50;

/** Storage: bytes per app (keys and values as JSON), namespaces, keys and values. */
export const DEFAULT_STORAGE_BYTES = 5 * 1024 * 1024;
export const MAX_STORAGE_NAMESPACES = 20;
export const DEFAULT_MAX_KEYS = 1000;
export const MAX_MAX_KEYS = 10_000;
export const DEFAULT_MAX_VALUE = 4 * 1024;
export const MAX_MAX_VALUE = 64 * 1024;
/** Items a list answers at most. */
export const STORAGE_LIST_LIMIT = 200;
/** Entries an appended list holds at most. */
export const APPEND_MAX_ENTRIES = 1000;
/** The largest step of an incr. */
export const INCR_MAX_STEP = 1000;

/** Route limits: body bytes, requests per person, timeouts. */
export const DEFAULT_ROUTE_BODY = 64 * 1024;
export const MAX_ROUTE_BODY = 1024 * 1024;
export const DEFAULT_ROUTE_RATE = { count: 60, windowMs: 60_000 };
export const DEFAULT_MODEL_ROUTE_RATE = { count: 6, windowMs: 60_000 };
export const DEFAULT_ROUTE_TIMEOUT_MS = 5_000;
export const DEFAULT_MODEL_ROUTE_TIMEOUT_MS = 15_000;
export const MAX_ROUTE_TIMEOUT_MS = 120_000;
/** Code routes (server code) take code commands' defaults (docs/commands.md#declaring-one). */
export const DEFAULT_CODE_ROUTE_RATE = DEFAULT_CODE_RATE;
export const DEFAULT_CODE_ROUTE_TIMEOUT_MS = DEFAULT_CODE_TIMEOUT_MS;
/** Model routes: instructions' length, the answer's status and size, how long an async answer is kept. */
export const MAX_ROUTE_INSTRUCTIONS = 8000;
export const ANSWER_STATUSES = [200, 400, 403, 404, 422] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];
export const MAX_ANSWER_BYTES = 256 * 1024;
export const ASYNC_ANSWER_TTL_MS = 10 * 60 * 1000;
/** Model requests waiting for an answer, per app and in all. */
export const MAX_PENDING_PER_APP = 20;
export const MAX_PENDING = 200;
/** Requests per person per minute polling for async answers (`_tc/requests`). */
export const REQUESTS_POLL_RATE = { count: 120, windowMs: 60_000 };
/** A helper model's name: a family (haiku, sonnet, opus) or a model id. */
const MODEL_NAME = /^[a-z][a-z0-9.-]{0,63}$/;

/**
 * Live updates (#157): `<mount>_tc/events` streams an app's events to its
 * open pages. The last events are kept for replay (Last-Event-ID), up to a
 * count, an age and a size per app; a comment line every so often keeps
 * tunnels from closing an idle stream.
 */
export const EVENT_BUFFER_MAX = 500;
export const EVENT_BUFFER_TTL_MS = 10 * 60 * 1000;
export const EVENT_BUFFER_BYTES = 4 * 1024 * 1024;
export const EVENT_HEARTBEAT_MS = 25_000;
/** Open event streams per person (or visitor address) per app, and in all. */
export const MAX_STREAMS_PER_PERSON = 4;
export const MAX_STREAMS = 500;
/** Event stream (re)connections per person per minute. */
export const EVENTS_CONNECT_RATE = { count: 30, windowMs: 60_000 };
/** The data of one pushed event, as JSON. */
export const MAX_PUSH_BYTES = 64 * 1024;
/** A channel the session names with app_push (`app`, `user` and `_version` are the switchboard's). */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** An event's type. */
export const EVENT_TYPE = /^[a-z][a-z0-9_.-]{0,39}$/;

/** Requests per person per minute to an app's storage API (`_tc/storage`). */
export const STORAGE_API_RATE = { count: 120, windowMs: 60_000 };
/** Mini App sign-ins (`_tc/auth`) per address per app. */
export const AUTH_RATE = { count: 20, windowMs: 60_000 };

/** An entry link's lifetime, and a session's (sliding, and at most). */
export const TICKET_TTL_MS = 10 * 60 * 1000;
export const SESSION_IDLE_MS = DAY_MS;
export const SESSION_MAX_MS = 7 * DAY_MS;
/** A sandboxed app's bearer token lives this long; the client library renews it before then. */
export const BEARER_TTL_MS = 15 * 60 * 1000;

/** Entry links per person per hour (app_link and app commands together); the owner gets more. */
export const LINKS_PER_HOUR = 5;
export const OWNER_LINKS_PER_HOUR = 30;

/** The path every switchboard page sits under, globally and inside each mount. */
export const TC_SEGMENT = "_tc";

/** Mount prefixes that are never an app's (under the base path). */
export const RESERVED_MOUNTS = ["/webhooks/", "/health/", "/_tc/"];

const MOUNT_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const APP_ID = /^[a-z][a-z0-9-]{2,39}$/;
const ROUTE_NAME = /^[a-z0-9-]{1,40}$/;
const FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const NAMESPACE = /^[a-z0-9-]{1,40}$/;
const STORAGE_KEY = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,127}$/;

/** Why a storage key is refused, or undefined: 1-128 URL-safe characters, not starting with a dot. */
export function checkStorageKey(key: unknown): string | undefined {
  if (typeof key !== "string" || !STORAGE_KEY.test(key)) {
    return "key must be 1-128 of A-Z, a-z, 0-9, ., _, ~ and -, not starting with a dot";
  }
  return undefined;
}

/** Why a storage namespace's name is refused, or undefined. */
export function checkNamespace(name: unknown): string | undefined {
  if (typeof name !== "string" || !NAMESPACE.test(name)) {
    return "namespace names are 1-40 of a-z, 0-9 and -";
  }
  return undefined;
}

/** Content types by extension; anything else is refused. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export function extensionOf(file: string): string {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export function contentTypeOf(file: string): string | undefined {
  return CONTENT_TYPES[extensionOf(file)];
}

/** Why an app id is refused, or undefined. */
export function checkAppId(id: string): string | undefined {
  if (!APP_ID.test(id)) {
    return `app id ${JSON.stringify(id)} must be 3-40 of a-z, 0-9 and -, starting with a letter`;
  }
  return undefined;
}

/** A folder's name made into an app id, when it can be. */
export function idFromFolder(name: string): string | undefined {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, 40);
  return checkAppId(id) === undefined ? id : undefined;
}

/**
 * Why a mount is refused, or undefined: normal form only (never fixed
 * silently), not reserved, not the whole base.
 */
export function checkMount(mount: string): string | undefined {
  const quoted = JSON.stringify(mount);
  if (mount.length > 200) {
    return `mount ${quoted} is longer than 200 characters`;
  }
  if (!mount.startsWith("/") || !mount.endsWith("/")) {
    return `mount ${quoted} must start and end with /`;
  }
  if (mount === "/") {
    return "mount / would take the whole base path; choose a path such as /proto/cats/";
  }
  const segments = mount.slice(1, -1).split("/");
  if (segments.length > 6) {
    return `mount ${quoted} has more than 6 segments`;
  }
  for (const segment of segments) {
    if (!MOUNT_SEGMENT.test(segment)) {
      return `mount ${quoted}: each segment must be lower case a-z, 0-9, ., _ or -, not starting with ., _ or - (got ${JSON.stringify(segment)})`;
    }
  }
  for (const reserved of RESERVED_MOUNTS) {
    if (mount.startsWith(reserved)) {
      return `mount ${quoted} is reserved (${reserved} belongs to teleclaude)`;
    }
  }
  return undefined;
}

/** Whether two mounts nest (one is a prefix of the other, or they are equal). */
export function mountsOverlap(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

export function defaultMount(id: string): string {
  return `/apps/${id}/`;
}

/**
 * Why a file path of an app is refused, or undefined: relative, segments of
 * letters, digits, `.`, `_` and `-` not starting with a dot (so request paths
 * never need encoding), at most MAX_APP_DEPTH deep, not under `_tc`, with an
 * allowed extension.
 */
export function checkFilePath(file: string): string | undefined {
  const quoted = JSON.stringify(file);
  if (file.length === 0 || file.length > 300) {
    return `file ${quoted} must be a relative path of up to 300 characters`;
  }
  const segments = file.split("/");
  if (segments.length > MAX_APP_DEPTH) {
    return `file ${quoted} is more than ${MAX_APP_DEPTH} folders deep`;
  }
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return `file ${quoted} may not contain . or .. segments`;
    }
    if (!FILE_SEGMENT.test(segment)) {
      return `file ${quoted}: names may use letters, digits, ., _ and -, and not start with a dot`;
    }
  }
  if ((segments[0] as string).startsWith(TC_SEGMENT)) {
    return `file ${quoted}: names starting with _tc belong to teleclaude`;
  }
  if (contentTypeOf(file) === undefined) {
    return `file ${quoted}: extension not allowed (allowed: ${Object.keys(CONTENT_TYPES).join(" ")})`;
  }
  return undefined;
}

/** Whether a file path matches a manifest pattern (`*` stays within one segment). */
export function matchesPattern(pattern: string, file: string): boolean {
  const regex = new RegExp(
    `^${pattern
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/]*")}$`,
  );
  return regex.test(file);
}

function checkPattern(pattern: string): string | undefined {
  const quoted = JSON.stringify(pattern);
  if (pattern.startsWith("/") || pattern.includes("\\")) {
    return `files: ${quoted} must be relative`;
  }
  if (pattern.includes("**")) {
    return `files: ${quoted}: ** is not supported; * matches within one folder`;
  }
  if (pattern.split("/").some((segment) => segment === ".." || segment === "." || segment === "")) {
    return `files: ${quoted} may not contain empty, . or .. segments`;
  }
  return undefined;
}

/** Durations an app's `expires` may use: 30m to 30d. */
export function parseAppDuration(value: string): number | undefined {
  const match = /^(\d+)\s*([mhd])$/.exec(value.trim());
  if (match === null) {
    return undefined;
  }
  const unit = { m: 60_000, h: 3_600_000, d: DAY_MS }[match[2] as "m" | "h" | "d"];
  return Number(match[1]) * unit;
}

/** `expires`: a duration (`30m` … `30d`) or an ISO time, within 30 days; ms since epoch. */
export function parseExpires(value: unknown, now: number): number | string {
  if (typeof value !== "string" || value.trim() === "") {
    return "expires must be a duration such as 2h or 7d, or an ISO time";
  }
  const duration = parseAppDuration(value);
  const at = duration !== undefined ? now + duration : Date.parse(value);
  if (!Number.isFinite(at)) {
    return "expires must be a duration such as 2h or 7d, or an ISO time";
  }
  if (at < now + 30 * 60_000 || at > now + 30 * DAY_MS) {
    return "expires must be between 30 minutes and 30 days from now";
  }
  return at;
}

/** Byte sizes in the config: a number, or `512KiB`, `20MiB`, `1GiB` (also KB/MB/GB as 1000s). */
export function parseBytes(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^\s*(\d+)\s*(B|KiB|MiB|GiB|KB|MB|GB)?\s*$/.exec(value);
  if (match === null) {
    return undefined;
  }
  const units: Record<string, number> = {
    B: 1,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
    KB: 1000,
    MB: 1000 ** 2,
    GB: 1000 ** 3,
  };
  const bytes = Number(match[1]) * (units[match[2] ?? "B"] as number);
  return bytes > 0 ? bytes : undefined;
}

/** Parses `access` from the config (public allowed) or a session (`public` refused by the caller). */
export function parseAccess(value: unknown): AppAccess | { error: string } {
  if (value === undefined || value === "owner") {
    return "owner";
  }
  if (value === "public" || value === "any") {
    return value;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { error: 'access must be "owner", "any", "public" or {users, dm, group, app, chats}' };
  }
  const map = value as Record<string, unknown>;
  const unknown = Object.keys(map).filter(
    (key) => !["users", "dm", "group", "app", "chats"].includes(key),
  );
  if (unknown.length > 0) {
    return { error: `access: unknown ${unknown.join(", ")} (users, dm, group, app, chats)` };
  }
  const ids = (key: string, positive: boolean): number[] | string => {
    const list = map[key] ?? [];
    if (
      !Array.isArray(list) ||
      list.length > 200 ||
      !list.every(
        (id) => typeof id === "number" && Number.isSafeInteger(id) && (positive ? id > 0 : id < 0),
      )
    ) {
      return `access.${key} must be a list of ${positive ? "Telegram user ids" : "group chat ids (negative)"}`;
    }
    return list as number[];
  };
  const users = ids("users", true);
  const chats = ids("chats", false);
  if (typeof users === "string") {
    return { error: users };
  }
  if (typeof chats === "string") {
    return { error: chats };
  }
  for (const key of ["dm", "group", "app"]) {
    if (map[key] !== undefined && typeof map[key] !== "boolean") {
      return { error: `access.${key} must be true or false` };
    }
  }
  return {
    users,
    dm: map.dm === true,
    group: map.group === true,
    ...(map.app === true && { app: true as const }),
    chats,
  };
}

/** One line for an access rule. */
export function describeAccess(access: AppAccess): string {
  if (typeof access === "string") {
    return access === "owner"
      ? "owner only"
      : access === "any"
        ? "any Telegram user (signed in by Telegram)"
        : "public";
  }
  const parts = ["owner"];
  if (access.users.length > 0) {
    parts.push(`users ${access.users.join(", ")}`);
  }
  if (access.dm) {
    parts.push("everyone with DM access");
  }
  if (access.group) {
    parts.push("everyone with group access");
  }
  if (access.app === true) {
    parts.push("everyone with app-level access or more");
  }
  if (access.chats.length > 0) {
    parts.push(`members of ${access.chats.join(", ")}`);
  }
  return parts.join(", ");
}

const MANIFEST_KEYS = [
  "id",
  "title",
  "entry",
  "files",
  "expires",
  "csp",
  "access",
  "isolation",
  "storage",
  "storage-bytes",
  "routes",
  "follow",
  "images",
  "server-files",
  "send",
];

/** What a publish (or a permanent app's config) sets over the manifest. */
export interface SpecOverrides {
  id?: string;
  title?: string;
  access?: unknown;
  isolation?: unknown;
  expires?: unknown;
}

/**
 * Validates an app's manifest (`app.json`, or `{}` without one) together with
 * what the publish request sets, which wins. Returns the spec, or every
 * reason it is refused. `folder` is the folder's name, for the default id.
 */
export function parseAppSpec(
  manifest: unknown,
  overrides: SpecOverrides,
  options: {
    folder: string;
    now: number;
    allowPublic: boolean;
    /**
     * The app's current version, on a republish: its title, access, expiry and isolation
     * stay unless the call or app.json gives new ones (call, then app.json, then
     * this).
     */
    previous?: Pick<AppSpec, "title" | "access" | "expiresAt" | "isolation">;
    /** The route types the bot's extensions registered, by name. */
    routeTypes?: ReadonlyMap<string, ExtensionRouteType>;
  },
): AppSpec | { errors: string[] } {
  const errors: string[] = [];
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { errors: ["app.json must be a JSON object"] };
  }
  const map = manifest as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!MANIFEST_KEYS.includes(key)) {
      errors.push(
        `app.json: unknown field ${key}${key === "live" ? " (live mode is not available)" : ""}`,
      );
    }
  }
  const rawId = overrides.id ?? map.id ?? idFromFolder(options.folder);
  let id = "";
  if (typeof rawId !== "string") {
    errors.push(
      `no usable id: the folder's name ${JSON.stringify(options.folder)} can't be one; give id`,
    );
  } else {
    const why = checkAppId(rawId);
    if (why !== undefined) {
      errors.push(why);
    }
    id = rawId;
  }
  const rawTitle = overrides.title ?? map.title ?? options.previous?.title ?? id;
  let title = id;
  if (typeof rawTitle !== "string" || rawTitle.trim() === "" || rawTitle.length > 64) {
    errors.push("title must be 1-64 characters");
  } else {
    title = rawTitle.trim();
  }
  const entry = map.entry ?? "index.html";
  if (typeof entry !== "string" || checkFilePath(entry) !== undefined || !entry.endsWith(".html")) {
    errors.push("entry must be an .html file of the app");
  }
  let files: string[] | undefined;
  if (map.files !== undefined) {
    if (
      !Array.isArray(map.files) ||
      map.files.length === 0 ||
      map.files.length > MAX_APP_FILES ||
      !map.files.every((file) => typeof file === "string")
    ) {
      errors.push(`files must be a list of 1-${MAX_APP_FILES} relative paths or patterns`);
    } else {
      files = map.files as string[];
      for (const pattern of files) {
        const why = checkPattern(pattern);
        if (why !== undefined) {
          errors.push(why);
        }
      }
    }
  }
  let serverFiles: string[] | undefined;
  if (map["server-files"] !== undefined) {
    const given = map["server-files"];
    if (
      !Array.isArray(given) ||
      given.length === 0 ||
      given.length > MAX_APP_FILES ||
      !given.every((file) => typeof file === "string")
    ) {
      errors.push(`server-files must be a list of 1-${MAX_APP_FILES} relative paths or patterns`);
    } else {
      serverFiles = given as string[];
      for (const pattern of serverFiles) {
        const why = checkPattern(pattern);
        if (why !== undefined) {
          errors.push(`server-${why}`);
        }
      }
    }
  }
  const send = parseSendTargets(map.send, errors);
  let expiresAt: number | undefined;
  const expires = overrides.expires ?? map.expires;
  if (expires !== undefined) {
    const at = parseExpires(expires, options.now);
    if (typeof at === "string") {
      errors.push(at);
    } else {
      expiresAt = at;
    }
  } else if (options.previous?.expiresAt !== undefined) {
    expiresAt = options.previous.expiresAt;
  }
  const csp = parseCsp(map.csp, errors);
  const rawAccess = overrides.access ?? map.access;
  const access: ReturnType<typeof parseAccess> =
    rawAccess === undefined && options.previous !== undefined
      ? options.previous.access
      : parseAccess(rawAccess);
  if (typeof access === "object" && "error" in access) {
    errors.push(access.error);
  } else if (access === "public" && !options.allowPublic) {
    errors.push("access public is only for permanent apps declared in the config");
  }
  const isolation = overrides.isolation ?? map.isolation ?? options.previous?.isolation ?? "path";
  if (isolation !== "path" && isolation !== "sandbox") {
    errors.push(
      isolation === "origin"
        ? "isolation origin is not available yet; use path (the default) or sandbox"
        : "isolation must be path or sandbox",
    );
  }
  const storage = parseStorage(map.storage, errors);
  let storageBytes: number | undefined;
  if (map["storage-bytes"] !== undefined) {
    storageBytes = parseBytes(map["storage-bytes"]);
    if (storageBytes === undefined) {
      errors.push("storage-bytes must be a size such as 256KiB");
    }
  }
  const routes = parseRoutes(map.routes, storage, errors, options.routeTypes);
  const hasCode = Object.values(routes).some((route) => route.handler.type === "code");
  if (!hasCode && (send !== undefined || serverFiles !== undefined)) {
    errors.push(
      `${send !== undefined ? "send" : "server-files"} is for apps with server code (a route of type code)`,
    );
  }
  if (typeof entry === "string" && isServerFile({ routes, serverFiles }, entry)) {
    errors.push("the entry can't be a server file: those are never served");
  }
  const follow = parseFollow(map.follow, errors);
  if (map.images !== undefined && typeof map.images !== "boolean") {
    errors.push("images must be true or false");
  }
  const images = map.images === true;
  if (access === "public" && follow !== undefined) {
    errors.push("a public app can't follow event sources: visitors are unidentified");
  }
  if (access === "public") {
    // Public visitors are nobody in particular: with path isolation they get
    // files and GET static-json only, so an app that needs more can't be public.
    const needy = Object.entries(routes)
      .filter(([, route]) => route.handler.type !== "static-json" || route.method !== "GET")
      .map(([name]) => name);
    if (Object.keys(storage).length > 0) {
      errors.push("a public app can't declare storage: visitors are unidentified");
    }
    if (needy.length > 0) {
      errors.push(
        `a public app can only have GET static-json routes (visitors are unidentified): ${needy.join(", ")}`,
      );
    }
  }
  if (errors.length > 0) {
    return { errors };
  }
  return {
    id,
    title,
    entry: entry as string,
    ...(files !== undefined && { files }),
    ...(expiresAt !== undefined && { expiresAt }),
    csp,
    access: access as AppAccess,
    isolation: isolation as AppIsolation,
    routes,
    storage,
    ...(storageBytes !== undefined && { storageBytes }),
    ...(follow !== undefined && { follow }),
    ...(images && { images: true as const }),
    ...(serverFiles !== undefined && { serverFiles }),
    ...(send !== undefined && { send }),
  };
}

/**
 * Whether a file of an app is for its server code only (never served): a
 * code route's `run` file, or one `server-files` matches.
 */
export function isServerFile(
  spec: { routes: Record<string, AppRoute>; serverFiles?: string[] | undefined },
  file: string,
): boolean {
  for (const route of Object.values(spec.routes)) {
    if (route.handler.type === "code" && route.handler.run === file) {
      return true;
    }
  }
  return spec.serverFiles?.some((pattern) => matchesPattern(pattern, file)) ?? false;
}

/** `send`: the chats (negative ids for groups) and topics an app's server code may post to. */
function parseSendTargets(value: unknown, errors: string[]): AppSendTarget[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  const usage =
    'send must be a list of {"chat": <chat id>} or {"chat": <chat id>, "topic": <topic id>}';
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(usage);
    return undefined;
  }
  const out: AppSendTarget[] = [];
  for (const [index, entry] of value.entries()) {
    const at = `send[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${at}: ${usage}`);
      continue;
    }
    const map = entry as Record<string, unknown>;
    const unknown = Object.keys(map).filter((key) => key !== "chat" && key !== "topic");
    if (unknown.length > 0) {
      errors.push(`${at}: unknown ${unknown.join(", ")} (chat, topic)`);
    }
    const { chat, topic } = map;
    if (typeof chat !== "number" || !Number.isSafeInteger(chat) || chat === 0) {
      errors.push(`${at}.chat must be a Telegram chat id`);
      continue;
    }
    if (
      topic !== undefined &&
      (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0)
    ) {
      errors.push(`${at}.topic must be a topic's id (its thread id)`);
      continue;
    }
    out.push({ chat, ...(typeof topic === "number" && { topic }) });
  }
  return out;
}

/**
 * Whether an app's server code may post to a chat (and topic): where it was
 * opened from (the chat and topic of the link it was opened by, or the chat
 * Telegram's launch data reported, which never says the topic: only outside
 * topics then), or one the manifest's `send` lists: a whole chat, any of its
 * topics included, or one topic of it.
 */
export function maySendTo(
  spec: Pick<AppSpec, "send">,
  openedFrom: { chat: number; topic?: number } | undefined,
  chat: number,
  topic: number | undefined,
): boolean {
  if (openedFrom !== undefined && chat === openedFrom.chat && topic === openedFrom.topic) {
    return true;
  }
  return (spec.send ?? []).some(
    (target) => target.chat === chat && (target.topic === undefined || target.topic === topic),
  );
}

/** An event source's name, as extensions name theirs. */
const SOURCE_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * `follow`: the event sources whose events the app's live channel gets, as
 * `{"<source>": true}` (every target) or `{"<source>": {"targets": [...]}}`.
 * A source no extension on the bot has is kept: its events just never come.
 */
function parseFollow(value: unknown, errors: string[]): Record<string, AppFollow> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push("follow must be an object of event sources");
    return undefined;
  }
  const out: Record<string, AppFollow> = {};
  for (const [source, entry] of Object.entries(value as Record<string, unknown>)) {
    const at = `follow.${source}`;
    if (!SOURCE_NAME.test(source)) {
      errors.push(`${at}: not an event source's name (a-z, 0-9 and -)`);
      continue;
    }
    if (entry === true) {
      out[source] = {};
      continue;
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${at} must be true or {"targets": [...]}`);
      continue;
    }
    const map = entry as Record<string, unknown>;
    const unknown = Object.keys(map).filter((key) => key !== "targets");
    if (unknown.length > 0) {
      errors.push(`${at}: unknown ${unknown.join(", ")} (targets)`);
    }
    const targets = map.targets;
    if (targets === undefined) {
      out[source] = {};
      continue;
    }
    if (
      !Array.isArray(targets) ||
      targets.length === 0 ||
      !targets.every((target) => typeof target === "string" && target.trim() !== "")
    ) {
      errors.push(`${at}.targets must be a list of the source's targets (such as owner/repo)`);
      continue;
    }
    out[source] = { targets: targets.map((target) => (target as string).trim()) };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** Whether an app follows an event source's target (docs/apps.md#following-an-extensions-events). */
export function followsTarget(spec: AppSpec, source: string, target: string): boolean {
  const follow = spec.follow?.[source];
  if (follow === undefined) {
    return false;
  }
  return (
    follow.targets === undefined ||
    follow.targets.some((given) => given.toLowerCase() === target.toLowerCase())
  );
}

const NAMESPACE_KEYS = ["scope", "read", "write", "max-keys", "max-value", "notify"];

function parseStorage(value: unknown, errors: string[]): Record<string, StorageNamespace> {
  const out: Record<string, StorageNamespace> = {};
  if (value === undefined) {
    return out;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push("storage must be an object of namespaces");
    return out;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_STORAGE_NAMESPACES) {
    errors.push(`at most ${MAX_STORAGE_NAMESPACES} storage namespaces`);
  }
  for (const [name, raw] of entries) {
    const at = `storage.${name}`;
    const badName = checkNamespace(name);
    if (badName !== undefined) {
      errors.push(`${at}: ${badName}`);
      continue;
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${at} must be an object such as {"scope": "user"}`);
      continue;
    }
    const map = raw as Record<string, unknown>;
    const before = errors.length;
    for (const key of Object.keys(map)) {
      if (!NAMESPACE_KEYS.includes(key)) {
        errors.push(`${at}: unknown ${key} (${NAMESPACE_KEYS.join(", ")})`);
      }
    }
    const scope = map.scope ?? "app";
    if (scope !== "app" && scope !== "user" && scope !== "chat") {
      errors.push(`${at}.scope must be app, user or chat`);
    }
    const right = (key: "read" | "write", fallback: StorageRight): StorageRight => {
      const entry = map[key] ?? fallback;
      if (entry !== "owner" && entry !== "members" && entry !== "access" && entry !== "none") {
        errors.push(`${at}.${key} must be owner, members, access or none`);
        return fallback;
      }
      return entry;
    };
    const read = right("read", "access");
    // Per-person data is the person's to write; shared data the owner's, unless widened.
    const write = right("write", scope === "user" ? "access" : "owner");
    const count = (key: string, fallback: number, max: number, sizes: boolean): number => {
      const entry = map[key];
      if (entry === undefined) {
        return fallback;
      }
      const parsed =
        sizes || typeof entry === "string"
          ? parseBytes(entry)
          : typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0
            ? entry
            : undefined;
      if (parsed === undefined || parsed > max) {
        errors.push(`${at}.${key} must be from 1 to ${max}`);
        return fallback;
      }
      return parsed;
    };
    const maxKeys = count("max-keys", DEFAULT_MAX_KEYS, MAX_MAX_KEYS, false);
    const maxValue = count("max-value", DEFAULT_MAX_VALUE, MAX_MAX_VALUE, true);
    if (map.notify !== undefined && typeof map.notify !== "boolean") {
      errors.push(`${at}.notify must be true or false`);
    }
    if (errors.length === before) {
      out[name] = {
        scope: scope as StorageNamespace["scope"],
        read,
        write,
        maxKeys,
        maxValue,
        notify: map.notify === true,
      };
    }
  }
  return out;
}

/** Rates such as `60/min`, `5/s`, `100/h`. */
export function parseRate(value: unknown): { count: number; windowMs: number } | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^\s*(\d{1,6})\s*\/\s*(s|sec|min|m|h|hour)\s*$/.exec(value);
  if (match === null || Number(match[1]) < 1) {
    return undefined;
  }
  const unit = match[2] as string;
  const windowMs = unit.startsWith("s") ? 1000 : unit.startsWith("h") ? 3_600_000 : 60_000;
  return { count: Number(match[1]), windowMs };
}

export function parseRouteAccess(value: unknown, at: string, errors: string[]): RouteAccess {
  if (value === undefined || value === "app") {
    return "app";
  }
  if (value === "owner" || value === "members") {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 200 &&
    value.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
  ) {
    return value as number[];
  }
  errors.push(`${at}.access must be app, members, owner or a list of Telegram user ids`);
  return "owner";
}

function parseLimits(
  value: unknown,
  kind: "deterministic" | "model" | "code",
  at: string,
  errors: string[],
): RouteLimits {
  const limits: RouteLimits = {
    bodyBytes: DEFAULT_ROUTE_BODY,
    rate:
      kind === "model"
        ? DEFAULT_MODEL_ROUTE_RATE
        : kind === "code"
          ? DEFAULT_CODE_ROUTE_RATE
          : DEFAULT_ROUTE_RATE,
    timeoutMs:
      kind === "model"
        ? DEFAULT_MODEL_ROUTE_TIMEOUT_MS
        : kind === "code"
          ? DEFAULT_CODE_ROUTE_TIMEOUT_MS
          : DEFAULT_ROUTE_TIMEOUT_MS,
  };
  if (value === undefined) {
    return limits;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${at}.limits must be an object of body, rate and timeout`);
    return limits;
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!["body", "rate", "timeout"].includes(key)) {
      errors.push(`${at}.limits: unknown ${key} (body, rate, timeout)`);
    }
  }
  if (map.body !== undefined) {
    const bytes = parseBytes(map.body);
    if (bytes === undefined || bytes > MAX_ROUTE_BODY) {
      errors.push(`${at}.limits.body must be a size of at most 1MiB, such as 8KiB`);
    } else {
      limits.bodyBytes = bytes;
    }
  }
  if (map.rate !== undefined) {
    const rate = parseRate(map.rate);
    if (rate === undefined) {
      errors.push(`${at}.limits.rate must be a rate such as 60/min, 5/s or 100/h`);
    } else {
      limits.rate = rate;
    }
  }
  if (map.timeout !== undefined) {
    const match =
      typeof map.timeout === "string" ? /^\s*(\d+)\s*(ms|s)\s*$/.exec(map.timeout) : null;
    const ms = match === null ? undefined : Number(match[1]) * (match[2] === "s" ? 1000 : 1);
    if (ms === undefined || ms < 100 || ms > MAX_ROUTE_TIMEOUT_MS) {
      errors.push(`${at}.limits.timeout must be a time such as 15s, at most 120s`);
    } else {
      limits.timeoutMs = ms;
    }
  }
  return limits;
}

/**
 * Fills what a spec stored by an earlier version (schema 33) lacks: routes'
 * access and limits, parsed storage namespaces. Leaves a current spec as it is.
 */
/** The handler types the core answers itself; any other is an extension's route type. */
const CORE_HANDLER_TYPES: readonly string[] = [
  "static-json",
  "storage",
  "extension",
  "code",
  ...MODEL_ROUTE_TYPES,
];

/**
 * A stored route of a type the core no longer answers itself (GitHub's
 * `github` and `github-user`, before they moved into the GitHub extension) is
 * that extension's route type: its handler's other keys are its params.
 */
function extensionRouteOf(route: AppRoute): AppRoute {
  const handler = route.handler as { type: string } & Record<string, unknown>;
  if (CORE_HANDLER_TYPES.includes(handler.type) || "spec" in handler) {
    return route;
  }
  const { type, ...params } = handler;
  return { ...route, handler: { type: "extension", routeType: type, params } };
}

export function normalizeSpec(spec: AppSpec): AppSpec {
  // Earlier specs kept the manifest's storage and non-static routes as written:
  // parse them now, dropping what doesn't pass.
  const ignored: string[] = [];
  const rawStorage = (spec.storage ?? {}) as Record<string, unknown>;
  const parsedStorage = Object.values(rawStorage).every(
    (entry) => entry !== null && typeof entry === "object" && "maxKeys" in entry,
  );
  const storage = parsedStorage ? (spec.storage ?? {}) : parseStorage(rawStorage, ignored);
  const routes: Record<string, AppRoute> = {};
  for (const [name, stored] of Object.entries(spec.routes ?? {})) {
    const route = extensionRouteOf(stored);
    // Schema 34 kept model routes as written (`spec`): parse those too.
    const written = (route.handler as { spec?: unknown }).spec;
    if (route.access !== undefined && route.limits !== undefined && written === undefined) {
      routes[name] = route;
      continue;
    }
    const raw =
      route.handler.type === "static-json"
        ? { method: route.method, handler: route.handler }
        : (route.handler as { spec?: unknown }).spec;
    const parsed = parseRoutes({ [name]: raw }, storage, ignored)[name];
    if (parsed !== undefined) {
      routes[name] = parsed;
    }
  }
  return { ...spec, routes, storage };
}

const CSP_SOURCE = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/;

function parseCsp(value: unknown, errors: string[]): AppCsp {
  const csp: AppCsp = {
    connect: [],
    img: [],
    media: [],
    font: [],
    style: [],
    script: [],
    frame: [],
    inlineStyles: true,
    inlineScripts: false,
  };
  if (value === undefined) {
    return csp;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push("csp must be an object");
    return csp;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === "inline-styles" || key === "inline-scripts") {
      if (typeof entry !== "boolean") {
        errors.push(`csp.${key} must be true or false`);
      } else if (key === "inline-styles") {
        csp.inlineStyles = entry;
      } else {
        csp.inlineScripts = entry;
      }
      continue;
    }
    if (!(CSP_DIRECTIVES as readonly string[]).includes(key)) {
      errors.push(
        `csp: unknown ${key} (${CSP_DIRECTIVES.join(", ")}, inline-styles, inline-scripts)`,
      );
      continue;
    }
    if (!Array.isArray(entry) || entry.length > 20) {
      errors.push(`csp.${key} must be a list of up to 20 https origins`);
      continue;
    }
    for (const source of entry) {
      if (typeof source !== "string" || !CSP_SOURCE.test(source)) {
        errors.push(
          `csp.${key}: ${JSON.stringify(source)} is not an https origin (a leading *. is the only wildcard)`,
        );
        continue;
      }
      csp[key as CspDirective].push(source);
    }
  }
  return csp;
}

const ROUTE_KEYS = ["method", "handler", "access", "limits", "mode"];

function parseRoutes(
  value: unknown,
  storage: Record<string, StorageNamespace>,
  errors: string[],
  routeTypes?: ReadonlyMap<string, ExtensionRouteType>,
): Record<string, AppRoute> {
  const routes: Record<string, AppRoute> = {};
  if (value === undefined) {
    return routes;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push("routes must be an object of named routes");
    return routes;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_APP_ROUTES) {
    errors.push(`at most ${MAX_APP_ROUTES} routes`);
  }
  for (const [name, raw] of entries) {
    const at = `routes.${name}`;
    if (!ROUTE_NAME.test(name)) {
      errors.push(`${at}: route names are 1-40 of a-z, 0-9 and -`);
      continue;
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${at} must be an object`);
      continue;
    }
    const route = raw as Record<string, unknown>;
    for (const key of Object.keys(route)) {
      if (!ROUTE_KEYS.includes(key)) {
        errors.push(`${at}: unknown ${key} (${ROUTE_KEYS.join(", ")})`);
      }
    }
    const rawHandler = route.handler as Record<string, unknown> | null | undefined;
    const extensionType =
      rawHandler !== null && typeof rawHandler === "object" && typeof rawHandler.type === "string"
        ? routeTypes?.get(rawHandler.type)
        : undefined;
    const method =
      route.method ??
      (extensionType !== undefined ? (extensionType.methods?.[0] ?? "GET") : "POST");
    if (method !== "GET" && method !== "POST") {
      errors.push(`${at}.method must be GET or POST`);
      continue;
    }
    const given = route.handler as Record<string, unknown> | null | undefined;
    if (given === null || typeof given !== "object" || Array.isArray(given)) {
      errors.push(`${at}.handler must be an object with a type`);
      continue;
    }
    // `session:` alone is a model route of the default kind (agent) for that session.
    const handler =
      given.type === undefined && given.session !== undefined ? { ...given, type: "agent" } : given;
    const model =
      handler.type === "triage" || handler.type === "delegate" || handler.type === "agent";
    if (route.mode !== undefined && !model) {
      errors.push(`${at}.mode is for model routes (triage, delegate, agent)`);
    }
    const access = parseRouteAccess(route.access, at, errors);
    const limits = parseLimits(
      route.limits,
      model ? "model" : handler.type === "code" ? "code" : "deterministic",
      at,
      errors,
    );
    switch (handler.type) {
      case "static-json": {
        const file = handler.file;
        if (
          typeof file !== "string" ||
          checkFilePath(file) !== undefined ||
          !file.endsWith(".json")
        ) {
          errors.push(`${at}.handler.file must be one of the app's .json files`);
          continue;
        }
        routes[name] = { method, access, limits, handler: { type: "static-json", file } };
        break;
      }
      case "storage": {
        const { ns, op } = handler;
        const known = Object.keys(handler).filter((key) => !["type", "ns", "op"].includes(key));
        if (known.length > 0) {
          errors.push(`${at}.handler: unknown ${known.join(", ")} (type, ns, op)`);
        }
        if (typeof ns !== "string" || storage[ns] === undefined) {
          errors.push(`${at}.handler.ns must name a namespace declared under storage`);
          continue;
        }
        if (typeof op !== "string" || !(STORAGE_OPS as readonly string[]).includes(op)) {
          errors.push(`${at}.handler.op must be one of ${STORAGE_OPS.join(", ")}`);
          continue;
        }
        if (method === "GET" && STORAGE_WRITES.includes(op as StorageOp)) {
          errors.push(`${at}: ${op} changes storage, so the route must be POST`);
          continue;
        }
        routes[name] = {
          method,
          access,
          limits,
          handler: { type: "storage", ns, op: op as StorageOp },
        };
        break;
      }
      case "triage":
      case "delegate":
      case "agent": {
        const parsed = parseModelHandler(handler, route.mode, at, errors);
        if (parsed !== undefined) {
          routes[name] = { method, access, limits, handler: parsed };
        }
        break;
      }
      case "code": {
        const known = Object.keys(handler).filter((key) => key !== "type" && key !== "run");
        if (known.length > 0) {
          errors.push(`${at}.handler: unknown ${known.join(", ")} (type, run)`);
        }
        const run = handler.run;
        if (
          typeof run !== "string" ||
          checkFilePath(run) !== undefined ||
          !(run.endsWith(".mjs") || run.endsWith(".js"))
        ) {
          errors.push(`${at}.handler.run must be one of the app's .mjs or .js files`);
          continue;
        }
        routes[name] = { method, access, limits, handler: { type: "code", run } };
        break;
      }
      case "external":
        // Programs named in the private config (the earlier design's section 9) gave way to
        // server code published with the app (docs/design/apps-sdk.md#9-server-code).
        errors.push(`${at}: external handlers are not available; use a code route (server code)`);
        break;
      default:
        if (extensionType !== undefined) {
          const { type, ...params } = handler as Record<string, unknown>;
          const allowed = extensionType.methods ?? ["GET"];
          // A type answering several methods answers each on its own sub-paths.
          if (allowed.length > 1 && route.method !== undefined) {
            errors.push(
              `${at}.method: ${String(type)} routes have a method per sub-path; leave it out`,
            );
            continue;
          }
          if (!(allowed as readonly string[]).includes(method)) {
            errors.push(`${at}: ${String(type)} routes answer ${allowed.join(" or ")}`);
            continue;
          }
          const problems = extensionType.check(params);
          if (problems.length > 0) {
            errors.push(...problems.map((problem) => `${at}.handler: ${problem}`));
            continue;
          }
          routes[name] = {
            method,
            access,
            limits,
            handler: { type: "extension", routeType: String(type), params },
          };
          break;
        }
        errors.push(
          `${at}.handler.type must be static-json, storage, code, triage, delegate, agent or a type an extension brings`,
        );
    }
  }
  return routes;
}

const MODEL_HANDLER_KEYS = [
  "type",
  "instructions",
  "instructions-file",
  "model",
  "session",
  "role",
];

function parseModelHandler(
  handler: Record<string, unknown>,
  mode: unknown,
  at: string,
  errors: string[],
): ModelHandler | undefined {
  const type = handler.type as ModelRouteType;
  const before = errors.length;
  for (const key of Object.keys(handler)) {
    if (!MODEL_HANDLER_KEYS.includes(key)) {
      errors.push(`${at}.handler: unknown ${key} (${MODEL_HANDLER_KEYS.join(", ")})`);
    }
  }
  const { instructions, model } = handler;
  const file = handler["instructions-file"];
  if (
    instructions !== undefined &&
    (typeof instructions !== "string" ||
      instructions.trim() === "" ||
      instructions.length > MAX_ROUTE_INSTRUCTIONS)
  ) {
    errors.push(
      `${at}.handler.instructions must be a text of up to ${MAX_ROUTE_INSTRUCTIONS} characters`,
    );
  }
  if (file !== undefined && (typeof file !== "string" || checkFilePath(file) !== undefined)) {
    errors.push(`${at}.handler.instructions-file must be one of the app's files`);
  }
  if (instructions !== undefined && file !== undefined) {
    errors.push(`${at}.handler: instructions or instructions-file, not both`);
  }
  if (type !== "agent" && instructions === undefined && file === undefined) {
    errors.push(
      `${at}.handler: a ${type} route needs instructions (or instructions-file): what its requests mean and how to answer them`,
    );
  }
  if (model !== undefined) {
    if (type === "agent") {
      errors.push(
        `${at}.handler.model is for triage and delegate routes; the session answers agent routes`,
      );
    } else if (typeof model !== "string" || !MODEL_NAME.test(model)) {
      errors.push(`${at}.handler.model must be a model such as haiku or sonnet`);
    }
  }
  if (mode !== undefined && mode !== "sync" && mode !== "async") {
    errors.push(`${at}.mode must be sync or async`);
  }
  let session: string | undefined;
  let role: string | undefined;
  try {
    session = parseRouteSession(handler.session, `${at}.handler`);
    role = parseRouteRole(handler.role, `${at}.handler`, handler.session);
  } catch (error) {
    errors.push((error as Error).message);
  }
  if (errors.length > before) {
    return undefined;
  }
  return {
    type,
    ...(typeof instructions === "string" && { instructions: instructions.trim() }),
    ...(typeof file === "string" && { instructionsFile: file }),
    ...(typeof model === "string" && { model }),
    mode: mode === "async" ? "async" : "sync",
    ...(session !== undefined && { session }),
    ...(role !== undefined && { role }),
  };
}

/**
 * The Content-Security-Policy of a `path` app's documents: its own mount,
 * the SDK and Telegram's script, plus what its manifest allows.
 */
export function appCsp(
  publicUrl: string,
  mount: string,
  csp: AppCsp,
  isolation: AppIsolation = "path",
): string {
  const own = `${publicUrl}${mount}`;
  const list = (...sources: (string | false)[]): string =>
    sources.filter((source): source is string => source !== false).join(" ");
  const directives = [
    // No allow-same-origin: the app runs in an opaque origin, out of other apps' reach.
    ...(isolation === "sandbox" ? ["sandbox allow-scripts allow-forms allow-popups"] : []),
    "default-src 'none'",
    `script-src ${list(own, `${publicUrl}/_tc/sdk/`, "https://telegram.org/js/telegram-web-app.js", ...csp.script, csp.inlineScripts && "'unsafe-inline'")}`,
    `style-src ${list(own, ...csp.style, csp.inlineStyles && "'unsafe-inline'")}`,
    `img-src ${list(own, "data:", ...csp.img)}`,
    `font-src ${list(own, ...csp.font)}`,
    `media-src ${list(own, ...csp.media)}`,
    `connect-src ${list(own, ...csp.connect)}`,
    ...(csp.frame.length > 0 ? [`frame-src ${csp.frame.join(" ")}`] : []),
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors https://web.telegram.org https://*.telegram.org",
  ];
  return directives.join("; ");
}

/**
 * An app's folder as contents (docs/design/sandboxes.md, "Apps and pages"), for
 * sessions that name no files on the switchboard's host (sandboxes, other hosts):
 * the folder's name, and each file's path in it with the upload that carries it
 * (none for an empty file). The switchboard unpacks them into a private
 * temporary folder and publishes from there.
 */
export interface AppContents {
  name: string;
  files: { path: string; upload?: string }[];
}

/** The most files an app as contents may have. */
export const MAX_CONTENTS_FILES = 2000;

/** A publish as it travels: from a folder (`dir`), or from contents. */
export type AppPublishAction = Extract<AppsAction, { kind: "publish" }>;
export type AppPublishContents = Omit<AppPublishAction, "dir"> & { contents: AppContents };

/** What a session asks of the apps, as it travels: a publish may carry contents. */
export type AppsRequestAction = AppsAction | AppPublishContents;

/** Whether a publish carries contents rather than naming a folder. */
export function isContentsPublish(action: AppsRequestAction): action is AppPublishContents {
  return action.kind === "publish" && "contents" in action;
}

const CONTENTS_UPLOAD = /^[0-9a-f]{16,64}$/;
const CONTENTS_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A relative path inside an app's folder: no absolute path, no `.` or `..`, no empty part. */
function contentsPath(value: unknown, where: string): string {
  if (typeof value !== "string" || value === "" || value.length > 1024) {
    throw new Error(`${where} must be a path of up to 1024 characters`);
  }
  const parts = value.split("/");
  if (
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    parts.some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(`${where} must be a relative path inside the app's folder`);
  }
  return value;
}

function parseContents(value: unknown): AppContents {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("contents must be {name, files}");
  }
  const map = value as Record<string, unknown>;
  if (typeof map.name !== "string" || !CONTENTS_NAME.test(map.name)) {
    throw new Error("contents.name must be the folder's name: letters, digits, ., _ and -");
  }
  if (!Array.isArray(map.files) || map.files.length === 0) {
    throw new Error("contents.files must list the folder's files");
  }
  if (map.files.length > MAX_CONTENTS_FILES) {
    throw new Error(`an app as contents has at most ${MAX_CONTENTS_FILES} files`);
  }
  const seen = new Set<string>();
  const files = map.files.map((entry: unknown, index) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`contents.files[${index}] must be {path, upload}`);
    }
    const file = entry as Record<string, unknown>;
    const filePath = contentsPath(file.path, `contents.files[${index}].path`);
    if (seen.has(filePath)) {
      throw new Error(`contents.files[${index}].path repeats ${filePath}`);
    }
    seen.add(filePath);
    const upload = file.upload;
    if (upload !== undefined && (typeof upload !== "string" || !CONTENTS_UPLOAD.test(upload))) {
      throw new Error(`contents.files[${index}].upload must be an upload id`);
    }
    return { path: filePath, ...(typeof upload === "string" && { upload }) };
  });
  // A file can't also be a folder of others.
  for (const file of seen) {
    const parts = file.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      if (seen.has(parts.slice(0, depth).join("/"))) {
        throw new Error(`contents: ${parts.slice(0, depth).join("/")} is a file and a folder`);
      }
    }
  }
  return { name: map.name, files };
}

/** What a session asks of the apps (the `apps` request). */
export type AppsAction =
  | {
      kind: "answer";
      /** The request id an app-request event gave. */
      request: string;
      status: AnswerStatus;
      /** JSON, at most MAX_ANSWER_BYTES. */
      body?: unknown;
      /** Who answered, for the logs. */
      by?: ModelRouteType;
    }
  | {
      kind: "publish";
      /** The app folder (absolute). */
      dir: string;
      id?: string;
      mount?: string;
      /** Take a mount another scratch app holds. */
      replace?: boolean;
      title?: string;
      access?: unknown;
      isolation?: string;
      expires?: string;
      /** A bot command that sends the app's entry link. */
      command?: { name: string; description: string };
    }
  | {
      kind: "link";
      app: string;
      /** Defaults to the owner. */
      userId?: number;
      /** A group to answer in ephemerally; otherwise the person's private chat. */
      chatId?: number;
      threadId?: number;
      text?: string;
      param?: string;
      /**
       * In a group (chatId): one direct link (`t.me/<bot>/<name>`) anyone
       * there can tap, instead of a person's ephemeral entry link. Needs
       * `direct-link`; each person who taps is checked against the app's access.
       */
      shared?: boolean;
    }
  | {
      /** An event to the app's open pages (#157). */
      kind: "push";
      app: string;
      /** `app` (everyone who may open it), `user` (one person) or a named channel. */
      channel: string;
      type: string;
      /** JSON, at most MAX_PUSH_BYTES. */
      data?: unknown;
      /** For `user`: whose pages. */
      user?: number;
      /** A named channel's access; required the first time it is used. */
      access?: RouteAccess;
    }
  | {
      /**
       * A private chat's menu button opens the app as a Mini App; without an
       * app, Telegram's default menu comes back.
       */
      kind: "menu";
      app?: string;
      /** Whose private chat; defaults to the owner. */
      userId?: number;
      /** The button's text; defaults to the app's title. */
      text?: string;
      /**
       * The bot's default menu button (every private chat without one of its
       * own) instead of one person's.
       */
      default?: boolean;
      /** With default and no app: the button opens the list of apps (the launcher). */
      list?: boolean;
    }
  /** The bot's recorded `/newapp` direct links. */
  | { kind: "direct_links" }
  /** Records a `/newapp` direct link (BotFather's short name) for an app. */
  | { kind: "direct_link_set"; app: string; name: string }
  /** Forgets a recorded direct link (it stays in Telegram until deleted in BotFather). */
  | { kind: "direct_link_remove"; name: string }
  /** How to create an app's direct link in BotFather. */
  | { kind: "direct_link_setup"; app: string }
  | { kind: "discard"; app: string }
  | { kind: "list" }
  | { kind: "reload"; app?: string }
  | {
      kind: "storage";
      app: string;
      ns: string;
      op: StorageOp;
      key?: string;
      /** For user-scoped namespaces: whose keys (list without it: everyone's). */
      user?: number;
      /** For chat-scoped namespaces: which chat's keys (list without it: every chat's). */
      chat?: number;
      /** With chat: the topic's keys, for an app opened from a link posted in that topic. */
      thread?: number;
      /** For chat-scoped namespaces: a chat known only by Telegram's chat_instance. */
      chatInstance?: string;
      /** JSON value for set and append. */
      value?: unknown;
      by?: number;
      prefix?: string;
      limit?: number;
    };

/** What a storage operation answered. Values are people's data. */
export interface StorageResult {
  value?: unknown;
  found?: boolean;
  length?: number;
  /** A list across every person (`user`) or every chat (`chat` and `thread`, or `chatInstance`). */
  items?: {
    key: string;
    value: unknown;
    user?: number;
    chat?: number;
    thread?: number;
    chatInstance?: string;
  }[];
}

/** An app as `apps list` and the other actions report it. */
export interface AppInfo {
  id: string;
  kind: "scratch" | "config";
  title: string;
  mount: string;
  /** The plain URL (no secret in it). */
  url: string;
  version: number;
  access: string;
  files: number;
  bytes: number;
  /** Bytes its storage holds (keys and values), when it has any. */
  storageBytes?: number;
  command?: string;
  createdBy?: string;
  updatedAt: number;
  lastUsedAt?: number;
  /** When it will be discarded: its expiry, or when it would go unused. */
  discardAt?: number;
}

export interface AppsOutcome {
  summary: string;
  app?: AppInfo;
  apps?: AppInfo[];
  /** Files left out of a publish (dotfiles, symlinks, other extensions), when files weren't listed. */
  skipped?: string[];
  /** Notes for the session, such as routes not served yet. */
  notes?: string[];
  /** The answer of a storage action. */
  storage?: StorageResult;
  /** A pushed event: its id, and how many open pages may see it now. */
  event?: { id: string; streams: number };
  /** The recorded `/newapp` direct links (direct_links). */
  directLinks?: { name: string; app: string; url?: string; discarded?: boolean }[];
}

const COMMAND_NAME = /^[a-z0-9_]{1,32}$/;
/** A model request's id, as the switchboard makes them. */
export const REQUEST_ID = /^r[A-Za-z0-9_-]{16}$/;

/**
 * A request to a model route, for the attached session (#156). The body,
 * the query and the path are data the person wrote; the instructions come
 * from the app's manifest (the session's own), never from the request.
 */
export interface AppRequestEvent {
  type: "app-request";
  request: string;
  app: { id: string; title: string; mount: string; url: string; version: number };
  route: string;
  handler: ModelRouteType;
  model?: string;
  instructions?: string;
  mode: "sync" | "async";
  method: "GET" | "POST";
  /** What followed the route's name in the URL. */
  path?: string;
  query?: Record<string, string>;
  user: { id: number; access: string };
  body?: unknown;
  /** When an answer is refused (ms since epoch). */
  deadline: number;
  /** The session its route names (`session:`), by name; the switchboard routes it there (#225). */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** Validates an `apps` action from the wire. Throws Error with a reason. */
export function parseAppsAction(value: unknown): AppsRequestAction {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("action must be an object with kind");
  }
  const map = value as Record<string, unknown>;
  const text = (key: string, max: number): string | undefined => {
    const entry = map[key];
    if (entry === undefined || entry === null) {
      return undefined;
    }
    if (typeof entry !== "string" || entry.length > max) {
      throw new Error(`${key} must be a text of up to ${max} characters`);
    }
    return entry;
  };
  const integer = (key: string): number | undefined => {
    const entry = map[key];
    if (entry === undefined || entry === null) {
      return undefined;
    }
    if (typeof entry !== "number" || !Number.isSafeInteger(entry)) {
      throw new Error(`${key} must be an integer`);
    }
    return entry;
  };
  const app = (): string => {
    const id = text("app", 40);
    if (id === undefined) {
      throw new Error("app is required: the app's id");
    }
    return id;
  };
  switch (map.kind) {
    case "publish": {
      const dir = text("dir", 4096);
      const contents =
        map.contents === undefined || map.contents === null
          ? undefined
          : parseContents(map.contents);
      if (contents !== undefined && dir !== undefined) {
        throw new Error("give the app's folder (dir) or its contents, not both");
      }
      if (contents === undefined && (dir === undefined || !dir.startsWith("/"))) {
        throw new Error("dir must be the absolute path of the app's folder");
      }
      if (map.replace !== undefined && typeof map.replace !== "boolean") {
        throw new Error("replace must be true or false");
      }
      let command: { name: string; description: string } | undefined;
      if (map.command !== undefined && map.command !== null) {
        const entry = map.command as Record<string, unknown>;
        if (
          typeof entry !== "object" ||
          typeof entry.name !== "string" ||
          !COMMAND_NAME.test(entry.name.replace(/^\//, "")) ||
          typeof entry.description !== "string" ||
          entry.description.trim() === "" ||
          entry.description.length > 256
        ) {
          throw new Error(
            "command must be {name, description}: a name of a-z, 0-9 and _ (up to 32), and a description of up to 256 characters",
          );
        }
        command = { name: entry.name.replace(/^\//, ""), description: entry.description.trim() };
      }
      const id = text("id", 40);
      const mount = text("mount", 200);
      const title = text("title", 64);
      const isolation = text("isolation", 20);
      const expires = text("expires", 40);
      return {
        kind: "publish",
        ...(contents !== undefined ? { contents } : { dir: dir as string }),
        ...(id !== undefined && { id }),
        ...(mount !== undefined && { mount }),
        ...(map.replace === true && { replace: true }),
        ...(title !== undefined && { title }),
        ...(map.access !== undefined && map.access !== null && { access: map.access }),
        ...(isolation !== undefined && { isolation }),
        ...(expires !== undefined && { expires }),
        ...(command !== undefined && { command }),
      };
    }
    case "link": {
      const userId = integer("userId");
      if (userId !== undefined && userId <= 0) {
        throw new Error("userId must be a Telegram user id");
      }
      const chatId = integer("chatId");
      const threadId = integer("threadId");
      const linkText = text("text", 512);
      const param = text("param", 64);
      if (param !== undefined && !/^[A-Za-z0-9_-]+$/.test(param)) {
        throw new Error("param must be up to 64 of A-Z, a-z, 0-9, _ and -");
      }
      if (map.shared !== undefined && typeof map.shared !== "boolean") {
        throw new Error("shared must be true or false");
      }
      if (map.shared === true && (chatId === undefined || chatId >= 0 || userId !== undefined)) {
        throw new Error("shared goes with a group's chatId and no userId: anyone there may tap it");
      }
      return {
        kind: "link",
        app: app(),
        ...(userId !== undefined && { userId }),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(linkText !== undefined && { text: linkText }),
        ...(param !== undefined && { param }),
        ...(map.shared === true && { shared: true }),
      };
    }
    case "menu": {
      const userId = integer("userId");
      if (userId !== undefined && userId <= 0) {
        throw new Error("userId must be a Telegram user id: menu buttons are for private chats");
      }
      const id = text("app", 40);
      const menuText = text("text", 64);
      if (menuText !== undefined && menuText.trim() === "") {
        throw new Error("text must not be empty");
      }
      for (const flag of ["default", "list"]) {
        if (map[flag] !== undefined && typeof map[flag] !== "boolean") {
          throw new Error(`${flag} must be true or false`);
        }
      }
      const bot = map.default === true;
      const list = map.list === true;
      if (bot && userId !== undefined) {
        throw new Error("default is the bot-wide menu button: leave out userId");
      }
      if (list && (!bot || id !== undefined)) {
        throw new Error("list goes with default and no app: the button opens the list of apps");
      }
      if (id === undefined && !list && menuText !== undefined) {
        throw new Error("text is the app button's; without an app the default menu comes back");
      }
      return {
        kind: "menu",
        ...(id !== undefined && { app: id }),
        ...(userId !== undefined && { userId }),
        ...(menuText !== undefined && { text: menuText }),
        ...(bot && { default: true }),
        ...(list && { list: true }),
      };
    }
    case "direct_links":
      return { kind: "direct_links" };
    case "direct_link_set":
    case "direct_link_remove": {
      const name = text("name", 40);
      if (name === undefined || !DIRECT_LINK_NAME.test(name)) {
        throw new Error(
          "name must be the Mini App's short name from BotFather (3-30 of A-Z, a-z, 0-9 and _)",
        );
      }
      return map.kind === "direct_link_set"
        ? { kind: "direct_link_set", app: app(), name }
        : { kind: "direct_link_remove", name };
    }
    case "direct_link_setup":
      return { kind: "direct_link_setup", app: app() };
    case "discard":
      return { kind: "discard", app: app() };
    case "list":
      return { kind: "list" };
    case "reload": {
      const id = text("app", 40);
      return { kind: "reload", ...(id !== undefined && { app: id }) };
    }
    case "storage": {
      const ns = text("ns", 40);
      const nsError = checkNamespace(ns);
      if (nsError !== undefined) {
        throw new Error(`ns: ${nsError}`);
      }
      const op = map.op;
      if (typeof op !== "string" || !(STORAGE_OPS as readonly string[]).includes(op)) {
        throw new Error(`op must be one of ${STORAGE_OPS.join(", ")}`);
      }
      const key = text("key", 128);
      if (op !== "list" && checkStorageKey(key) !== undefined) {
        throw new Error(checkStorageKey(key));
      }
      const user = integer("user");
      if (user !== undefined && user <= 0) {
        throw new Error("user must be a Telegram user id");
      }
      const chat = integer("chat");
      if (chat === 0) {
        throw new Error("chat must be a Telegram chat id");
      }
      const thread = integer("thread");
      if (thread !== undefined && (thread <= 0 || chat === undefined)) {
        throw new Error("thread must be a topic's id, with its chat");
      }
      const chatInstance = text("chatInstance", 21);
      if (chatInstance !== undefined && !CHAT_INSTANCE.test(chatInstance)) {
        throw new Error("chatInstance must be Telegram's chat_instance (an integer, as text)");
      }
      if (chatInstance !== undefined && chat !== undefined) {
        throw new Error("give chat or chatInstance, not both");
      }
      if ((op === "set" || op === "append") && map.value === undefined) {
        throw new Error(`${op} needs a value (any JSON)`);
      }
      const by = integer("by");
      const prefix = text("prefix", 128);
      const limit = integer("limit");
      if (limit !== undefined && (limit < 1 || limit > STORAGE_LIST_LIMIT)) {
        throw new Error(`limit must be from 1 to ${STORAGE_LIST_LIMIT}`);
      }
      return {
        kind: "storage",
        app: app(),
        ns: ns as string,
        op: op as StorageOp,
        ...(op !== "list" && { key: key as string }),
        ...(user !== undefined && { user }),
        ...(chat !== undefined && { chat }),
        ...(thread !== undefined && { thread }),
        ...(chatInstance !== undefined && { chatInstance }),
        ...(map.value !== undefined && { value: map.value }),
        ...(by !== undefined && { by }),
        ...(prefix !== undefined && { prefix }),
        ...(limit !== undefined && { limit }),
      };
    }
    case "push": {
      const channel = text("channel", 40);
      if (
        channel === undefined ||
        (channel !== "app" && channel !== "user" && !CHANNEL_NAME.test(channel))
      ) {
        throw new Error(
          "channel must be app (everyone who may open the app), user (one person) or a name of a-z, 0-9 and - (up to 40, starting with a letter)",
        );
      }
      const type = text("type", 40);
      if (type === undefined || !EVENT_TYPE.test(type)) {
        throw new Error("type must be up to 40 of a-z, 0-9, _, . and -, starting with a letter");
      }
      if (map.data !== undefined) {
        const size = Buffer.byteLength(JSON.stringify(map.data) ?? "");
        if (size > MAX_PUSH_BYTES) {
          throw new Error(`data is ${size} bytes as JSON; at most ${MAX_PUSH_BYTES}`);
        }
      }
      const user = integer("user");
      if (user !== undefined && user <= 0) {
        throw new Error("user must be a Telegram user id");
      }
      if (channel === "user" && user === undefined) {
        throw new Error("the user channel needs user: whose pages get the event");
      }
      if (channel !== "user" && user !== undefined) {
        throw new Error("user is only for the user channel");
      }
      let access: RouteAccess | undefined;
      if (map.access !== undefined && map.access !== null) {
        if (channel === "app" || channel === "user") {
          throw new Error(`access is for named channels; ${channel} has its own`);
        }
        const errors: string[] = [];
        access = parseRouteAccess(map.access, "access", errors);
        if (errors.length > 0) {
          throw new Error(errors.join("; "));
        }
      }
      return {
        kind: "push",
        app: app(),
        channel,
        type,
        ...(map.data !== undefined && { data: map.data }),
        ...(user !== undefined && { user }),
        ...(access !== undefined && { access }),
      };
    }
    case "answer": {
      const request = text("request", 64);
      if (request === undefined || !REQUEST_ID.test(request)) {
        throw new Error("request is required: the request id the app request gave");
      }
      const status = map.status ?? 200;
      if (!(ANSWER_STATUSES as readonly unknown[]).includes(status)) {
        throw new Error(`status must be one of ${ANSWER_STATUSES.join(", ")}`);
      }
      if (map.body !== undefined) {
        const size = Buffer.byteLength(JSON.stringify(map.body) ?? "");
        if (size > MAX_ANSWER_BYTES) {
          throw new Error(`body is ${size} bytes as JSON; at most ${MAX_ANSWER_BYTES}`);
        }
      }
      const by = map.by;
      if (by !== undefined && !(MODEL_ROUTE_TYPES as readonly unknown[]).includes(by)) {
        throw new Error("by must be triage, delegate or agent");
      }
      return {
        kind: "answer",
        request,
        status: status as AnswerStatus,
        ...(map.body !== undefined && { body: map.body }),
        ...(by !== undefined && { by: by as ModelRouteType }),
      };
    }
    default:
      throw new Error(
        "kind must be publish, link, menu, discard, list, reload, storage, push, answer, direct_links, direct_link_set, direct_link_remove or direct_link_setup",
      );
  }
}

/**
 * Applies a JSON merge patch (RFC 7386): objects merge key by key, `null`
 * removes a key, anything else (arrays too) replaces. Neither input changes.
 */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return patch;
  }
  const out: Record<string, unknown> =
    target !== null && typeof target === "object" && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {};
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === null) {
      delete out[key];
    } else {
      out[key] = mergePatch(out[key], value);
    }
  }
  return out;
}
