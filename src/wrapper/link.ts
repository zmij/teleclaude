/**
 * The wrapper's link to the bot's sidecar: once claude reports its session
 * id, the wrapper registers as that session's wrapper (`wrap`), so the
 * owner's private-chat messages come here instead of to the session's
 * bridge; it sends the session's transcript back through the same
 * connection. The connection is made again when it drops.
 */
import { type Reply, SidecarError } from "../shared/client.js";
import {
  MAX_WRAP_COMMANDS,
  type RequestBody,
  type SessionEvent,
  type WrapResult,
} from "../shared/protocol.js";
import type {
  BusyReport,
  OtherBusyFolder,
  ProviderModels,
  SpawnEvent,
  SpawnLifetime,
  SpawnResult,
  WrapperExtensionInfo,
} from "../shared/spawn.js";
import type { AskButton, ButtonPressEvent } from "./asks.js";
import type { LimitsReading, OwnerMessage, TelegramOut } from "./conversion.js";
import type { MenuEntry } from "./session-commands.js";

function formatOf(options: {
  markdown?: boolean;
  html?: boolean;
}): "markdown" | "html" | undefined {
  return options.html === true ? "html" : options.markdown === true ? "markdown" : undefined;
}

/** The part of a sidecar connection the link uses. */
export interface LinkConnection {
  request(body: RequestBody): Promise<Reply>;
  onEvent(listener: (event: SessionEvent) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface LinkDeps {
  /** Connects to the bot's sidecar, starting it if needed. */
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
 * Waits between sends the sidecar refused because claude's session has not
 * attached to the bot yet (it attaches a moment after the wrapper links),
 * up to {@link READY_WAIT_MS} in all.
 */
export const ATTACH_RETRY_MS = [500, 1_000, 2_000, 5_000] as const;
/**
 * How long after linking claude's session gets to attach to the bot through
 * the plugin's bridge before the wrapper says it hasn't (in its log, and to
 * the owner through the sidecar). The bridge fails where the wrapper doesn't
 * when a service's PATH has no node.
 */
export const ATTACH_GRACE_MS = 60_000;

/** Starts a spawned session; resolves with what started, rejects with why nothing did. */
export type SpawnHandler = (event: SpawnEvent) => Promise<Omit<SpawnResult, "wrapper">>;

interface Wrapped {
  connection: LinkConnection;
  sessionId: string;
  place: WrapResult;
}

export class SidecarLink implements TelegramOut {
  readonly #deps: LinkDeps;
  readonly #name: string;
  readonly #onMessage: (message: OwnerMessage) => void;
  readonly #onDraftStopped: ((draftId: number) => void) | undefined;
  readonly #onPress: ((event: ButtonPressEvent) => void) | undefined;
  readonly #onSpawn: SpawnHandler | undefined;
  readonly #spawnDefault: SpawnLifetime | undefined;
  readonly #harness: boolean;
  readonly #spawnProtocol: number | undefined;
  readonly #extensions: (() => WrapperExtensionInfo[]) | undefined;
  readonly #busy: (() => BusyReport) | undefined;
  readonly #onBusy: ((folders: OtherBusyFolder[]) => void) | undefined;
  readonly #models: (() => ProviderModels[]) | undefined;
  #waiting = false;
  /** The latest usage reading, sent again after a reconnect. */
  #limits: LimitsReading | undefined;
  /** The session's `h_` commands for the menu, sent again after a reconnect. */
  #menu: readonly MenuEntry[] | undefined;
  #sessionId: string | undefined;
  #wrapped: Wrapped | undefined;
  #waiters: (() => void)[] = [];
  /** Wakes the run loop when the session id changes. */
  #wake: (() => void) | undefined;
  /** The session the owner was told has not attached: told once per session. */
  #toldUnattached: string | undefined;

  constructor(
    deps: LinkDeps,
    options: {
      name: string;
      onMessage: (message: OwnerMessage) => void;
      /** The owner pressed Stop under one of the wrapper's drafts. */
      onDraftStopped?: (draftId: number) => void;
      /** The owner pressed a button under one of the wrapper's messages. */
      onPress?: (event: ButtonPressEvent) => void;
      /** A session asked this wrapper for a new one (docs/design/spawning.md). */
      onSpawn?: SpawnHandler;
      /** A spawn's lifetime when it names none (`spawn.default`): /spawn marks it. */
      spawnDefault?: SpawnLifetime;
      /** It takes the harness commands: the owner's chat's menu lists them (`wrap` with `harness`). */
      harness?: boolean;
      /** The spawn protocol it takes (SPAWN_PROTOCOL): an extension's folder and a model. */
      spawnProtocol?: number;
      /** The extensions' wrapper parts it runs, told in `wrap`. */
      extensions?: () => WrapperExtensionInfo[];
      /** Its wrapper's busy folders now, told in `wrap` (and with reportBusy). */
      busy?: () => BusyReport;
      /** The other wrappers' busy folders (of its user, on its host), as the sidecar tells them. */
      onBusy?: (folders: OtherBusyFolder[]) => void;
      /** The models the wrapper offers for spawns now, told in `wrap` (and with reportModels). */
      models?: () => ProviderModels[];
    },
  ) {
    this.#deps = deps;
    this.#name = options.name;
    this.#onMessage = options.onMessage;
    this.#onDraftStopped = options.onDraftStopped;
    this.#onPress = options.onPress;
    this.#onSpawn = options.onSpawn;
    this.#spawnDefault = options.spawnDefault;
    this.#harness = options.harness === true;
    this.#spawnProtocol = options.spawnProtocol;
    this.#extensions = options.extensions;
    this.#busy = options.busy;
    this.#onBusy = options.onBusy;
    this.#models = options.models;
  }

  /** The wrapper's models for spawns changed: told to the sidecar (when linked; else at the next `wrap`). */
  reportModels(): void {
    const wrapped = this.#wrapped;
    const models = this.#models?.();
    if (wrapped === undefined || models === undefined) {
      return;
    }
    wrapped.connection
      .request({ type: "spawn-models", sessionId: wrapped.sessionId, models })
      .catch((error: unknown) =>
        this.#deps.debug(`reporting the models failed: ${(error as Error).message}`),
      );
  }

  /** The wrapper's busy folders changed: told to the sidecar (when linked; else at the next `wrap`). */
  reportBusy(): void {
    const wrapped = this.#wrapped;
    const busy = this.#busy?.();
    if (wrapped === undefined || busy === undefined) {
      return;
    }
    wrapped.connection
      .request({ type: "busy-folders", sessionId: wrapped.sessionId, busy })
      .catch((error: unknown) =>
        this.#deps.debug(`reporting the busy folders failed: ${(error as Error).message}`),
      );
  }

  /** Starts what a spawn event asks for and answers the sidecar on the same connection. */
  async #spawn(connection: LinkConnection, sessionId: string, event: SpawnEvent): Promise<void> {
    let answer: { started: Omit<SpawnResult, "wrapper"> } | { error: string };
    if (this.#onSpawn === undefined) {
      answer = { error: "this wrapper takes no spawns" };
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
   * then asks the sidecar whether it has, and says so when it hasn't.
   */
  async #checkAttached(wrapped: Wrapped, signal: AbortSignal): Promise<void> {
    if (this.#toldUnattached === wrapped.sessionId) {
      return;
    }
    await this.#deps.sleep(ATTACH_GRACE_MS, signal);
    if (signal.aborted || this.#wrapped !== wrapped) {
      return;
    }
    try {
      const reply = await wrapped.connection.request({
        type: "wrap-check",
        sessionId: wrapped.sessionId,
        notify: true,
      });
      if (reply.attached === false) {
        this.#toldUnattached = wrapped.sessionId;
        this.#deps.log(
          `claude's session has not attached to the bot ${ATTACH_GRACE_MS / 1000} s after linking: the plugin's bridge did not come up (under a service, check that node is on its PATH); the owner's messages still reach it, but its answers can't`,
        );
      }
    } catch (error) {
      this.#deps.debug(`checking the session's attachment failed: ${(error as Error).message}`);
    }
  }

  /** The session claude runs (from its init event): wrap it, again if it changed. */
  setSession(sessionId: string): void {
    if (sessionId === this.#sessionId) {
      return;
    }
    this.#sessionId = sessionId;
    // A new session: drop the old wrap, the loop wraps the new one.
    this.#wrapped?.connection.close();
    this.#wake?.();
  }

  /** Whether the owner's chat is linked to the session now. */
  get linked(): boolean {
    return this.#wrapped !== undefined;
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
          } else if (event.type === "button-press") {
            this.#onPress?.(event);
          } else if (event.type === "spawn" && connection !== undefined) {
            void this.#spawn(connection, sessionId, event);
          } else if (event.type === "busy-folders") {
            this.#onBusy?.(busyFoldersOf(event.folders));
          }
        });
        const reply = await connection.request({
          type: "wrap",
          sessionId,
          name: this.#name,
          ...(this.#spawnDefault !== undefined && { spawnDefault: this.#spawnDefault }),
          ...(this.#harness && { harness: true }),
          ...(this.#spawnProtocol !== undefined && { spawnProtocol: this.#spawnProtocol }),
          ...(this.#extensions !== undefined && { extensions: this.#extensions() }),
          ...(this.#busy !== undefined && { busy: this.#busy() }),
          ...(this.#models !== undefined && { models: this.#models() }),
        });
        const place = reply.wrap ?? { chatId: 0 };
        this.#wrapped = { connection, sessionId, place };
        this.#deps.log(
          `linked to the owner's chat${place.threadId === undefined ? "" : ` (topic ${place.threadId})`}`,
        );
        if (this.#waiting) {
          void this.#sendStatus(this.#wrapped);
        }
        if (place.attached === false) {
          void this.#checkAttached(this.#wrapped, signal);
        }
        if (this.#limits !== undefined) {
          void this.#sendLimits(this.#wrapped, this.#limits);
        }
        if (this.#menu !== undefined && this.#harness) {
          void this.#sendMenu(this.#wrapped, this.#menu);
        }
        failures = 0;
        for (const wake of this.#waiters.splice(0)) {
          wake();
        }
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        await Promise.race([closed, aborted]);
        this.#wrapped = undefined;
        if (signal.aborted) {
          connection.close();
          return;
        }
        if (this.#sessionId === sessionId) {
          this.#deps.log("the link to the sidecar dropped; linking again");
        }
      } catch (error) {
        this.#wrapped = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(`linking to the sidecar failed: ${(error as Error).message}`);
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
    // The wrapper links before claude's session has attached to the bot (after a
    // restart, say): the sidecar refuses a send until it has, so wait for it.
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      const wrapped = await this.#ready();
      if (wrapped === undefined) {
        this.#deps.log("a message for the owner was dropped: not linked to the sidecar");
        return undefined;
      }
      try {
        const reply = await wrapped.connection.request({
          type: "send",
          sessionId: wrapped.sessionId,
          text,
          chatId: wrapped.place.chatId,
          ...(wrapped.place.threadId !== undefined && { threadId: wrapped.place.threadId }),
          ...(format !== undefined && { format }),
          ...(options.silent === true && { silent: true }),
          // Only the owner's presses count; the sidecar passes them on to this link only.
          ...(options.buttons !== undefined && {
            buttons: options.buttons,
            who: "owner" as const,
          }),
        });
        return reply.sent?.messageIds;
      } catch (error) {
        const wait = ATTACH_RETRY_MS[Math.min(attempt, ATTACH_RETRY_MS.length - 1)] ?? 1_000;
        if (
          error instanceof SidecarError &&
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

  /**
   * Deletes one of the owner's messages that held a secret from the chat,
   * and its text from the sidecar's store; false when that failed.
   */
  async redact(messageId: number): Promise<boolean> {
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      return false;
    }
    try {
      await wrapped.connection.request({
        type: "wrap-redact",
        sessionId: wrapped.sessionId,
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
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      return;
    }
    const format = formatOf(options);
    try {
      await wrapped.connection.request({
        type: "edit",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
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
    const wrapped = this.#wrapped;
    if (wrapped !== undefined) {
      void this.#sendStatus(wrapped);
    }
  }

  /**
   * The session's usage reading (#225, step 6), for the sidecar to pick the
   * front desk by. Sent again after a reconnect.
   */
  reportLimits(reading: LimitsReading): void {
    this.#limits = reading;
    const wrapped = this.#wrapped;
    if (wrapped !== undefined) {
      void this.#sendLimits(wrapped, reading);
    }
  }

  /**
   * The session's commands and skills as `h_` entries for the owner's menu
   * (session-commands.ts), when it takes the harness commands. Sent again
   * after a reconnect.
   */
  reportMenu(menu: readonly MenuEntry[]): void {
    this.#menu = menu;
    const wrapped = this.#wrapped;
    if (wrapped !== undefined && this.#harness) {
      void this.#sendMenu(wrapped, menu);
    }
  }

  async #sendMenu(wrapped: Wrapped, menu: readonly MenuEntry[]): Promise<void> {
    try {
      await wrapped.connection.request({
        type: "wrap-commands",
        sessionId: wrapped.sessionId,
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

  async #sendLimits(wrapped: Wrapped, reading: LimitsReading): Promise<void> {
    try {
      await wrapped.connection.request({
        type: "limits",
        sessionId: wrapped.sessionId,
        windows: reading.windows,
        limited: reading.limited,
        ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
      });
    } catch (error) {
      // Not attached (yet): the next reading goes again.
      this.#deps.debug(`reporting the usage reading failed: ${(error as Error).message}`);
    }
  }

  async #sendStatus(wrapped: Wrapped): Promise<void> {
    try {
      await wrapped.connection.request({
        type: "wrap-status",
        sessionId: wrapped.sessionId,
        status: this.#waiting ? "waiting" : "online",
      });
    } catch (error) {
      this.#deps.debug(`setting the topic's status failed: ${(error as Error).message}`);
    }
  }

  async draft(draftId: number, text: string): Promise<boolean> {
    // No waiting for the link: a draft is only worth showing now.
    const wrapped = this.#wrapped;
    if (wrapped === undefined) {
      return true;
    }
    try {
      await wrapped.connection.request({
        type: "draft",
        sessionId: wrapped.sessionId,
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
    const wrapped = this.#wrapped;
    if (wrapped === undefined) {
      return;
    }
    try {
      await wrapped.connection.request({
        type: "chat-action",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
        ...(wrapped.place.threadId !== undefined && { threadId: wrapped.place.threadId }),
        action: "typing",
        durationMs: TYPING_MS,
      });
    } catch (error) {
      this.#deps.debug(`"typing…" failed: ${(error as Error).message}`);
    }
  }

  async transcribe(messageId: number): Promise<string | undefined> {
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      return undefined;
    }
    try {
      const reply = await wrapped.connection.request({
        type: "transcribe",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
        messageId,
      });
      return reply.transcript?.text;
    } catch (error) {
      this.#deps.log(`transcribing a voice message failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** The link, waiting up to READY_WAIT_MS for it. */
  async #ready(): Promise<Wrapped | undefined> {
    if (this.#wrapped !== undefined) {
      return this.#wrapped;
    }
    const controller = new AbortController();
    await Promise.race([
      new Promise<void>((resolve) => this.#waiters.push(resolve)),
      this.#deps.sleep(READY_WAIT_MS, controller.signal),
    ]);
    controller.abort();
    return this.#wrapped;
  }
}

/** The other wrappers' busy folders off an event: only well-formed entries. */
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
      typeof item.wrapper === "string",
  );
}
