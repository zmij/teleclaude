import type { NoticeKind } from "./notices.js";

/**
 * One status message per bot in the owner's private chat, edited in place
 * (issue #80). Lifecycle notices (attached, detached, disconnected,
 * restarting) update it instead of each sending a message: edits never
 * notify, so a release no longer leaves a trail of pings per bot.
 *
 * The message is sent once, silently, and kept in the store past the bot's
 * retention, so a restarted switchboard finds it again. If Telegram refuses an
 * edit because the message is gone or too old, a new one is sent silently.
 * A session that stays disconnected longer than `disconnectedAfterMs` gets
 * one silent line of its own, so a dead session is still noticed.
 *
 * Alerts stay separate audible messages; they never pass through here.
 */

/** The lifecycle notices the status message takes over. */
export const STATUS_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>([
  "attached",
  "reattached",
  "detached",
  "disconnected",
  "front-desk",
  "restarting",
]);

/** What the status message shows, read fresh on each update. */
export interface StatusSnapshot {
  /** The bot's @username (without @). */
  username: string;
  /** Build label, e.g. `0.1.65 (abc123)`. */
  build: string;
  startedAt: number;
  polling: boolean;
  session?: { label: string; since?: number | undefined } | undefined;
  /** How the attached session delegates, e.g. `triage (haiku)`; undefined when it doesn't. */
  delegation?: string | undefined;
  /** Voice transcription state, when configured. */
  transcription?: string | undefined;
}

/** The status message as the store keeps it. */
export interface StoredStatus {
  row: number;
  messageId: number;
  text: string;
  /** Whether the store knows it pinned. */
  pinned?: boolean | undefined;
  /** The topic it is in, in a private chat with topics. */
  threadId?: number | undefined;
}

export interface StatusBoardDeps {
  /** Sends a new status message silently (into `threadId`, if any); returns Telegram's message id. */
  send: (text: string, threadId?: number) => Promise<number>;
  /**
   * The topic the status message belongs in (the owner's Status topic, #149),
   * undefined when it has none. A message found elsewhere is replaced by a
   * new one there, and the old one unpinned.
   */
  thread?: (() => Promise<number | undefined>) | undefined;
  /** Edits the status message in place. */
  edit: (messageId: number, text: string) => Promise<void>;
  /**
   * Pins it silently (only when configured). The current message is pinned
   * whenever the store doesn't know it pinned, so turning pinning on later
   * pins the message already there.
   */
  pin?: ((messageId: number) => Promise<void>) | undefined;
  /** Unpins a replaced status message (best effort, only when pinning). */
  unpin?: ((messageId: number) => Promise<void>) | undefined;
  snapshot: () => Promise<StatusSnapshot>;
  store: {
    current: () => StoredStatus | undefined;
    sent: (messageId: number, text: string, threadId?: number) => void;
    edited: (row: number, text: string) => void;
    retired: (row: number) => void;
    /** Records that the status message is pinned. */
    pinned?: (messageId: number) => void;
  };
  /** One silent line of its own, for a session that stays disconnected. */
  sendLine: (text: string) => Promise<void>;
  now: () => number;
  /** 0 turns the disconnected line off. */
  disconnectedAfterMs: number;
  /**
   * Whether a session is attached right now. The disconnected line is never
   * sent while one is, even when its attach was noted before the board started.
   */
  attached?: () => boolean;
  /** Updates coming close together are coalesced into one edit. */
  debounceMs?: number;
  log: (
    level: "info" | "warn",
    event: string,
    body: string,
    attributes?: Record<string, string | number>,
  ) => void;
  /** Formats a time of day; injectable so tests don't depend on the time zone. */
  clock?: (at: number) => string;
}

/** Lines of recent lifecycle events kept in the message. */
const RECENT = 5;
const RECENT_HEADER = "Recent:";
const DEFAULT_DEBOUNCE_MS = 2000;

/** Telegram refused an edit because there is nothing (left) to edit. */
const GONE =
  /message to edit not found|message can't be edited|MESSAGE_ID_INVALID|message not found/i;
/** Telegram refused an edit because the text didn't change: not an error. */
const NOT_MODIFIED = /message is not modified/i;

function timeOfDay(at: number): string {
  return new Date(at).toTimeString().slice(0, 5);
}

/** The recent-event lines of an earlier status message, so they survive a restart. */
export function recentLinesOf(text: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(RECENT_HEADER);
  if (start === -1) {
    return [];
  }
  const recent: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("• ")) {
      break;
    }
    recent.push(line.slice(2));
  }
  return recent;
}

