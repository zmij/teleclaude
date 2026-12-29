/**
 * The apps' access log and its telemetry (docs/observability.md#app-requests): every request
 * the apps' web server handles gives one `apps.request` record, counts on the apps' metrics,
 * and is one server span, the root of the request's trace. What a request was (its app, the
 * kind of thing it asked for, who asked) is noted on the request's {@link AppAccessNote} as the
 * handlers find it out; what was sent (the status, the body's bytes, the first byte's time) is
 * taken from the response as it goes out, and the request is recorded when the response
 * finishes or its connection closes, so an event stream or a long download is measured to its
 * end.
 *
 * Never recorded: query strings, bodies, cookies, tokens, an entry link's ticket or a sandboxed
 * session's capability (both are in the path, and are replaced there), OIDC codes or states.
 */
import type { ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import type { AppAccessLogLevel } from "../shared/apps.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { Counter, Histogram, MetricsRegistry } from "../shared/telemetry/metrics.js";
import type { Attributes } from "../shared/telemetry/otlp.js";
import { type Span, Tracer } from "../shared/telemetry/traces.js";
import type { AppRecord } from "./app-store.js";

/**
 * What a request asked for: an app's `file`, one of its `route`s, the client library's
 * endpoints (`sdk`: whoami, version, events, logout, token, requests, files, sign-in, the
 * library itself), a sign-in (`auth`: an entry link, "Log In with Telegram", a Mini App
 * launch's sign-in), the launcher (`launch`), an extension's `page`, the rooms' `relay`, or
 * anything else (`other`: a bad path, an unknown or discarded app, a redirect).
 */
export type AppRequestKind =
  | "file"
  | "route"
  | "sdk"
  | "auth"
  | "launch"
  | "page"
  | "relay"
  | "other";

/** How a person signs in to an app. */
export type AppSignInMethod = "entry-link" | "launch" | "telegram-login";

/** What a request was, as the handlers find it out. */
export interface AppAccessNote {
  readonly method: string;
  /** The path as recorded: the base path and the request's, secrets replaced. */
  readonly path: string;
  readonly started: number;
  readonly span: Span;
  kind: AppRequestKind;
  app?: AppRecord;
  /** The route's template, low in cardinality (`/tlc/apps/demo/_tc/api/{name}`'s like). */
  route?: string;
  /** An extension page's extension. */
  extension?: string;
  /** The person behind the request's app session (none: anonymous). */
  userId?: number;
  access?: string;
  /** The request signs someone in this way: its status is the sign-in's outcome. */
  signIn?: AppSignInMethod;
  /** The handling failed with this (its span's error). */
  error?: string;
  /** The status as its headers went out. */
  sent?: number;
  /** The body's bytes sent. */
  bytes: number;
  /** When the first byte went out (performance.now()). */
  firstByte?: number;
  /** Recorded already. */
  ended: boolean;
}

/** How a request ended, for its record. */
export interface AppRequestEnd {
  status: number;
  /** The client went away before the response's end. */
  aborted?: boolean;
}

/**
 * The status recorded for a request whose client went away before any of its answer was sent
 * (nginx's "client closed request").
 */
export const CLIENT_CLOSED = 499;

/** Seconds; app requests are mostly quick, a model route's may wait for its answer. */
const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

/** The longest path recorded; longer ones are cut. */
const MAX_PATH = 256;

export interface AppsAccessDeps {
  events: Logger;
  tracer?: Tracer;
  metrics?: MetricsRegistry;
  /** People's ids on the request counter (`include-user-ids`). */
  includeUserIds?: boolean;
  /** The access log's level (`apps.access-log`); default info. */
  level?: AppAccessLogLevel;
}

/**
 * A request's path with its secrets replaced: an entry link's ticket
 * (`_tc/enter/<ticket>`) and a sandboxed session's capability (`_tc/s/<capability>/`); cut to
 * {@link MAX_PATH} characters.
 */
export function recordedPath(path: string): string {
  const replaced = path
    .replace(/\/_tc\/enter\/[^/]*/, "/_tc/enter/{ticket}")
    .replace(/\/_tc\/s\/[^/]*/, "/_tc/s/{capability}");
  return replaced.length > MAX_PATH ? `${replaced.slice(0, MAX_PATH)}…` : replaced;
}

/** An app's kind as recorded: published by a session for a while, or the config's. */
export function appKindOf(app: AppRecord | undefined): "temporary" | "permanent" | "none" {
  return app === undefined ? "none" : app.kind === "config" ? "permanent" : "temporary";
}

function statusClass(status: number): string {
  return status >= 100 && status < 600 ? `${Math.floor(status / 100)}xx` : "other";
}

/** A sign-in's outcome, from its answer's status. */
function signInOutcome(status: number): string {
  if (status >= 200 && status < 300) {
    return "ok";
  }
  switch (status) {
    case 400:
    case 401:
      return "invalid";
    case 403:
      return "refused";
    case 404:
    case 410:
      return "gone";
    case 429:
      return "rate_limited";
    default:
      return "failed";
  }
}

export class AppsAccess {
  readonly #deps: AppsAccessDeps;
  readonly #tracer: Tracer;
  readonly #metrics: { requests: Counter; duration: Histogram; signIns: Counter } | undefined;
  /** The people seen per app since the last snapshot (the users gauge resets when read). */
  #users = new Map<string, Set<number>>();
  #level: AppAccessLogLevel;
  /** Requests begun and not yet recorded. */
  #open = 0;

  constructor(deps: AppsAccessDeps) {
    this.#deps = deps;
    this.#level = deps.level ?? "info";
    this.#tracer = deps.tracer ?? new Tracer({ enabled: false });
    const r = deps.metrics;
    if (r === undefined) {
      return;
    }
    this.#metrics = {
      requests: r.counter({
        name: "teleclaude.apps.requests",
        description:
          "Requests the apps' web server handled, by app, app kind, request kind and status class",
        unit: "{request}",
      }),
      duration: r.histogram(
        {
          name: "teleclaude.apps.request.duration",
          description:
            "Time from a request's arrival to its response's end, by app, request kind and status class",
          unit: "s",
        },
        DURATION_BUCKETS,
      ),
      signIns: r.counter({
        name: "teleclaude.apps.sign_ins",
        description: "Sign-ins to apps, by app, method and outcome",
        unit: "{sign_in}",
      }),
    };
    r.gauge(
      {
        name: "teleclaude.apps.users",
        description: "Distinct people who used each app since the previous snapshot",
        unit: "{user}",
      },
      () => {
        const users = this.#users;
        this.#users = new Map();
        return [...users].map(([app, ids]) => ({ value: ids.size, attributes: { app } }));
      },
    );
  }

  /** The access log's level; a config reload changes it (`apps.access-log`). */
  get level(): AppAccessLogLevel {
    return this.#level;
  }

  set level(level: AppAccessLogLevel) {
    this.#level = level;
  }

  /** Requests begun and not yet recorded (open event streams among them). */
  get open(): number {
    return this.#open;
  }

  /**
   * Starts a request's record, and its span: a new trace's root, current for everything its
   * handling does ({@link run}).
   */
  begin(method: string, path: string): AppAccessNote {
    const span = this.#tracer.start(method, {
      kind: "server",
      parent: null,
      attributes: { "http.request.method": method },
    });
    this.#open += 1;
    return {
      method,
      path: recordedPath(path),
      started: performance.now(),
      span,
      kind: "other",
      bytes: 0,
      ended: false,
    };
  }

  /** Runs a request's handling with its span current (a code route's run is its child). */
  run<T>(note: AppAccessNote, fn: () => T): T {
    return this.#tracer.run(note.span, fn);
  }

  /**
   * Watches a request's response: the status as its headers go out, the body's bytes (none for
   * HEAD, 204 and 304, which carry no body), the first byte's time; and records the request
   * when the response finishes, or when its connection closes first (aborted).
   */
  watch(note: AppAccessNote, res: ServerResponse): void {
    const head = note.method === "HEAD";
    const writeHead = res.writeHead as (...args: unknown[]) => ServerResponse;
    const write = res.write as (...args: unknown[]) => boolean;
    const end = res.end as (...args: unknown[]) => ServerResponse;
    const flushHeaders = res.flushHeaders;
    const firstByte = (): void => {
      note.firstByte ??= performance.now();
    };
    const count = (chunk: unknown, encoding: unknown): void => {
      if (head || note.sent === 204 || note.sent === 304) {
        return;
      }
      if (typeof chunk === "string") {
        note.bytes += Buffer.byteLength(
          chunk,
          typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8",
        );
      } else if (chunk instanceof Uint8Array) {
        note.bytes += chunk.byteLength;
      }
    };
    // Node sends implicit headers through writeHead too (ServerResponse's _implicitHeader).
    res.writeHead = function (this: ServerResponse, ...args: unknown[]) {
      const result = writeHead.apply(this, args);
      note.sent = this.statusCode;
      return result;
    } as ServerResponse["writeHead"];
    res.write = function (this: ServerResponse, ...args: unknown[]) {
      const result = write.apply(this, args);
      firstByte();
      count(args[0], args[1]);
      return result;
    } as ServerResponse["write"];
    res.end = function (this: ServerResponse, ...args: unknown[]) {
      const ended = this.writableEnded;
      const result = end.apply(this, args);
      if (!ended) {
        firstByte();
        count(args[0], args[1]);
      }
      return result;
    } as ServerResponse["end"];
    res.flushHeaders = function (this: ServerResponse) {
      flushHeaders.call(this);
      firstByte();
    };
    res.once("finish", () => this.#closed(note, res, false));
    res.once("close", () => this.#closed(note, res, !res.writableFinished));
  }

  #closed(note: AppAccessNote, res: ServerResponse, aborted: boolean): void {
    const status = note.sent ?? (res.headersSent ? res.statusCode : CLIENT_CLOSED);
    this.end(note, { status, aborted });
  }

  /**
   * Ends a request (once): its record, its counts and its span. A watched response ends here by
   * itself; a WebSocket upgrade, which has no response, as soon as its socket is taken or
   * refused.
   */
  end(note: AppAccessNote, how: AppRequestEnd): void {
    if (note.ended) {
      return;
    }
    note.ended = true;
    this.#open -= 1;
    const { status } = how;
    const aborted = how.aborted === true;
    const seconds = (performance.now() - note.started) / 1000;
    const ttfb =
      note.firstByte === undefined ? undefined : Math.round(note.firstByte - note.started);
    const app = note.app;
    const appId = app?.id ?? "none";
    const appKind = appKindOf(app);
    const access = note.access ?? "anonymous";
    if (this.#level !== "off") {
      this.#deps.events[this.#level]("apps.request", "an app request was answered", {
        method: note.method,
        path: note.path,
        status,
        kind: note.kind,
        app: appId,
        app_kind: appKind,
        ...(app !== undefined && {
          isolation: app.spec.isolation,
          public: app.spec.access === "public",
        }),
        ...(note.extension !== undefined && { extension: note.extension }),
        ...(note.userId !== undefined && { user_id: note.userId }),
        access,
        ms: Math.round(seconds * 1000),
        ...(ttfb !== undefined && { ttfb_ms: ttfb }),
        bytes: note.bytes,
        ...(aborted && { aborted: true }),
      });
    }

    const metrics = this.#metrics;
    if (metrics !== undefined) {
      const statusClassOf = statusClass(status);
      metrics.requests.add(1, {
        app: appId,
        app_kind: appKind,
        kind: note.kind,
        status_class: statusClassOf,
        ...(this.#deps.includeUserIds === true && {
          user: note.userId === undefined ? "anonymous" : String(note.userId),
        }),
      });
      metrics.duration.record(seconds, {
        app: appId,
        kind: note.kind,
        status_class: statusClassOf,
      });
      if (note.signIn !== undefined) {
        metrics.signIns.add(1, {
          app: appId,
          method: note.signIn,
          outcome: signInOutcome(status),
        });
      }
    }
    // The people with an app session (a sign-in counts once they use it).
    if (note.userId !== undefined && note.access !== undefined && app !== undefined) {
      const ids = this.#users.get(app.id) ?? new Set<number>();
      ids.add(note.userId);
      this.#users.set(app.id, ids);
    }

    const span = note.span;
    if (note.route !== undefined) {
      span.updateName(`${note.method} ${note.route}`);
      span.setAttribute("http.route", note.route);
    }
    const attributes: Attributes = {
      "http.response.status_code": status,
      "http.response.body.size": note.bytes,
      ...(ttfb !== undefined && { "teleclaude.app.ttfb_ms": ttfb }),
      ...(aborted && { "teleclaude.app.aborted": true }),
      "teleclaude.app.request": note.kind,
      ...(app !== undefined && { "teleclaude.app": app.id, "teleclaude.app.kind": appKind }),
      ...(note.extension !== undefined && { "teleclaude.app.extension": note.extension }),
      "teleclaude.app.access": access,
      ...(this.#deps.includeUserIds === true &&
        note.userId !== undefined && { "teleclaude.app.user": note.userId }),
    };
    span.setAttributes(attributes);
    if (note.error !== undefined) {
      span.fail(note.error);
    } else if (status >= 500) {
      span.fail(String(status));
    }
    span.end();
  }
}
