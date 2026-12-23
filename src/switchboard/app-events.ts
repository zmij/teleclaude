import { randomBytes } from "node:crypto";
import {
  EVENT_BUFFER_BYTES,
  EVENT_BUFFER_MAX,
  EVENT_BUFFER_TTL_MS,
  EVENT_HEARTBEAT_MS,
  MAX_STREAMS,
  MAX_STREAMS_PER_PERSON,
  type RouteAccess,
  type StorageRight,
} from "../shared/apps.js";
import { isMemberStanding, type Standing } from "../shared/protocol.js";

/**
 * Live updates for apps (#157): each app's open pages hold an event stream
 * (`<mount>_tc/events`, server-sent events), and get the events they may
 * see: `app` (everyone who may open the app), `user` (one person), `chat` (the
 * pages opened from one chat: per-chat storage), `_version`
 * (a new version was published) and channels the session names with
 * `app_push`. Storage writes in a `notify` namespace and async model answers
 * are events too.
 *
 * The last events of each app are kept (by count, age and size) so a page
 * that reconnects with Last-Event-ID misses nothing; when they are gone, the
 * stream starts with a `reset` event instead. Ids are `<boot>-<n>`: a page
 * that reconnects after the switchboard restarted gets `reset` too. A comment
 * line every 25 seconds keeps tunnels from closing idle streams, and each
 * stream's person is checked again then (a session can end, or access can
 * be taken away).
 */

/** Who may see an event, on top of being allowed to open the app. Every given condition must hold. */
export interface EventAudience {
  /** Only this person (the `user` channel). */
  userId?: number;
  /** A named channel's access (like a route's). */
  access?: RouteAccess;
  /** A storage namespace's read right (`notify`). */
  right?: StorageRight;
  /** Only pages opened from this chat (the `chat` channel: a chat namespace's scope key). */
  chatKey?: string;
}

/** The person a stream is for: a Telegram user, or an unidentified visitor of a public app. */
export interface StreamPerson {
  userId?: number;
  /** "owner" decides owner-only rules; "public" is a visitor of a public app. */
  access: string;
  /**
   * Their standing with the bot (identified people), for `members` rights and channels: asked
   * when an event is sent, so losing DM or group access stops `members` events at once (one
   * indexed read of the bot's store, a few microseconds; only for `members` audiences).
   */
  standing?: () => Standing;
  /** The chat the app was opened from, as a chat namespace's scope key (chatScopeKey). */
  chatKey?: string;
}

export interface AppEvent {
  id: string;
  seq: number;
  channel: string;
  type: string;
  data: unknown;
  at: number;
  bytes: number;
  audience: EventAudience;
}

export interface Subscription {
  app: string;
  person: StreamPerson;
  /** Who the person is for the per-person limit: `u<id>` or `a<address>`. */
  key: string;
  /** Only these channels; all it may see when undefined. */
  channels?: Set<string>;
  /** Writes text to the stream; false when it is gone. */
  write: (text: string) => boolean;
  /** Ends the stream. */
  end: () => void;
  /** Whether the person may still have the stream (checked every heartbeat). */
  alive?: () => Promise<boolean>;
}

export type SubscribeResult =
  | { ok: true; close: () => void }
  | { ok: false; status: 429 | 503; code: string; message: string };

/** Whether a person may see an event with this audience. */
export function canSee(audience: EventAudience, person: StreamPerson): boolean {
  const owner = person.access === "owner";
  if (audience.userId !== undefined && person.userId !== audience.userId) {
    return false;
  }
  if (audience.chatKey !== undefined && person.chatKey !== audience.chatKey) {
    return false;
  }
  // Whether the person is a member now (the owner always is).
  const member = () =>
    owner ||
    (person.userId !== undefined &&
      person.standing !== undefined &&
      isMemberStanding(person.standing()));
  if (audience.access !== undefined && audience.access !== "app") {
    if (person.userId === undefined) {
      return false;
    }
    if (audience.access === "members") {
      if (!member()) {
        return false;
      }
    } else if (
      !owner &&
      (audience.access === "owner" || !audience.access.includes(person.userId))
    ) {
      return false;
    }
  }
  if (audience.right !== undefined) {
    if (person.userId === undefined || audience.right === "none") {
      return false;
    }
    if (audience.right === "owner" && !owner) {
      return false;
    }
    if (audience.right === "members" && !member()) {
      return false;
    }
  }
  return true;
}

/** One server-sent event's text. */
function frame(event: AppEvent): string {
  const data = JSON.stringify({ channel: event.channel, type: event.type, data: event.data });
  return `id: ${event.id}\ndata: ${data}\n\n`;
}

interface AppLog {
  seq: number;
  events: AppEvent[];
  bytes: number;
}

export class AppEvents {
  readonly #now: () => number;
  readonly #boot = randomBytes(4).toString("hex");
  readonly #logs = new Map<string, AppLog>();
  readonly #subs = new Set<Subscription>();
  #heartbeat: NodeJS.Timeout | undefined;
  readonly #heartbeatMs: number;

  constructor(options: { now: () => number; heartbeatMs?: number }) {
    this.#now = options.now;
    this.#heartbeatMs = options.heartbeatMs ?? EVENT_HEARTBEAT_MS;
  }

