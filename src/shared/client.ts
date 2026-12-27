import { connect } from "node:net";
import type { Duplex } from "node:stream";
import type { AdminOutcome } from "./admin.js";
import type { AppsOutcome } from "./apps.js";
import type { ButtonPress } from "./buttons.js";
import type { ChannelAnswer } from "./extension-channel.js";
import type { GuardOutcome } from "./guard.js";
import type { AttachIdentity } from "./identity.js";
import type { ImageUsageReport } from "./image-usage.js";
import type { JobsReport } from "./jobs.js";
import { encode, NdjsonDecoder } from "./ndjson.js";
import type { OneShotLinkOutcome } from "./one-shot-links.js";
import type { PermissionOutcome } from "./permission.js";
import type { PollState, PollSummary } from "./polls.js";
import {
  type AccessOutcome,
  type AllWatchReport,
  type AttachedSessionInfo,
  type BotDefaults,
  type BotProfileOutcome,
  type BotsOutcome,
  type ClaimResult,
  type ContactsResult,
  type DownloadResult,
  type ErrorCode,
  type ExtensionAnswer,
  type ExtensionsResult,
  type HandedOff,
  type HandOffInfo,
  type HandoffResult,
  type HealthReport,
  type HistoryCount,
  type HistoryResult,
  type InfoResult,
  type InlineState,
  type KeepResult,
  type LeadResult,
  type OwnMessageOutcome,
  type PinsResult,
  parseServerMessage,
  type QueueResult,
  type ReloadResult,
  type RequestBody,
  type RolesResult,
  type RunnerRestartResult,
  type RunnerResult,
  type SandboxHealth,
  type SandboxRunnerResult,
  type SecretaryResult,
  type SendOutcome,
  type SessionEvent,
  type SessionHistoryResult,
  type SessionSendResult,
  type SharedPrincipal,
  type StatusResult,
  type TopicsResult,
  type TranscribeResult,
  type UsageReport,
} from "./protocol.js";
import type { SessionFacts } from "./session-facts.js";
import type { SettingsReport } from "./settings.js";
import type { SpawnResult } from "./spawn.js";
import type { StickersOutcome } from "./stickers.js";
import type { TagsResult } from "./tags.js";
import type { MetricData } from "./telemetry/metrics.js";
import type { LogsResult } from "./telemetry/query.js";
import { type TraceContext, traceContextFields } from "./telemetry/traces.js";
import type { TimerOutcome } from "./timers.js";
import type { TopicWatchesResult } from "./topic-watch.js";
import type { WelcomeOutcome } from "./welcome.js";
import type { WidgetOutcome } from "./widgets.js";

