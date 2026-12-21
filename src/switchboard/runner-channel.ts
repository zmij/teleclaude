/**
 * The channel between an extension's switchboard part and its runner parts
 * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts),
 * on the switchboard's side. It carries calls and events by the extension's
 * name, without reading their payloads: a runner part reaches only its own
 * switchboard part, and a switchboard part only its own runner parts.
 *
 * A runner has one link per session it runs, and one of its own (`runner-link`,
 * for no session); the channel goes over one of them per runner process (its
 * own session's when that is linked, else its own link), so a switchboard part
 * sees each runner once.
 */
import { randomUUID } from "node:crypto";
import {
  type ChannelAnswer,
  ChannelError,
  channelTimeout,
  failure,
  MAX_CHANNEL_CALLS,
  type PartCallEvent,
  type PartEventEvent,
  payloadFits,
  type RunnerPeer,
  settle,
} from "../shared/extension-channel.js";
import type { RunnerExtensionInfo } from "../shared/spawn.js";

/** A runner's link, as the channel sees it. */
export interface ChannelLink {
  connection: number;
  /** The harness session the link is for. */
  hosted: string;
  identity?: string;
  name: string;
  host: string;
  user: string;
  owner: boolean;
  extensions: readonly RunnerExtensionInfo[];
  /** The runner process it belongs to (its busy report's `instance`), when it says. */
  instance?: string;
  /** Whether it is the runner's own session's link (not a spawn's). */
  own?: boolean;
  /** The runner process's own link (`runner-link`), for no session: `hosted` is its key. */
  bare?: boolean;
}

/** Which link speaks for a runner process: its own session's, else its own link, else a spawn's. */
function rank(link: ChannelLink): number {
  return link.own === true ? 2 : link.bare === true ? 1 : 0;
}

/** The switchboard parts, as the channel reaches them. */
export interface HeadSide {
  /** Whether the extension is on, on the bot. */
  has(extension: string): boolean;
  /** Calls a method the extension registered; throws a ChannelError (unknown-method) or anything. */
  call(extension: string, method: string, input: unknown, from: RunnerPeer): Promise<unknown>;
  /** An event for the extension's `on` handlers. */
  event(extension: string, event: string, data: unknown, from: RunnerPeer): void;
}

export interface RunnerChannelDeps {
  /** The bot's name, for the runner parts' HeadPeer. */
  bot(): string;
  links(): ChannelLink[];
  write(connection: number, event: PartCallEvent | PartEventEvent): void;
  head(): HeadSide | undefined;
  log(line: string): void;
  now?: () => number;
}

interface Pending {
  connection: number;
  key: string;
  settle(answer: ChannelAnswer): void;
}

/** The link that speaks for each runner process: its own session's, else its own link, else the first. */
export function peerLinks(links: readonly ChannelLink[]): ChannelLink[] {
  const chosen = new Map<string, ChannelLink>();
  for (const link of links) {
    const key = link.instance ?? `link:${link.connection}:${link.hosted}`;
    const held = chosen.get(key);
    if (held === undefined || rank(link) > rank(held)) {
      chosen.set(key, link);
    }
  }
  return [...chosen.values()];
}

function peerOf(link: ChannelLink, version: number): RunnerPeer {
  return {
    runner: link.identity ?? link.hosted,
    name: link.name,
    host: link.host,
    user: link.user,
    owner: link.owner,
    version,
  };
}

export class RunnerChannel {
  readonly #deps: RunnerChannelDeps;
  /** Calls to runner parts waiting for their answers, by call id. */
  readonly #pending = new Map<string, Pending>();
  /** Calls in flight per link and extension: to the runners, and from them. */
  readonly #out = new Map<string, number>();
  readonly #in = new Map<string, number>();

  constructor(deps: RunnerChannelDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** The link a runner part's traffic comes on, with its part's version; undefined when it has none. */
  #part(
    connection: number,
    hosted: string,
    extension: string,
  ): { link: ChannelLink; version: number } | undefined {
    const link = this.#deps
      .links()
      .find((candidate) => candidate.connection === connection && candidate.hosted === hosted);
    const part = link?.extensions.find((entry) => entry.name === extension);
    return link === undefined || part === undefined ? undefined : { link, version: part.version };
  }

