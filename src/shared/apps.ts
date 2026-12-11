/**
 * Mini Apps (#153; this part #154): small web apps a session publishes and
 * the sidecar serves on the webhook listener, and permanent apps declared in
 * the config. Pure rules shared by the config parser, the IPC protocol and
 * the sidecar: mounts, ids, file names, the manifest, access and the CSP.
 * See docs/apps.md (and the design, docs/design/apps-sdk.md).
 */

/** Who may open an app (apart from the owner, who always may). */
export type AppAccess =
  | "owner"
  | "public"
  | { users: number[]; dm: boolean; group: boolean; chats: number[] };

/** Only `path` is served so far; `sandbox` comes with #160, `origin` later. */
export type AppIsolation = "path";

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

/** A route an app declares; only `static-json` is answered so far. */
export interface AppRoute {
  method: "GET" | "POST";
  handler:
    | { type: "static-json"; file: string }
    /** Parsed and kept; answered 501 until their parts land (#155, #156). */
    | { type: "storage" | "triage" | "delegate" | "agent"; spec: Record<string, unknown> };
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
  /** Declared namespaces, kept for #155; not served yet. */
  storage?: Record<string, unknown>;
}

/** A permanent app in the config (`apps.permanent`). */
export interface PermanentAppConfig {
  id: string;
  mount: string;
  /** The folder its snapshot is taken from (absolute). */
  dir: string;
  title?: string;
  access: AppAccess;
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
  permanent: PermanentAppConfig[];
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

/** An entry link's lifetime, and a session's (sliding, and at most). */
export const TICKET_TTL_MS = 10 * 60 * 1000;
export const SESSION_IDLE_MS = DAY_MS;
export const SESSION_MAX_MS = 7 * DAY_MS;

/** Entry links per person per hour (app_link and app commands together); the owner gets more. */
export const LINKS_PER_HOUR = 5;
export const OWNER_LINKS_PER_HOUR = 30;

/** The path every sidecar page sits under, globally and inside each mount. */
export const TC_SEGMENT = "_tc";

/** Mount prefixes that are never an app's (under the base path). */
export const RESERVED_MOUNTS = ["/webhooks/", "/health/", "/_tc/"];

const MOUNT_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const APP_ID = /^[a-z][a-z0-9-]{2,39}$/;
const ROUTE_NAME = /^[a-z0-9-]{1,40}$/;
const FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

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
  if (value === "public") {
    return "public";
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { error: 'access must be "owner", "public" or {users, dm, group, chats}' };
  }
  const map = value as Record<string, unknown>;
  const unknown = Object.keys(map).filter(
    (key) => !["users", "dm", "group", "chats"].includes(key),
  );
  if (unknown.length > 0) {
    return { error: `access: unknown ${unknown.join(", ")} (users, dm, group, chats)` };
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
  for (const key of ["dm", "group"]) {
    if (map[key] !== undefined && typeof map[key] !== "boolean") {
      return { error: `access.${key} must be true or false` };
    }
  }
  return { users, dm: map.dm === true, group: map.group === true, chats };
}

/** One line for an access rule. */
export function describeAccess(access: AppAccess): string {
  if (typeof access === "string") {
    return access === "owner" ? "owner only" : "public";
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
  "routes",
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
  options: { folder: string; now: number; allowPublic: boolean },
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
  const rawTitle = overrides.title ?? map.title ?? id;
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
  let expiresAt: number | undefined;
  const expires = overrides.expires ?? map.expires;
  if (expires !== undefined) {
    const at = parseExpires(expires, options.now);
    if (typeof at === "string") {
      errors.push(at);
    } else {
      expiresAt = at;
    }
  }
  const csp = parseCsp(map.csp, errors);
  const access = parseAccess(overrides.access ?? map.access);
  if (typeof access === "object" && "error" in access) {
    errors.push(access.error);
  } else if (access === "public" && !options.allowPublic) {
    errors.push("access public is only for permanent apps declared in the config");
  }
  const isolation = overrides.isolation ?? map.isolation ?? "path";
  if (isolation !== "path") {
    errors.push(
      isolation === "sandbox" || isolation === "origin"
        ? `isolation ${isolation} is not available yet; use path (the default)`
        : "isolation must be path",
    );
  }
  let storage: Record<string, unknown> | undefined;
  if (map.storage !== undefined) {
    if (map.storage === null || typeof map.storage !== "object" || Array.isArray(map.storage)) {
      errors.push("storage must be an object of namespaces");
    } else {
      storage = map.storage as Record<string, unknown>;
    }
  }
  const routes = parseRoutes(map.routes, errors);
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
    isolation: "path",
    routes,
    ...(storage !== undefined && { storage }),
  };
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

function parseRoutes(value: unknown, errors: string[]): Record<string, AppRoute> {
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
    const method = route.method ?? "POST";
    if (method !== "GET" && method !== "POST") {
      errors.push(`${at}.method must be GET or POST`);
      continue;
    }
    const handler = route.handler as Record<string, unknown> | null | undefined;
    if (handler === null || typeof handler !== "object" || Array.isArray(handler)) {
      errors.push(`${at}.handler must be an object with a type`);
      continue;
    }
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
        routes[name] = { method, handler: { type: "static-json", file } };
        break;
      }
      case "storage":
      case "triage":
      case "delegate":
      case "agent":
        routes[name] = { method, handler: { type: handler.type, spec: route } };
        break;
      case "external":
        errors.push(`${at}: external handlers are not available yet`);
        break;
      default:
        errors.push(`${at}.handler.type must be static-json, storage, triage, delegate or agent`);
    }
  }
  return routes;
}

/**
 * The Content-Security-Policy of a `path` app's documents: its own mount,
 * the SDK and Telegram's script, plus what its manifest allows.
 */
export function appCsp(publicUrl: string, mount: string, csp: AppCsp): string {
  const own = `${publicUrl}${mount}`;
  const list = (...sources: (string | false)[]): string =>
    sources.filter((source): source is string => source !== false).join(" ");
  const directives = [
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

/** What a session asks of the apps (the `apps` request). */
export type AppsAction =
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
    }
  | { kind: "discard"; app: string }
  | { kind: "list" }
  | { kind: "reload"; app?: string };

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
}

const COMMAND_NAME = /^[a-z0-9_]{1,32}$/;

/** Validates an `apps` action from the wire. Throws Error with a reason. */
export function parseAppsAction(value: unknown): AppsAction {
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
      if (dir === undefined || !dir.startsWith("/")) {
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
        dir,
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
      return {
        kind: "link",
        app: app(),
        ...(userId !== undefined && { userId }),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(linkText !== undefined && { text: linkText }),
        ...(param !== undefined && { param }),
      };
    }
    case "discard":
      return { kind: "discard", app: app() };
    case "list":
      return { kind: "list" };
    case "reload": {
      const id = text("app", 40);
      return { kind: "reload", ...(id !== undefined && { app: id }) };
    }
    default:
      throw new Error("kind must be publish, link, discard, list or reload");
  }
}