/** A request the switchboard refused. */
export class SwitchboardError extends Error {
  override name = "SwitchboardError";

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Reply {
  status?: StatusResult;
  /** The sessions attached to the bot, front desk first (`sessions`). */
  sessions?: AttachedSessionInfo[];
  /** What a queue release let through (#214). */
  queue?: QueueResult;
  /** What a session-send did. */
  sessionSend?: SessionSendResult;
  /** A hand-off's files (`hand-off`). */
  handOff?: HandOffInfo;
  /** What a handoff did (#225). */
  handoff?: HandoffResult;
  /** What a handoff-message did: the role and who got the message. */
  handedOff?: HandedOff;
  /** What a handoff-refusal did. */
  refusal?: "sent" | "retrying" | "blocked" | "failed" | "stopped" | "front-desk";
  /** What a spawn started (docs/design/spawning.md). */
  spawn?: SpawnResult;
  /** What a runner-restart did. */
  runnerRestart?: RunnerRestartResult;
  health?: HealthReport;
  metrics?: MetricData[];
  tags?: TagsResult;
  topicWatches?: TopicWatchesResult;
  settings?: Record<string, unknown>;
  /** `session-setting`: the setting's value (null: none). */
  setting?: Record<string, unknown> | null;
  identity?: AttachIdentity;
  /** On an attach or a roles request: the session's roles (docs/design/roles.md). */
  roles?: RolesResult;
  /** On a lead: what it did. */
  lead?: LeadResult;
  forgotten?: boolean;
  info?: InfoResult;
  /** On an info request from an attached session: its own facts. */
  sessionFacts?: { name: string; facts: SessionFacts };
  history?: HistoryResult;
  sessionHistory?: SessionHistoryResult;
  count?: HistoryCount;
  kept?: KeepResult;
  pins?: PinsResult;
  download?: DownloadResult;
  transcript?: TranscribeResult;
  sent?: SendOutcome;
  poll?: PollState;
  polls?: PollSummary[];
  contacts?: ContactsResult;
  logs?: LogsResult;
  topics?: TopicsResult;
  secretary?: SecretaryResult;
  presses?: ButtonPress[];
  usage?: UsageReport;
  /** A `usage` request's images view. */
  imageUsage?: ImageUsageReport;
  extensions?: ExtensionsResult;
  extensionAnswer?: ExtensionAnswer;
  /** A `reload-config`'s outcome. */
  reload?: ReloadResult;
  /** A `part-call`'s outcome: its result, or why it failed. */
  partCall?: ChannelAnswer;
  admin?: AdminOutcome;
  access?: AccessOutcome;
  bots?: BotsOutcome;
  inline?: InlineState;
  botProfile?: BotProfileOutcome;
  allWatch?: AllWatchReport;
  claim?: ClaimResult;
  runtimeSettings?: SettingsReport;
  jobs?: JobsReport;
  /** `bot-plans`: the bot's plan list; `plans` absent when its config has none. */
  botPlans?: { plans?: string[] };
  widget?: WidgetOutcome;
  own?: OwnMessageOutcome;
  permission?: PermissionOutcome;
  welcome?: WelcomeOutcome;
  guard?: GuardOutcome;
  apps?: AppsOutcome;
  stickers?: StickersOutcome;
  commandAnswer?: { summary: string };
  ownerRequest?: { requestId: number };
  /** A request-users keyboard sent: the request's id and its message. */
  usersRequest?: { requestId: number; messageId: number };
  /** A timer set, listed or cancelled (docs/timers.md). */
  timer?: TimerOutcome;
  /** A one-shot link sent (or its URL, when asked for). */
  oneShotLink?: OneShotLinkOutcome;
  sandboxRunner?: SandboxRunnerResult;
  sandboxHealth?: SandboxHealth[];
  runner?: RunnerResult;
  attached?: boolean;
  challenge?: { nonce: string };
  principal?: SharedPrincipal;
  transfer?: { id: string; size: number };
  chunk?: { data: string; eof: boolean };
  botSettings?: BotDefaults;
}

/**
 * What a process's requests to switchboards go through: given the request and how to send it,
 * sends it (in a client span: src/shared/telemetry/process.ts).
 */
export type RequestWrapper = (
  send: (body: RequestBody) => Promise<Reply>,
  body: RequestBody,
) => Promise<Reply>;

let requestWrapper: RequestWrapper | undefined;

/**
 * A connection to a switchboard's IPC socket, or to a stream that reaches one
 * (an SSH relay's stdio, #225 step 13).
 */
export class SwitchboardConnection {
  /**
   * Every request of this process's connections goes through `wrapper` from now on (its
   * tracing: docs/observability.md#traces); undefined: sent as they are.
   */
  static wrapRequests(wrapper: RequestWrapper | undefined): void {
    requestWrapper = wrapper;
  }

