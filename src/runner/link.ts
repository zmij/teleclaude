/**
 * The runner's link to the bot's switchboard: once claude reports its session
 * id, the runner registers as that session's runner (`runner`), so the
 * owner's private-chat messages come here instead of to the session's
 * bridge; it sends the session's transcript back through the same
 * connection. The connection is made again when it drops.
 */
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { ChannelAnswer, PartCallEvent, PartEventEvent } from "../shared/extension-channel.js";
import {
  MAX_WRAP_COMMANDS,
  type QueueAction,
  type QueuedMessageRef,
  type RequestBody,
  type RunnerResult,
  type SessionEvent,
} from "../shared/protocol.js";
import type {
  BusyReport,
  OtherBusyFolder,
  ProviderModels,
  RunnerExtensionInfo,
  SpawnEvent,
  SpawnLifetime,
  SpawnResult,
} from "../shared/spawn.js";
import type { SpawnControlEvent, SpawnQueryEvent } from "../shared/spawn-query.js";
import type { AskButton, ButtonPressEvent } from "./asks.js";
import type { LimitsReading, OwnerMessage, TelegramOut } from "./conversion.js";
import type { MenuEntry } from "./session-commands.js";

function formatOf(options: {
  markdown?: boolean;
  html?: boolean;
}): "markdown" | "html" | undefined {
  return options.html === true ? "html" : options.markdown === true ? "markdown" : undefined;
}

