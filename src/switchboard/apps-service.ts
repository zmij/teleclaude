import { createHash, randomBytes } from "node:crypto";
import { readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { AppPageDefinition, AppRouteAnswer, AppRouteRequest } from "../extension-sdk/index.js";
import {
  type AppAccess,
  type AppInfo,
  type AppRequestEvent,
  type AppRoute,
  type AppSpec,
  type AppsAction,
  type AppsConfig,
  type AppsOutcome,
  BEARER_TTL_MS,
  checkMount,
  DAY_MS,
  DEFAULT_RELAY_LIMITS,
  DEFAULT_UNUSED_AFTER_MS,
  DIRECT_LINK_MAIN,
  defaultMount,
  describeAccess,
  type ExtensionRouteType,
  idFromFolder,
  isModelHandler,
  LINKS_PER_HOUR,
  maySendTo,
  mergePatch,
  mountsOverlap,
  OWNER_LINKS_PER_HOUR,
  type PermanentAppConfig,
  parseAppSpec,
  parseAppsAction,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  TC_SEGMENT,
  TICKET_TTL_MS,
} from "../shared/apps.js";
import { type CodeCommandSpec, MAX_JSON_BODY } from "../shared/code-commands.js";
import { DEFAULT_UPLOAD_MAX_BYTES } from "../shared/one-shot-links.js";
import type { SenderAccess, Standing } from "../shared/protocol.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { MetricsRegistry } from "../shared/telemetry/metrics.js";
import type { Attributes } from "../shared/telemetry/otlp.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import { AppEvents, type EventAudience } from "./app-events.js";
import type { AppFiles } from "./app-files.js";
import { AppRequests, answerResponse } from "./app-requests.js";
import type { AppFile, AppLaunchChat, AppRecord, AppSession, AppStore } from "./app-store.js";
import {
  type Bearer,
  fileCapability,
  randomTokenKey,
  readBearer,
  readCapability,
  signBearer,
} from "./app-tokens.js";
import {
  checkFolder,
  copyFiles,
  readManifest,
  selectFiles,
  tempName,
  versionDigest,
  writeProvidedFiles,
} from "./apps-snapshot.js";
import type { AppRunContext, AppRunOutcome, CodeCommands } from "./code-commands.js";
import {
  type InitDataCheck,
  newChatToken,
  splitChatToken,
  splitStartParam,
  startParamOf,
  withChatToken,
} from "./init-data.js";
import { Relay, RelayError } from "./relay.js";
import type { AppButtonTarget } from "./store.js";
import type { TelegramLogin, TelegramLoginUser } from "./telegram-login.js";

/**
 * Mini Apps (#154): scratch apps sessions publish and permanent apps from
 * the config, served by the webhook listener (apps-http.ts). Keeps the
 * registry (in the store and in memory), takes snapshots, sends entry links
 * (the link never reaches a session), answers app commands, and discards
 * scratch apps that expire or go unused. See docs/apps.md.
 */

/**
 * How the person asking got access to an app, as the switchboard decided: the owner, their DM
 * and/or group access (`dm`, `group`, `both`), app-level access or more (`app`, the access map's
 * `app: true`), membership of a listed chat (`chat`), the app's `users` (`user`), or `any`
 * (an app open to any Telegram user). Their standing with the bot is apart ({@link Standing}).
 */
export type OpenerAccess = "owner" | "dm" | "group" | "both" | "app" | "chat" | "user" | "any";

/** Where an entry link goes; the switchboard sends it (app.ts), never a session. */
export interface LinkDelivery {
  userId: number;
  /** A group to send it to ephemerally; otherwise the person's private chat. */
  chatId?: number;
  threadId?: number;
  /** The ephemeral message (a command) it answers, if any. */
  replyToEphemeral?: number;
  text: string;
  button: string;
  url: string;
  /**
   * The app as a Telegram Mini App (its mount), for a `web_app` button in
   * the person's private chat; the entry link then becomes "Open in browser".
   */
  webApp?: { url: string; text: string };
}

/**
 * A direct link posted in a group (`app_link` with shared): one button
 * anyone there can tap; Telegram opens the app as a Mini App and each person
 * is checked when they sign in.
 */
export interface SharedLinkPost {
  chatId: number;
  threadId?: number;
  text: string;
  button: string;
  /** `https://t.me/<bot>/<name>?startapp=<app>[__<param>]`. */
  url: string;
}

/** The app route types extensions registered (docs/design/extensions.md). */
export interface ExtensionRoutes {
  types: () => ReadonlyMap<string, ExtensionRouteType>;
  handle: (type: string, request: AppRouteRequest) => Promise<AppRouteAnswer>;
  /** An extension's app page (`_tc/<extension>/<path>`), if one is registered. */
  page?: (extension: string, path: string) => AppPageDefinition | undefined;
}

export interface AppsDeps {
  config: AppsConfig;
  /** The listener's base path ("" or such as /tlc). */
  basePath: string;
  /** Where snapshots are kept (one folder per app, one per version). */
  dir: string;
  store: AppStore;
  ownerId: number;
  accessOf: (userId: number) => SenderAccess;
  /**
   * A person's standing with the bot (creators and app-level access included); without it,
   * what accessOf says (no creators, no app-level access).
   */
  standingOf?: (userId: number) => Standing;
  /** Whether a person is a member of a group (for `access.chats`); cached here 5 minutes. */
  isMember?: (chatId: number, userId: number) => Promise<boolean>;
  /** Sends an entry link; resolves with where it went, rejects with why not. */
  sendLink: (link: LinkDelivery) => Promise<string>;
  /**
   * Posts a shared direct link in a group; throws when the bot may not post
   * there. Without it (or without `direct-link`), shared links are refused.
   */
  postShared?: (post: SharedLinkPost) => Promise<void>;
  /** The bot's username, for direct links (unknown until it has asked Telegram). */
  botUsername?: () => string | undefined;
  /**
   * Sets a private chat's menu button (Bot API setChatMenuButton): the app as
   * a Mini App, or Telegram's default menu without one.
   */
  /** Sets a private chat's menu button, or without a chat the bot's default one. */
  setMenuButton?: (
    chatId: number | undefined,
    app: { text: string; url: string } | undefined,
  ) => Promise<void>;
  /** A notice to the owner (an app about to go, or gone). */
  notifyOwner: (text: string) => Promise<void>;
  /** Why a bot command name can't be an app's (configured, teleclaude's, the project's), or undefined. */
  commandTaken: (name: string) => string | undefined;
  /** App commands changed: the menus need publishing again. */
  onCommandsChange: () => void;
  /**
   * Hands a model route's request to the attached session (#156); false when
   * none is attached (the route then answers 503).
   */
  notifySession?: (event: AppRequestEvent) => boolean;
  /**
   * Checks a Telegram Mini App launch's initData (init-data.ts, with the
   * bot's key); without it, Mini App launches are refused.
   */
  checkInitData?: (raw: string, now: number) => InitDataCheck;
  /**
   * "Log In with Telegram" (telegram-login.ts), when `apps.telegram-login` is set;
   * without it, the apps' pages offer no such sign-in.
   */
  telegramLogin?: TelegramLogin;
  /**
   * Signs sandboxed apps' bearer tokens and file capabilities (app-tokens.ts,
   * from the bot token); without it a random key, so they end with the switchboard.
   */
  tokenKey?: Buffer;
  /** The route types extensions registered (docs/design/extensions.md#app-route-types). */
  extensionRoutes?: ExtensionRoutes;
  /** Model tools' results kept for the apps (docs/design/model-tools.md#results-for-apps-files-and-retention). */
  files?: AppFiles;
  events: Logger;
  now?: () => number;
  /** The home directory, which is never an app folder (tests set it). */
  home?: string;
  /** How often open event streams get a keep-alive line (tests shorten it). */
  heartbeatMs?: number;
  /**
   * Runs apps' server code (docs/apps.md#server-code): the code commands'
   * runner. Without it, code routes answer 503.
   */
  code?: Pick<CodeCommands, "appRequest">;
  /** The routes' server spans (docs/observability.md#traces); none: no spans. */
  tracer?: Tracer;
  /** The relay's counters (docs/design/app-rooms.md#access-and-trust); none: not counted. */
  metrics?: MetricsRegistry;
  /** How often relay sockets are pinged and their people checked (tests shorten it). */
  relayKeepAliveMs?: number;
}

/** A request to a code route, as the HTTP side checked it. */
export interface CodeRequest {
  request: string;
  method: "GET" | "POST";
  path?: string;
  query?: Record<string, string>;
  body?: unknown;
  /** The verified person (an entry link's session, or Telegram's signed launch data). */
  userId: number;
  /** Their app session's hash: what a relay ticket is bound to (docs/design/app-rooms.md). */
  session?: string;
  access: OpenerAccess;
  /** Their standing with the bot (docs/apps.md#standing); without it, worked out here. */
  standing?: Standing;
  /** The session's start parameter, as whoami gives it (signed, or the bot's own link's). */
  param?: string;
  launch?: AppLaunchChat;
}

/** How long a discarded app answers 410 before it is forgotten. */
export const DISCARDED_KEPT_MS = 7 * DAY_MS;
/** How often lifetimes and expired sessions are checked. */
export const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
/** How long a previous version's files stay, for requests still reading them. */
export const OLD_VERSION_GRACE_MS = 5000;
/** Group membership answers are remembered this long. */
const MEMBER_TTL_MS = 5 * 60 * 1000;
/** Last-use and session times are written at most this often per app and session. */
const TOUCH_EVERY_MS = 60_000;

export class AppsError extends Error {
  override name = "AppsError";
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export class AppsService {
  readonly #deps: AppsDeps;
  /** "Log In with Telegram" as it runs now: the start-up one, or a config reload's. */
  #telegramLogin: TelegramLogin | undefined;
  readonly #now: () => number;
  /** Apps by id, discarded ones included, as in the store. */
  readonly #apps = new Map<string, AppRecord>();
  readonly #links = new Map<number, number[]>();
  readonly #members = new Map<string, { member: boolean; at: number }>();
  readonly #touched = new Map<string, number>();
  /** People's first names and usernames, as Telegram last showed them (display only). */
  readonly #names = new Map<number, { firstName?: string; username?: string }>();
  readonly #timers = new Set<NodeJS.Timeout>();
  #sweepTimer: NodeJS.Timeout | undefined;
  /** Publishes run one at a time. */
  #queue: Promise<unknown> = Promise.resolve();

  /** Requests to model routes waiting for their answer (#156). */
  readonly requests: AppRequests;
  /** Open pages' event streams and the events they get (#157). */
  readonly channels: AppEvents;
  /** The app rooms' relay: pages' WebSockets and their groups (docs/design/app-rooms.md). */
  readonly relay: Relay;
  /** Named channels' access, per app, as the session set it (kept until the switchboard restarts). */

  readonly #tokenKey: Buffer;

  constructor(deps: AppsDeps) {
    this.#deps = deps;
    this.#telegramLogin = deps.telegramLogin;
    this.#now = deps.now ?? Date.now;
    this.#tokenKey = deps.tokenKey ?? randomTokenKey();
    this.channels = new AppEvents({
      now: () => this.#now(),
      ...(deps.heartbeatMs !== undefined && { heartbeatMs: deps.heartbeatMs }),
    });
    this.relay = new Relay({
      limits: () => this.#deps.config.relay ?? DEFAULT_RELAY_LIMITS,
      events: deps.events,
      now: () => this.#now(),
      ...(deps.relayKeepAliveMs !== undefined && { keepAliveMs: deps.relayKeepAliveMs }),
      ...(deps.metrics !== undefined && { metrics: deps.metrics }),
      alive: async (appId, session) => {
        const app = this.#apps.get(appId);
        if (app === undefined || app.discardedAt !== undefined) {
          return false;
        }
        return (await this.identifyHash(app, session)) !== undefined;
      },
    });
    this.requests = new AppRequests({
      notify: (event) => deps.notifySession?.(event) ?? false,
      now: () => this.#now(),
      answered: ({ app, by, ms }) =>
        deps.events.info("apps.answered", "a model route was answered", { app, by, ms }),
      asyncAnswered: ({ id, app, userId, answer }) => {
        const { status, body } = answerResponse(answer);
        this.channels.push(app, {
          channel: "user",
          type: "answer",
          data: { request: id, status, body },
          audience: { userId },
        });
      },
    });
    for (const app of deps.store.all()) {
      this.#apps.set(app.id, app);
    }
    // Apps published before they kept their own data may still declare the storage the
    // switchboard no longer has: they load without it (docs/apps.md#your-apps-data).
    for (const { app, ignored } of deps.store.legacyStorage()) {
      deps.events.warn("apps.storage_ignored", "an app declares storage, which is ignored", {
        app,
        ignored: ignored.join(", "),
      });
    }
  }

  get config(): AppsConfig {
    return this.#deps.config;
  }

  /**
   * The bot's upload limit (`apps.links.upload-max-size`, docs/one-shot-links.md): a route's
   * body without `limits.body`, and the most `limits.body` may be.
   */
  get maxBodyBytes(): number {
    return this.#deps.config.links?.uploadMaxBytes ?? DEFAULT_UPLOAD_MAX_BYTES;
  }

  /**
   * The most a route's request body may be: its `limits.body`, within the bot's upload limit,
   * and within what the JSON body can be read as (MAX_JSON_BODY).
   */
  bodyCap(route: AppRoute): number {
    const max = this.maxBodyBytes;
    return Math.min(route.limits.bodyBytes ?? max, max, MAX_JSON_BODY);
  }

  /** The route types the bot's extensions registered, and where their requests go. */
  get extensionRoutes(): ExtensionRoutes | undefined {
    return this.#deps.extensionRoutes;
  }

  /** Model tools' results kept for the apps, when the bot keeps them. */
  get files(): AppFiles | undefined {
    return this.#deps.files;
  }

  #routeTypes(): { routeTypes?: ReadonlyMap<string, ExtensionRouteType> } {
    const types = this.#deps.extensionRoutes?.types();
    return types === undefined || types.size === 0 ? {} : { routeTypes: types };
  }

  get basePath(): string {
    return this.#deps.basePath;
  }

  get events(): Logger {
    return this.#deps.events;
  }

  now(): number {
    return this.#now();
  }

  /** Takes the permanent apps' snapshots, drops leftovers, and starts the lifetime checks. */
  async start(): Promise<void> {
    await this.#serial(() => this.#syncPermanent());
    await this.#pruneFolders();
    await this.sweep();
    this.#sweepTimer = setInterval(() => {
      this.sweep().catch((error: unknown) => {
        this.#deps.events.warn("apps.sweep_failed", "checking the apps' lifetimes failed", {
          error: (error as Error).message,
        });
      });
    }, SWEEP_INTERVAL_MS);
    this.#sweepTimer.unref();
  }

  stop(): void {
    this.requests.stop();
    this.channels.stop();
    this.relay.close();
    clearInterval(this.#sweepTimer);
    for (const timer of this.#timers) {
      clearTimeout(timer);
    }
    this.#timers.clear();
  }

  /** Ends an app's event streams and relay sockets (discarded, moved, removed). */
  #closeApp(app: string): void {
    this.channels.closeApp(app);
    this.relay.closeApp(app);
  }

  /** Apps that are served. */
  live(): AppRecord[] {
    return [...this.#apps.values()].filter((app) => app.discardedAt === undefined);
  }

  /** Discarded apps not yet forgotten (their mounts answer 410). */
  discarded(): AppRecord[] {
    return [...this.#apps.values()].filter((app) => app.discardedAt !== undefined);
  }

  get(id: string): AppRecord | undefined {
    return this.#apps.get(id);
  }

  /** The folder an app's current version is served from. */
  versionDir(app: AppRecord): string {
    return path.join(this.#deps.dir, app.id, String(app.version));
  }

  /** The plain URL of an app (no secret in it). */
  url(app: { mount: string }): string {
    return `${this.#deps.config.publicUrl}${app.mount}`;
  }

  /**
   * The app's direct link, which opens it as a Mini App from any chat: its
   * own `/newapp` link `t.me/<bot>/<name>[?startapp=<param>]` when one is
   * recorded (direct_link_set), else
   * `t.me/<bot>?startapp=...` through the bot's main Mini App
   * (`direct-link: main-app`), or `t.me/<bot>/<name>?startapp=...` through a
   * `/newapp` Mini App; undefined without `direct-link` or before the bot
   * knows its username.
   *
   * With `postedIn`, the link is the one the switchboard posts in that chat
   * (and topic): the app's part of `startapp` starts with that chat's link
   * token (`<token>[__<param>]`), so a launch from it knows where it was
   * opened (docs/apps.md#links-that-know-their-chat).
   */
  directLink(
    app: { id: string },
    param?: string,
    postedIn?: { chatId: number; threadId?: number },
  ): string | undefined {
    const bot = this.#deps.botUsername?.();
    if (bot === undefined || bot === "") {
      return undefined;
    }
    const own = this.#deps.store.directLinkOf(app.id);
    const name = this.#deps.config.directLink;
    if (own === undefined && name === undefined) {
      return undefined;
    }
    if (postedIn !== undefined) {
      param = withChatToken(this.chatLinkToken(app.id, postedIn.chatId, postedIn.threadId), param);
    }
    // An app's own /newapp link (its Web App URL names the app, so the
    // start parameter carries only the app's param).
    if (own !== undefined) {
      return param === undefined || param === ""
        ? `https://t.me/${bot}/${own}`
        : `https://t.me/${bot}/${own}?startapp=${param}`;
    }
    if (name === undefined) {
      return undefined;
    }
    const start = startParamOf(app.id, param);
    return name === DIRECT_LINK_MAIN
      ? `https://t.me/${bot}?startapp=${start}`
      : `https://t.me/${bot}/${name}?startapp=${start}`;
  }

  /**
   * The link token of an app's links in a chat (and topic): the one issued
   * before, else a new one (random, so no one can make one up for a chat).
   */
  chatLinkToken(app: string, chatId: number, threadId?: number): string {
    const store = this.#deps.store;
    const known = store.chatLinkToken(app, chatId, threadId);
    if (known !== undefined) {
      return known;
    }
    const token = newChatToken();
    store.addChatLink(
      token,
      { app, chatId, ...(threadId !== undefined && { threadId }) },
      this.#now(),
    );
    return token;
  }

  /** Bot commands of scratch apps: name → description and app. */
  commands(): Map<string, { description: string; app: string }> {
    const out = new Map<string, { description: string; app: string }>();
    for (const app of this.live()) {
      if (app.command !== undefined) {
        out.set(app.command.name, { description: app.command.description, app: app.id });
      }
    }
    return out;
  }

  /** One line for status. */
  describe(): string {
    const live = this.live();
    const permanent = live.filter((app) => app.kind === "config").length;
    return `apps: ${live.length - permanent} scratch, ${permanent} permanent at ${this.#deps.config.publicUrl}`;
  }

  /** Runs a session's request. Throws AppsError with every reason it is refused. */
  /**
   * `publisher.operator`: the call comes from a session of the switchboard's own
   * OS user (not a sandbox's, nor another OS user's, local or remote). Only
   * such a publish may name environment variables (a code route's `env`): the
   * environment is the operator's to give. Default: not the operator's.
   */
  async run(
    action: AppsAction,
    by: string,
    publisher: { operator: boolean } = { operator: false },
  ): Promise<AppsOutcome> {
    switch (action.kind) {
      case "publish":
        return this.#serial(() => this.#publish(action, by, publisher.operator));
      case "link":
        return this.link(action);
      case "menu":
        return this.#menu(action);
      case "direct_links":
        return this.#directLinks();
      case "direct_link_set":
        return this.#setDirectLink(action.app, action.name);
      case "direct_link_remove":
        return this.#removeDirectLink(action.name);
      case "direct_link_setup":
        return this.#directLinkSetup(action.app);
      case "discard":
        return this.#serial(() => this.#discardBySession(action.app));
      case "list":
        return { summary: this.#listSummary(), apps: this.live().map((app) => this.info(app)) };
      case "reload":
        return this.#serial(() => this.#reload(action.app));
      case "push":
        return this.#push(action);
      case "answer":
        try {
          return {
            summary: this.requests.answer(
              action.request,
              { status: action.status, ...(action.body !== undefined && { body: action.body }) },
              action.by,
            ),
          };
        } catch (error) {
          throw new AppsError((error as Error).message);
        }
    }
  }

  /**
   * Runs `fn` in an HTTP server span (a route's request), its status code set
   * from the response when it is done. Without a tracer, a plain call.
   */
  async serverSpan(
    name: string,
    attributes: Attributes,
    res: { statusCode: number },
    fn: () => Promise<void>,
  ): Promise<void> {
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      await fn();
      return;
    }
    await tracer.withSpan(name, { kind: "server", attributes }, async (span) => {
      await fn();
      span.setAttribute("http.response.status_code", res.statusCode);
      if (res.statusCode >= 500) {
        span.fail(String(res.statusCode));
      }
    });
  }

  /**
   * Runs an app's server code for a request to a code route
   * (docs/apps.md#server-code), in the app's published folder: it keeps its
   * data in its own database (docs/apps.md#your-apps-data), sends live events, and posts
   * where the app was opened from (when Telegram said) or where its manifest's
   * `send` lists. Undefined when this switchboard runs no server code.
   */
  async runCode(
    app: AppRecord,
    route: string,
    spec: AppSpec["routes"][string],
    request: CodeRequest,
  ): Promise<AppRunOutcome | undefined> {
    const code = this.#deps.code;
    if (code === undefined || spec.handler.type !== "code") {
      return undefined;
    }
    const by = `app ${app.id}/${route}`;
    const run: CodeCommandSpec = {
      handler: {
        type: "code",
        dir: this.versionDir(app),
        run: spec.handler.run,
        args: [],
        ...(spec.handler.env !== undefined && { env: spec.handler.env }),
      },
      access: "access",
      limits: {
        rate: spec.limits.rate,
        timeoutMs: spec.limits.timeoutMs,
      },
    };
    const openedFrom = request.launch?.chatId;
    const openedIn = request.launch?.threadId;
    const context: AppRunContext = {
      // Its own app's only: the app's id is put over anything the code names.
      push: async (args) => {
        const action = parseAppsAction({ ...args, kind: "push", app: app.id });
        return (await this.run(action as AppsAction, by)).event;
      },
      maySend: (chat, thread) =>
        maySendTo(
          app.spec,
          openedFrom === undefined
            ? undefined
            : { chat: openedFrom, ...(openedIn !== undefined && { topic: openedIn }) },
          chat,
          thread,
        ),
      // Its own app's relay only (docs/design/app-rooms.md): the app's id is put over anything.
      relay: async (args) => this.#relayCall(app, request, args),
      // Its own app's results only, and only while they are kept.
      resultFile: (result, index) => this.#deps.files?.pathOf(app.id, result, index),
      ...(openedFrom !== undefined && { openedFrom }),
      ...(openedFrom !== undefined && openedIn !== undefined && { openedIn }),
    };
    const names = this.nameOf(request.userId);
    const launch = request.launch;
    this.#deps.events.info("apps.code_request", "an app's server code runs", {
      app: app.id,
      route,
      request: request.request,
    });
    return code.appRequest(
      run,
      {
        app: {
          id: app.id,
          title: app.title,
          version: app.version,
          url: this.url(app),
          route,
          method: request.method,
          ...(request.path !== undefined && { path: request.path }),
          ...(request.query !== undefined && { query: request.query }),
          ...(request.body !== undefined && { body: request.body }),
          request: request.request,
          ...(launch?.chatType !== undefined && { chatType: launch.chatType }),
          ...(launch?.chatInstance !== undefined && { chatInstance: launch.chatInstance }),
          ...(launch?.chatVia !== undefined && { chatVia: launch.chatVia }),
          ...(request.param !== undefined && { param: request.param }),
        },
        user: {
          id: request.userId,
          ...(names?.firstName !== undefined && { name: names.firstName }),
          ...(names?.username !== undefined && { username: names.username }),
          access: request.access,
          standing: request.standing ?? this.standingOf(request.userId),
        },
        ...(openedFrom !== undefined && {
          chat: {
            id: openedFrom,
            // A link token's chat may not be where the link was tapped (a forwarded
            // link): its type follows from its id, not from the launch data.
            type:
              launch?.chatVia === "link" ? chatTypeOfId(openedFrom) : (launch?.chatType ?? "group"),
          },
        }),
        ...(openedFrom !== undefined && openedIn !== undefined && { thread: openedIn }),
      },
      context,
    );
  }

  /**
   * A relay call of an app's server code (`tc.app.relay`): `admit` a ticket
   * for the run's own person and session, `evict`, `connections`, `send`.
   * Always its own app's.
   */
  async #relayCall(
    app: AppRecord,
    request: CodeRequest,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const group = args.group;
    const needGroup = (): string => {
      if (typeof group !== "string") {
        throw new AppsError("group must be a group's name (a-z, 0-9 and -)");
      }
      return group;
    };
    const user = args.user;
    if (user !== undefined && (typeof user !== "number" || !Number.isSafeInteger(user))) {
      throw new AppsError("user must be a Telegram user id");
    }
    try {
      switch (args.op) {
        case "admit": {
          // Only the run's own person, never one the page names.
          if (user !== undefined && user !== request.userId) {
            throw new AppsError("a ticket is for the run's own person (tc.invocation.user) only");
          }
          if (request.session === undefined) {
            throw new AppsError("this request has no app session to bind a ticket to");
          }
          if ((await this.openerAccess(app.spec.access, request.userId)) === undefined) {
            throw new AppsError(`${request.userId} may not open ${app.id}`);
          }
          const name = needGroup();
          const issued = this.relay.admit({
            app: app.id,
            user: request.userId,
            session: request.session,
            group: name,
          });
          this.#deps.events.info("apps.relay_ticket", "an app's code admitted a page to a group", {
            app: app.id,
            group: name,
          });
          return { ...issued, group: name };
        }
        case "evict":
          return { evicted: this.relay.evict(app.id, needGroup(), user as number | undefined) };
        case "connections":
          return {
            connections: this.relay.connections(
              app.id,
              group === undefined ? undefined : needGroup(),
            ),
          };
        case "send": {
          const conn = args.conn;
          if (conn !== undefined && typeof conn !== "string") {
            throw new AppsError("conn must be a connection's id");
          }
          return {
            delivered: this.relay.sendAsApp(app.id, needGroup(), args.data, {
              ...(user !== undefined && { to: user as number }),
              ...(conn !== undefined && { conn: conn as string }),
            }),
          };
        }
        default:
          throw new AppsError("op must be admit, evict, connections or send");
      }
    } catch (error) {
      if (error instanceof RelayError) {
        throw new AppsError(`${error.code}: ${error.message}`);
      }
      throw error;
    }
  }

  /** The session (or a helper) sends an event to an app's open pages. */
  async #push(action: Extract<AppsAction, { kind: "push" }>): Promise<AppsOutcome> {
    const app = this.#apps.get(action.app);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${action.app}`);
    }
    let audience: EventAudience = {};
    if (action.channel === "user") {
      const userId = action.user as number;
      if ((await this.openerAccess(app.spec.access, userId)) === undefined) {
        throw new AppsError(`${userId} may not open ${app.id}, so they have no pages to push to`);
      }
      audience = { userId };
    } else if (action.channel !== "app") {
      // A named channel's access is kept in the store (until the app goes).
      const access = action.access ?? this.#deps.store.channelAccess(app.id, action.channel);
      if (access === undefined) {
        throw new AppsError(
          `channel ${action.channel} is new: give its access (app, members, owner or a list of user ids)`,
        );
      }
      if (action.access !== undefined) {
        this.#deps.store.setChannelAccess(app.id, action.channel, access, this.#now());
      }
      audience = { access };
    }
    const { id, streams } = this.channels.push(app.id, {
      channel: action.channel,
      type: action.type,
      ...(action.data !== undefined && { data: action.data }),
      audience,
    });
    this.#deps.events.info("apps.pushed", "an event was pushed to an app", {
      app: app.id,
      channel: action.channel,
      type: action.type,
      streams,
    });
    return {
      summary:
        `Pushed ${action.type} on ${app.id}'s ${action.channel} channel (event ${id}); ` +
        (streams === 0
          ? "no open page may see it right now (it is kept 10 minutes for pages that reconnect)."
          : `${streams} open page(s) got it.`),
      event: { id, streams },
    };
  }

  /** A new version is served: open pages hear of it, and their people are checked again. */
  #announceVersion(app: AppRecord): void {
    this.channels.push(app.id, {
      channel: "_version",
      type: "version",
      data: { version: app.version },
    });
    void this.channels.recheck(app.id);
    void this.relay.recheck(app.id);
  }

  info(app: AppRecord): AppInfo {
    const bytes = Object.values(app.files).reduce((sum, file) => sum + file.size, 0);
    const discardAt =
      app.kind === "config"
        ? undefined
        : Math.min(
            app.spec.expiresAt ?? Number.POSITIVE_INFINITY,
            Math.max(app.updatedAt, app.lastUsedAt ?? 0) + this.#unusedAfter(),
          );
    return {
      id: app.id,
      kind: app.kind,
      title: app.title,
      mount: app.mount,
      url: this.url(app),
      version: app.version,
      access: describeAccess(app.spec.access),
      files: Object.keys(app.files).length,
      bytes,
      ...(app.command !== undefined && { command: `/${app.command.name}` }),
      ...(app.createdBy !== undefined && { createdBy: app.createdBy }),
      updatedAt: app.updatedAt,
      ...(app.lastUsedAt !== undefined && { lastUsedAt: app.lastUsedAt }),
      ...(discardAt !== undefined && Number.isFinite(discardAt) && { discardAt }),
    };
  }

  #unusedAfter(): number {
    return this.#deps.config.unusedAfterMs ?? DEFAULT_UNUSED_AFTER_MS;
  }

  /**
   * Notes a person's first name and username, from a message or a Mini App
   * launch, for `whoami`. Display data only: never used to decide anything.
   */
  noteUser(user: { id: number; firstName?: string; username?: string }): void {
    if (user.firstName === undefined && user.username === undefined) {
      return;
    }
    this.#names.delete(user.id);
    this.#names.set(user.id, {
      ...(user.firstName !== undefined && { firstName: user.firstName }),
      ...(user.username !== undefined && { username: user.username }),
    });
    if (this.#names.size > MAX_NAMES) {
      const oldest = this.#names.keys().next().value;
      if (oldest !== undefined) {
        this.#names.delete(oldest);
      }
    }
  }

  /** What `noteUser` last saw for a person, if anything. */
  nameOf(userId: number): { firstName?: string; username?: string } | undefined {
    return this.#names.get(userId);
  }

  #listSummary(): string {
    const live = this.live();
    if (live.length === 0) {
      return "No apps yet. Publish one with app_publish.";
    }
    return `${live.length} app(s)`;
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #publish(
    action: Extract<AppsAction, { kind: "publish" }>,
    by: string,
    operator: boolean,
  ): Promise<AppsOutcome> {
    const { config } = this.#deps;
    const now = this.#now();
    const folderError = await checkFolder(action.dir, this.#deps.home ?? homedir());
    if (folderError !== undefined) {
      throw new AppsError(folderError);
    }
    const read = await readManifest(action.dir);
    if ("error" in read) {
      throw new AppsError(read.error);
    }
    // On a republish the title, access, expiry and isolation carry over unless the call or
    // app.json gives new ones, as the mount does: a republish shouldn't quietly
    // lock people out.
    const manifest =
      read.manifest !== null && typeof read.manifest === "object" && !Array.isArray(read.manifest)
        ? (read.manifest as Record<string, unknown>)
        : {};
    const guessedId =
      action.id ??
      (typeof manifest.id === "string" ? manifest.id : idFromFolder(path.basename(action.dir)));
    const before = guessedId === undefined ? undefined : this.#apps.get(guessedId);
    const previous =
      before !== undefined && before.kind === "scratch" && before.discardedAt === undefined
        ? before
        : undefined;
    const kept = [
      // Owner-only is the default anyway: nothing worth saying.
      ...(previous !== undefined &&
      previous.spec.access !== "owner" &&
      action.access === undefined &&
      manifest.access === undefined
        ? ["access"]
        : []),
      // Path isolation is the default anyway.
      ...(previous?.spec.isolation === "sandbox" &&
      action.isolation === undefined &&
      manifest.isolation === undefined
        ? ["sandbox isolation"]
        : []),
      ...(previous?.spec.expiresAt !== undefined &&
      action.expires === undefined &&
      manifest.expires === undefined
        ? ["expiry"]
        : []),
    ];
    const parsed = parseAppSpec(
      read.manifest,
      {
        ...(action.id !== undefined && { id: action.id }),
        ...(action.title !== undefined && { title: action.title }),
        ...(action.access !== undefined && { access: action.access }),
        ...(action.isolation !== undefined && { isolation: action.isolation }),
        ...(action.expires !== undefined && { expires: action.expires }),
      },
      {
        folder: path.basename(action.dir),
        now,
        allowPublic: false,
        ...this.#routeTypes(),
        maxBodyBytes: this.maxBodyBytes,
        ...(previous !== undefined && {
          previous: {
            title: previous.spec.title,
            access: previous.spec.access,
            isolation: previous.spec.isolation,
            ...(previous.spec.expiresAt !== undefined && { expiresAt: previous.spec.expiresAt }),
          },
        }),
      },
    );
    const errors = "errors" in parsed ? [...parsed.errors] : [];
    const spec = "errors" in parsed ? undefined : parsed;
    const named = Object.entries(spec?.routes ?? {}).filter(
      ([, route]) => route.handler.type === "code" && route.handler.env !== undefined,
    );
    if (!operator && named.length > 0) {
      // An app's publisher never widens its code's reach past what the operator grants.
      errors.push(
        `code routes ${named.map(([name]) => name).join(", ")} name environment variables (env): the switchboard's environment is the operator's to give, so only a session of the switchboard's own OS user publishes an app with env`,
      );
    }
    const id = spec?.id ?? action.id;
    const existing = id === undefined ? undefined : this.#apps.get(id);
    if (existing?.kind === "config") {
      errors.push(`${id} is a permanent app from the config; sessions can't change it`);
    }
    const mount = action.mount ?? existing?.mount ?? (id !== undefined ? defaultMount(id) : "");
    const mountError = checkMount(mount);
    if (mountError !== undefined) {
      errors.push(mountError);
    }
    const replaced: AppRecord[] = [];
    if (mountError === undefined) {
      for (const other of this.live()) {
        if (other.id === id || !mountsOverlap(other.mount, mount)) {
          continue;
        }
        if (other.kind === "config") {
          errors.push(`mount ${mount} nests with ${other.mount}, permanent app ${other.id}'s`);
        } else if (other.mount === mount && action.replace === true) {
          replaced.push(other);
        } else if (other.mount === mount) {
          errors.push(`mount ${mount} is app ${other.id}'s; pass replace to take it over`);
        } else {
          errors.push(`mount ${mount} nests with ${other.mount}, app ${other.id}'s`);
        }
      }
    }
    if (existing === undefined || existing.discardedAt !== undefined) {
      const scratch = this.live().filter((app) => app.kind === "scratch").length - replaced.length;
      if (scratch >= config.maxApps) {
        errors.push(
          `the bot already serves ${scratch} scratch apps (max-apps ${config.maxApps}); discard one first`,
        );
      }
    }
    if (action.command !== undefined) {
      const taken = this.#deps.commandTaken(action.command.name);
      const other = this.live().find(
        (app) => app.id !== id && app.command?.name === action.command?.name,
      );
      if (taken !== undefined) {
        errors.push(`/${action.command.name}: ${taken}`);
      } else if (other !== undefined && !replaced.includes(other)) {
        errors.push(`/${action.command.name} already opens app ${other.id}`);
      }
    }
    if (spec === undefined || errors.length > 0) {
      throw new AppsError(errors.join("\n"));
    }
    const selection = await selectFiles(action.dir, spec, { maxBytes: config.maxAppBytes });
    if (selection.errors.length > 0) {
      throw new AppsError(selection.errors.join("\n"));
    }
    const appDir = path.join(this.#deps.dir, spec.id);
    const temp = path.join(appDir, tempName());
    const copied = await copyFiles(action.dir, selection.files, temp, config.maxAppBytes);
    if ("error" in copied) {
      throw new AppsError(copied.error);
    }
    const { files } = copied;
    const digest = versionDigest(files, spec);
    const command = action.command ?? existing?.command;
    const live = existing !== undefined && existing.discardedAt === undefined;
    if (
      live &&
      existing.digest === digest &&
      existing.mount === mount &&
      action.command === undefined
    ) {
      await rm(temp, { recursive: true, force: true });
      const kept: AppRecord = {
        ...existing,
        spec: {
          ...existing.spec,
          ...(spec.expiresAt !== undefined && { expiresAt: spec.expiresAt }),
        },
        updatedAt: now,
      };
      delete kept.warnedAt;
      this.#save(kept);
      return {
        summary: `${spec.id} is unchanged: still version ${existing.version} at ${this.url(existing)}`,
        app: this.info(kept),
        ...(selection.skipped.length > 0 && { skipped: selection.skipped }),
      };
    }
    const version = (existing?.version ?? 0) + 1;
    await rename(temp, path.join(appDir, String(version)));
    for (const other of replaced) {
      await this.#discard(other, `replaced by ${spec.id}`);
    }
    const moved = live && existing.mount !== mount;
    if (moved || (existing !== undefined && !live)) {
      // Sessions and links are scoped to the old path.
      this.#deps.store.revoke(spec.id);
    }
    const record: AppRecord = {
      id: spec.id,
      kind: "scratch",
      mount,
      title: spec.title,
      version,
      spec,
      files,
      digest,
      sourceDir: path.resolve(action.dir),
      ...(command !== undefined && { command }),
      createdBy: live ? (existing.createdBy ?? by) : by,
      createdAt: live ? existing.createdAt : now,
      updatedAt: now,
      ...(live && existing.lastUsedAt !== undefined && { lastUsedAt: existing.lastUsedAt }),
    };
    this.#save(record);
    if (live) {
      this.#dropLater(path.join(appDir, String(existing.version)));
    }
    if (moved) {
      this.#closeApp(spec.id);
    } else {
      this.#announceVersion(record);
    }
    if (command?.name !== existing?.command?.name || existing?.discardedAt !== undefined) {
      this.#deps.onCommandsChange();
    }
    this.#deps.events.info("apps.published", "an app was published", {
      app: spec.id,
      mount,
      version,
      files: Object.keys(files).length,
    });
    const notes: string[] = [];
    const modelRoutes = Object.entries(spec.routes).filter(([, route]) =>
      isModelHandler(route.handler),
    );
    if (modelRoutes.length > 0) {
      notes.push(
        `model routes ${modelRoutes.map(([name]) => name).join(", ")} come to this session (or its helpers) as app requests; answer each with app_answer. They answer 503 while no session is attached`,
      );
    }
    const codeRoutes = Object.entries(spec.routes).filter(
      ([, route]) => route.handler.type === "code",
    );
    if (codeRoutes.length > 0) {
      notes.push(
        `code routes ${codeRoutes.map(([name]) => name).join(", ")} run the app's server code from this version, as the owner's OS user (docs/apps.md#server-code); its files are never served`,
      );
    }
    if (moved) {
      notes.push(`moved from ${existing.mount}: earlier links and sessions ended`);
    }
    if (kept.length > 0 && spec.id === previous?.id) {
      notes.push(
        `kept the previous version's ${kept.join(", ")} (access: ${describeAccess(spec.access)}, isolation: ${spec.isolation}); pass access, expires or isolation to change them`,
      );
    }
    const first = !live || moved;
    return {
      summary:
        `${first ? "Published" : "Updated"} ${spec.id} version ${version} at ${this.url(record)}` +
        (first
          ? ". Send an entry link with app_link (the person opens it once; later versions need only a reload)."
          : '. Open pages get a version event (the SDK\'s reload: "auto" reloads them).'),
      app: this.info(record),
      ...(selection.skipped.length > 0 && { skipped: selection.skipped }),
      ...(notes.length > 0 && { notes }),
    };
  }

  #save(app: AppRecord): void {
    this.#deps.store.put(app);
    this.#apps.set(app.id, app);
  }

  #dropLater(folder: string): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }, OLD_VERSION_GRACE_MS);
    timer.unref();
    this.#timers.add(timer);
  }

  async #discardBySession(id: string): Promise<AppsOutcome> {
    const app = this.#apps.get(id);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${id}`);
    }
    if (app.kind === "config") {
      throw new AppsError(`${id} is a permanent app from the config; remove it there`);
    }
    await this.#discard(app, "discarded by the session");
    return {
      summary: `Discarded ${id}: ${this.url(app)} answers 410 now, its links and sessions ended.`,
    };
  }

  async #discard(app: AppRecord, reason: string): Promise<void> {
    const now = this.#now();
    this.#deps.store.discard(app.id, now, reason);
    const { command: _command, ...rest } = app;
    this.#apps.set(app.id, { ...rest, discardedAt: now, discardReason: reason });
    this.#closeApp(app.id);
    await rm(path.join(this.#deps.dir, app.id), { recursive: true, force: true });
    if (app.command !== undefined) {
      this.#deps.onCommandsChange();
    }
    this.#deps.events.info("apps.discarded", "an app was discarded", { app: app.id, reason });
  }

  async #reload(id: string | undefined): Promise<AppsOutcome> {
    if (id !== undefined && !this.#deps.config.permanent.some((app) => app.id === id)) {
      throw new AppsError(`${id} is not a permanent app; reload takes the config's apps`);
    }
    const results = await this.#syncPermanent(id);
    return {
      summary: results.length === 0 ? "No permanent apps in the config." : results.join("\n"),
      apps: this.live()
        .filter((app) => app.kind === "config")
        .map((app) => this.info(app)),
    };
  }

  /** Snapshots the config's apps (or one), and forgets permanent apps gone from it. */
  async #syncPermanent(only?: string): Promise<string[]> {
    const lines: string[] = [];
    const declared = new Set(this.#deps.config.permanent.map((app) => app.id));
    if (only === undefined) {
      for (const app of [...this.#apps.values()]) {
        if (app.kind === "config" && !declared.has(app.id)) {
          this.#deps.store.remove(app.id);
          this.#apps.delete(app.id);
          this.#closeApp(app.id);
          await rm(path.join(this.#deps.dir, app.id), { recursive: true, force: true });
        }
      }
    }
    for (const config of this.#deps.config.permanent) {
      if (only !== undefined && config.id !== only) {
        continue;
      }
      try {
        lines.push(await this.#snapshotPermanent(config));
      } catch (error) {
        const reason = (error as Error).message;
        lines.push(`${config.id}: not updated: ${reason}`);
        this.#deps.events.warn("apps.permanent_failed", "a permanent app could not be taken", {
          app: config.id,
          reason,
        });
      }
    }
    return lines;
  }

  async #snapshotPermanent(config: PermanentAppConfig): Promise<string> {
    const now = this.#now();
    const folderError = await checkFolder(config.dir, "/nonexistent-home");
    if (folderError !== undefined) {
      throw new Error(folderError);
    }
    const read = await readManifest(config.dir);
    if ("error" in read) {
      throw new Error(read.error);
    }
    // The config's manifest: patch goes over the folder's app.json, and the
    // result is validated as any manifest.
    const manifest =
      config.manifest === undefined ? read.manifest : mergePatch(read.manifest, config.manifest);
    const parsed = parseAppSpec(
      manifest,
      { id: config.id, title: config.title ?? config.id, access: config.access },
      {
        folder: path.basename(config.dir),
        now,
        allowPublic: true,
        ...this.#routeTypes(),
        maxBodyBytes: this.maxBodyBytes,
      },
    );
    if ("errors" in parsed) {
      const patched = config.manifest === undefined ? "" : " (with the config's manifest: patch)";
      throw new Error(`${parsed.errors.join("; ")}${patched}`);
    }
    const spec: AppSpec = { ...parsed, access: config.access };
    delete spec.expiresAt;
    const provided = config.files ?? {};
    const selection = await selectFiles(config.dir, spec, {
      maxBytes: this.#deps.config.maxAppBytes,
      provided: Object.fromEntries(
        Object.entries(provided).map(([name, text]) => [name, Buffer.byteLength(text, "utf8")]),
      ),
    });
    if (selection.errors.length > 0) {
      throw new Error(selection.errors.join("; "));
    }
    // A scratch app in the way of a permanent one goes: the config wins.
    for (const other of this.live()) {
      if (
        other.id !== config.id &&
        other.kind === "scratch" &&
        mountsOverlap(other.mount, config.mount)
      ) {
        await this.#discard(other, `permanent app ${config.id} takes ${config.mount}`);
        await this.#deps.notifyOwner(
          `App ${other.id} at ${this.url(other)} was discarded: permanent app ${config.id} takes ${config.mount}.`,
        );
      }
    }
    const existing = this.#apps.get(config.id);
    if (existing !== undefined && existing.kind !== "config") {
      await this.#discard(existing, "the config declares a permanent app of this id");
      this.#deps.store.remove(config.id);
      this.#apps.delete(config.id);
    }
    const current = this.#apps.get(config.id);
    const appDir = path.join(this.#deps.dir, config.id);
    const temp = path.join(appDir, tempName());
    const copied = await copyFiles(
      config.dir,
      selection.files.filter((file) => !Object.hasOwn(provided, file.rel)),
      temp,
      this.#deps.config.maxAppBytes,
    );
    if ("error" in copied) {
      throw new Error(copied.error);
    }
    let files: Record<string, AppFile>;
    try {
      files = { ...copied.files, ...(await writeProvidedFiles(provided, temp)) };
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw new Error(`writing the config's files failed: ${(error as Error).message}`);
    }
    const digest = versionDigest(files, spec);
    if (current !== undefined && current.digest === digest && current.mount === config.mount) {
      await rm(temp, { recursive: true, force: true });
      return `${config.id}: unchanged, version ${current.version} at ${this.url(current)}`;
    }
    const version = (current?.version ?? 0) + 1;
    await rename(temp, path.join(appDir, String(version)));
    if (current !== undefined && current.mount !== config.mount) {
      this.#deps.store.revoke(config.id);
    }
    const record: AppRecord = {
      id: config.id,
      kind: "config",
      mount: config.mount,
      title: spec.title,
      version,
      spec,
      files,
      digest,
      sourceDir: config.dir,
      createdBy: "config",
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      ...(current?.lastUsedAt !== undefined && { lastUsedAt: current.lastUsedAt }),
    };
    this.#save(record);
    if (current !== undefined) {
      this.#dropLater(path.join(appDir, String(current.version)));
      if (current.mount !== config.mount) {
        this.#closeApp(config.id);
      } else {
        this.#announceVersion(record);
      }
    }
    this.#deps.events.info("apps.permanent_taken", "a permanent app's snapshot was taken", {
      app: config.id,
      version,
    });
    return `${config.id}: version ${version} at ${this.url(record)}`;
  }

  /** Removes version folders that aren't served and copies left half-way. */
  async #pruneFolders(): Promise<void> {
    let ids: string[];
    try {
      ids = await readdir(this.#deps.dir);
    } catch {
      return;
    }
    for (const id of ids) {
      const app = this.#apps.get(id);
      const folder = path.join(this.#deps.dir, id);
      if (app === undefined || app.discardedAt !== undefined) {
        await rm(folder, { recursive: true, force: true });
        continue;
      }
      for (const name of await readdir(folder).catch(() => [] as string[])) {
        if (name !== String(app.version)) {
          await rm(path.join(folder, name), { recursive: true, force: true });
        }
      }
    }
  }

  /**
   * Expired and unused scratch apps go (the owner is told a day before an
   * unused one goes, and when it went); expired sessions and links end;
   * discarded apps are forgotten after a week.
   */
  async sweep(): Promise<void> {
    const now = this.#now();
    this.#deps.store.prune(now, SESSION_IDLE_MS, SESSION_MAX_MS);
    await this.#sweepFiles();
    const unusedAfter = this.#unusedAfter();
    for (const app of [...this.#apps.values()]) {
      if (app.discardedAt !== undefined) {
        if (now - app.discardedAt >= DISCARDED_KEPT_MS) {
          this.#deps.store.remove(app.id);
          this.#apps.delete(app.id);
        }
        continue;
      }
      if (app.kind !== "scratch") {
        continue;
      }
      const active = Math.max(app.updatedAt, app.lastUsedAt ?? 0);
      if (app.spec.expiresAt !== undefined && now >= app.spec.expiresAt) {
        await this.#discard(app, "expired");
        await this.#deps.notifyOwner(`App ${app.id} (${app.title}) expired and was discarded.`);
      } else if (now - active >= unusedAfter) {
        await this.#discard(app, "unused");
        await this.#deps.notifyOwner(
          `App ${app.id} (${app.title}) was discarded: nobody opened it for ${Math.round(unusedAfter / DAY_MS)} days.`,
        );
      } else if (now - active >= unusedAfter - DAY_MS && app.warnedAt === undefined) {
        this.#deps.store.markWarned(app.id, now);
        this.#apps.set(app.id, { ...app, warnedAt: now });
        await this.#deps.notifyOwner(
          `App ${app.id} (${app.title}) at ${this.url(app)} hasn't been opened for ` +
            `${Math.round((now - active) / DAY_MS)} days; it will be discarded tomorrow unless ` +
            "someone opens it or the session publishes it again.",
        );
      }
    }
  }

  /**
   * Model results whose keep ran out go, and those of apps the bot no longer knows (a discarded
   * app forgotten): checked again on the next sweep after the apps themselves.
   */
  async #sweepFiles(): Promise<void> {
    const files = this.#deps.files;
    if (files === undefined) {
      return;
    }
    try {
      const removed = await files.sweep((appId) => this.#apps.has(appId));
      if (removed > 0) {
        this.#deps.events.info("apps.files_swept", "model results past their keep were deleted", {
          count: removed,
        });
      }
    } catch (error) {
      this.#deps.events.warn("apps.files_sweep_failed", "sweeping the apps' model results failed", {
        error: (error as Error).message,
      });
    }
  }

  /** A person's standing with the bot (docs/apps.md#standing). */
  standingOf(userId: number): Standing {
    if (this.#deps.standingOf !== undefined) {
      return this.#deps.standingOf(userId);
    }
    return this.#deps.accessOf(userId);
  }

  /**
   * Whether (and how) a person may open an app; undefined: they may not. The app's own
   * lists (`users`, `chats`) and `any` admit people whatever their access to the bot (they are
   * explicit grants); `dm`, `group` and `app` need that standing (docs/apps.md#who-may-open-an-app).
   */
  async openerAccess(access: AppAccess, userId: number): Promise<OpenerAccess | undefined> {
    const bot = this.#deps.accessOf(userId);
    if (bot === "owner") {
      return "owner";
    }
    if (access === "owner") {
      return undefined;
    }
    if (access === "any") {
      return "any";
    }
    if (access === "public") {
      return bot === "none" ? undefined : bot;
    }
    if (access.users.includes(userId)) {
      return "user";
    }
    if (access.dm && (bot === "dm" || bot === "both")) {
      return "dm";
    }
    if (access.group && (bot === "group" || bot === "both")) {
      return "group";
    }
    // App-level access or more: anyone with access to the bot, a creator, or `/allow app`.
    if (access.app === true && this.standingOf(userId) !== "none") {
      return "app";
    }
    for (const chatId of access.chats) {
      if (await this.#isMember(chatId, userId)) {
        return "chat";
      }
    }
    return undefined;
  }

  async #isMember(chatId: number, userId: number): Promise<boolean> {
    const check = this.#deps.isMember;
    if (check === undefined) {
      return false;
    }
    const key = `${chatId}:${userId}`;
    const known = this.#members.get(key);
    const now = this.#now();
    if (known !== undefined && now - known.at < MEMBER_TTL_MS) {
      return known.member;
    }
    let member = false;
    try {
      member = await check(chatId, userId);
    } catch {
      member = false;
    }
    this.#members.set(key, { member, at: now });
    return member;
  }

  /** Counts a link for a person; returns minutes to wait when over the limit. */
  #rateLimit(userId: number): number | undefined {
    const now = this.#now();
    const limit = userId === this.#deps.ownerId ? OWNER_LINKS_PER_HOUR : LINKS_PER_HOUR;
    const recent = (this.#links.get(userId) ?? []).filter((at) => now - at < 3_600_000);
    if (recent.length >= limit) {
      this.#links.set(userId, recent);
      return Math.max(1, Math.ceil(((recent[0] as number) + 3_600_000 - now) / 60_000));
    }
    recent.push(now);
    this.#links.set(userId, recent);
    return undefined;
  }

  /** Sends a person an entry link (`app_link`); the result never holds the link. */
  async link(action: Extract<AppsAction, { kind: "link" }>): Promise<AppsOutcome> {
    const app = this.#apps.get(action.app);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${action.app}`);
    }
    if (action.shared === true) {
      return this.#linkShared(app, action);
    }
    const userId = action.userId ?? this.#deps.ownerId;
    if (action.chatId !== undefined && action.chatId > 0 && action.chatId !== userId) {
      throw new AppsError(
        "an entry link goes to the person's own private chat, or ephemerally in a group (chat_id of the group)",
      );
    }
    if ((await this.openerAccess(app.spec.access, userId)) === undefined) {
      throw new AppsError(
        `${userId} may not open ${app.id} (access: ${describeAccess(app.spec.access)}); change its access first`,
      );
    }
    const wait = this.#rateLimit(userId);
    if (wait !== undefined) {
      throw new AppsError(`too many entry links for ${userId}; try again in ${wait} min`);
    }
    const where = await this.#sendTicket(app, {
      userId,
      ...(action.chatId !== undefined && action.chatId < 0 && { chatId: action.chatId }),
      ...(action.threadId !== undefined && { threadId: action.threadId }),
      ...(action.text !== undefined && { text: action.text }),
      ...(action.param !== undefined && { param: action.param }),
    });
    return {
      summary: `Sent ${userId === this.#deps.ownerId ? "the owner" : userId} an entry link to ${app.id} (${where}); it works once, for 10 minutes.`,
    };
  }

  /** `app_link` with shared: one direct link in a group, for whoever there may open the app. */
  async #linkShared(
    app: AppRecord,
    action: Extract<AppsAction, { kind: "link" }>,
  ): Promise<AppsOutcome> {
    const chatId = action.chatId;
    if (chatId === undefined || chatId >= 0) {
      throw new AppsError("a shared link goes in a group: give the group's chat_id");
    }
    const post = this.#deps.postShared;
    // Checked before the link is made: a refused one issues no token.
    if (app.spec.access === "owner" && this.directLink(app) !== undefined) {
      throw new AppsError(
        `only the owner may open ${app.id}; change its access before sharing it in a group`,
      );
    }
    const url =
      post === undefined
        ? undefined
        : this.directLink(app, action.param, {
            chatId,
            ...(action.threadId !== undefined && { threadId: action.threadId }),
          });
    if (post === undefined || url === undefined) {
      throw new AppsError(
        this.#deps.config.directLink === undefined &&
          this.#deps.store.directLinkOf(app.id) === undefined
          ? `shared links need a Mini App: set apps.direct-link to main-app (the main Mini App), or record a /newapp link for ${app.id} (apps direct_link_setup; docs/apps.md)`
          : "the bot doesn't know its username yet; try again in a moment",
      );
    }
    // Shared links count against the group, like a person's links.
    const wait = this.#rateLimit(chatId);
    if (wait !== undefined) {
      throw new AppsError(`too many shared links in ${chatId}; try again in ${wait} min`);
    }
    try {
      await post({
        chatId,
        ...(action.threadId !== undefined && { threadId: action.threadId }),
        text:
          action.text ??
          `${app.title}: tap the button to open it here in Telegram (for those who may open it).`,
        button: `Open ${app.title}`.slice(0, 64),
        url,
      });
    } catch (error) {
      throw new AppsError(`the link could not be posted: ${(error as Error).message}`);
    }
    this.#deps.events.info("apps.link_shared", "a direct link was posted in a group", {
      app: app.id,
      chat_id: chatId,
    });
    return {
      summary: `Posted a direct link to ${app.id} in ${chatId}: anyone there may tap it, and each person is checked against its access (${describeAccess(app.spec.access)}) when it opens.`,
    };
  }

  async #sendTicket(
    app: AppRecord,
    target: {
      userId: number;
      chatId?: number;
      threadId?: number;
      replyToEphemeral?: number;
      text?: string;
      param?: string;
    },
  ): Promise<string> {
    const ticket = newToken();
    const hash = hashToken(ticket);
    this.#deps.store.addTicket(hash, {
      app: app.id,
      userId: target.userId,
      mount: app.mount,
      ...(target.param !== undefined && { param: target.param }),
      expiresAt: this.#now() + TICKET_TTL_MS,
    });
    try {
      const where = await this.#deps.sendLink({
        userId: target.userId,
        ...(target.chatId !== undefined && { chatId: target.chatId }),
        ...(target.threadId !== undefined && { threadId: target.threadId }),
        ...(target.replyToEphemeral !== undefined && { replyToEphemeral: target.replyToEphemeral }),
        text:
          target.text ??
          `${app.title}: tap the button to open it. The link works once, for 10 minutes.`,
        button: `Open ${app.title}`.slice(0, 64),
        url: `${this.#deps.config.publicUrl}/_tc/enter/${ticket}`,
        // A Mini App launch carries no parameter of ours, so only plain opens get one.
        ...(this.launches &&
          target.param === undefined && {
            webApp: {
              url: this.url(app),
              text:
                target.text ??
                `${app.title}: tap the button to open it here in Telegram. "Open in browser" works once, for 10 minutes.`,
            },
          }),
      });
      this.#deps.events.info("apps.link_sent", "an entry link was sent", {
        app: app.id,
        user_id: target.userId,
      });
      return where;
    } catch (error) {
      this.#deps.store.takeTicket(hash);
      throw new AppsError(`the link could not be sent: ${(error as Error).message}`);
    }
  }

  /**
   * Answers an app command (`/cats`): an entry link for a person who may
   * open the app, else a short refusal through `reply`. Never involves a
   * session.
   */
  async answerCommand(
    appId: string,
    from: {
      userId: number;
      chatId: number;
      threadId?: number;
      replyToEphemeral?: number;
      /** Only an app open to anyone (`access: any`): the person has no access to the bot. */
      anyOnly?: boolean;
    },
    reply: (text: string) => Promise<void>,
  ): Promise<void> {
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      await reply("That app isn't available right now.");
      return;
    }
    if (
      (from.anyOnly === true && app.spec.access !== "any") ||
      (await this.openerAccess(app.spec.access, from.userId)) === undefined
    ) {
      this.#deps.events.info("apps.command_refused", "an app command was refused", {
        app: app.id,
        user_id: from.userId,
      });
      await reply("Sorry, you can't open that app.");
      return;
    }
    const wait = this.#rateLimit(from.userId);
    if (wait !== undefined) {
      await reply(`Too many links in an hour; try again in ${wait} min.`);
      return;
    }
    try {
      await this.#sendTicket(app, {
        userId: from.userId,
        ...(from.chatId < 0 && { chatId: from.chatId }),
        ...(from.threadId !== undefined && { threadId: from.threadId }),
        ...(from.replyToEphemeral !== undefined && { replyToEphemeral: from.replyToEphemeral }),
      });
    } catch (error) {
      this.#deps.events.warn("apps.command_failed", "an app command's link could not be sent", {
        app: app.id,
        user_id: from.userId,
        error: (error as Error).message,
      });
      await reply(
        from.chatId < 0
          ? "I couldn't send you the link: start a private chat with me first, then try again."
          : "I couldn't send you the link; try again later.",
      );
    }
  }

  /** Redeems an entry link: a new session for its person, or why not. */
  async enter(
    ticket: string,
  ): Promise<{ app: AppRecord; token: string } | { status: number; message: string }> {
    const taken = this.#deps.store.takeTicket(hashToken(ticket));
    const gone = {
      status: 410,
      message: "This link was already used or has expired. Ask the bot for a new one.",
    };
    if (taken === undefined || taken.expiresAt <= this.#now()) {
      return gone;
    }
    const app = this.#apps.get(taken.app);
    if (app === undefined || app.discardedAt !== undefined || app.mount !== taken.mount) {
      return gone;
    }
    if ((await this.openerAccess(app.spec.access, taken.userId)) === undefined) {
      return { status: 403, message: "You may not open this app any more." };
    }
    const token = newToken();
    const now = this.#now();
    this.#deps.store.addSession(hashToken(token), {
      app: app.id,
      userId: taken.userId,
      ...(taken.param !== undefined && { param: taken.param }),
      createdAt: now,
      lastAt: now,
    });
    this.touch(app);
    this.#deps.events.info("apps.entered", "an entry link was used", {
      app: app.id,
      user_id: taken.userId,
    });
    return { app, token };
  }

  /** "Log In with Telegram", when the bot has it set up. */
  get telegramLogin(): TelegramLogin | undefined {
    return this.#telegramLogin;
  }

  /**
   * Turns "Log In with Telegram" on, replaces it or turns it off (undefined), as a config
   * reload does (`apps.telegram-login`); sign-ins under way with the one before end there.
   */
  setTelegramLogin(login: TelegramLogin | undefined): void {
    this.#telegramLogin = login;
  }

  /** Whether an app's pages offer "Log In with Telegram" (set up for the bot, not off for the app). */
  offersTelegramLogin(app: AppRecord): boolean {
    return this.#telegramLogin !== undefined && app.spec.signIn?.telegram !== false;
  }

  /**
   * Signs a person in from "Log In with Telegram" (the ID token is already
   * verified): access is decided as for an entry link, and the session is the
   * same kind. The app may have gone, or the person's access, since the
   * sign-in started.
   */
  async signInWithTelegram(
    appId: string,
    user: TelegramLoginUser,
  ): Promise<{ app: AppRecord; token: string } | { status: number; message: string }> {
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      return { status: 410, message: "This app isn't available any more." };
    }
    if (!this.offersTelegramLogin(app)) {
      return { status: 404, message: "This app doesn't offer signing in with Telegram." };
    }
    this.noteUser({
      id: user.userId,
      ...(user.name !== undefined && { firstName: user.name }),
      ...(user.username !== undefined && { username: user.username }),
    });
    if ((await this.openerAccess(app.spec.access, user.userId)) === undefined) {
      this.#deps.events.info("apps.telegram_login_refused", "a Telegram sign-in was refused", {
        app: app.id,
        user_id: user.userId,
        reason: "no access",
      });
      return { status: 403, message: `You may not open ${app.title}.` };
    }
    const token = newToken();
    const now = this.#now();
    this.#deps.store.addSession(hashToken(token), {
      app: app.id,
      userId: user.userId,
      createdAt: now,
      lastAt: now,
    });
    this.touch(app);
    this.#deps.events.info("apps.telegram_login", "a person signed in with Telegram", {
      app: app.id,
      user_id: user.userId,
    });
    return { app, token };
  }

  /**
   * Signs a person in from a Telegram Mini App launch (`<mount>_tc/auth`):
   * checks initData's signature and age, binds a link launch's `start_param`
   * to this app, decides access as for an entry link, and starts the same
   * kind of session.
   */
  async launch(
    app: AppRecord,
    raw: string,
    /**
     * What a launch's `start_param` is: `app` (it names the app, as `/_tc/launch`
     * links and app buttons make it), `param` (only the app's param: the app's
     * own `/newapp` link, whose URL names the app) or `ignore`.
     */
    startParamIs: "app" | "param" | "ignore" = "app",
  ): Promise<
    { token: string; userId: number } | { status: number; code: string; message: string }
  > {
    const check = this.#deps.checkInitData;
    if (check === undefined) {
      return { status: 404, code: "not_found", message: "Mini App launches are not set up" };
    }
    const checked = check(raw, this.#now());
    if (!checked.ok) {
      this.#deps.events.info("apps.launch_refused", "a Mini App launch was refused", {
        app: app.id,
        reason: checked.reason,
      });
      return {
        status: 401,
        code: "unauthorized",
        message: `launch data refused: ${checked.reason}`,
      };
    }
    const { userId, startParam, chat, chatType, chatInstance } = checked.data;
    this.noteUser({ id: userId, ...nameFields(checked.data) });
    const kind = chatType ?? chat?.type;
    const launch: AppLaunchChat = {
      ...(chat !== undefined && { chatId: chat.id, chatVia: "telegram" as const }),
      ...(kind !== undefined && { chatType: kind }),
      ...(chatInstance !== undefined && { chatInstance }),
    };
    let param: string | undefined;
    if (startParam !== undefined && startParamIs === "param") {
      param = this.#takeChatToken(app, startParam, launch);
      param = param !== undefined && /^[A-Za-z0-9_-]{1,64}$/.test(param) ? param : undefined;
    } else if (startParam !== undefined && startParamIs === "app") {
      const split = splitStartParam(startParam);
      if (split.app !== app.id) {
        return { status: 403, code: "forbidden", message: "this launch is for another app" };
      }
      param = split.param === undefined ? undefined : this.#takeChatToken(app, split.param, launch);
    }
    if ((await this.openerAccess(app.spec.access, userId)) === undefined) {
      this.#deps.events.info("apps.launch_refused", "a Mini App launch was refused", {
        app: app.id,
        user_id: userId,
        reason: "no access",
      });
      return { status: 403, code: "forbidden", message: "you may not open this app" };
    }
    const token = newToken();
    const now = this.#now();
    this.#deps.store.addSession(hashToken(token), {
      app: app.id,
      userId,
      ...(param !== undefined && param !== "" && { param }),
      createdAt: now,
      lastAt: now,
      telegram: true,
      ...(Object.keys(launch).length > 0 && { launch }),
    });
    this.touch(app);
    this.#deps.events.info("apps.launched", "a Mini App launch signed someone in", {
      app: app.id,
      user_id: userId,
      chat_via: launch.chatVia ?? "none",
    });
    return { token, userId };
  }

  /**
   * The app's part of a launch's signed `start_param`, without the link token
   * it starts with when that is one of this app's: the launch is then opened
   * from the token's chat and topic (over what Telegram's launch data said).
   * Anything else is the app's own, returned untouched.
   */
  #takeChatToken(app: AppRecord, param: string, launch: AppLaunchChat): string | undefined {
    const split = splitChatToken(param);
    if (split === undefined) {
      return param;
    }
    const link = this.#deps.store.chatLink(split.token);
    if (link === undefined || link.app !== app.id) {
      return param;
    }
    launch.chatId = link.chatId;
    launch.chatVia = "link";
    if (link.threadId === undefined) {
      delete launch.threadId;
    } else {
      launch.threadId = link.threadId;
    }
    return split.param;
  }

  /**
   * Signs a person in from a direct link: the bot's launcher
   * (`/_tc/launch`, the main Mini App or a shared `/newapp` one), whose
   * signed `start_param` names the app (it can name nothing else), or an
   * app's own launcher (`/_tc/launch/<app>`, `via`, the Web App URL of that
   * app's `/newapp` link), where the path names the app and `start_param`
   * is only its param. The person is checked as by launch(). A launch
   * naming no app (the main Mini App opened from the bot's profile or menu),
   * or naming one that isn't there or this person may not open, gets the
   * apps this person may open (none they may not); `chosen` then opens one
   * of them, checked as by launch().
   */
  async launchByLink(
    raw: string,
    chosen?: string,
    via?: string,
  ): Promise<
    | { app: AppRecord; token: string; userId: number }
    | { choose: { id: string; title: string }[]; userId: number }
    | { status: number; code: string; message: string }
  > {
    const check = this.#deps.checkInitData;
    if (check === undefined) {
      return { status: 404, code: "not_found", message: "Mini App launches are not set up" };
    }
    const checked = check(raw, this.#now());
    if (!checked.ok) {
      this.#deps.events.info("apps.launch_refused", "a direct-link launch was refused", {
        reason: checked.reason,
      });
      return {
        status: 401,
        code: "unauthorized",
        message: `launch data refused: ${checked.reason}`,
      };
    }
    const { startParam, userId } = checked.data;
    this.noteUser({ id: userId, ...nameFields(checked.data) });
    const choose = async () => {
      const list: { id: string; title: string }[] = [];
      for (const app of this.live()) {
        if ((await this.openerAccess(app.spec.access, userId)) !== undefined) {
          list.push({ id: app.id, title: app.title });
        }
      }
      list.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
      return { choose: list, userId };
    };
    const opens = async (id: string): Promise<AppRecord | undefined> => {
      const app = this.#apps.get(id);
      return app !== undefined &&
        app.discardedAt === undefined &&
        (await this.openerAccess(app.spec.access, userId)) !== undefined
        ? app
        : undefined;
    };
    if (via !== undefined) {
      // The app's own launcher: an app that is gone, or one this person may
      // not open, looks the same as no app at all (nothing leaks).
      if (chosen === undefined || chosen === via) {
        const app = await opens(via);
        if (app === undefined) {
          return choose();
        }
        const outcome = await this.launch(app, raw, "param");
        return "status" in outcome ? outcome : { app, ...outcome };
      }
      const app = await opens(chosen);
      if (app === undefined) {
        return { status: 404, code: "not_found", message: "there is no such app (any more)" };
      }
      const outcome = await this.launch(app, raw, "ignore");
      return "status" in outcome ? outcome : { app, ...outcome };
    }
    let appId: string;
    if (startParam !== undefined) {
      appId = splitStartParam(startParam).app;
      if (chosen !== undefined && chosen !== appId) {
        return { status: 403, code: "forbidden", message: "this launch is for another app" };
      }
    } else if (chosen === undefined) {
      return choose();
    } else {
      appId = chosen;
    }
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      return { status: 404, code: "not_found", message: "there is no such app (any more)" };
    }
    const outcome = await this.launch(app, raw);
    return "status" in outcome ? outcome : { app, ...outcome };
  }

  /** The bot's launcher, or an app's own (the Web App URL of its `/newapp` link). */
  launcherUrl(app?: { id: string }): string {
    const base = `${this.#deps.config.publicUrl}/_tc/launch`;
    return app === undefined ? base : `${base}/${app.id}`;
  }

  /**
   * How an app button (`{text, app}` in `buttons`) goes out in a chat: the
   * Mini App itself in a private chat; elsewhere the app's direct link when
   * one is set up, else a button whose press sends the presser their own
   * entry link (as the app's command does). A direct link carries the chat's
   * (and topic's) link token, so the app knows where it was opened from.
   * Throws AppsError for an unknown app.
   */
  appButton(appId: string, chatId: number, threadId?: number): AppButtonTarget {
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${appId}`);
    }
    if (chatId > 0 && this.launches) {
      return { web_app: { url: this.url(app) } };
    }
    const direct = this.directLink(app, undefined, {
      chatId,
      ...(threadId !== undefined && { threadId }),
    });
    return direct === undefined ? "press" : { url: direct };
  }

  /**
   * Sets (or, without an app, resets) a private chat's menu button, or with
   * `default` the bot's own: what every private chat without a button of its
   * own shows. The bot's button opens an app through its launcher (each
   * person is checked when it opens), or with `list` the list of apps.
   */
  async #menu(action: Extract<AppsAction, { kind: "menu" }>): Promise<AppsOutcome> {
    const setMenuButton = this.#deps.setMenuButton;
    if (setMenuButton === undefined) {
      throw new AppsError("this bot can't set menu buttons");
    }
    if (action.default === true) {
      return this.#defaultMenu(setMenuButton, action);
    }
    const userId = action.userId ?? this.#deps.ownerId;
    const who = userId === this.#deps.ownerId ? "the owner's" : `${userId}'s`;
    if (action.app === undefined) {
      await setMenuButton(userId, undefined);
      return { summary: `Reset ${who} menu button to the bot's default.` };
    }
    const app = this.#apps.get(action.app);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${action.app}`);
    }
    if (!this.launches) {
      throw new AppsError(
        "Mini App launches aren't set up, so a menu button couldn't sign anyone in",
      );
    }
    if ((await this.openerAccess(app.spec.access, userId)) === undefined) {
      throw new AppsError(
        `${userId} may not open ${app.id} (access: ${describeAccess(app.spec.access)}); change its access first`,
      );
    }
    const text = action.text ?? app.title.slice(0, 64);
    await setMenuButton(userId, { text, url: this.url(app) });
    this.#deps.events.info("apps.menu_set", "a chat's menu button opens an app", {
      app: app.id,
      user_id: userId,
    });
    return {
      summary: `${who[0]?.toUpperCase()}${who.slice(1)} menu button "${text}" now opens ${app.id} inside Telegram.`,
    };
  }

  async #defaultMenu(
    setMenuButton: NonNullable<AppsDeps["setMenuButton"]>,
    action: Extract<AppsAction, { kind: "menu" }>,
  ): Promise<AppsOutcome> {
    const overrides =
      "Private chats given a button of their own (menu with a userId) keep it until it is reset.";
    if (action.app === undefined && action.list !== true) {
      await setMenuButton(undefined, undefined);
      return { summary: `Reset the bot's menu button to Telegram's default. ${overrides}` };
    }
    if (!this.launches) {
      throw new AppsError(
        "Mini App launches aren't set up, so a menu button couldn't sign anyone in",
      );
    }
    if (action.list === true) {
      const text = action.text ?? "Apps";
      await setMenuButton(undefined, { text, url: this.launcherUrl() });
      this.#deps.events.info("apps.menu_set", "the bot's menu button opens the list of apps", {});
      return {
        summary: `The bot's menu button "${text}" now opens the list of apps each person may open. ${overrides}`,
      };
    }
    const app = this.#apps.get(action.app as string);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${action.app}`);
    }
    const text = action.text ?? app.title.slice(0, 64);
    // Through the app's launcher: someone who may not open it gets the apps
    // they may open instead of an error.
    await setMenuButton(undefined, { text, url: this.launcherUrl(app) });
    this.#deps.events.info("apps.menu_set", "the bot's menu button opens an app", {
      app: app.id,
    });
    return {
      summary: `The bot's menu button "${text}" now opens ${app.id} in every private chat (access: ${describeAccess(app.spec.access)}; others see the apps they may open). ${overrides}`,
    };
  }

  /** `apps direct_links`: the recorded /newapp links. */
  #directLinks(): AppsOutcome {
    const bot = this.#deps.botUsername?.();
    const links = this.#deps.store.directLinks().map((link) => {
      const app = this.#apps.get(link.app);
      const discarded = app === undefined || app.discardedAt !== undefined;
      return {
        name: link.name,
        app: link.app,
        ...(bot !== undefined && bot !== "" && { url: `https://t.me/${bot}/${link.name}` }),
        ...(discarded && { discarded: true }),
      };
    });
    if (links.length === 0) {
      return {
        summary:
          "No /newapp direct links are recorded (direct_link_setup explains how to make one).",
        directLinks: [],
      };
    }
    const lines = links.map(
      (link) =>
        `- ${link.url ?? link.name} → ${link.app}${link.discarded === true ? " (the app is gone: the link opens the list of apps until it is back)" : ""}`,
    );
    return {
      summary: `${links.length} direct link(s):\n${lines.join("\n")}`,
      directLinks: links,
    };
  }

  /** `apps direct_link_set`: records the /newapp link the owner made for an app. */
  #setDirectLink(appId: string, name: string): AppsOutcome {
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${appId}`);
    }
    if (name === DIRECT_LINK_MAIN || name === this.#deps.config.directLink) {
      throw new AppsError(
        `${name} is the bot's shared Mini App (apps.direct-link), not a link of ${appId}'s own`,
      );
    }
    const before = this.#deps.store.directLinks().find((link) => link.name === name);
    this.#deps.store.setDirectLink(name, app.id, this.#now());
    this.#deps.events.info("apps.direct_link_set", "a direct link was recorded", {
      app: app.id,
      name,
    });
    const bot = this.#deps.botUsername?.();
    const url = bot === undefined || bot === "" ? name : `https://t.me/${bot}/${name}`;
    const used = this.#deps.store.directLinkOf(app.id);
    return {
      summary:
        `Recorded ${url} → ${app.id}${before !== undefined && before.app !== app.id ? ` (it was ${before.app}'s)` : ""}. ` +
        `Its Web App URL in BotFather must be ${this.launcherUrl(app)}.` +
        (used === name
          ? ` Links and buttons to ${app.id} now use it.`
          : ` ${app.id}'s links keep using ${used}, recorded earlier.`),
    };
  }

  /** `apps direct_link_remove`: forgets a recorded link. */
  #removeDirectLink(name: string): AppsOutcome {
    if (!this.#deps.store.removeDirectLink(name)) {
      throw new AppsError(`no direct link ${name} is recorded`);
    }
    this.#deps.events.info("apps.direct_link_removed", "a direct link was forgotten", { name });
    return {
      summary: `Forgot the direct link ${name}. It still exists in Telegram until it is deleted in BotFather (/myapps); opened, it shows the list of apps.`,
    };
  }

  /** `apps direct_link_setup`: what the owner does in BotFather for an app's own link. */
  #directLinkSetup(appId: string): AppsOutcome {
    const app = this.#apps.get(appId);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new AppsError(`there is no app ${appId}`);
    }
    if (!this.launches) {
      throw new AppsError(
        "Mini App launches aren't set up, so a direct link couldn't sign anyone in",
      );
    }
    const bot = this.#deps.botUsername?.();
    const at = bot === undefined || bot === "" ? "the bot" : `@${bot}`;
    const url = this.launcherUrl(app);
    const steps = [
      `A direct link of its own for ${app.id} ("${app.title}"), made in BotFather (the Bot API can't):`,
      `1. In @BotFather send /newapp and choose ${at}.`,
      `2. Give a title (e.g. ${app.title}) and a short description.`,
      "3. Upload a 640x360 photo (or a 320x180, 640x360 or 960x540 GIF); /empty skips the GIF.",
      `4. Web App URL: ${url}`,
      `5. Choose the short name (3-30 of A-Z, a-z, 0-9 and _): the link is t.me/${bot ?? "<bot>"}/<name>.`,
      "6. Send the short name back, so the session records it: apps direct_link_set with the app and the name.",
      "Each person who opens it is checked against the app's access; someone who may not open it gets the apps they may open.",
    ];
    return { summary: steps.join("\n") };
  }

  /** Whether Mini App launches can sign people in. */
  get launches(): boolean {
    return this.#deps.checkInitData !== undefined;
  }

  /** The person a session cookie stands for, if it is current and they still have access. */
  async identify(
    app: AppRecord,
    token: string,
  ): Promise<
    { session: AppSession; access: OpenerAccess; standing: Standing; hash: string } | undefined
  > {
    return this.identifyHash(app, hashToken(token));
  }

  /** As identify, by the session's hash (what bearer tokens and file capabilities carry). */
  async identifyHash(
    app: AppRecord,
    hash: string,
  ): Promise<
    { session: AppSession; access: OpenerAccess; standing: Standing; hash: string } | undefined
  > {
    const session = this.#deps.store.session(hash);
    const now = this.#now();
    if (session === undefined || session.app !== app.id) {
      return undefined;
    }
    if (now - session.lastAt >= SESSION_IDLE_MS || now - session.createdAt >= SESSION_MAX_MS) {
      this.#deps.store.endSession(hash);
      return undefined;
    }
    const access = await this.openerAccess(app.spec.access, session.userId);
    if (access === undefined) {
      this.#deps.store.endSession(hash);
      return undefined;
    }
    const key = `session:${hash}`;
    if (now - (this.#touched.get(key) ?? 0) >= TOUCH_EVERY_MS) {
      this.#touched.set(key, now);
      this.#deps.store.slideSession(hash, now);
    }
    return { session, access, standing: this.standingOf(session.userId), hash };
  }

  /** A sandboxed app's bearer token for a session, for the app's current version. */
  bearer(app: AppRecord, hash: string): { token: string; expiresAt: number } {
    const expiresAt = this.#now() + BEARER_TTL_MS;
    return {
      token: signBearer(this.#tokenKey, {
        app: app.id,
        version: app.version,
        session: hash,
        expiresAt,
      }),
      expiresAt,
    };
  }

  /** A bearer token's contents when it is signed, current and this app's. */
  readBearer(app: AppRecord, token: string): Bearer | undefined {
    const bearer = readBearer(this.#tokenKey, token, this.#now());
    return bearer?.app === app.id ? bearer : undefined;
  }

  /** Where a session's view of a sandboxed app is served: `<base><mount>_tc/s/<capability>/`. */
  sandboxPage(app: AppRecord, hash: string): string {
    return `${this.#deps.basePath}${app.mount}${TC_SEGMENT}/s/${fileCapability(this.#tokenKey, app.id, hash)}/`;
  }

  /** The session hash a file capability names, when it is this app's. */
  readCapability(app: AppRecord, capability: string): string | undefined {
    return readCapability(this.#tokenKey, app.id, capability);
  }

  endSession(hash: string): void {
    this.#deps.store.endSession(hash);
    this.#touched.delete(`session:${hash}`);
  }

  /** Records that an app was used (at most once a minute). */
  touch(app: AppRecord): void {
    const now = this.#now();
    const key = `app:${app.id}`;
    if (now - (this.#touched.get(key) ?? 0) < TOUCH_EVERY_MS) {
      return;
    }
    this.#touched.set(key, now);
    this.#deps.store.touch(app.id, now);
    const current = this.#apps.get(app.id);
    if (current !== undefined) {
      const { warnedAt: _warned, ...rest } = current;
      this.#apps.set(app.id, { ...rest, lastUsedAt: now });
    }
  }
}

/** A chat's type as its id tells it: people's chats are positive, `-100…` ids supergroups. */
function chatTypeOfId(id: number): string {
  return id > 0 ? "private" : id <= -1_000_000_000_000 ? "supergroup" : "group";
}

/** How many people's names `noteUser` keeps (least recently seen go first). */
const MAX_NAMES = 10_000;

function nameFields(data: { firstName?: string; username?: string }): {
  firstName?: string;
  username?: string;
} {
  return {
    ...(data.firstName !== undefined && { firstName: data.firstName }),
    ...(data.username !== undefined && { username: data.username }),
  };
}
