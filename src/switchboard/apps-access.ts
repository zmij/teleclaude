/**
 * The apps' access log and its telemetry (docs/observability.md#app-requests): every request
 * the apps' web server handles gives one `apps.request` record, counts on the apps' metrics,
 * and is one server span. What a request was (its app, the kind of thing it asked for, who
 * asked) is noted on the request's {@link AppAccessNote} as the handlers find it out.
 *
 * Never recorded: query strings, bodies, cookies, tokens, an entry link's ticket or a sandboxed
 * session's capability (both are in the path, and are replaced there), OIDC codes or states.
 */
import { performance } from "node:perf_hooks";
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
}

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

  constructor(deps: AppsAccessDeps) {
    this.#deps = deps;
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
          description: "Time the apps' web server took to answer, by app and request kind",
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

  /** Starts a request's record, and its span. */
  begin(method: string, path: string): AppAccessNote {
    const span = this.#tracer.start(method, {
      kind: "server",
      attributes: { "http.request.method": method },
    });
    return { method, path: recordedPath(path), started: performance.now(), span, kind: "other" };
  }

  /** Runs a request's handling with its span current (a code route's run is its child). */
  run<T>(note: AppAccessNote, fn: () => Promise<T>): Promise<T> {
    return this.#tracer.run(note.span, fn);
  }

  /** Ends a request: its record, its counts and its span. */
  end(note: AppAccessNote, status: number): void {
    const seconds = (performance.now() - note.started) / 1000;
    const app = note.app;
    const appId = app?.id ?? "none";
    const appKind = appKindOf(app);
    const access = note.access ?? "anonymous";
    this.#deps.events.info("apps.request", "an app request was answered", {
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
    });

    const metrics = this.#metrics;
    if (metrics !== undefined) {
      metrics.requests.add(1, {
        app: appId,
        app_kind: appKind,
        kind: note.kind,
        status_class: statusClass(status),
        ...(this.#deps.includeUserIds === true && {
          user: note.userId === undefined ? "anonymous" : String(note.userId),
        }),
      });
      metrics.duration.record(seconds, { app: appId, kind: note.kind });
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
      "teleclaude.app.request": note.kind,
      ...(app !== undefined && { "teleclaude.app": app.id, "teleclaude.app.kind": appKind }),
      ...(note.extension !== undefined && { "teleclaude.app.extension": note.extension }),
      "teleclaude.app.access": access,
      ...(this.#deps.includeUserIds === true &&
        note.userId !== undefined && { "teleclaude.app.user": note.userId }),
    };
    span.setAttributes(attributes);
    if (status >= 500) {
      span.fail(String(status));
    }
    span.end();
  }
}