/** The part of a switchboard connection the link uses. */
export interface LinkConnection {
  request(body: RequestBody): Promise<Reply>;
  onEvent(listener: (event: SessionEvent) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface LinkDeps {
  /** Connects to the bot's switchboard, starting it if needed. */
  connect(): Promise<LinkConnection>;
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  log(line: string): void;
  debug(line: string): void;
}

/** Waits between reconnection attempts, growing up to the last value. */
export const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** How long "typing…" shows while a turn runs, unless a message ends it first. */
export const TYPING_MS = 60_000;
/** How long a send waits for the link to come up before it is dropped. */
export const READY_WAIT_MS = 30_000;
/**
 * Waits between sends the switchboard refused because claude's session has not
 * attached to the bot yet (it attaches a moment after the runner links),
 * up to {@link READY_WAIT_MS} in all.
 */
export const ATTACH_RETRY_MS = [500, 1_000, 2_000, 5_000] as const;
/**
 * How long after linking claude's session gets to attach to the bot through
 * the plugin's bridge before the runner says it hasn't (in its log, and to
 * the owner through the switchboard). The bridge fails where the runner doesn't
 * when a service's PATH has no node.
 */
export const ATTACH_GRACE_MS = 60_000;

/** Answers the spawn form's query: the answer, or rejects with why there is none. */
export type SpawnQueryHandler = (event: SpawnQueryEvent) => Promise<unknown>;

/** Does the owner's control of one of the runner's sessions: the answer, or rejects with why not. */
export type SpawnControlHandler = (event: SpawnControlEvent) => Promise<unknown>;

/** Starts a spawned session; resolves with what started, rejects with why nothing did. */
export type SpawnHandler = (event: SpawnEvent) => Promise<Omit<SpawnResult, "runner">>;

interface Hosted {
  connection: LinkConnection;
  sessionId: string;
  place: RunnerResult;
}

export class SwitchboardLink implements TelegramOut {
  readonly #deps: LinkDeps;
  readonly #name: string;
  readonly #onMessage: (message: OwnerMessage) => void;
  readonly #onDraftStopped: ((draftId: number) => void) | undefined;
  readonly #onPress: ((event: ButtonPressEvent) => void) | undefined;
  readonly #onQueuedEdit: ((message: OwnerMessage) => void) | undefined;
  readonly #onQueueAction:
    | ((action: QueueAction, chatId: number, messageId: number) => void)
    | undefined;
  readonly #onSpawn: SpawnHandler | undefined;
  readonly #spawnDefault: SpawnLifetime | undefined;
  readonly #harness: boolean;
  readonly #spawnProtocol: number | undefined;
  readonly #extensions: (() => RunnerExtensionInfo[]) | undefined;
  readonly #busy: (() => BusyReport) | undefined;
  readonly #onBusy: ((folders: OtherBusyFolder[]) => void) | undefined;
  readonly #models: (() => ProviderModels[]) | undefined;
  readonly #onPartCall: ((event: PartCallEvent) => Promise<ChannelAnswer>) | undefined;
  readonly #onPartEvent: ((event: PartEventEvent) => void) | undefined;
  readonly #onSpawnQuery: SpawnQueryHandler | undefined;
  readonly #onSpawnControl: SpawnControlHandler | undefined;
  #waiting = false;
  /** The latest usage reading, sent again after a reconnect. */
  #limits: LimitsReading | undefined;
  /** The session's `h_` commands for the menu, sent again after a reconnect. */
  #menu: readonly MenuEntry[] | undefined;
  #sessionId: string | undefined;
  #hosted: Hosted | undefined;
  #waiters: (() => void)[] = [];
  /** The spawns the runner discarded when it started, told on each link. */
  readonly #endedSpawns: readonly string[];
  /** Wakes the run loop when the session id changes. */
  #wake: (() => void) | undefined;
  /** The session the owner was told has not attached: told once per session. */
  #toldUnattached: string | undefined;

  constructor(
    deps: LinkDeps,
    options: {
      name: string;
      onMessage: (message: OwnerMessage) => void;
      /** The owner pressed Stop under one of the runner's drafts. */
      onDraftStopped?: (draftId: number) => void;
      /** The owner pressed a button under one of the runner's messages. */
      onPress?: (event: ButtonPressEvent) => void;
      /** A press on a waiting message's Send now or Cancel (#214). */
      onQueueAction?: (action: QueueAction, chatId: number, messageId: number) => void;
      /** The owner edited a message still waiting: its new version (#214). */
      onQueuedEdit?: (message: OwnerMessage) => void;
      /** A session asked this runner for a new one (docs/design/spawning.md). */
      onSpawn?: SpawnHandler;
      /** A spawn's lifetime when it names none (`spawn.default`): /spawn marks it. */
      spawnDefault?: SpawnLifetime;
      /** It takes the harness commands: the owner's chat's menu lists them (`runner` with `harness`). */
      harness?: boolean;
      /** The spawn protocol it takes (SPAWN_PROTOCOL): an extension's folder and a model. */
      spawnProtocol?: number;
      /** The extensions' runner parts it runs, told in `runner`. */
      extensions?: () => RunnerExtensionInfo[];
      /** Its runner's busy folders now, told in `runner` (and with reportBusy). */
      busy?: () => BusyReport;
      /** The other runners' busy folders (of its user, on its host), as the switchboard tells them. */
      onBusy?: (folders: OtherBusyFolder[]) => void;
      /** The models the runner offers for spawns now, told in `runner` (and with reportModels). */
      models?: () => ProviderModels[];
      /** The ids of the spawns the runner discarded when it started, told in `runner`. */
      endedSpawns?: readonly string[];
      /** A switchboard part calls one of the runner's extension parts. */
      onPartCall?: (event: PartCallEvent) => Promise<ChannelAnswer>;
      /** A switchboard part's event for the runner's extension parts. */
      onPartEvent?: (event: PartEventEvent) => void;
      /** The spawn form asks (the choices exchange). */
      onSpawnQuery?: SpawnQueryHandler;
      /** The owner's `/sessions` dialogue controls one of the runner's sessions. */
      onSpawnControl?: SpawnControlHandler;
    },
  ) {
    this.#deps = deps;
    this.#name = options.name;
    this.#onMessage = options.onMessage;
    this.#onDraftStopped = options.onDraftStopped;
    this.#onPress = options.onPress;
    this.#onQueueAction = options.onQueueAction;
    this.#onQueuedEdit = options.onQueuedEdit;
    this.#onSpawn = options.onSpawn;
    this.#spawnDefault = options.spawnDefault;
    this.#harness = options.harness === true;
    this.#spawnProtocol = options.spawnProtocol;
    this.#extensions = options.extensions;
    this.#busy = options.busy;
    this.#onBusy = options.onBusy;
    this.#models = options.models;
    this.#endedSpawns = options.endedSpawns ?? [];
    this.#onPartCall = options.onPartCall;
    this.#onPartEvent = options.onPartEvent;
    this.#onSpawnQuery = options.onSpawnQuery;
    this.#onSpawnControl = options.onSpawnControl;
  }

  /**
   * An extension part's call to its switchboard part, on this link. Never
   * rejects: a link that is down, or a switchboard that refuses the request
   * (an older one), is `no-head`.
   */
  async partCall(
    extension: string,
    method: string,
    input: unknown,
    timeoutMs: number,
  ): Promise<ChannelAnswer> {
    const hosted = this.#hosted;
    if (hosted === undefined) {
      return { error: "the runner is not linked to its switchboard now", code: "no-head" };
    }
    try {
      const reply = await hosted.connection.request({
        type: "part-call",
        sessionId: hosted.sessionId,
        extension,
        method,
        input,
        timeoutMs,
      });
      return reply.partCall ?? { error: "the switchboard sent no answer", code: "no-head" };
    } catch (error) {
      return {
        error: `the switchboard refused the call: ${(error as Error).message}`.slice(0, 1000),
        code: "no-head",
      };
    }
  }

  /** An extension part's event for its switchboard part; dropped when the link is down. */
  partEmit(extension: string, event: string, data: unknown): void {
    const hosted = this.#hosted;
    if (hosted === undefined) {
      return;
    }
    hosted.connection
      .request({ type: "part-event", sessionId: hosted.sessionId, extension, event, data })
      .catch((error: unknown) =>
        this.#deps.debug(`an extension's event was refused: ${(error as Error).message}`),
      );
  }

  /** Answers a switchboard part's call on the connection it came on. */
  async #partCall(
    connection: LinkConnection,
    sessionId: string,
    event: PartCallEvent,
  ): Promise<void> {
    const answer: ChannelAnswer =
      this.#onPartCall === undefined
        ? { error: "this runner runs no extension parts", code: "no-part" }
        : await this.#onPartCall(event);
    try {
      await connection.request({
        type: "part-call-answer",
        sessionId,
        call: event.call,
        ...("error" in answer
          ? { error: answer.error, code: answer.code }
          : { result: answer.result }),
      });
    } catch (error) {
      this.#deps.debug(`answering call ${event.call} failed: ${(error as Error).message}`);
    }
  }

  /** Answers the spawn form's query (or the owner's control) on the connection it came on. */
  async #spawnQuery(
    connection: LinkConnection,
    sessionId: string,
    event: SpawnQueryEvent | SpawnControlEvent,
  ): Promise<void> {
    let answer: { answer: unknown } | { error: string };
    const handle =
      event.type === "spawn-query"
        ? this.#onSpawnQuery === undefined
          ? undefined
          : () => (this.#onSpawnQuery as SpawnQueryHandler)(event)
        : this.#onSpawnControl === undefined
          ? undefined
          : () => (this.#onSpawnControl as SpawnControlHandler)(event);
    if (handle === undefined) {
      answer = {
        error:
          event.type === "spawn-query"
            ? "this runner answers no spawn queries"
            : "this runner takes no control of its sessions",
      };
    } else {
      try {
        answer = { answer: await handle() };
      } catch (error) {
        answer = { error: (error as Error).message.slice(0, 1000) || "the query failed" };
      }
    }
    try {
      await connection.request({
        type: "spawn-query-answer",
        sessionId,
        request: event.request,
        ...answer,
      });
    } catch (error) {
      this.#deps.debug(`answering query ${event.request} failed: ${(error as Error).message}`);
    }
  }

  /** The runner's models for spawns changed: told to the switchboard (when linked; else at the next `runner`). */
  reportModels(): void {
    const hosted = this.#hosted;
    const models = this.#models?.();
    if (hosted === undefined || models === undefined) {
      return;
    }
    hosted.connection
      .request({ type: "spawn-models", sessionId: hosted.sessionId, models })
      .catch((error: unknown) =>
        this.#deps.debug(`reporting the models failed: ${(error as Error).message}`),
      );
  }

  /** The runner's busy folders changed: told to the switchboard (when linked; else at the next `runner`). */
  reportBusy(): void {
    const hosted = this.#hosted;
    const busy = this.#busy?.();
    if (hosted === undefined || busy === undefined) {
      return;
    }
    hosted.connection
      .request({ type: "busy-folders", sessionId: hosted.sessionId, busy })
      .catch((error: unknown) =>
        this.#deps.debug(`reporting the busy folders failed: ${(error as Error).message}`),
      );
  }

  /** Starts what a spawn event asks for and answers the switchboard on the same connection. */
  async #spawn(connection: LinkConnection, sessionId: string, event: SpawnEvent): Promise<void> {
    let answer: { started: Omit<SpawnResult, "runner"> } | { error: string };
    if (this.#onSpawn === undefined) {
      answer = { error: "this runner takes no spawns" };
    } else {
      try {
        answer = { started: await this.#onSpawn(event) };
      } catch (error) {
        answer = { error: (error as Error).message.slice(0, 1000) || "the spawn failed" };
      }
    }
    try {
      await connection.request({
        type: "spawn-answer",
        sessionId,
        request: event.request,
        ...answer,
      });
    } catch (error) {
      this.#deps.log(`answering spawn ${event.request} failed: ${(error as Error).message}`);
    }
  }

  /**
   * Linked before claude's session attached: gives it {@link ATTACH_GRACE_MS},
   * then asks the switchboard whether it has, and says so when it hasn't.
   */
  async #checkAttached(hosted: Hosted, signal: AbortSignal): Promise<void> {
    if (this.#toldUnattached === hosted.sessionId) {
      return;
    }
    await this.#deps.sleep(ATTACH_GRACE_MS, signal);
    if (signal.aborted || this.#hosted !== hosted) {
      return;
    }
    try {
      const reply = await hosted.connection.request({
        type: "runner-check",
        sessionId: hosted.sessionId,
        notify: true,
      });
      if (reply.attached === false) {
        this.#toldUnattached = hosted.sessionId;
        this.#deps.log(
          `claude's session has not attached to the bot ${ATTACH_GRACE_MS / 1000} s after linking: the plugin's bridge did not come up (under a service, check that node is on its PATH); the owner's messages still reach it, but its answers can't`,
        );
      }
    } catch (error) {
      this.#deps.debug(`checking the session's attachment failed: ${(error as Error).message}`);
    }
  }