/** The status message's text. */
export function renderStatus(
  snapshot: StatusSnapshot,
  recent: readonly string[],
  at: number,
  clock: (at: number) => string = timeOfDay,
): string {
  const lines = [
    `📟 @${snapshot.username} status`,
    `teleclaude ${snapshot.build}, started ${clock(snapshot.startedAt)}`,
    `Telegram: ${snapshot.polling ? "polling" : "not polling"}`,
    snapshot.session === undefined
      ? "Session: none connected"
      : `Session: ${snapshot.session.label}${
          snapshot.session.since === undefined ? "" : `, since ${clock(snapshot.session.since)}`
        }`,
  ];
  if (snapshot.session !== undefined && snapshot.delegation !== undefined) {
    lines.push(`Delegation: ${snapshot.delegation}`);
  }
  if (snapshot.transcription !== undefined && snapshot.transcription !== "not-configured") {
    lines.push(
      `Voice: ${snapshot.transcription.startsWith("failed") ? "failed" : snapshot.transcription}`,
    );
  }
  if (recent.length > 0) {
    lines.push("", RECENT_HEADER, ...recent.map((line) => `• ${line}`));
  }
  lines.push("", `Updated ${clock(at)}`);
  return lines.join("\n");
}

export class StatusBoard {
  readonly #deps: StatusBoardDeps;
  readonly #clock: (at: number) => string;
  #recent: string[] = [];
  #timer: NodeJS.Timeout | undefined;
  #disconnectedTimer: NodeJS.Timeout | undefined;
  /** Updates run one at a time, so two can't both send a new message. */
  #chain: Promise<void> = Promise.resolve();
  #closed = false;
  /** Pinning failed once (no right, ...): logged, and not tried again until the next start. */
  #pinFailed = false;

  constructor(deps: StatusBoardDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? timeOfDay;
  }

  /** Whether this notice updates the status message instead of being sent. */
  handles(kind: NoticeKind): boolean {
    return STATUS_KINDS.has(kind);
  }

  /**
   * Starts with the switchboard: picks up the recent events of the message left
   * by the previous switchboard and notes the start. `dropped` says a session was
   * attached when the previous switchboard stopped: if it doesn't come back, the
   * disconnected line follows as for any dropped session.
   */
  start(note: string, dropped?: string): void {
    const stored = this.#safeCurrent();
    if (stored !== undefined) {
      // Lines noted before the start (an alert raised early) follow the old ones.
      this.#recent = [...recentLinesOf(stored.text), ...this.#recent].slice(-RECENT);
    }
    this.#push(note);
    // A session can attach again while the switchboard starts, before the board
    // does: then nothing dropped.
    if (dropped !== undefined && this.#deps.attached?.() !== true) {
      this.#armDisconnected(dropped);
    }
    this.#schedule();
  }

  /**
   * A lifecycle notice: noted in the message. A restart is written at once
   * (the switchboard is about to exit); the rest are coalesced.
   */
  async event(kind: NoticeKind, text: string): Promise<void> {
    this.#push(text);
    if (kind === "attached" || kind === "reattached") {
      this.#disarmDisconnected();
    } else if (kind === "disconnected") {
      this.#armDisconnected(text);
    } else if (kind === "detached") {
      // On purpose: nobody needs reminding.
      this.#disarmDisconnected();
    }
    if (kind === "restarting") {
      await this.refresh();
    } else {
      this.#schedule();
    }
  }

  /** A line for the recent events that is no lifecycle notice (an alert starting or ending). */
  note(text: string): void {
    this.#push(text);
    this.#schedule();
  }

  /** Something the message shows changed (polling, transcription): update it soon. */
  changed(): void {
    this.#schedule();
  }

  /** Writes the message now (for /status, or before exiting). */
  async refresh(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#update();
  }

