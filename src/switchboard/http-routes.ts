import { type Readable, Transform, type TransformCallback } from "node:stream";
import type {
  EndpointAnswer,
  EndpointDefinition,
  EndpointRequest,
} from "../extension-sdk/index.js";
import { HEALTH_PATH, TELEGRAM_WEBHOOK_PATH } from "../shared/webhooks.js";

/**
 * Routes on the bot's listener (`webhooks:`), under its base path: the one
 * registry the listener (webhook-server.ts) asks before the Mini Apps.
 *
 * A route is an extension's endpoint (`EndpointDefinition`: a path, its
 * methods, a body cap, a handler that gets the whole body) or a **streamed
 * route**, whose handler reads the body itself as a stream, with a cap of
 * its own per request (uploads: docs/one-shot-links.md). So far only the
 * core registers streamed routes; extensions' endpoints are kept in their
 * host (extensions.ts) and checked against the same reserved paths.
 *
 * Reserved for teleclaude itself: `/_tc/...` (its own pages, the apps'
 * launcher and the one-shot links), `/health`, and `/webhooks/telegram` (the
 * bot's own updates, `telegram.updates: webhook`); apps' mounts are checked when
 * a request comes (they come and go), and an app holding a path wins over
 * anyone else's route there.
 */

/** Who registers a route: the core, or an extension by name. */
export type RouteOwner = "core" | { extension: string };

/** Paths only the core may register under. */
const CORE_PREFIX = "/_tc/";

/** Why `owner` may not register a route at `path`, or undefined. */
export function routeProblem(path: string, owner: RouteOwner): string | undefined {
  if (!path.startsWith("/") || path.includes("..") || path.includes("//") || path.length > 200) {
    return `a route's path starts with / and has no empty or .. segments (${path})`;
  }
  if (!/^(\/[A-Za-z0-9._~-]+)+$/.test(path)) {
    return `a route's path is made of A-Z, a-z, 0-9, ., _, ~ and - segments (${path})`;
  }
  if (owner === "core") {
    return undefined;
  }
  if (path === HEALTH_PATH || path === "/_tc" || path.startsWith(CORE_PREFIX)) {
    return `${path} is teleclaude's own (/health and /_tc/ are reserved)`;
  }
  if (path === TELEGRAM_WEBHOOK_PATH) {
    return `${path} is teleclaude's own: Telegram delivers the bot's updates there`;
  }
  return undefined;
}

/** A streamed request: everything an endpoint gets but the body, which the handler reads. */
export interface StreamRequest extends Omit<EndpointRequest, "body"> {
  /** The Content-Length the client declared, if any. */
  length?: number;
  /**
   * The body as a stream that fails with {@link BodyTooLarge} once it grows
   * past `cap` bytes, or past the declared Content-Length. Read it once.
   */
  body: (cap: number) => Readable;
  /** Drains and drops the body (an answer given without reading it). */
  discard: () => void;
}

/**
 * A route whose body is streamed to its handler (never buffered whole): for
 * bodies far larger than an endpoint's (uploads). The listener checks the
 * method, `Content-Length` against `maxBodyBytes` (and that one is given,
 * with `requireLength`), and drops a request whose body stalls for
 * `idleMs`; the handler sets the request's own cap when it reads.
 */
export interface StreamRouteDefinition {
  body: "stream";
  path: string;
  /** Also the paths one plain segment under it, as an endpoint's `under`. */
  under?: boolean;
  methods: readonly ("GET" | "HEAD" | "POST" | "PUT")[];
  /** The largest body any request may declare (413 before the handler). */
  maxBodyBytes: number;
  /** Requests with a body must declare its length (411 otherwise). */
  requireLength?: boolean;
  /** How long the body may stall before the request is dropped (default 60 s). */
  idleMs?: number;
  handle: (request: StreamRequest) => Promise<EndpointAnswer>;
}

/** A route: an endpoint (its body read whole) or a streamed one. */
export type RouteDefinition = (EndpointDefinition & { body?: "buffer" }) | StreamRouteDefinition;

export function isStreamRoute(route: RouteDefinition): route is StreamRouteDefinition {
  return route.body === "stream";
}

/** One plain segment under a route that takes them: no dots, slashes or escapes. */
const UNDER = /^(\/.+)\/([A-Za-z0-9_-]{1,100})$/;

export class HttpRoutes {
  readonly #routes = new Map<string, { owner: RouteOwner; definition: RouteDefinition }>();

  /** Registers a route; throws when its path is taken or reserved. */
  register(owner: RouteOwner, definition: RouteDefinition): void {
    const problem = routeProblem(definition.path, owner);
    if (problem !== undefined) {
      throw new Error(problem);
    }
    if (owner !== "core" && isStreamRoute(definition)) {
      // Opening streamed bodies to extensions and apps is a later step.
      throw new Error("only teleclaude itself registers streamed routes so far");
    }
    if (this.#routes.has(definition.path)) {
      throw new Error(`a route at ${definition.path} is registered already`);
    }
    this.#routes.set(definition.path, { owner, definition });
  }

  /** Removes a route (an extension turned off). */
  remove(path: string): void {
    this.#routes.delete(path);
  }

  /** The route at a path under the base path: exact, else one segment under one that takes them. */
  match(subPath: string): RouteDefinition | undefined {
    const exact = this.#routes.get(subPath)?.definition;
    if (exact !== undefined) {
      return exact;
    }
    const match = UNDER.exec(subPath);
    const parent = match?.[1] === undefined ? undefined : this.#routes.get(match[1])?.definition;
    return parent?.under === true ? parent : undefined;
  }
}

/** A body grew past its cap, or past the length it declared. */
export class BodyTooLarge extends Error {
  constructor(message = "the body is larger than allowed") {
    super(message);
    this.name = "BodyTooLarge";
  }
}

/**
 * A pass-through that counts bytes and fails once they pass `cap` (or the
 * declared length: a client may not send more than it said).
 */
export function limitBody(
  source: Readable,
  cap: number,
  declared?: number,
  onChunk?: () => void,
): Readable {
  let seen = 0;
  const limit = declared === undefined ? cap : Math.min(cap, declared);
  const counter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
      seen += chunk.length;
      onChunk?.();
      if (seen > limit) {
        done(
          new BodyTooLarge(
            declared !== undefined && seen > declared
              ? "the body is longer than its Content-Length"
              : "the body is larger than allowed",
          ),
        );
        return;
      }
      done(null, chunk);
    },
    flush(done: TransformCallback): void {
      if (declared !== undefined && seen !== declared) {
        done(new Error("the body ended before its Content-Length"));
        return;
      }
      done();
    },
  });
  source.on("error", (error) => counter.destroy(error));
  source.on("close", () => {
    if ((source as Readable & { complete?: boolean }).complete === false) {
      counter.destroy(new Error("the client went away"));
    }
  });
  source.pipe(counter);
  return counter;
}