  /** Open streams, in all or of one app. */
  streams(app?: string): number {
    if (app === undefined) {
      return this.#subs.size;
    }
    let count = 0;
    for (const sub of this.#subs) {
      if (sub.app === app) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Adds an event to an app's log and sends it to the open streams that may
   * see it. Returns its id and how many streams got it.
   */
  push(
    app: string,
    event: { channel: string; type: string; data?: unknown; audience?: EventAudience },
  ): { id: string; streams: number } {
    const log = this.#log(app);
    log.seq += 1;
    const data = event.data === undefined ? null : event.data;
    const entry: AppEvent = {
      id: `${this.#boot}-${log.seq}`,
      seq: log.seq,
      channel: event.channel,
      type: event.type,
      data,
      at: this.#now(),
      bytes: Buffer.byteLength(JSON.stringify(data)),
      audience: event.audience ?? {},
    };
    log.events.push(entry);
    log.bytes += entry.bytes;
    this.#prune(log);
    const text = frame(entry);
    let streams = 0;
    for (const sub of [...this.#subs]) {
      if (sub.app === app && this.#wants(sub, entry)) {
        streams += 1;
        if (!sub.write(text)) {
          this.#drop(sub);
        }
      }
    }
    return { id: entry.id, streams };
  }

  /** How many open streams of an app would get an event with this channel and audience. */
  reach(app: string, channel: string, audience: EventAudience): number {
    let count = 0;
    for (const sub of this.#subs) {
      if (
        sub.app === app &&
        (sub.channels === undefined || sub.channels.has(channel)) &&
        canSee(audience, sub.person)
      ) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Opens a stream: replays what came after `lastEventId` (or starts with a
   * `reset` event when that is no longer known), then sends events as they
   * come. Refused over the per-person and overall limits.
   */
  subscribe(sub: Subscription, lastEventId?: string): SubscribeResult {
    if (this.#subs.size >= MAX_STREAMS) {
      return {
        ok: false,
        status: 503,
        code: "unavailable",
        message: "too many open event streams",
      };
    }
    let mine = 0;
    for (const other of this.#subs) {
      if (other.app === sub.app && other.key === sub.key) {
        mine += 1;
      }
    }
    if (mine >= MAX_STREAMS_PER_PERSON) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        message: `at most ${MAX_STREAMS_PER_PERSON} open event streams per person per app`,
      };
    }
    this.#subs.add(sub);
    sub.write("retry: 2000\n: open\n\n");
    if (lastEventId !== undefined && lastEventId !== "") {
      const log = this.#log(sub.app);
      this.#prune(log);
      const [boot, seqText] = lastEventId.split("-");
      const seq = Number(seqText);
      const oldest = log.events[0]?.seq ?? log.seq + 1;
      if (boot !== this.#boot || !Number.isSafeInteger(seq) || seq < oldest - 1 || seq > log.seq) {
        sub.write(`event: reset\ndata: {}\n\n`);
      } else {
        for (const event of log.events) {
          if (event.seq > seq && this.#wants(sub, event)) {
            sub.write(frame(event));
          }
        }
      }
    }
    this.#startHeartbeat();
    return { ok: true, close: () => this.#drop(sub) };
  }

  /** Checks every stream of an app (or all) again now: access, sessions. */
  async recheck(app?: string): Promise<void> {
    await Promise.all(
      [...this.#subs]
        .filter((sub) => app === undefined || sub.app === app)
        .map(async (sub) => {
          let alive = true;
          try {
            alive = sub.alive === undefined ? true : await sub.alive();
          } catch {
            alive = false;
          }
          if (!alive) {
            this.#end(sub);
          }
        }),
    );
  }

  /** Ends an app's streams and forgets its events (discarded, moved). */
  closeApp(app: string): void {
    for (const sub of [...this.#subs]) {
      if (sub.app === app) {
        this.#end(sub);
      }
    }
    this.#logs.delete(app);
  }

  /** Ends every stream (the switchboard stops). */
  stop(): void {
    for (const sub of [...this.#subs]) {
      this.#end(sub);
    }
    this.#stopHeartbeat();
  }

  /** Sends the keep-alive line to every stream, then checks their people again. */
  async beat(): Promise<void> {
    for (const sub of [...this.#subs]) {
      if (!sub.write(": keep-alive\n\n")) {
        this.#drop(sub);
      }
    }
    await this.recheck();
  }

  #wants(sub: Subscription, event: AppEvent): boolean {
    if (sub.channels !== undefined && !sub.channels.has(event.channel)) {
      return false;
    }
    return canSee(event.audience, sub.person);
  }

  #log(app: string): AppLog {
    let log = this.#logs.get(app);
    if (log === undefined) {
      log = { seq: 0, events: [], bytes: 0 };
      this.#logs.set(app, log);
    }
    return log;
  }

  #prune(log: AppLog): void {
    const now = this.#now();
    while (
      log.events.length > 0 &&
      (log.events.length > EVENT_BUFFER_MAX ||
        log.bytes > EVENT_BUFFER_BYTES ||
        now - (log.events[0] as AppEvent).at > EVENT_BUFFER_TTL_MS)
    ) {
      const dropped = log.events.shift() as AppEvent;
      log.bytes -= dropped.bytes;
    }
  }

  #end(sub: Subscription): void {
    this.#drop(sub);
    try {
      sub.end();
    } catch {
      // Already closed.
    }
  }

  #drop(sub: Subscription): void {
    this.#subs.delete(sub);
    if (this.#subs.size === 0) {
      this.#stopHeartbeat();
    }
  }

  #startHeartbeat(): void {
    if (this.#heartbeat !== undefined) {
      return;
    }
    this.#heartbeat = setInterval(() => {
      void this.beat();
    }, this.#heartbeatMs);
    this.#heartbeat.unref();
  }

  #stopHeartbeat(): void {
    clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }
}