  /** The session claude runs (from its init event): link it, again if it changed. */
  setSession(sessionId: string): void {
    if (sessionId === this.#sessionId) {
      return;
    }
    this.#sessionId = sessionId;
    // A new session: drop the old link, the loop links the new one.
    this.#hosted?.connection.close();
    this.#wake?.();
  }

  /** Whether the owner's chat is linked to the session now. */
  get linked(): boolean {
    return this.#hosted !== undefined;
  }

  /** Keeps the link up until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      const sessionId = this.#sessionId;
      if (sessionId === undefined) {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        this.#wake = undefined;
        continue;
      }
      let connection: LinkConnection | undefined;
      try {
        connection = await this.#deps.connect();
        const closed = new Promise<void>((resolve) => connection?.onClose(resolve));
        connection.onEvent((event) => {
          if (event.type === "message") {
            this.#onMessage(event);
          } else if (event.type === "draft-stopped") {
            this.#onDraftStopped?.(event.draftId);
          } else if (event.type === "message-edit" && event.queued === true) {
            this.#onQueuedEdit?.({ type: "message", ...event.message });
          } else if (event.type === "queue-action") {
            this.#onQueueAction?.(event.action, event.chatId, event.messageId);
          } else if (event.type === "button-press") {
            this.#onPress?.(event);
          } else if (event.type === "spawn" && connection !== undefined) {
            void this.#spawn(connection, sessionId, event);
          } else if (event.type === "busy-folders") {
            this.#onBusy?.(busyFoldersOf(event.folders));
          } else if (event.type === "part-call" && connection !== undefined) {
            void this.#partCall(connection, sessionId, event);
          } else if (event.type === "part-event") {
            this.#onPartEvent?.(event);
          } else if (
            (event.type === "spawn-query" || event.type === "spawn-control") &&
            connection !== undefined
          ) {
            void this.#spawnQuery(connection, sessionId, event);
          }
        });
        const reply = await connection.request({
          type: "runner",
          sessionId,
          name: this.#name,
          ...(this.#spawnDefault !== undefined && { spawnDefault: this.#spawnDefault }),
          ...(this.#harness && { harness: true }),
          ...(this.#spawnProtocol !== undefined && { spawnProtocol: this.#spawnProtocol }),
          ...(this.#extensions !== undefined && { extensions: this.#extensions() }),
          ...(this.#busy !== undefined && { busy: this.#busy() }),
          ...(this.#models !== undefined && { models: this.#models() }),
          ...(this.#endedSpawns.length > 0 && { endedSpawns: [...this.#endedSpawns] }),
        });
        const place = reply.runner ?? { chatId: 0 };
        this.#hosted = { connection, sessionId, place };
        this.#deps.log(
          `linked to the owner's chat${place.threadId === undefined ? "" : ` (topic ${place.threadId})`}`,
        );
        if (this.#waiting) {
          void this.#sendStatus(this.#hosted);
        }
        if (place.attached === false) {
          void this.#checkAttached(this.#hosted, signal);
        }
        if (this.#limits !== undefined) {
          void this.#sendLimits(this.#hosted, this.#limits);
        }
        if (this.#menu !== undefined && this.#harness) {
          void this.#sendMenu(this.#hosted, this.#menu);
        }
        failures = 0;
        for (const wake of this.#waiters.splice(0)) {
          wake();
        }
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        await Promise.race([closed, aborted]);
        this.#hosted = undefined;
        if (signal.aborted) {
          connection.close();
          return;
        }
        if (this.#sessionId === sessionId) {
          this.#deps.log("the link to the switchboard dropped; linking again");
        }
      } catch (error) {
        this.#hosted = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(`linking to the switchboard failed: ${(error as Error).message}`);
        }
        failures += 1;
      }
      if (this.#sessionId !== sessionId) {
        continue;
      }
      const wait = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)] ?? 1_000;
      await this.#deps.sleep(wait, signal);
    }
  }

  async send(
    text: string,
    options: { markdown?: boolean; html?: boolean; silent?: boolean; buttons?: AskButton[][] },
  ): Promise<number[] | undefined> {
    const format = formatOf(options);
    // The runner links before claude's session has attached to the bot (after a
    // restart, say): the switchboard refuses a send until it has, so wait for it.
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      const hosted = await this.#ready();
      if (hosted === undefined) {
        this.#deps.log("a message for the owner was dropped: not linked to the switchboard");
        return undefined;
      }
      try {
        const reply = await hosted.connection.request({
          type: "send",
          sessionId: hosted.sessionId,
          text,
          chatId: hosted.place.chatId,
          ...(hosted.place.threadId !== undefined && { threadId: hosted.place.threadId }),
          ...(format !== undefined && { format }),
          ...(options.silent === true && { silent: true }),
          // Only the owner's presses count; the switchboard passes them on to this link only.
          ...(options.buttons !== undefined && {
            buttons: options.buttons,
            who: "owner" as const,
          }),
        });
        return reply.sent?.messageIds;
      } catch (error) {
        const wait = ATTACH_RETRY_MS[Math.min(attempt, ATTACH_RETRY_MS.length - 1)] ?? 1_000;
        if (
          error instanceof SwitchboardError &&
          error.code === "not-attached" &&
          waited + wait <= READY_WAIT_MS
        ) {
          waited += wait;
          const controller = new AbortController();
          await this.#deps.sleep(wait, controller.signal);
          continue;
        }
        this.#deps.log(`sending to the owner failed: ${(error as Error).message}`);
        return undefined;
      }
    }
  }

  /** The owner's message waits for the running turn: the switchboard marks it (#214). */
  async queueHold(ref: QueuedMessageRef): Promise<void> {
    const hosted = await this.#ready();
    if (hosted === undefined) {
      return;
    }
    try {
      await hosted.connection.request({
        type: "queue",
        sessionId: hosted.sessionId,
        action: "hold",
        messages: [ref],
      });
    } catch (error) {
      this.#deps.log(
        `marking the owner's message ${ref.messageId} queued failed: ${(error as Error).message}`,
      );
    }
  }

  /** Which of these waiting messages may go to claude now (#214); undefined when not asked. */
  async queueRelease(refs: QueuedMessageRef[]): Promise<QueuedMessageRef[] | undefined> {
    const hosted = await this.#ready();
    if (hosted === undefined) {
      return undefined;
    }
    try {
      const reply = await hosted.connection.request({
        type: "queue",
        sessionId: hosted.sessionId,
        action: "release",
        messages: refs,
      });
      const released = reply.queue?.released;
      if (released === undefined) {
        return undefined;
      }
      return refs.filter((ref) =>
        released.some((done) => done.chatId === ref.chatId && done.messageId === ref.messageId),
      );
    } catch (error) {
      this.#deps.log(`checking the owner's waiting messages failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /**
   * Deletes one of the owner's messages that held a secret from the chat,
   * and its text from the switchboard's store; false when that failed.
   */
  async redact(messageId: number): Promise<boolean> {
    const hosted = await this.#ready();
    if (hosted === undefined) {
      return false;
    }
    try {
      await hosted.connection.request({
        type: "runner-redact",
        sessionId: hosted.sessionId,
        messageId,
      });
      return true;
    } catch (error) {
      this.#deps.log(
        `deleting the owner's message ${messageId} failed: ${(error as Error).message}`,
      );
      return false;
    }
  }

  async edit(
    messageId: number,
    text: string,
    options: { html?: boolean; buttons?: AskButton[][]; removeButtons?: boolean } = {},
  ): Promise<void> {
    const hosted = await this.#ready();
    if (hosted === undefined) {
      return;
    }
    const format = formatOf(options);
    try {
      await hosted.connection.request({
        type: "edit",
        sessionId: hosted.sessionId,
        chatId: hosted.place.chatId,
        messageId,
        text,
        ...(format !== undefined && { format }),
        ...(options.buttons !== undefined && { buttons: options.buttons, who: "owner" as const }),
        ...(options.removeButtons === true && { removeButtons: true }),
      });
    } catch (error) {
      this.#deps.debug(`editing a message failed: ${(error as Error).message}`);
    }
  }

  /**
   * Whether something waits for the owner (a question, a permission): shown
   * in the session topic's name. Sent again after a reconnect.
   */
  setWaiting(waiting: boolean): void {
    if (waiting === this.#waiting) {
      return;
    }
    this.#waiting = waiting;
    const hosted = this.#hosted;
    if (hosted !== undefined) {
      void this.#sendStatus(hosted);
    }
  }

  /**
   * The session's usage reading (#225, step 6), for the switchboard to pick the
   * front desk by. Sent again after a reconnect.
   */
  reportLimits(reading: LimitsReading): void {
    this.#limits = reading;
    const hosted = this.#hosted;
    if (hosted !== undefined) {
      void this.#sendLimits(hosted, reading);
    }
  }

  /**
   * The session's commands and skills as `h_` entries for the owner's menu
   * (session-commands.ts), when it takes the harness commands. Sent again
   * after a reconnect.
   */
  reportMenu(menu: readonly MenuEntry[]): void {
    this.#menu = menu;
    const hosted = this.#hosted;
    if (hosted !== undefined && this.#harness) {
      void this.#sendMenu(hosted, menu);
    }
  }

  async #sendMenu(hosted: Hosted, menu: readonly MenuEntry[]): Promise<void> {
    try {
      await hosted.connection.request({
        type: "runner-commands",
        sessionId: hosted.sessionId,
        commands: menu.slice(0, MAX_WRAP_COMMANDS).map(({ command, description }) => ({
          command,
          description,
        })),
      });
    } catch (error) {
      this.#deps.log(
        `sending the session's commands for the menu failed: ${(error as Error).message}`,
      );
    }
  }

  async #sendLimits(hosted: Hosted, reading: LimitsReading): Promise<void> {
    try {
      await hosted.connection.request({
        type: "limits",
        sessionId: hosted.sessionId,
        windows: reading.windows,
        limited: reading.limited,
        ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
      });
    } catch (error) {
      // Not attached (yet): the next reading goes again.
      this.#deps.debug(`reporting the usage reading failed: ${(error as Error).message}`);
    }
  }

  async #sendStatus(hosted: Hosted): Promise<void> {
    try {
      await hosted.connection.request({
        type: "runner-status",
        sessionId: hosted.sessionId,
        status: this.#waiting ? "waiting" : "online",
      });
    } catch (error) {
      this.#deps.debug(`setting the topic's status failed: ${(error as Error).message}`);
    }
  }

  async draft(draftId: number, text: string): Promise<boolean> {
    // No waiting for the link: a draft is only worth showing now.
    const hosted = this.#hosted;
    if (hosted === undefined) {
      return true;
    }
    try {
      await hosted.connection.request({
        type: "draft",
        sessionId: hosted.sessionId,
        draftId,
        text,
        markdown: true,
        canStop: true,
      });
      return true;
    } catch (error) {
      this.#deps.log(`a draft was refused: ${(error as Error).message}`);
      return false;
    }
  }

  async typing(): Promise<void> {
    const hosted = this.#hosted;
    if (hosted === undefined) {
      return;
    }
    try {
      await hosted.connection.request({
        type: "chat-action",
        sessionId: hosted.sessionId,
        chatId: hosted.place.chatId,
        ...(hosted.place.threadId !== undefined && { threadId: hosted.place.threadId }),
        action: "typing",
        durationMs: TYPING_MS,
      });
    } catch (error) {
      this.#deps.debug(`"typing…" failed: ${(error as Error).message}`);
    }
  }

  async transcribe(messageId: number): Promise<string | undefined> {
    const hosted = await this.#ready();
    if (hosted === undefined) {
      return undefined;
    }
    try {
      const reply = await hosted.connection.request({
        type: "transcribe",
        sessionId: hosted.sessionId,
        chatId: hosted.place.chatId,
        messageId,
      });
      return reply.transcript?.text;
    } catch (error) {
      this.#deps.log(`transcribing a voice message failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** The link, waiting up to READY_WAIT_MS for it. */
  async #ready(): Promise<Hosted | undefined> {
    if (this.#hosted !== undefined) {
      return this.#hosted;
    }
    const controller = new AbortController();
    await Promise.race([
      new Promise<void>((resolve) => this.#waiters.push(resolve)),
      this.#deps.sleep(READY_WAIT_MS, controller.signal),
    ]);
    controller.abort();
    return this.#hosted;
  }
}

/** The other runners' busy folders off an event: only well-formed entries. */
function busyFoldersOf(value: unknown): OtherBusyFolder[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is OtherBusyFolder =>
      item !== null &&
      typeof item === "object" &&
      typeof item.name === "string" &&
      typeof item.folder === "string" &&
      item.folder.startsWith("/") &&
      typeof item.runner === "string",
  );
}
