/**
 * The switchboard's OpenTelemetry metrics and spans: every instrument in one
 * place, with small methods the Telegram adapter, the IPC server and the app
 * call. Metrics are snapshotted every `metrics-interval` into an OTLP/JSON
 * file; nothing is ever sent anywhere (the user harvests the files).
 *
 * Attributes on metrics stay bounded (method names, outcomes, update and
 * request types); chat and user ids only ever go on spans, which describe
 * single operations.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";
import { type ModelCallTokens, modelCallTokens } from "../shared/model-call-tokens.js";
import type { Meter } from "../shared/protocol.js";
import {
  genAiProvider,
  MODEL_CALL_OPERATION,
  modelCallSpanName,
  modelCallTokenAttributes,
} from "../shared/telemetry/genai.js";
import {
  type Counter,
  encodeMetricsLine,
  type Histogram,
  type MetricData,
  MetricsRegistry,
} from "../shared/telemetry/metrics.js";
import type { Attributes, Scope } from "../shared/telemetry/otlp.js";
import { type Span, Tracer } from "../shared/telemetry/traces.js";
import {
  UNKNOWN_TRIGGER,
  type UsageTrigger,
  type UsageTriggerKind,
} from "../shared/usage-trigger.js";
import type { ModelCallOutcome } from "./model-dispatch.js";

/** How a Bot API call ended, for metrics. */
export type ApiOutcome =
  | "ok"
  | "bad_request"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  /** Not sent: held by the switchboard while Telegram's flood wait runs (flood-gate.ts). */
  | "held"
  | "server"
  | "error"
  | "network";

export function classifyApiError(code: number | undefined): ApiOutcome {
  switch (code) {
    case 400:
      return "bad_request";
    case 401:
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 429:
      return "rate_limited";
    default:
      return code !== undefined && code >= 500 ? "server" : "error";
  }
}

/** Seconds; for Telegram calls, IPC requests and similar. */
const DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];
/** Seconds between a message being sent and the switchboard receiving it. */
const LAG_BUCKETS = [0.5, 1, 2, 5, 15, 60, 300, 1800];
/** Seconds from a widget request to its answer (Telegram waits 15 s). */
const WIDGET_ANSWER_BUCKETS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 12, 15];
/** Seconds a transcription takes. */
const TRANSCRIPTION_BUCKETS = [1, 2, 5, 10, 20, 30, 60, 120, 300];
/** Seconds from a relayed permission prompt to its outcome (the default timeout is 10 min). */
const PERMISSION_BUCKETS = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800];

/** Values read when a snapshot is taken (each may be missing in tests). */
export interface Observations {
  pollingActive?: () => boolean;
  lastPollOkAt?: () => number | undefined;
  lastUpdateAt?: () => number | undefined;
  ipcConnections?: () => number;
  ipcSessions?: () => number;
  ipcAttached?: () => boolean;
  transcriptionQueue?: () => number;
  pollsOpen?: () => number;
  adminPending?: () => number;
  widgets?: () => number;
  permissionsPending?: () => number;
  typingActive?: () => number;
  /** Calls waiting for their chat's budget (chat-budget.ts). */
  budgetWaiting?: () => number;
  storeBytes?: () => number | undefined;
}

export interface SwitchboardTelemetryOptions {
  tracer?: Tracer;
  now?: () => number;
  /** People's ids, and chats and topics, on the token metrics and spans (`include-user-ids`). */
  includeUserIds?: boolean;
}

/**
 * The trigger kinds whose id is bounded by the config or the sessions (a role,
 * a watch, an app, a command, a session's name, the runner's work, what
 * Telegram reported): on the token metrics as `teleclaude.trigger.name`. A
 * timer's id, a multicast's target and a peer bot's id are not.
 */
const NAMED_TRIGGERS: ReadonlySet<UsageTriggerKind> = new Set([
  "role",
  "watch",
  "app",
  "command",
  "session",
  "runner",
  "telegram",
]);

/**
 * What started a meter's work as metric attributes: its kind always; its
 * name where bounded; the person behind it only with `include-user-ids`.
 */