  /** A runner part calls its switchboard part. Never rejects: failures are answers. */
  async fromRunner(
    connection: number,
    hosted: string,
    call: { extension: string; method: string; input: unknown; timeoutMs?: number },
  ): Promise<ChannelAnswer> {
    const found = this.#part(connection, hosted, call.extension);
    if (found === undefined) {
      return {
        error: `this link did not report a ${call.extension} part (or is not a runner's)`,
        code: "no-part",
      };
    }
    const head = this.#deps.head();
    if (head === undefined || !head.has(call.extension)) {
      return { error: `the ${call.extension} extension is off on this bot`, code: "no-head" };
    }
    const key = `${connection}\u0000${call.extension}`;
    const busy = this.#in.get(key) ?? 0;
    if (busy >= MAX_CHANNEL_CALLS) {
      return { error: `more than ${MAX_CHANNEL_CALLS} calls in flight`, code: "busy" };
    }
    this.#in.set(key, busy + 1);
    const timeoutMs = channelTimeout(call.timeoutMs);
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        head.call(call.extension, call.method, call.input, peerOf(found.link, found.version)),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new ChannelError("timeout", `no answer within ${timeoutMs} ms`)),
            timeoutMs,
          );
          timer.unref?.();
        }),
      ]);
      if (!payloadFits(result)) {
        return { error: "the result is not JSON of up to 64 KB", code: "bad-payload" };
      }
      return { result: result ?? null };
    } catch (error) {
      return failure(error);
    } finally {
      clearTimeout(timer);
      const left = (this.#in.get(key) ?? 1) - 1;
      if (left <= 0) {
        this.#in.delete(key);
      } else {
        this.#in.set(key, left);
      }
    }
  }

  /** A runner part's event for its switchboard part; dropped when there is none. */
  eventFromRunner(
    connection: number,
    hosted: string,
    event: { extension: string; event: string; data: unknown },
  ): void {
    const found = this.#part(connection, hosted, event.extension);
    const head = this.#deps.head();
    if (found === undefined || head === undefined || !head.has(event.extension)) {
      return;
    }
    try {
      head.event(event.extension, event.event, event.data, peerOf(found.link, found.version));
    } catch (error) {
      this.#deps.log(
        `${event.extension}: its ${event.event} handler failed: ${(error as Error).message}`,
      );
    }
  }

  /** A runner part answered a call; false when no call waits for it on that connection. */
  answer(connection: number, call: string, answer: ChannelAnswer): boolean {
    const pending = this.#pending.get(call);
    if (pending === undefined || pending.connection !== connection) {
      return false;
    }
    pending.settle(answer);
    return true;
  }

  /** The runners that run an extension's part, once each. */
  peers(extension: string): RunnerPeer[] {
    return peerLinks(this.#deps.links()).flatMap((link) => {
      const part = link.extensions.find((entry) => entry.name === extension);
      return part === undefined ? [] : [peerOf(link, part.version)];
    });
  }

  /** The link that speaks for a runner (by identity, session id or name) with the part. */
  #target(extension: string, runner: string): ChannelLink | undefined {
    const links = peerLinks(this.#deps.links()).filter((link) =>
      link.extensions.some((entry) => entry.name === extension),
    );
    return (
      links.find((link) => (link.identity ?? link.hosted) === runner) ??
      links.find((link) => link.hosted === runner || link.name === runner)
    );
  }

  /** A switchboard part calls one runner part. Rejects with a ChannelError. */
  async call(
    extension: string,
    runner: string,
    method: string,
    input: unknown,
    options: { timeoutMs?: number } = {},
  ): Promise<unknown> {
    const link = this.#target(extension, runner);
    if (link === undefined) {
      throw new ChannelError("no-part", `${runner} does not run a ${extension} part (or has gone)`);
    }
    if (!payloadFits(input)) {
      throw new ChannelError("bad-payload", "the input is not JSON of up to 64 KB");
    }
    const key = `${link.connection}\u0000${extension}`;
    const busy = this.#out.get(key) ?? 0;
    if (busy >= MAX_CHANNEL_CALLS) {
      throw new ChannelError("busy", `more than ${MAX_CHANNEL_CALLS} calls in flight`);
    }
    this.#out.set(key, busy + 1);
    const timeoutMs = channelTimeout(options.timeoutMs);
    const call = `c${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    const answer = await new Promise<ChannelAnswer>((resolve) => {
      const timer = setTimeout(() => {
        if (this.#pending.delete(call)) {
          resolve({ error: `no answer from ${link.name} within ${timeoutMs} ms`, code: "timeout" });
        }
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(call, {
        connection: link.connection,
        key,
        settle: (outcome) => {
          clearTimeout(timer);
          this.#pending.delete(call);
          resolve(outcome);
        },
      });
      this.#deps.write(link.connection, {
        type: "part-call",
        call,
        extension,
        method,
        input: input ?? null,
        bot: this.#deps.bot(),
        deadline: this.#now() + timeoutMs,
      });
    });
    const left = (this.#out.get(key) ?? 1) - 1;
    if (left <= 0) {
      this.#out.delete(key);
    } else {
      this.#out.set(key, left);
    }
    return settle(answer);
  }

  /** A switchboard part's event to all of its runner parts, or to one; dropped where none runs. */
  emit(extension: string, event: string, data: unknown, to?: string): void {
    if (!payloadFits(data)) {
      throw new ChannelError("bad-payload", "the data is not JSON of up to 64 KB");
    }
    const links =
      to === undefined
        ? peerLinks(this.#deps.links()).filter((link) =>
            link.extensions.some((entry) => entry.name === extension),
          )
        : [this.#target(extension, to)].filter((link) => link !== undefined);
    for (const link of links) {
      this.#deps.write(link.connection, {
        type: "part-event",
        extension,
        event,
        data: data ?? null,
        bot: this.#deps.bot(),
      });
    }
  }

  /** A connection closed: its calls fail now. */
  closed(connection: number): void {
    for (const pending of [...this.#pending.values()]) {
      if (pending.connection === connection) {
        pending.settle({ error: "the runner went away before it answered", code: "no-part" });
      }
    }
    for (const map of [this.#in, this.#out]) {
      for (const key of [...map.keys()]) {
        if (key.startsWith(`${connection}\u0000`)) {
          map.delete(key);
        }
      }
    }
  }
}