  /** Stops the timers; an update in flight finishes. */
  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#disarmDisconnected();
    await this.#chain;
  }

  #push(text: string): void {
    this.#recent.push(`${this.#clock(this.#deps.now())} ${text}`);
    if (this.#recent.length > RECENT) {
      this.#recent = this.#recent.slice(-RECENT);
    }
  }

  #schedule(): void {
    if (this.#closed || this.#timer !== undefined) {
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#update();
    }, this.#deps.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.#timer.unref?.();
  }

  #update(): Promise<void> {
    this.#chain = this.#chain.then(
      () => this.#write(),
      () => this.#write(),
    );
    return this.#chain;
  }

  async #write(): Promise<void> {
    await this.#writeText();
    await this.#ensurePinned();
  }

  async #writeText(): Promise<void> {
    let text: string;
    try {
      text = renderStatus(await this.#deps.snapshot(), this.#recent, this.#deps.now(), this.#clock);
    } catch (error) {
      this.#deps.log("warn", "status.failed", "reading the status failed", {
        error: (error as Error).message,
      });
      return;
    }
    const stored = this.#safeCurrent();
    let thread: number | undefined;
    try {
      thread = await this.#deps.thread?.();
    } catch {
      thread = undefined;
    }
    if (stored === undefined) {
      await this.#sendNew(text, "sent", thread);
      return;
    }
    if (thread !== undefined && stored.threadId !== thread) {
      // It belongs in the Status topic: a new message there, the old one let go.
      await this.#retire(stored);
      await this.#sendNew(text, "moved", thread);
      return;
    }
    if (stored.text === text) {
      return;
    }
    try {
      await this.#deps.edit(stored.messageId, text);
    } catch (error) {
      const message = (error as Error).message;
      if (NOT_MODIFIED.test(message)) {
        this.#deps.store.edited(stored.row, text);
        return;
      }
      if (!GONE.test(message)) {
        // A network error or a rate limit: the next update tries again.
        this.#deps.log("warn", "status.failed", "editing the status message failed", {
          message_id: stored.messageId,
          error: message,
        });
        return;
      }
      await this.#retire(stored);
      await this.#sendNew(text, "replaced", thread ?? stored.threadId);
      return;
    }
    this.#safeStore(() => this.#deps.store.edited(stored.row, text));
    this.#deps.log("info", "status.edited", "status message edited", {
      message_id: stored.messageId,
    });
  }

  /** Lets an old status message go: an ordinary message again, and unpinned. */
  async #retire(stored: StoredStatus): Promise<void> {
    this.#safeStore(() => this.#deps.store.retired(stored.row));
    if (stored.pinned === true && this.#deps.unpin !== undefined) {
      // The old pin would linger above the new message; dropping it is best effort.
      await this.#deps.unpin(stored.messageId).catch(() => undefined);
    }
  }

  async #sendNew(
    text: string,
    how: "sent" | "replaced" | "moved",
    threadId: number | undefined,
  ): Promise<void> {
    let messageId: number;
    try {
      messageId = await this.#deps.send(text, threadId);
    } catch (error) {
      this.#deps.log("warn", "status.failed", "sending the status message failed", {
        error: (error as Error).message,
      });
      return;
    }
    this.#safeStore(() => this.#deps.store.sent(messageId, text, threadId));
    this.#deps.log("info", `status.${how}`, `status message ${how}`, {
      message_id: messageId,
      ...(threadId !== undefined && { thread_id: threadId }),
    });
  }

  /** Pins the current status message when configured and not yet pinned. */
  async #ensurePinned(): Promise<void> {
    if (this.#deps.pin === undefined || this.#pinFailed) {
      return;
    }
    const stored = this.#safeCurrent();
    if (stored === undefined || stored.pinned === true) {
      return;
    }
    try {
      await this.#deps.pin(stored.messageId);
    } catch (error) {
      this.#pinFailed = true;
      this.#deps.log("warn", "status.failed", "pinning the status message failed", {
        message_id: stored.messageId,
        error: (error as Error).message,
      });
      return;
    }
    this.#safeStore(() => this.#deps.store.pinned?.(stored.messageId));
    this.#deps.log("info", "status.pinned", "status message pinned", {
      message_id: stored.messageId,
    });
  }

  #armDisconnected(text: string): void {
    this.#disarmDisconnected();
    const after = this.#deps.disconnectedAfterMs;
    if (after <= 0 || this.#closed) {
      return;
    }
    this.#disconnectedTimer = setTimeout(() => {
      this.#disconnectedTimer = undefined;
      if (this.#deps.attached?.() === true) {
        return;
      }
      const minutes = Math.round(after / 60_000);
      const line = `No session connected for ${minutes >= 1 ? `${minutes} min` : `${Math.round(after / 1000)}s`} (${text.replace(/\.$/, "")}).`;
      this.#deps.sendLine(line).catch((error: unknown) => {
        this.#deps.log("warn", "status.failed", "sending the disconnected line failed", {
          error: (error as Error).message,
        });
      });
      this.#deps.log("info", "status.disconnected", "a session stayed disconnected");
    }, after);
    this.#disconnectedTimer.unref?.();
  }

  #disarmDisconnected(): void {
    clearTimeout(this.#disconnectedTimer);
    this.#disconnectedTimer = undefined;
  }

  #safeCurrent(): StoredStatus | undefined {
    try {
      return this.#deps.store.current();
    } catch (error) {
      this.#deps.log("warn", "status.failed", "reading the status message from the store failed", {
        error: (error as Error).message,
      });
      return undefined;
    }
  }

  #safeStore(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.#deps.log("warn", "status.failed", "recording the status message failed", {
        error: (error as Error).message,
      });
    }
  }
}