export function triggerMetricAttributes(
  trigger: UsageTrigger,
  includeUserIds: boolean,
): Record<string, string> {
  return {
    "teleclaude.trigger": trigger.kind,
    ...(trigger.id !== undefined &&
      NAMED_TRIGGERS.has(trigger.kind) && { "teleclaude.trigger.name": trigger.id }),
    ...(includeUserIds &&
      trigger.user !== undefined && { "teleclaude.trigger.user": String(trigger.user) }),
  };
}

/**
 * What started a meter's work as span attributes: its kind and id (a peer
 * bot's id only with `include-user-ids`); the person, chat and topic only
 * with `include-user-ids` (a private chat's id is its person's).
 */
export function triggerSpanAttributes(
  trigger: UsageTrigger,
  includeUserIds: boolean,
): Record<string, string | number> {
  const id = trigger.kind === "peer-bot" && !includeUserIds ? undefined : trigger.id;
  return {
    "teleclaude.trigger": trigger.kind,
    ...(id !== undefined && { "teleclaude.trigger.id": id }),
    ...(includeUserIds && {
      ...(trigger.user !== undefined && { "teleclaude.trigger.user": String(trigger.user) }),
      ...(trigger.chatId !== undefined && { "teleclaude.trigger.chat_id": trigger.chatId }),
      ...(trigger.threadId !== undefined && { "teleclaude.trigger.thread_id": trigger.threadId }),
    }),
  };
}

/** What a model call's span knows before it is made. */
export interface ModelCallSpanRequest {
  capability: string;
  provider: string;
  /** The config's model; none: the runner's first. */
  model?: string;
}

/** One model call's tokens, as the GenAI token counters count them. */
export interface MeteredModelCall {
  /** Its capability (`images.generate`), as `teleclaude.route`. */
  route: string;
  provider: string;
  model: string;
  caller: { kind: "session" | "app"; name: string };
  trigger: UsageTrigger;
  tokens: ModelCallTokens;
}

export class SwitchboardTelemetry {
  readonly registry = new MetricsRegistry();
  readonly tracer: Tracer;
  readonly startedAt: number;
  readonly #now: () => number;
  readonly #includeUserIds: boolean;
  #observations: Observations = {};
  readonly #loopDelay = monitorEventLoopDelay({ resolution: 20 });
  #timer: NodeJS.Timeout | undefined;

  readonly #apiRequests: Counter;
  readonly #apiDuration: Histogram;
  readonly #rateLimited: Counter;
  readonly #retryAfter: Counter;
  readonly #budget: Counter;
  readonly #pollingStops: Counter;
  readonly #updates: Counter;
  readonly #updateLag: Histogram;
  readonly #routed: Counter;
  readonly #backlogHeld: Counter;
  readonly #tagged: Counter;
  readonly #peers: Counter;
  readonly #sent: Counter;
  readonly #sessionEvents: Counter;
  readonly #unattachedEvents: Counter;
  readonly #ipcRequests: Counter;
  readonly #ipcDuration: Histogram;
  readonly #transcriptions: Counter;
  readonly #transcriptionDuration: Histogram;
  readonly #pruned: Counter;
  readonly #kept: Counter;
  readonly #pins: Counter;
  readonly #widgetQueries: Counter;
  readonly #botProfileChanges: Counter;
  readonly #widgetAnswers: Counter;
  readonly #widgetAnswerDuration: Histogram;
  readonly #permissionRequests: Counter;
  readonly #permissionOutcomes: Counter;
  readonly #permissionDuration: Histogram;
  readonly #alerts: Counter;
  readonly #tokens: { input: Counter; output: Counter; cacheRead: Counter; cacheWrite: Counter };
  readonly #metered: Counter;
  readonly #imageCalls: Counter;
  readonly #imagesGenerated: Counter;