  readonly #socket: Duplex;
  readonly #pending = new Map<number, { resolve(reply: Reply): void; reject(e: Error): void }>();
  readonly #eventListeners: ((event: SessionEvent, trace?: TraceContext) => void)[] = [];
  readonly #closeListeners: (() => void)[] = [];
  readonly #decoder = new NdjsonDecoder();
  readonly #onData = (chunk: string): void => {
    try {
      for (const value of this.#decoder.push(chunk)) {
        this.#dispatch(value);
      }
    } catch {
      this.#socket.destroy();
    }
  };
  readonly #onError = (): void => {
    // Surfaced through "close", which always follows.
  };
  readonly #onSocketClose = (): void => this.#onClose();
  #nextId = 1;
  #closed = false;

  private constructor(socket: Duplex) {
    this.#socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", this.#onData);
    socket.on("error", this.#onError);
    socket.on("close", this.#onSocketClose);
  }

  /** A connection over a stream that already reaches a switchboard (an SSH relay's stdio). */
  static fromStream(stream: Duplex): SwitchboardConnection {
    return new SwitchboardConnection(stream);
  }

  /**
   * Hands the underlying stream over (to relay it, #225 step 13): this
   * connection stops reading it and is closed. Refused while a request is
   * waiting or a message is half read, which would be lost.
   */
  release(): Duplex {
    if (this.#pending.size > 0 || this.#decoder.hasPartialLine) {
      throw new Error("the connection is in the middle of a message");
    }
    this.#socket.off("data", this.#onData);
    this.#socket.off("error", this.#onError);
    this.#socket.off("close", this.#onSocketClose);
    this.#closed = true;
    return this.#socket;
  }

  /** Connects to a switchboard socket; rejects if nothing is listening there. */
  static connect(socketPath: string): Promise<SwitchboardConnection> {
    return new Promise((resolve, reject) => {
      const socket = connect(socketPath);
      socket.once("connect", () => {
        socket.off("error", reject);
        resolve(new SwitchboardConnection(socket));
      });
      socket.once("error", reject);
    });
  }

  /** Sends a request and resolves with the switchboard's reply, or rejects with a {@link SwitchboardError}. */
  request(body: RequestBody): Promise<Reply> {
    return requestWrapper === undefined
      ? this.#send(body)
      : requestWrapper((each) => this.#send(each), body);
  }

  #send(body: RequestBody): Promise<Reply> {
    if (this.#closed) {
      return Promise.reject(new Error("connection to the switchboard is closed"));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.write(encode({ ...body, id }));
    });
  }

  /**
   * Listens for events the switchboard pushes (to a registered bridge), each with the trace
   * context it came with, if any (docs/observability.md#traces).
   */
  onEvent(listener: (event: SessionEvent, trace?: TraceContext) => void): void {
    this.#eventListeners.push(listener);
  }

  /** Listens for the connection closing, from either side. */
  onClose(listener: () => void): void {
    this.#closeListeners.push(listener);
  }

  get closed(): boolean {
    return this.#closed;
  }

  close(): void {
    this.#socket.end();
  }

  #dispatch(value: unknown): void {
    const message = parseServerMessage(value);
    if (message.type === "event") {
      const fields = traceContextFields(message);
      const trace = fields.traceparent === undefined ? undefined : (fields as TraceContext);
      for (const listener of this.#eventListeners) {
        listener(message.event, trace);
      }
      return;
    }
    const pending = this.#pending.get(message.id);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(message.id);
    if (message.ok) {
      pending.resolve({
        ...(message.status !== undefined && { status: message.status }),
        ...(message.sessions !== undefined && { sessions: message.sessions }),
        ...(message.sessionSend !== undefined && { sessionSend: message.sessionSend }),
        ...(message.queue !== undefined && { queue: message.queue }),
        ...(message.handOff !== undefined && { handOff: message.handOff }),
        ...(message.handoff !== undefined && { handoff: message.handoff }),
        ...(message.handedOff !== undefined && { handedOff: message.handedOff }),
        ...(message.refusal !== undefined && { refusal: message.refusal }),
        ...(message.spawn !== undefined && { spawn: message.spawn }),
        ...(message.runnerRestart !== undefined && { runnerRestart: message.runnerRestart }),
        ...(message.health !== undefined && { health: message.health }),
        ...(message.metrics !== undefined && { metrics: message.metrics }),
        ...(message.tags !== undefined && { tags: message.tags }),
        ...(message.topicWatches !== undefined && { topicWatches: message.topicWatches }),
        ...(message.settings !== undefined && { settings: message.settings }),
        ...(message.setting !== undefined && { setting: message.setting }),
        ...(message.identity !== undefined && { identity: message.identity }),
        ...(message.roles !== undefined && { roles: message.roles }),
        ...(message.lead !== undefined && { lead: message.lead }),
        ...(message.forgotten !== undefined && { forgotten: message.forgotten }),
        ...(message.info !== undefined && { info: message.info }),
        ...(message.sessionFacts !== undefined && { sessionFacts: message.sessionFacts }),
        ...(message.history !== undefined && { history: message.history }),
        ...(message.sessionHistory !== undefined && { sessionHistory: message.sessionHistory }),
        ...(message.count !== undefined && { count: message.count }),
        ...(message.kept !== undefined && { kept: message.kept }),
        ...(message.pins !== undefined && { pins: message.pins }),
        ...(message.download !== undefined && { download: message.download }),
        ...(message.transcript !== undefined && { transcript: message.transcript }),
        ...(message.sent !== undefined && { sent: message.sent }),
        ...(message.poll !== undefined && { poll: message.poll }),
        ...(message.polls !== undefined && { polls: message.polls }),
        ...(message.contacts !== undefined && { contacts: message.contacts }),
        ...(message.logs !== undefined && { logs: message.logs }),
        ...(message.topics !== undefined && { topics: message.topics }),
        ...(message.secretary !== undefined && { secretary: message.secretary }),
        ...(message.presses !== undefined && { presses: message.presses }),
        ...(message.usage !== undefined && { usage: message.usage }),
        ...(message.extensions !== undefined && { extensions: message.extensions }),
        ...(message.partCall !== undefined && { partCall: message.partCall }),
        ...(message.reload !== undefined && { reload: message.reload }),
        ...(message.extensionAnswer !== undefined && {
          extensionAnswer: message.extensionAnswer,
        }),
        ...(message.admin !== undefined && { admin: message.admin }),
        ...(message.access !== undefined && { access: message.access }),
        ...(message.bots !== undefined && { bots: message.bots }),
        ...(message.inline !== undefined && { inline: message.inline }),
        ...(message.botProfile !== undefined && { botProfile: message.botProfile }),
        ...(message.allWatch !== undefined && { allWatch: message.allWatch }),
        ...(message.claim !== undefined && { claim: message.claim }),
        ...(message.runtimeSettings !== undefined && {
          runtimeSettings: message.runtimeSettings,
        }),
        ...(message.jobs !== undefined && { jobs: message.jobs }),
        ...(message.botPlans !== undefined && { botPlans: message.botPlans }),
        ...(message.widget !== undefined && { widget: message.widget }),
        ...(message.own !== undefined && { own: message.own }),
        ...(message.permission !== undefined && { permission: message.permission }),
        ...(message.welcome !== undefined && { welcome: message.welcome }),
        ...(message.guard !== undefined && { guard: message.guard }),
        ...(message.apps !== undefined && { apps: message.apps }),
        ...(message.stickers !== undefined && { stickers: message.stickers }),
        ...(message.commandAnswer !== undefined && { commandAnswer: message.commandAnswer }),
        ...(message.ownerRequest !== undefined && { ownerRequest: message.ownerRequest }),
        ...(message.usersRequest !== undefined && { usersRequest: message.usersRequest }),
        ...(message.timer !== undefined && { timer: message.timer }),
        ...(message.oneShotLink !== undefined && { oneShotLink: message.oneShotLink }),
        ...(message.sandboxRunner !== undefined && { sandboxRunner: message.sandboxRunner }),
        ...(message.sandboxHealth !== undefined && { sandboxHealth: message.sandboxHealth }),
        ...(message.runner !== undefined && { runner: message.runner }),
        ...(message.attached !== undefined && { attached: message.attached }),
        ...(message.challenge !== undefined && { challenge: message.challenge }),
        ...(message.principal !== undefined && { principal: message.principal }),
        ...(message.transfer !== undefined && { transfer: message.transfer }),
        ...(message.chunk !== undefined && { chunk: message.chunk }),
        ...(message.botSettings !== undefined && { botSettings: message.botSettings }),
      });
    } else {
      pending.reject(new SwitchboardError(message.error, message.message));
    }
  }

  #onClose(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const { reject } of this.#pending.values()) {
      reject(new Error("connection to the switchboard closed"));
    }
    this.#pending.clear();
    for (const listener of this.#closeListeners) {
      listener();
    }
  }
}
