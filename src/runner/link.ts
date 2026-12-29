/**
 * The runner's link to the bots' switchboards: once claude reports its session
 * id, the runner registers as that session's runner (`runner`) with the
 * switchboard of every bot the session is attached to (#287), so the owner's
 * private-chat messages of each come here instead of to the session's bridge;
 * it sends the session's transcript back through the same connections, to
 * every bot's owner chat: the session's terminals. A connection is made again
 * when it drops.
 *
 * The runner's own bot's terminal leads: a send returns its message ids, and
 * the other terminals' ids are kept against them, so an edit reaches every
 * copy and a press under any copy names the lead's id. The other terminals'
 * sends and edits go in order behind the conversation's, never holding it up.
 */
import { type Reply, SwitchboardError } from "../shared/client.js";
import { uploadBytes } from "../shared/contents.js";
import type { ChannelAnswer, PartCallEvent, PartEventEvent } from "../shared/extension-channel.js";
import type { ModelCallEvent, ModelFacts } from "../shared/model-calls.js";
import {
  MAX_RUNNER_BUTTON_MESSAGES,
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
import {
  type LimitsReading,
  type OwnerMessage,
  type TelegramOut,
  TYPING_REFRESH_MS,
} from "./conversion.js";
import type { OwnerRef } from "./input.js";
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

/** The link a model call came by: its answer and its transfers go back on it. */
export interface ModelCallLink {
  connection: LinkConnection;
  sessionId: string;
  /** The bot whose switchboard it is; none: the runner's own. */
  bot?: string;
}

/** Another bot's terminal (#287): the owner's private chat of a bot the session is attached to. */
export interface OtherTerminal {
  /** The bot's name: the owner's messages from its chat carry it. */
  bot: string;
  /** Connects to that bot's switchboard, starting it if needed. */
  connect(): Promise<LinkConnection>;
  /** That bot's `runner: drafts:` (default true); false: "typing…" there instead. */
  drafts?: boolean;
  /** That bot's `runner: typing:` (default true); false: never "typing…" there. */
  typing?: boolean;
}

export interface LinkDeps {
  /** Connects to the runner's own bot's switchboard, starting it if needed. */
  connect(): Promise<LinkConnection>;
  /** The terminals of the other bots the session is attached to (#287). */
  others?: readonly OtherTerminal[];
  /** The clock, for "typing…" on a terminal without drafts (default Date.now). */
  now?: () => number;
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /**
   * The session's identity on a bot (`bot`: another bot's; none: the runner's own), as its
   * identity file holds it: the link names it, so a session that starts a new conversation
   * under a new harness id takes its identity's topic at once. Undefined: none yet.
   */
  identity?(bot: string | undefined): Promise<string | undefined>;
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
/**
 * How many of the runner's messages keep their copies' ids on the other
 * terminals (for edits and presses there), the oldest dropped first: only the
 * latest messages are still edited or pressed, and the runner runs for weeks.
 */
export const KEPT_COPIES = 1_000;

/** A usage reading, with the custody plan the harness that read it was launched on. */
export type PlanReading = LimitsReading & { plan?: string };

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

/** One terminal: a bot's owner chat, through that bot's switchboard. */
interface Terminal {
  /** The bot's name; undefined: the runner's own bot. */
  readonly bot: string | undefined;
  readonly connect: () => Promise<LinkConnection>;
  readonly drafts: boolean;
  /** "typing…" shows there (`runner: typing:`). */
  readonly typing: boolean;
  hosted: Hosted | undefined;
  waiters: (() => void)[];
  /** Wakes its run loop when the session id changes. */
  wake: (() => void) | undefined;
  /** The session the owner was told has not attached here: told once per session. */
  toldUnattached: string | undefined;
  /** Another bot's: its sends and edits, in order, behind the conversation's. */
  chain: Promise<unknown>;
  /**
   * Another bot's: a send gave up on it (not linked, or the session not attached
   * there); later ones try once without waiting, until one goes through.
   */
  impatient: boolean;
  /** The turn (its draft id) whose drafts it refused: "typing…" there for the rest of it. */
  refusedDraft: number | undefined;
  /** When "typing…" went to it in place of a draft. */
  typedAt: number | undefined;
  /** Another bot's: its copies' message ids, to the lead's. */
  readonly leads: Map<number, number>;
  /**
   * Its messages sent with buttons, newest last: named again when it links, so their presses
   * still come here after the switchboard restarted or the link dropped.
   */
  readonly buttoned: number[];
}

/** A message's copy on another terminal: its ids once sent, and the lead's once known. */
interface Copy {
  ids?: number[] | undefined;
  lead?: number[];
}

/** One of a split message's ids on a copy: the same part, or its last. */
function copyId(ids: number[], index: number): number | undefined {
  return ids[Math.min(index, ids.length - 1)];
}

export class SwitchboardLink implements TelegramOut {
  readonly #deps: LinkDeps;
  readonly #now: () => number;
  readonly #name: string;
  readonly #onMessage: (message: OwnerMessage) => void;
  readonly #onDraftStopped: ((draftId: number) => void) | undefined;
  readonly #onModelCall: ((link: ModelCallLink, event: ModelCallEvent) => void) | undefined;
  readonly #onModelCallCancel: ((link: ModelCallLink, call: string) => void) | undefined;
  readonly #onLinkClosed: ((connection: LinkConnection) => void) | undefined;
  readonly #onPress: ((event: ButtonPressEvent) => void) | undefined;
  readonly #onQueuedEdit: ((message: OwnerMessage) => void) | undefined;
  readonly #onQueueAction:
    | ((action: QueueAction, chatId: number, messageId: number, bot?: string) => void)
    | undefined;
  readonly #onSpawn: SpawnHandler | undefined;
  readonly #spawnDefault: SpawnLifetime | undefined;
  readonly #harness: boolean;
  readonly #spawnProtocol: number | undefined;
  readonly #extensions: (() => RunnerExtensionInfo[]) | undefined;
  readonly #busy: (() => BusyReport) | undefined;
  readonly #onBusy: ((folders: OtherBusyFolder[]) => void) | undefined;
  readonly #models: (() => ProviderModels[]) | undefined;
  readonly #modelFacts: (() => ModelFacts | undefined) | undefined;
  readonly #onPartCall: ((event: PartCallEvent) => Promise<ChannelAnswer>) | undefined;
  readonly #onPartEvent: ((event: PartEventEvent) => void) | undefined;
  readonly #onSpawnQuery: SpawnQueryHandler | undefined;
  readonly #onSpawnControl: SpawnControlHandler | undefined;
  #waiting = false;
  /** The latest usage reading, sent again after a reconnect. */
  #limits: PlanReading | undefined;
  /** The session's `h_` commands for the menu, sent again after a reconnect. */
  #menu: readonly MenuEntry[] | undefined;
  #sessionId: string | undefined;
  /** The runner's own bot's terminal first, then the other bots'. */
  readonly #terminals: readonly Terminal[];
  readonly #own: Terminal;
  /** The ids of the spawns the runner discarded when it started, told on each link. */
  readonly #endedSpawns: readonly string[];
  /** The other terminals' copies of the runner's messages, by the lead's id. */
  readonly #copies = new Map<number, { index: number; copies: Map<Terminal, Copy> }>();
  /** The ids of messages the own bot's chat didn't take, led by another's copy: negative. */
  #nextLead = -1;

  constructor(
    deps: LinkDeps,
    options: {
      name: string;
      onMessage: (message: OwnerMessage) => void;
      /** The owner pressed Stop under one of the runner's drafts. */
      onDraftStopped?: (draftId: number) => void;
      /**
       * A switchboard gives the runner a model call to make (docs/design/model-tools.md#the-wire),
       * on the link it came by.
       */
      onModelCall?: (link: ModelCallLink, event: ModelCallEvent) => void;
      /** The switchboard ended a call it gave on that link (its caller did): no answer goes. */
      onModelCallCancel?: (link: ModelCallLink, call: string) => void;
      /** A link to a switchboard closed: the calls it gave are over, unanswered. */
      onLinkClosed?: (connection: LinkConnection) => void;
      /** The owner pressed a button under one of the runner's messages. */
      onPress?: (event: ButtonPressEvent) => void;
      /** A press on a waiting message's Send now or Cancel (#214); `bot`: another bot's chat. */
      onQueueAction?: (
        action: QueueAction,
        chatId: number,
        messageId: number,
        bot?: string,
      ) => void;
      /** The owner edited a message still waiting: its new version (#214). */
      onQueuedEdit?: (message: OwnerMessage) => void;
      /** The runner's own bot's `runner: drafts:` (default true). */
      drafts?: boolean;
      /** The runner's own bot's `runner: typing:` (default true); false: never "typing…". */
      typing?: boolean;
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
      /** The model tools the runner serves now, told in `runner` (and with reportModelFacts). */
      modelFacts?: () => ModelFacts | undefined;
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
    this.#now = deps.now ?? Date.now;
    this.#name = options.name;
    this.#onMessage = options.onMessage;
    this.#onDraftStopped = options.onDraftStopped;
    this.#onModelCall = options.onModelCall;
    this.#onModelCallCancel = options.onModelCallCancel;
    this.#onLinkClosed = options.onLinkClosed;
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
    this.#modelFacts = options.modelFacts;
    this.#endedSpawns = options.endedSpawns ?? [];
    this.#onPartCall = options.onPartCall;
    this.#onPartEvent = options.onPartEvent;
    this.#onSpawnQuery = options.onSpawnQuery;
    this.#onSpawnControl = options.onSpawnControl;
    const terminal = (
      bot: string | undefined,
      connect: () => Promise<LinkConnection>,
      drafts: boolean,
      typing: boolean,
    ): Terminal => ({
      bot,
      connect,
      drafts,
      typing,
      hosted: undefined,
      waiters: [],
      wake: undefined,
      toldUnattached: undefined,
      chain: Promise.resolve(),
      impatient: false,
      refusedDraft: undefined,
      typedAt: undefined,
      leads: new Map(),
      buttoned: [],
    });
    this.#own = terminal(undefined, deps.connect, options.drafts ?? true, options.typing ?? true);
    this.#terminals = [
      this.#own,
      ...(deps.others ?? []).map((other) =>
        terminal(other.bot, other.connect, other.drafts ?? true, other.typing ?? true),
      ),
    ];
  }

  /** The terminals of the other bots. */
  get #others(): readonly Terminal[] {
    return this.#terminals.slice(1);
  }

  /** The terminal of a bot's owner chat (undefined: the runner's own bot's). */
  #terminalOf(bot: string | undefined): Terminal | undefined {
    return bot === undefined ? this.#own : this.#others.find((t) => t.bot === bot);
  }

  /** How a log line names a terminal: nothing for the own bot's. */
  #of(t: Terminal): string {
    return t.bot === undefined ? "" : ` of ${t.bot}`;
  }

  /**
   * An extension part's call to its switchboard part, on the own bot's link.
   * Never rejects: a link that is down, or a switchboard that refuses the
   * request (an older one), is `no-head`.
   */
  async partCall(
    extension: string,
    method: string,
    input: unknown,
    timeoutMs: number,
  ): Promise<ChannelAnswer> {
    const hosted = this.#own.hosted;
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

  /** An extension part's event for its switchboard part; dropped when the own bot's link is down. */
  partEmit(extension: string, event: string, data: unknown): void {
    const hosted = this.#own.hosted;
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
  #partCall(connection: LinkConnection, sessionId: string, event: PartCallEvent): Promise<void> {
    return replyPartCall(connection, sessionId, event, this.#onPartCall, this.#deps.debug);
  }

  /** Answers the spawn form's query (or the owner's control) on the connection it came on. */
  #spawnQuery(
    connection: LinkConnection,
    sessionId: string,
    event: SpawnQueryEvent | SpawnControlEvent,
  ): Promise<void> {
    return replySpawnQuery(
      connection,
      sessionId,
      event,
      { query: this.#onSpawnQuery, control: this.#onSpawnControl },
      this.#deps.debug,
    );
  }

  /** The runner's models for spawns changed: told to the switchboards linked (else at the next `runner`). */
  reportModels(): void {
    const models = this.#models?.();
    if (models === undefined) {
      return;
    }
    for (const t of this.#terminals) {
      const hosted = t.hosted;
      hosted?.connection
        .request({ type: "spawn-models", sessionId: hosted.sessionId, models })
        .catch((error: unknown) =>
          this.#deps.debug(`reporting the models failed: ${(error as Error).message}`),
        );
    }
  }

  /** The runner's model tools changed: told to the switchboards linked (else at the next `runner`). */
  reportModelFacts(): void {
    const facts = this.#modelFacts?.();
    if (facts === undefined) {
      return;
    }
    for (const t of this.#terminals) {
      const hosted = t.hosted;
      hosted?.connection
        .request({ type: "model-capabilities", sessionId: hosted.sessionId, facts })
        .catch((error: unknown) =>
          this.#deps.debug(`reporting the model tools failed: ${(error as Error).message}`),
        );
    }
  }

  /** The runner's busy folders changed: told to the switchboards linked (else at the next `runner`). */
  reportBusy(): void {
    const busy = this.#busy?.();
    if (busy === undefined) {
      return;
    }
    for (const t of this.#terminals) {
      const hosted = t.hosted;
      hosted?.connection
        .request({ type: "busy-folders", sessionId: hosted.sessionId, busy })
        .catch((error: unknown) =>
          this.#deps.debug(`reporting the busy folders failed: ${(error as Error).message}`),
        );
    }
  }

  /** Starts what a spawn event asks for and answers the switchboard on the same connection. */
  #spawn(connection: LinkConnection, sessionId: string, event: SpawnEvent): Promise<void> {
    return replySpawn(connection, sessionId, event, this.#onSpawn, this.#deps.log);
  }

  /**
   * Linked before claude's session attached: gives it {@link ATTACH_GRACE_MS},
   * then asks the switchboard whether it has, and says so when it hasn't.
   */
  async #checkAttached(t: Terminal, hosted: Hosted, signal: AbortSignal): Promise<void> {
    if (t.toldUnattached === hosted.sessionId) {
      return;
    }
    await this.#deps.sleep(ATTACH_GRACE_MS, signal);
    if (signal.aborted || t.hosted !== hosted) {
      return;
    }
    try {
      const reply = await hosted.connection.request({
        type: "runner-check",
        sessionId: hosted.sessionId,
        notify: true,
      });
      if (reply.attached === false) {
        t.toldUnattached = hosted.sessionId;
        this.#deps.log(
          `claude's session has not attached to the bot${t.bot === undefined ? "" : ` ${t.bot}`} ${ATTACH_GRACE_MS / 1000} s after linking: the plugin's bridge did not come up (under a service, check that node is on its PATH); the owner's messages still reach it, but its answers can't`,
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
    // A new session: drop the old links, the loops link the new one.
    for (const t of this.#terminals) {
      t.hosted?.connection.close();
      t.wake?.();
    }
  }

  /** Whether the owner's chat of the runner's own bot is linked to the session now. */
  get linked(): boolean {
    return this.#own.hosted !== undefined;
  }

  /** Keeps every terminal's link up until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    await Promise.all(this.#terminals.map((t) => this.#keep(t, signal)));
  }

  /** An event from a terminal's switchboard. */
  #onEvent(t: Terminal, connection: LinkConnection, sessionId: string, event: SessionEvent): void {
    // The owner's messages from another bot's chat say so: their ids are that chat's.
    const bot = t.bot === undefined ? {} : { bot: t.bot };
    if (event.type === "message") {
      this.#onMessage({ ...event, ...bot });
    } else if (event.type === "runner-place") {
      this.#onPlace(t, connection, event.chatId, event.threadId);
    } else if (event.type === "draft-stopped") {
      this.#onDraftStopped?.(event.draftId);
    } else if (event.type === "model-call") {
      this.#onModelCall?.({ connection, sessionId, ...bot }, event);
    } else if (event.type === "model-call-cancel") {
      this.#onModelCallCancel?.({ connection, sessionId, ...bot }, event.call);
    } else if (event.type === "message-edit" && event.queued === true) {
      this.#onQueuedEdit?.({ type: "message", ...event.message, ...bot });
    } else if (event.type === "queue-action") {
      this.#onQueueAction?.(event.action, event.chatId, event.messageId, t.bot);
    } else if (event.type === "button-press") {
      // Under another bot's copy: named by the lead's id (0, none, when no longer kept).
      this.#onPress?.(
        t.bot === undefined ? event : { ...event, messageId: t.leads.get(event.messageId) ?? 0 },
      );
    } else if (event.type === "spawn") {
      void this.#spawn(connection, sessionId, event);
    } else if (event.type === "busy-folders") {
      this.#onBusy?.(busyFoldersOf(event.folders));
    } else if (event.type === "part-call") {
      void this.#partCall(connection, sessionId, event);
    } else if (event.type === "part-event") {
      this.#onPartEvent?.(event);
    } else if (event.type === "spawn-query" || event.type === "spawn-control") {
      void this.#spawnQuery(connection, sessionId, event);
    }
  }

  /** The session's identity on a terminal's bot, if known; a failure reads as none. */
  async #identityOn(t: Terminal): Promise<string | undefined> {
    try {
      return await this.#deps.identity?.(t.bot);
    } catch (error) {
      this.#deps.debug(
        `reading the session's identity${this.#of(t)} failed: ${(error as Error).message}`,
      );
      return undefined;
    }
  }

  /** The switchboard moved the session's place in a terminal's owner chat (`runner-place`). */
  #onPlace(t: Terminal, connection: LinkConnection, chatId: number, threadId?: number): void {
    const hosted = t.hosted;
    if (hosted === undefined || hosted.connection !== connection) {
      return;
    }
    const { threadId: _old, ...rest } = hosted.place;
    hosted.place = { ...rest, chatId, ...(threadId !== undefined && { threadId }) };
    this.#deps.log(
      `the session's place in the owner's chat${this.#of(t)} moved${threadId === undefined ? "" : ` to topic ${threadId}`}`,
    );
  }

  /** Keeps one terminal's link up until `signal` aborts. */
  async #keep(t: Terminal, signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      const sessionId = this.#sessionId;
      if (sessionId === undefined) {
        await new Promise<void>((resolve) => {
          t.wake = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        t.wake = undefined;
        continue;
      }
      let connection: LinkConnection | undefined;
      try {
        const opened = await t.connect();
        connection = opened;
        const closed = new Promise<void>((resolve) =>
          opened.onClose(() => {
            this.#onLinkClosed?.(opened);
            resolve();
          }),
        );
        opened.onEvent((event) => this.#onEvent(t, opened, sessionId, event));
        const modelFacts = this.#modelFacts?.();
        const identity = await this.#identityOn(t);
        const reply = await opened.request({
          type: "runner",
          sessionId,
          name: this.#name,
          ...(this.#spawnDefault !== undefined && { spawnDefault: this.#spawnDefault }),
          ...(this.#harness && { harness: true }),
          ...(this.#spawnProtocol !== undefined && { spawnProtocol: this.#spawnProtocol }),
          ...(this.#extensions !== undefined && { extensions: this.#extensions() }),
          ...(this.#busy !== undefined && { busy: this.#busy() }),
          ...(this.#models !== undefined && { models: this.#models() }),
          ...(modelFacts !== undefined && { modelFacts }),
          ...(this.#endedSpawns.length > 0 && { endedSpawns: [...this.#endedSpawns] }),
          ...(identity !== undefined && { identity }),
          placeEvents: true,
          ...(t.buttoned.length > 0 && { buttons: [...t.buttoned] }),
        });
        const place = reply.runner ?? { chatId: 0 };
        const hosted: Hosted = { connection: opened, sessionId, place };
        t.hosted = hosted;
        t.impatient = false;
        this.#deps.log(
          `linked to the owner's chat${this.#of(t)}${place.threadId === undefined ? "" : ` (topic ${place.threadId})`}`,
        );
        if (this.#waiting) {
          void this.#sendStatus(hosted);
        }
        if (place.attached === false) {
          void this.#checkAttached(t, hosted, signal);
        }
        if (this.#limits !== undefined) {
          void this.#sendLimits(hosted, this.#limits);
        }
        if (this.#menu !== undefined && this.#harness) {
          void this.#sendMenu(hosted, this.#menu);
        }
        failures = 0;
        for (const wake of t.waiters.splice(0)) {
          wake();
        }
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        await Promise.race([closed, aborted]);
        t.hosted = undefined;
        if (signal.aborted) {
          opened.close();
          return;
        }
        if (this.#sessionId === sessionId) {
          this.#deps.log(`the link to the switchboard${this.#of(t)} dropped; linking again`);
        }
      } catch (error) {
        t.hosted = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(
            `linking to the switchboard${this.#of(t)} failed: ${(error as Error).message}`,
          );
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

  /** Runs a step on another bot's terminal after its earlier ones. */
  #inOrder<T>(t: Terminal, step: () => Promise<T>): Promise<T> {
    const run = t.chain.then(step);
    t.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Sends to every terminal (`own`: only the runner's own bot's chat); resolves
   * with the own bot's message ids, or, when its chat didn't take it, ids that
   * stand for another bot's copy. The other bots' sends don't hold it up.
   */
  async send(
    text: string,
    options: {
      markdown?: boolean;
      html?: boolean;
      silent?: boolean;
      buttons?: AskButton[][];
      own?: boolean;
    },
  ): Promise<number[] | undefined> {
    const copies =
      options.own === true
        ? []
        : this.#others.map((t) => {
            const copy: Copy = {};
            const done = this.#inOrder(t, async () => {
              copy.ids = await this.#sendOn(t, text, options);
              this.#pair(t, copy);
              return copy.ids;
            });
            return { t, copy, done };
          });
    let lead = await this.#sendOn(this.#own, text, options);
    if (lead === undefined) {
      for (const { done } of copies) {
        const ids = await done;
        if (ids !== undefined) {
          lead = ids.map(() => this.#nextLead--);
          break;
        }
      }
    }
    if (lead !== undefined) {
      for (const { t, copy } of copies) {
        copy.lead = lead;
        this.#keepCopy(lead, t, copy);
        this.#pair(t, copy);
      }
    }
    return lead;
  }

  /** A copy's ids against the lead's, kept for the presses under it. */
  #pair(t: Terminal, copy: Copy): void {
    if (copy.ids === undefined || copy.lead === undefined) {
      return;
    }
    copy.lead.forEach((lead, index) => {
      const id = copyId(copy.ids ?? [], index);
      if (id !== undefined) {
        t.leads.set(id, lead);
      }
    });
  }

  /** Keeps a copy for the edits of the lead's ids, the oldest dropped past {@link KEPT_COPIES}. */
  #keepCopy(lead: number[], t: Terminal, copy: Copy): void {
    lead.forEach((id, index) => {
      const kept = this.#copies.get(id) ?? { index, copies: new Map<Terminal, Copy>() };
      kept.copies.set(t, copy);
      this.#copies.set(id, kept);
    });
    for (const [id, kept] of this.#copies) {
      if (this.#copies.size <= KEPT_COPIES) {
        break;
      }
      this.#copies.delete(id);
      for (const [other, { ids }] of kept.copies) {
        const copied = ids === undefined ? undefined : copyId(ids, kept.index);
        if (copied !== undefined && other.leads.get(copied) === id) {
          other.leads.delete(copied);
        }
      }
    }
  }

  async #sendOn(
    t: Terminal,
    text: string,
    options: { markdown?: boolean; html?: boolean; silent?: boolean; buttons?: AskButton[][] },
  ): Promise<number[] | undefined> {
    const format = formatOf(options);
    // Another bot's terminal that gave up already: its drops go to the debug log only.
    const drop = t.impatient ? this.#deps.debug : this.#deps.log;
    // The runner links before claude's session has attached to the bot (after a
    // restart, say): the switchboard refuses a send until it has, so wait for it.
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      const hosted = await this.#ready(t);
      if (hosted === undefined) {
        drop(`a message for the owner${this.#of(t)} was dropped: not linked to the switchboard`);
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
        t.impatient = false;
        const ids = reply.sent?.messageIds;
        if (options.buttons !== undefined && ids !== undefined) {
          t.buttoned.push(...ids);
          t.buttoned.splice(0, Math.max(0, t.buttoned.length - MAX_RUNNER_BUTTON_MESSAGES));
        }
        return ids;
      } catch (error) {
        const wait = ATTACH_RETRY_MS[Math.min(attempt, ATTACH_RETRY_MS.length - 1)] ?? 1_000;
        const unattached = error instanceof SwitchboardError && error.code === "not-attached";
        if (unattached && !t.impatient && waited + wait <= READY_WAIT_MS) {
          waited += wait;
          const controller = new AbortController();
          await this.#deps.sleep(wait, controller.signal);
          continue;
        }
        if (unattached && t.bot !== undefined) {
          t.impatient = true;
        }
        drop(`sending to the owner${this.#of(t)} failed: ${(error as Error).message}`);
        return undefined;
      }
    }
  }

  /**
   * Sends a text file to every terminal (a shell command's whole output, shell.ts), as contents,
   * so it works where the switchboard can't read the runner's files; resolves whether one took it.
   */
  async sendFile(name: string, data: Buffer, caption: string): Promise<boolean> {
    const sent = await Promise.all(
      this.#terminals.map(async (t) => {
        const hosted = await this.#ready(t);
        if (hosted === undefined) {
          return false;
        }
        try {
          const upload = await uploadBytes(hosted.connection, hosted.sessionId, name, data);
          await hosted.connection.request({
            type: "send-media",
            sessionId: hosted.sessionId,
            files: [{ upload, kind: "document" }],
            caption,
            chatId: hosted.place.chatId,
            ...(hosted.place.threadId !== undefined && { threadId: hosted.place.threadId }),
            silent: true,
          });
          return true;
        } catch (error) {
          this.#deps.log(
            `sending a file to the owner${this.#of(t)} failed: ${(error as Error).message}`,
          );
          return false;
        }
      }),
    );
    return sent.some(Boolean);
  }

  /** The owner's message waits for the running turn: the switchboard marks it (#214). */
  async queueHold(ref: OwnerRef): Promise<void> {
    const { bot, ...plain } = ref;
    const t = this.#terminalOf(bot);
    const hosted = t === undefined ? undefined : await this.#ready(t);
    if (hosted === undefined) {
      return;
    }
    try {
      await hosted.connection.request({
        type: "queue",
        sessionId: hosted.sessionId,
        action: "hold",
        messages: [plain],
      });
    } catch (error) {
      this.#deps.log(
        `marking the owner's message ${ref.messageId} queued failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Which of these waiting messages may go to claude now (#214), each asked of
   * its bot's switchboard; undefined when none could be asked (they all go).
   */
  async queueRelease(refs: OwnerRef[]): Promise<OwnerRef[] | undefined> {
    const byBot = new Map<string | undefined, OwnerRef[]>();
    for (const ref of refs) {
      byBot.set(ref.bot, [...(byBot.get(ref.bot) ?? []), ref]);
    }
    let asked = false;
    const released: OwnerRef[] = [];
    for (const [bot, group] of byBot) {
      const t = this.#terminalOf(bot);
      const answer = t === undefined ? undefined : await this.#releaseOn(t, group);
      if (answer === undefined) {
        released.push(...group);
      } else {
        asked = true;
        released.push(...answer);
      }
    }
    return asked ? released : undefined;
  }

  async #releaseOn(t: Terminal, refs: OwnerRef[]): Promise<OwnerRef[] | undefined> {
    const hosted = await this.#ready(t);
    if (hosted === undefined) {
      return undefined;
    }
    try {
      const reply = await hosted.connection.request({
        type: "queue",
        sessionId: hosted.sessionId,
        action: "release",
        messages: refs.map(({ bot: _bot, ...plain }): QueuedMessageRef => plain),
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
   * Deletes one of the owner's messages that held a secret from the chat
   * (`bot`: another bot's), and its text from the switchboard's store; false
   * when that failed.
   */
  async redact(messageId: number, bot?: string): Promise<boolean> {
    const t = this.#terminalOf(bot);
    const hosted = t === undefined ? undefined : await this.#ready(t);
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

  /** Edits one of the runner's messages (by the lead's id) on every terminal that has it. */
  async edit(
    messageId: number,
    text: string,
    options: { html?: boolean; buttons?: AskButton[][]; removeButtons?: boolean } = {},
  ): Promise<void> {
    const kept = this.#copies.get(messageId);
    for (const [t, copy] of kept?.copies ?? []) {
      void this.#inOrder(t, async () => {
        const id = copy.ids === undefined ? undefined : copyId(copy.ids, kept?.index ?? 0);
        if (id !== undefined) {
          await this.#editOn(t, id, text, options);
        }
      });
    }
    if (messageId > 0) {
      await this.#editOn(this.#own, messageId, text, options);
    }
  }

  async #editOn(
    t: Terminal,
    messageId: number,
    text: string,
    options: { html?: boolean; buttons?: AskButton[][]; removeButtons?: boolean },
  ): Promise<void> {
    const hosted = await this.#ready(t);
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
      this.#deps.debug(`editing a message${this.#of(t)} failed: ${(error as Error).message}`);
    }
  }

  /**
   * Whether something waits for the owner (a question, a permission): shown
   * in the session topic's name in every terminal. Sent again after a reconnect.
   */
  setWaiting(waiting: boolean): void {
    if (waiting === this.#waiting) {
      return;
    }
    this.#waiting = waiting;
    for (const t of this.#terminals) {
      if (t.hosted !== undefined) {
        void this.#sendStatus(t.hosted);
      }
    }
  }

  /**
   * The session's usage reading (#225, step 6), for the switchboards to pick the
   * front desk by. Sent again after a reconnect.
   */
  reportLimits(reading: PlanReading): void {
    this.#limits = reading;
    for (const t of this.#terminals) {
      if (t.hosted !== undefined) {
        void this.#sendLimits(t.hosted, reading);
      }
    }
  }

  /**
   * The session's commands and skills as `h_` entries for the owner's menu
   * (session-commands.ts), when it takes the harness commands. Sent again
   * after a reconnect.
   */
  reportMenu(menu: readonly MenuEntry[]): void {
    this.#menu = menu;
    if (!this.#harness) {
      return;
    }
    for (const t of this.#terminals) {
      if (t.hosted !== undefined) {
        void this.#sendMenu(t.hosted, menu);
      }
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

  async #sendLimits(hosted: Hosted, reading: PlanReading): Promise<void> {
    try {
      await hosted.connection.request({
        type: "limits",
        sessionId: hosted.sessionId,
        windows: reading.windows,
        limited: reading.limited,
        ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
        ...(reading.plan !== undefined && { plan: reading.plan }),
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

  /**
   * The answer being written, as a live draft in every terminal that takes
   * drafts ("typing…" in the others); false only when every one that takes
   * them refused.
   */
  async draft(draftId: number, text: string): Promise<boolean> {
    const results = await Promise.all(this.#terminals.map((t) => this.#draftOn(t, draftId, text)));
    return results.includes(true) || !results.includes(false);
  }

  /** A draft on one terminal: true shown, false refused, undefined not shown (typing… or not linked). */
  async #draftOn(t: Terminal, draftId: number, text: string): Promise<boolean | undefined> {
    // No waiting for the link: a draft is only worth showing now.
    const hosted = t.hosted;
    if (hosted === undefined) {
      return undefined;
    }
    if (!t.drafts || t.refusedDraft === draftId) {
      const now = this.#now();
      if (t.typedAt === undefined || now - t.typedAt >= TYPING_REFRESH_MS) {
        t.typedAt = now;
        await this.#typingOn(t);
      }
      return undefined;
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
      t.refusedDraft = draftId;
      this.#deps.log(`a draft${this.#of(t)} was refused: ${(error as Error).message}`);
      return false;
    }
  }

  async typing(): Promise<void> {
    await Promise.all(this.#terminals.map((t) => this.#typingOn(t)));
  }

  async #typingOn(t: Terminal): Promise<void> {
    const hosted = t.hosted;
    if (hosted === undefined || !t.typing) {
      // Not linked, or "typing…" is off there (`runner: typing: false`).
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
      this.#deps.debug(`"typing…"${this.#of(t)} failed: ${(error as Error).message}`);
    }
  }

  /** The transcript of the owner's voice message (`bot`: in another bot's chat). */
  async transcribe(messageId: number, bot?: string): Promise<string | undefined> {
    const t = this.#terminalOf(bot);
    const hosted = t === undefined ? undefined : await this.#ready(t);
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

  /**
   * A terminal's link, waiting up to READY_WAIT_MS for it; another bot's that
   * gave up once doesn't wait again until it links.
   */
  async #ready(t: Terminal): Promise<Hosted | undefined> {
    if (t.hosted !== undefined) {
      return t.hosted;
    }
    if (t.impatient) {
      return undefined;
    }
    const controller = new AbortController();
    await Promise.race([
      new Promise<void>((resolve) => t.waiters.push(resolve)),
      this.#deps.sleep(READY_WAIT_MS, controller.signal),
    ]);
    controller.abort();
    if (t.hosted === undefined && t.bot !== undefined) {
      t.impatient = true;
    }
    return t.hosted;
  }
}

/**
 * Starts what a spawn event asks for and answers the switchboard on the connection it came on
 * (a session's link or the runner's own, `sessionId` naming it).
 */
export async function replySpawn(
  connection: LinkConnection,
  sessionId: string,
  event: SpawnEvent,
  onSpawn: SpawnHandler | undefined,
  log: (line: string) => void,
): Promise<void> {
  let answer: { started: Omit<SpawnResult, "runner"> } | { error: string };
  if (onSpawn === undefined) {
    answer = { error: "this runner takes no spawns" };
  } else {
    try {
      answer = { started: await onSpawn(event) };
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
    log(`answering spawn ${event.request} failed: ${(error as Error).message}`);
  }
}

/** Answers the spawn form's query (or the owner's control) on the connection it came on. */
export async function replySpawnQuery(
  connection: LinkConnection,
  sessionId: string,
  event: SpawnQueryEvent | SpawnControlEvent,
  handlers: { query: SpawnQueryHandler | undefined; control: SpawnControlHandler | undefined },
  debug: (line: string) => void,
): Promise<void> {
  let answer: { answer: unknown } | { error: string };
  const { query, control } = handlers;
  const handle =
    event.type === "spawn-query"
      ? query === undefined
        ? undefined
        : () => query(event)
      : control === undefined
        ? undefined
        : () => control(event);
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
    debug(`answering query ${event.request} failed: ${(error as Error).message}`);
  }
}

/** Answers a switchboard part's call on the connection it came on. */
export async function replyPartCall(
  connection: LinkConnection,
  sessionId: string,
  event: PartCallEvent,
  onPartCall: ((event: PartCallEvent) => Promise<ChannelAnswer>) | undefined,
  debug: (line: string) => void,
): Promise<void> {
  const answer: ChannelAnswer =
    onPartCall === undefined
      ? { error: "this runner runs no extension parts", code: "no-part" }
      : await onPartCall(event);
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
    debug(`answering call ${event.call} failed: ${(error as Error).message}`);
  }
}

/** The other runners' busy folders off an event: only well-formed entries. */
export function busyFoldersOf(value: unknown): OtherBusyFolder[] {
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