  constructor(options: SwitchboardTelemetryOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#includeUserIds = options.includeUserIds === true;
    this.startedAt = this.#now();
    this.tracer = options.tracer ?? new Tracer({ enabled: false });
    this.#loopDelay.enable();
    const r = this.registry;

    // Telegram API.
    this.#apiRequests = r.counter({
      name: "teleclaude.telegram.requests",
      description: "Bot API calls, by method and outcome",
      unit: "{request}",
    });
    this.#apiDuration = r.histogram(
      {
        name: "teleclaude.telegram.request.duration",
        description: "Bot API call duration (getUpdates excluded: it long-polls)",
        unit: "s",
      },
      DURATION_BUCKETS,
    );
    this.#rateLimited = r.counter({
      name: "teleclaude.telegram.rate_limited",
      description: "Bot API calls refused with 429 Too Many Requests",
      unit: "{request}",
    });
    this.#retryAfter = r.counter({
      name: "teleclaude.telegram.retry_after",
      description: "Total retry_after Telegram asked for on 429 refusals",
      unit: "s",
    });
    this.#budget = r.counter({
      name: "teleclaude.telegram.budget",
      description:
        "Bot API calls over their chat's budget, by kind (action, draft, edit, message) and " +
        "outcome (queued, coalesced into a later edit, skipped)",
      unit: "{request}",
    });

    // Polling and updates.
    this.#pollingStops = r.counter({
      name: "teleclaude.polling.stops",
      description: "Times polling stopped, by reason",
      unit: "{stop}",
    });
    this.#updates = r.counter({
      name: "teleclaude.updates",
      description: "Telegram updates received, by type",
      unit: "{update}",
    });
    this.#updateLag = r.histogram(
      {
        name: "teleclaude.update.lag",
        description: "Time from a message being sent to the switchboard receiving it",
        unit: "s",
      },
      LAG_BUCKETS,
    );
    this.#routed = r.counter({
      name: "teleclaude.messages.routed",
      description: "Received messages, by what routing did with them",
      unit: "{message}",
    });
    this.#backlogHeld = r.counter({
      name: "teleclaude.backlog.held",
      description: "Late messages kept but not delivered (offline backlog)",
      unit: "{message}",
    });
    this.#peers = r.counter({
      name: "teleclaude.peers.messages",
      description:
        "Peer-bot messages that would reach the session, by outcome (deliver, " +
        "peer-rate-limited, peer-loop)",
      unit: "{message}",
    });
    this.#tagged = r.counter({
      name: "teleclaude.tags.matched",
      description:
        "Messages with a watched hashtag, by tag and target (session, triage, agent, " +
        "or none when only kept or left out by from: allowed)",
      unit: "{message}",
    });

    // Outgoing and sessions.
    this.#sent = r.counter({
      name: "teleclaude.messages.sent",
      description: "Messages the bot sent, by who sent them (session or switchboard)",
      unit: "{message}",
    });
    this.#sessionEvents = r.counter({
      name: "teleclaude.session.events",
      description: "Events pushed to sessions, by type",
      unit: "{event}",
    });
    this.#unattachedEvents = r.counter({
      name: "teleclaude.session.events.unattached",
      description: "Events for the attached session while none was attached",
      unit: "{event}",
    });

    // IPC.
    this.#ipcRequests = r.counter({
      name: "teleclaude.ipc.requests",
      description: "IPC requests, by type and outcome (ok or the error code)",
      unit: "{request}",
    });
    this.#ipcDuration = r.histogram(
      { name: "teleclaude.ipc.request.duration", description: "IPC request duration", unit: "s" },
      DURATION_BUCKETS,
    );

    // Transcription and the store.
    this.#transcriptions = r.counter({
      name: "teleclaude.transcriptions",
      description: "Transcriptions run, by outcome",
      unit: "{transcription}",
    });
    this.#transcriptionDuration = r.histogram(
      { name: "teleclaude.transcription.duration", description: "Transcription time", unit: "s" },
      TRANSCRIPTION_BUCKETS,
    );
    this.#pruned = r.counter({
      name: "teleclaude.store.pruned",
      description: "Messages deleted past the retention period",
      unit: "{message}",
    });
    this.#kept = r.counter({
      name: "teleclaude.store.kept",
      description: "Messages given their own retention, by reason (keep, reaction)",
      unit: "{message}",
    });
    this.#pins = r.counter({
      name: "teleclaude.store.pins",
      description: "Pins recorded, by how the bot learned of them",
      unit: "{pin}",
    });

    this.#botProfileChanges = r.counter({
      name: "teleclaude.bot_profile.changes",
      description: "Changes to the bot's own profile, by field",
      unit: "{change}",
    });

    // Widgets.
    this.#widgetQueries = r.counter({
      name: "teleclaude.widget.queries",
      description: "Widget requests, by route (session, or why they were answered empty at once)",
      unit: "{request}",
    });
    this.#widgetAnswers = r.counter({
      name: "teleclaude.widget.answers",
      description: "Widget requests answered, by who answered (a handler, or auto-empty)",
      unit: "{request}",
    });
    this.#widgetAnswerDuration = r.histogram(
      {
        name: "teleclaude.widget.answer.duration",
        description: "Time from a widget request to its answer, by who answered",
        unit: "s",
      },
      WIDGET_ANSWER_BUCKETS,
    );

    // Owner alerts.
    this.#alerts = r.counter({
      name: "teleclaude.alerts",
      description:
        "Owner alerts by kind and phase (raised, sent, suppressed by the cooldown, recovered, failed to send)",
      unit: "{alert}",
    });

    // Metering: what sessions spent on the bot's messages, as their plugin
    // measured it. Names from the OpenTelemetry GenAI semantic conventions
    // (v0.1.0, Development); teleclaude's own dimensions under teleclaude.*.
    const token = (name: string, description: string) =>
      r.counter({ name: `gen_ai.client.inference.usage.${name}`, description, unit: "{token}" });
    this.#tokens = {
      input: token("input_tokens", "Input (prompt) tokens used, including cached tokens"),
      output: token("output_tokens", "Output tokens used"),
      cacheRead: token("cache_read.input_tokens", "Input tokens served from the prompt cache"),
      cacheWrite: token("cache_write.input_tokens", "Input tokens written to the prompt cache"),
    };
    this.#metered = r.counter({
      name: "teleclaude.meters",
      description: "Requests that carried a meter, by route and whether they made a message",
      unit: "{request}",
    });

    // Model tools (docs/design/model-tools.md#metering): counts, never prompts or images.
    this.#imageCalls = r.counter({
      name: "teleclaude.images.calls",
      description:
        "Image model calls, by provider, model, caller kind and outcome (done, denied, refused, failed)",
      unit: "{call}",
    });
    this.#imagesGenerated = r.counter({
      name: "teleclaude.images.generated",
      description: "Images the image model made, by provider, model and caller kind",
      unit: "{image}",
    });

    // Permission relay.
    this.#permissionRequests = r.counter({
      name: "teleclaude.permission.requests",
      description: "Permission prompts put to the owner in Telegram",
      unit: "{request}",
    });
    this.#permissionOutcomes = r.counter({
      name: "teleclaude.permission.outcomes",
      description:
        "Relayed permission prompts decided, by outcome (allowed, denied, timed-out, closed-app, ...)",
      unit: "{request}",
    });
    this.#permissionDuration = r.histogram(
      {
        name: "teleclaude.permission.duration",
        description: "Time from a relayed permission prompt to its outcome, by outcome",
        unit: "s",
      },
      PERMISSION_BUCKETS,
    );

    // Gauges, read at snapshot time.
    const o = () => this.#observations;
    const seconds = (ms: number | undefined) => (ms === undefined ? undefined : ms / 1000);
    r.gauge(
      { name: "teleclaude.build.info", description: "Always 1; the resource carries the version" },
      () => 1,
    );
    r.gauge(
      {
        name: "teleclaude.start_time",
        description: "When the switchboard started (Unix time)",
        unit: "s",
      },
      () => this.startedAt / 1000,
    );
    r.gauge({ name: "teleclaude.polling.active", description: "1 while polling Telegram" }, () => {
      const active = o().pollingActive;
      return active === undefined ? undefined : active() ? 1 : 0;
    });
    r.gauge(
      {
        name: "teleclaude.polling.last_ok",
        description: "When getUpdates last succeeded (Unix time)",
        unit: "s",
      },
      () => seconds(o().lastPollOkAt?.()),
    );
    r.gauge(
      {
        name: "teleclaude.update.last",
        description: "When the last update arrived (Unix time)",
        unit: "s",
      },
      () => seconds(o().lastUpdateAt?.()),
    );
    r.gauge(
      {
        name: "teleclaude.ipc.connections",
        description: "Open IPC connections",
        unit: "{connection}",
      },
      () => o().ipcConnections?.(),
    );
    r.gauge(
      { name: "teleclaude.ipc.sessions", description: "Registered sessions", unit: "{session}" },
      () => o().ipcSessions?.(),
    );
    r.gauge(
      { name: "teleclaude.ipc.attached", description: "1 while a session is attached" },
      () => {
        const attached = o().ipcAttached;
        return attached === undefined ? undefined : attached() ? 1 : 0;
      },
    );
    r.gauge(
      {
        name: "teleclaude.transcription.queue",
        description: "Voice notes waiting to be transcribed",
        unit: "{transcription}",
      },
      () => o().transcriptionQueue?.(),
    );
    r.gauge({ name: "teleclaude.polls.open", description: "Open polls", unit: "{poll}" }, () =>
      o().pollsOpen?.(),
    );
    r.gauge(
      {
        name: "teleclaude.admin.pending",
        description: "Admin actions waiting for the owner's confirmation",
        unit: "{action}",
      },
      () => o().adminPending?.(),
    );
    r.gauge(
      { name: "teleclaude.widgets", description: "Widgets in flight", unit: "{widget}" },
      () => o().widgets?.(),
    );
    r.gauge(
      {
        name: "teleclaude.permission.pending",
        description: "Relayed permission prompts waiting for an answer",
        unit: "{request}",
      },
      () => o().permissionsPending?.(),
    );
    r.gauge(
      {
        name: "teleclaude.typing.active",
        description: "Chats showing the bot typing",
        unit: "{chat}",
      },
      () => o().typingActive?.(),
    );
    r.gauge(
      {
        name: "teleclaude.telegram.budget.waiting",
        description: "Bot API calls waiting for their chat's budget",
        unit: "{request}",
      },
      () => o().budgetWaiting?.(),
    );
    r.gauge(
      { name: "teleclaude.store.size", description: "The store's database file", unit: "By" },
      () => o().storeBytes?.(),
    );
    r.gauge(
      { name: "teleclaude.process.memory.rss", description: "Resident memory", unit: "By" },
      () => process.memoryUsage().rss,
    );
    r.gauge(
      {
        name: "teleclaude.event_loop.delay",
        description: "Event-loop delay, p99 since the previous snapshot",
        unit: "s",
      },
      () => {
        const p99 = this.#loopDelay.percentile(99) / 1e9;
        this.#loopDelay.reset();
        return Number.isFinite(p99) && p99 > 0 ? p99 : undefined;
      },
    );
  }

  /** Where the gauges read from (the app sets these once its parts exist). */
  observe(observations: Observations): void {
    this.#observations = { ...this.#observations, ...observations };
  }

  apiCall(method: string, outcome: ApiOutcome, seconds?: number, retryAfter?: number): void {
    this.#apiRequests.add(1, { method, outcome });
    if (seconds !== undefined && method !== "getUpdates") {
      this.#apiDuration.record(seconds, { method });
    }
    if (outcome === "rate_limited") {
      this.#rateLimited.add(1, { method });
      if (retryAfter !== undefined && retryAfter > 0) {
        this.#retryAfter.add(retryAfter);
      }
    }
  }

  /**
   * A call the chat budget did not send at once (chat-budget.ts): `kind` is
   * action, draft, edit or message; `outcome` queued, coalesced or skipped.
   */
  budget(kind: string, outcome: string): void {
    this.#budget.add(1, { kind, outcome });
  }

  pollingStopped(reason: string): void {
    this.#pollingStops.add(1, { reason });
  }

  update(type: string, lagSeconds?: number): void {
    this.#updates.add(1, { type });
    if (lagSeconds !== undefined && lagSeconds >= 0) {
      this.#updateLag.record(lagSeconds);
    }
  }

  routed(action: string): void {
    this.#routed.add(1, { action });
  }

  backlogHeld(count: number): void {
    this.#backlogHeld.add(count);
  }

  /** A message with a watched tag; `tag` is one of the watched tags, so labels stay bounded. */
  tagged(tag: string, target: string): void {
    this.#tagged.add(1, { tag, target });
  }

  /** A peer bot's message that would reach the session: delivered or held back by a guard. */
  peer(outcome: "deliver" | "peer-rate-limited" | "peer-loop"): void {
    this.#peers.add(1, { outcome });
  }

  /**
   * A session's meter: its tokens per model on the GenAI usage counters
   * (strictly positive measurements only, as the conventions ask), and the
   * request itself, with what started its work; that goes on the request's
   * span too (the span current when it is recorded). The modality is
   * `text`: a turn is text unless it says otherwise (`unknown` is kept for what
   * isn't known, such as audio or video).
   */
  metered(
    meter: Meter,
    session: string,
    message: boolean,
    trigger: UsageTrigger = UNKNOWN_TRIGGER,
  ): void {
    const triggered = triggerMetricAttributes(trigger, this.#includeUserIds);
    this.tracer.current?.setAttributes(triggerSpanAttributes(trigger, this.#includeUserIds));
    this.#metered.add(1, {
      "teleclaude.route": meter.route,
      "teleclaude.message": message,
      "teleclaude.trigger": trigger.kind,
    });
    for (const model of meter.models) {
      const attributes = {
        "gen_ai.operation.name": "chat",
        "gen_ai.provider.name": "anthropic",
        "gen_ai.token.modality": "text",
        "gen_ai.response.model": model.model,
        "teleclaude.session": session,
        "teleclaude.route": meter.route,
        ...triggered,
      };
      const counts: [Counter, number][] = [
        [this.#tokens.input, model.input + model.cacheRead + model.cacheWrite],
        [this.#tokens.output, model.output],
        [this.#tokens.cacheRead, model.cacheRead],
        [this.#tokens.cacheWrite, model.cacheWrite],
      ];
      for (const [counter, count] of counts) {
        if (count > 0) {
          counter.add(count, attributes);
        }
      }
    }
  }

  sent(by: "session" | "switchboard", count: number): void {
    if (count > 0) {
      this.#sent.add(count, { by });
    }
  }

  sessionEvent(type: string, delivered: boolean): void {
    if (delivered) {
      this.#sessionEvents.add(1, { type });
    } else {
      this.#unattachedEvents.add(1, { type });
    }
  }

  ipcRequest(type: string, outcome: string, seconds: number): void {
    this.#ipcRequests.add(1, { type, outcome });
    this.#ipcDuration.record(seconds, { type });
  }

  transcription(outcome: "ok" | "failed", seconds: number): void {
    this.#transcriptions.add(1, { outcome });
    this.#transcriptionDuration.record(seconds);
  }

  kept(count: number, reason: "keep" | "reaction" = "keep"): void {
    if (count > 0) {
      this.#kept.add(count, { reason });
    }
  }

  botProfileChanged(field: string): void {
    this.#botProfileChanges.add(1, { field });
  }

  widgetQuery(route: string): void {
    this.#widgetQueries.add(1, { route });
  }

  widgetAnswer(by: string, seconds: number): void {
    this.#widgetAnswers.add(1, { by });
    this.#widgetAnswerDuration.record(seconds, { by });
  }

  alert(kind: string, phase: "raised" | "sent" | "suppressed" | "recovered" | "failed"): void {
    this.#alerts.add(1, { kind, phase });
  }

  permissionAsked(): void {
    this.#permissionRequests.add(1);
  }

  permissionResolved(outcome: string, seconds: number): void {
    this.#permissionOutcomes.add(1, { outcome });
    this.#permissionDuration.record(seconds, { outcome });
  }

  /**
   * A model call's tokens on the GenAI usage counters, one measurement per modality as the
   * conventions ask (`gen_ai.token.modality`: `image` for the provider's image parts, `text` for
   * the rest, cache reads included: tokens are text unless the provider says otherwise), strictly
   * positive ones only, with what started it.
   */
  meteredModelCall(call: MeteredModelCall): void {
    const { tokens } = call;
    const base = {
      "gen_ai.operation.name": MODEL_CALL_OPERATION,
      "gen_ai.provider.name": genAiProvider(call.provider),
      "gen_ai.response.model": call.model,
      "teleclaude.route": call.route,
      "teleclaude.caller": call.caller.kind,
      [call.caller.kind === "session" ? "teleclaude.session" : "teleclaude.app"]: call.caller.name,
      ...triggerMetricAttributes(call.trigger, this.#includeUserIds),
    };
    const counts: [Counter, string, number][] = [
      [this.#tokens.input, "text", tokens.inputText],
      [this.#tokens.input, "image", tokens.inputImage],
      [this.#tokens.input, "text", tokens.input - tokens.inputText - tokens.inputImage],
      [this.#tokens.output, "text", tokens.outputText],
      [this.#tokens.output, "image", tokens.outputImage],
      [this.#tokens.output, "text", tokens.output - tokens.outputText - tokens.outputImage],
      [this.#tokens.cacheRead, "text", tokens.cacheRead],
    ];
    for (const [counter, modality, count] of counts) {
      if (count > 0) {
        counter.add(count, { ...base, "gen_ai.token.modality": modality });
      }
    }
  }

  /**
   * Runs a model call in a span of its own (`generate_content <model>`, client), from its
   * dispatch to its result, the child of the request or update that asked for it: the GenAI
   * attributes, the runner and plan that made it, how it ended, and its tokens. A failure is
   * an error with its kind (`error.type`), never the prompt, a picture or the provider's words.
   */
  async modelCall(
    request: ModelCallSpanRequest,
    call: () => Promise<ModelCallOutcome>,
  ): Promise<ModelCallOutcome> {
    const span = this.tracer.start(modelCallSpanName(request.model), {
      kind: "client",
      attributes: {
        "gen_ai.operation.name": MODEL_CALL_OPERATION,
        "gen_ai.provider.name": genAiProvider(request.provider),
        "gen_ai.output.type": request.capability === "images.generate" ? "image" : undefined,
        "gen_ai.request.model": request.model,
        "teleclaude.capability": request.capability,
        "teleclaude.provider": request.provider,
      },
    });
    try {
      const outcome = await this.tracer.run(span, call);
      endModelCallSpan(span, outcome);
      return outcome;
    } catch (error) {
      span.setAttribute("error.type", "exception");
      span.fail((error as Error).message ?? String(error));
      throw error;
    } finally {
      span.end();
    }
  }

  imageCall(
    call: { provider: string; model: string; caller: "session" | "app"; outcome: string },
    images: number,
  ): void {
    const attributes = { provider: call.provider, model: call.model, caller: call.caller };
    this.#imageCalls.add(1, { ...attributes, outcome: call.outcome });
    if (images > 0) {
      this.#imagesGenerated.add(images, attributes);
    }
  }

  pinRecorded(source: "service" | "chat" | "bot"): void {
    this.#pins.add(1, { source });
  }

  pruned(count: number): void {
    if (count > 0) {
      this.#pruned.add(count);
    }
  }

  snapshot(): MetricData[] {
    return this.registry.collect();
  }

  /** Appends a metrics snapshot to `write` every `intervalMs` (and once at stop). */
  startWriting(
    write: (line: string) => void,
    resource: Attributes,
    scope: Scope,
    intervalMs: number,
  ): void {
    this.stopWriting();
    const flush = () => {
      try {
        write(encodeMetricsLine(this.snapshot(), resource, scope, this.startedAt, this.#now()));
      } catch {
        // A full disk must not take the switchboard down; the next snapshot tries again.
      }
    };
    this.#timer = setInterval(flush, intervalMs);
    this.#timer.unref();
    this.#flush = flush;
  }

  #flush: (() => void) | undefined;

  /** Stops writing snapshots, writing a last one first. */
  stopWriting(): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
      this.#flush?.();
    }
    this.#flush = undefined;
  }

  close(): void {
    this.stopWriting();
    this.#loopDelay.disable();
  }
}

/** A model call's span, told how the call ended. */
function endModelCallSpan(span: Span, outcome: ModelCallOutcome): void {
  const source = outcome.source;
  span.setAttributes({
    "gen_ai.response.model": outcome.model,
    "teleclaude.runner": source?.runner ?? outcome.runner,
    "teleclaude.plan": outcome.plan,
    "teleclaude.outcome": outcome.ok ? "done" : outcome.failure.kind,
  });
  if (!outcome.ok) {
    span.setAttribute("error.type", outcome.failure.kind);
    span.fail(outcome.failure.kind);
    return;
  }
  span.setAttribute("teleclaude.images", outcome.images.length);
  const tokens = modelCallTokens(outcome.usage);
  if (tokens !== undefined) {
    span.setAttributes(modelCallTokenAttributes(tokens));
  }
}
