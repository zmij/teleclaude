/**
 * The model calls a runner makes for its switchboards (docs/design/model-tools.md#where-model-calls-run):
 * a switchboard gives a call (`model-call`) on one of the runner's links; the runner checks the
 * plan and capability it offers, fetches the call's inputs, has its harness's adapter make the
 * call in the plan's environment (no session needed), uploads the pictures and answers
 * (`model-call-result`) on the same link.
 *
 * The runner making a call watches it for hangs (the stall checks of the session whose link
 * carried it); the owner's Cancel under its notice ends it, answered as a failure. The
 * switchboard ending it (`model-call-cancel`, its caller did) or the link closing ends it with no
 * answer: the switchboard has failed it already. A call has no timeout of its own.
 *
 * A model call reports no usage reading of its own: after it, the runner asks the custodian to
 * read the plan's limits (`read-limits`), which it does with no model request and keeps as the
 * plan's newest reading; the reading goes with the answer, for the switchboard to keep as the
 * plan's fact (docs/design/model-tools.md#plans-limits).
 */
import type { Reply } from "../shared/client.js";
import type { PlanInfo, PlanLimits } from "../shared/custody.js";
import { ImageError, type ImageInput, mimeExtension, sniffMime } from "../shared/images.js";
import { modelCallTokens } from "../shared/model-call-tokens.js";
import {
  type ModelCallError,
  type ModelCallEvent,
  type ModelCallPicture,
  parseModelCallEvent,
} from "../shared/model-calls.js";
import {
  type ModelCallReading,
  type RequestBody,
  TRANSFER_CHUNK_BYTES,
} from "../shared/protocol.js";
import {
  genAiProvider,
  MODEL_CALL_OPERATION,
  modelCallSpanName,
  modelCallTokenAttributes,
} from "../shared/telemetry/genai.js";
import { tracedFetch } from "../shared/telemetry/http.js";
import { tracedRequest } from "../shared/telemetry/ipc.js";
import {
  parseTraceContext,
  type Span,
  type TraceContext,
  Tracer,
  traceContextOf,
} from "../shared/telemetry/traces.js";
import type { ModelJobNews } from "./conversion.js";
import type { HarnessAdapter } from "./harness/events.js";
import type { LinkConnection, ModelCallLink } from "./link.js";

/** Why a call the owner cancelled failed, for its caller. */
export const CANCELLED_REASON = "the bot's owner cancelled it";

export interface ModelCallsDeps {
  /** The harness adapters, by name. */
  adapters: Readonly<Record<string, Pick<HarnessAdapter, "provider" | "modelCall">>>;
  /** The user's plans, as the custodian lists them (no secret). */
  plans(): Promise<PlanInfo[]>;
  /** The environment a plan's calls run in: this process's, with the plan's credentials. */
  planEnv(plan: PlanInfo): Promise<Readonly<Record<string, string | undefined>>>;
  /**
   * Has the custodian read a plan's limits after a call on it (`read-limits`): none when it
   * can't; never rejects. Without it: calls answer with no reading.
   */
  readLimits?(plan: string, trace?: TraceContext): Promise<PlanLimits | undefined>;
  /**
   * The runner's tracer (docs/observability.md#traces): each call in a server span, its provider
   * requests and the custodian's read in client spans. None, or disabled: no spans.
   */
  tracer?(): Tracer;
  log(line: string): void;
}

const NO_TRACER = new Tracer({ enabled: false });

/** Who watches a call for hangs: the stall checks of the session whose link carried it. */
export interface CallWatch {
  news(news: ModelJobNews, bot?: string): void;
}

interface Running {
  link: ModelCallLink;
  abort: AbortController;
  /** The owner cancelled it: answered as a failure. Else an abort goes unanswered. */
  cancelled: boolean;
}

export class ModelCalls {
  readonly #deps: ModelCallsDeps;
  readonly #running = new Map<string, Running>();

  constructor(deps: ModelCallsDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#running.size;
  }

  /** Makes a call a switchboard gave on `link`, in the background. */
  start(link: ModelCallLink, event: ModelCallEvent, watch?: CallWatch): void {
    const checked = parseModelCallEvent(event);
    if (checked === undefined) {
      this.#deps.log("a switchboard gave a model call that isn't one; ignored");
      return;
    }
    if (this.#running.has(checked.call)) {
      this.#deps.log(`model call ${checked.call} was given twice; ignored`);
      return;
    }
    const running: Running = { link, abort: new AbortController(), cancelled: false };
    this.#running.set(checked.call, running);
    watch?.news(
      {
        job: checked.call,
        state: "running",
        line: `🎨 Image call ${checked.call}`,
        runningMs: 0,
        cancellable: true,
      },
      link.bot,
    );
    void this.#run(checked, running).finally(() => {
      this.#running.delete(checked.call);
      watch?.news({ job: checked.call, state: "ended" }, link.bot);
    });
  }

  /** The owner's Cancel under a call's stall notice: whether it still ran. */
  cancel(call: string): boolean {
    const running = this.#running.get(call);
    if (running === undefined) {
      return false;
    }
    this.#deps.log(`model call ${call}: the owner cancelled it`);
    running.cancelled = true;
    running.abort.abort(new Error(CANCELLED_REASON));
    return true;
  }

  /** The switchboard ended a call it gave on this link: no answer goes. */
  ended(link: ModelCallLink, call: string): void {
    const running = this.#running.get(call);
    if (running !== undefined && running.link.connection === link.connection) {
      this.#deps.log(`model call ${call}: its caller ended it`);
      running.abort.abort(new Error("the switchboard ended the call"));
    }
  }

  /** A link closed: the calls it gave are over, unanswered (the switchboard failed them). */
  linkClosed(connection: LinkConnection): void {
    for (const [call, running] of this.#running) {
      if (running.link.connection === connection) {
        this.#deps.log(`model call ${call}: its link closed`);
        running.abort.abort(new Error("the link closed"));
      }
    }
  }

  /**
   * A call in a server span of its own (docs/observability.md#traces), from the event to the
   * answer: the child of the switchboard's span of it when the event carries its trace context,
   * else a trace of its own (an older switchboard).
   */
  async #run(event: ModelCallEvent, running: Running): Promise<void> {
    const tracer = this.#deps.tracer?.() ?? NO_TRACER;
    const span = tracer.start(modelCallSpanName(event.request.model), {
      kind: "server",
      parent: parseTraceContext(event.traceparent, event.tracestate) ?? null,
      attributes: {
        "gen_ai.operation.name": MODEL_CALL_OPERATION,
        "gen_ai.provider.name": genAiProvider(event.provider),
        "gen_ai.output.type": event.capability === "images.generate" ? "image" : undefined,
        "gen_ai.request.model": event.request.model,
        "teleclaude.capability": event.capability,
        "teleclaude.provider": event.provider,
        "teleclaude.harness": event.harness,
        "teleclaude.plan": event.plan,
        "teleclaude.model_call": event.call,
      },
    });
    try {
      await tracer.run(span, () => this.#answer(event, running, tracer, span));
    } finally {
      span.end();
    }
  }

  async #answer(
    event: ModelCallEvent,
    running: Running,
    tracer: Tracer,
    span: Span,
  ): Promise<void> {
    const { link, abort } = running;
    const signal = abort.signal;
    const read: { reading?: Promise<ModelCallReading | undefined> } = {};
    let answer: Omit<Extract<RequestBody, { type: "model-call-result" }>, "sessionId">;
    try {
      const made = await this.#make(event, link, signal, read, tracer);
      if (signal.aborted) {
        throw signal.reason;
      }
      answer = { type: "model-call-result", call: event.call, ...made };
      span.setAttributes({
        "gen_ai.response.model": event.request.model,
        "teleclaude.outcome": "done",
        "teleclaude.images": made.images.length,
      });
      const tokens = made.usage === undefined ? undefined : modelCallTokens(made.usage);
      if (tokens !== undefined) {
        span.setAttributes(modelCallTokenAttributes(tokens));
      }
    } catch (error) {
      if (signal.aborted && !running.cancelled) {
        // The switchboard ended it (its caller did) or the link closed: no answer goes.
        span.setAttributes({ "teleclaude.outcome": "ended", "error.type": "ended" });
        span.fail("ended");
        return;
      }
      const failure: ModelCallError = running.cancelled
        ? { kind: "failed", message: CANCELLED_REASON }
        : this.#errorOf(event.call, error);
      answer = { type: "model-call-result", call: event.call, error: failure };
      // Its kind only: never the prompt, a picture or the provider's words.
      span.setAttributes({ "teleclaude.outcome": failure.kind, "error.type": failure.kind });
      span.fail(failure.kind);
    }
    const reading = running.cancelled ? undefined : await read.reading;
    if (reading !== undefined) {
      answer = { ...answer, reading };
    }
    try {
      await this.#send(tracer, link, event.call)({ ...answer, sessionId: link.sessionId });
    } catch (error) {
      this.#deps.log(`model call ${event.call}: answering failed: ${(error as Error).message}`);
    }
  }

  /** The call itself: the checks, the inputs, the adapter, the pictures' uploads. */
  async #make(
    event: ModelCallEvent,
    link: ModelCallLink,
    signal: AbortSignal,
    read: { reading?: Promise<ModelCallReading | undefined> },
    tracer: Tracer,
  ): Promise<{
    images: ModelCallPicture[];
    revisedPrompt?: string;
    usage?: Record<string, number>;
  }> {
    const deps = this.#deps;
    const adapter = deps.adapters[event.harness];
    if (adapter?.modelCall === undefined) {
      throw new ImageError("unavailable", `this runner's ${event.harness} makes no model calls`);
    }
    // Only a plan and capability it offers: the plan as the custodian has it now.
    const plan = (await deps.plans()).find((each) => each.name === event.plan);
    if (plan === undefined) {
      throw new ImageError("unavailable", `this runner's user has no plan ${event.plan}`);
    }
    if (plan.problem !== undefined) {
      throw new ImageError("unavailable", `plan ${plan.name}: ${plan.problem}`);
    }
    if (!(plan.allow ?? []).includes(event.capability)) {
      throw new ImageError("unavailable", `plan ${plan.name} doesn't allow ${event.capability}`);
    }
    if (plan.provider !== event.provider || adapter.provider !== plan.provider) {
      throw new ImageError(
        "unavailable",
        `plan ${plan.name} is a ${plan.provider} plan, not ${event.provider} through ${event.harness}`,
      );
    }
    const env = await deps.planEnv(plan);
    // Its transfers, each request in a client span whose server span is the switchboard's.
    const send = this.#send(tracer, link, event.call);
    const inputs: ImageInput[] = [];
    for (const input of event.request.inputs ?? []) {
      const bytes = await fetchBytes({ send, sessionId: link.sessionId }, input.transfer, signal);
      const mime = sniffMime(bytes);
      if (bytes.length !== input.size || mime === undefined) {
        throw new ImageError("invalid", "an input picture came through damaged");
      }
      inputs.push({ bytes, mime, ...(input.name !== undefined && { name: input.name }) });
    }
    deps.log(
      `model call ${event.call} (${event.capability}) on plan ${plan.name}${inputs.length === 0 ? "" : `, ${inputs.length} inputs`}`,
    );
    const { request } = event;
    const modelPlan = { name: plan.name, provider: plan.provider, allow: plan.allow ?? [] };
    const made = adapter.modelCall(
      {
        capability: event.capability,
        plan: modelPlan,
        model: request.model,
        prompt: request.prompt,
        inputs,
        ...(request.size !== undefined && { size: request.size }),
        ...(request.quality !== undefined && { quality: request.quality }),
        ...(request.background !== undefined && { background: request.background }),
        ...(request.format !== undefined && { format: request.format }),
      },
      env,
      signal,
      // Each of the provider's HTTP requests in a client span of its own, and the harness's other
      // work (Codex's app-server) in its own spans, while tracing.
      tracer.enabled
        ? { fetch: tracedFetch(tracer, (input, init) => fetch(input, init)), tracer }
        : {},
    );
    // Once the call is over (made or failed, not ended), the custodian reads its plan's limits
    // while the pictures go up.
    const readLimits = deps.readLimits;
    if (readLimits !== undefined) {
      read.reading = made
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => (signal.aborted ? undefined : this.#read(readLimits, plan.name, tracer)));
    }
    const result = await made;
    if (result.images.length === 0) {
      // The adapter makes one picture or fails: nothing made is its first failure.
      const [failure] = result.failures ?? [];
      throw failure === undefined
        ? new ImageError("failed", "the model made no picture")
        : new ImageError(failure.kind, failure.message, failure);
    }
    const images: ModelCallPicture[] = [];
    for (const [n, image] of result.images.entries()) {
      if (signal.aborted) {
        throw signal.reason;
      }
      const upload = await uploadBytes(
        { send, sessionId: link.sessionId },
        image.bytes,
        `${event.call}-${n + 1}.${mimeExtension(image.mime)}`,
      );
      images.push({ upload, mime: image.mime });
    }
    deps.log(`model call ${event.call}: made ${images.length}`);
    return {
      images,
      ...(result.revisedPrompt !== undefined && { revisedPrompt: result.revisedPrompt }),
      ...(result.usage !== undefined && { usage: result.usage }),
    };
  }

  /**
   * A call's requests to the switchboard that gave it (its transfers, its answer), each in a
   * client span (`ipc <type>`, with the call's id) passing its trace context on.
   */
  #send(tracer: Tracer, link: ModelCallLink, call: string): Requests["send"] {
    return (body) =>
      tracedRequest(tracer, (traced) => link.connection.request(traced), body, {
        "teleclaude.model_call": call,
      });
  }

  /** The plan's limits after a call, as the custodian read them; none when it can't say. */
  async #read(
    read: NonNullable<ModelCallsDeps["readLimits"]>,
    plan: string,
    tracer: Tracer,
  ): Promise<ModelCallReading | undefined> {
    let limits: PlanLimits | undefined;
    // A client span of the custodian's read, its trace context passed on with the request.
    const span = tracer.start("read-limits", {
      kind: "client",
      attributes: { "teleclaude.plan": plan },
    });
    try {
      limits = await tracer.run(span, () => read(plan, traceContextOf(span)));
      span.setAttribute("teleclaude.outcome", limits === undefined ? "none" : "read");
      if (limits !== undefined) {
        span.setAttribute("teleclaude.limited", limits.limited);
      }
    } catch (error) {
      span.setAttribute("error.type", "exception");
      span.fail((error as Error).message ?? String(error));
      this.#deps.log(`reading plan ${plan}'s limits failed: ${(error as Error).message}`);
      return undefined;
    } finally {
      span.end();
    }
    return limits === undefined
      ? undefined
      : {
          windows: limits.windows,
          limited: limits.limited,
          ...(limits.resetsAt !== undefined && { resetsAt: limits.resetsAt }),
        };
  }

  /** A failure as the switchboard gets it: the provider's error, its log-only detail logged here. */
  #errorOf(call: string, error: unknown): ModelCallError {
    if (error instanceof ImageError) {
      this.#deps.log(
        `model call ${call}: ${error.kind}: ${error.message}${error.detail === undefined ? "" : ` (${error.detail})`}`,
      );
      return {
        kind: error.kind,
        message: error.message,
        ...(error.fix !== undefined && { fix: error.fix }),
        ...(error.retryAt !== undefined && { retryAt: error.retryAt }),
        ...(error.limit !== undefined && { limit: error.limit }),
        ...(error.providerMessage !== undefined && { providerMessage: error.providerMessage }),
      };
    }
    this.#deps.log(`model call ${call} failed: ${(error as Error).message}`);
    return { kind: "failed", message: "the runner's call failed; the runner's log has why" };
  }
}

/** What the transfers need of a link. */
interface Requests {
  send(body: RequestBody): Promise<Reply>;
  sessionId: string;
}

/** A call's input, fetched from the switchboard in chunks. */
async function fetchBytes(
  link: Requests,
  transfer: string,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let offset = 0;
  for (;;) {
    if (signal.aborted) {
      throw signal.reason;
    }
    const reply = await link.send({
      type: "fetch",
      sessionId: link.sessionId,
      transfer,
      offset,
    });
    if (reply.chunk === undefined) {
      throw new Error("the switchboard sent no contents");
    }
    const bytes = Buffer.from(reply.chunk.data, "base64");
    chunks.push(bytes);
    offset += bytes.length;
    if (reply.chunk.eof) {
      return new Uint8Array(Buffer.concat(chunks));
    }
    if (bytes.length === 0) {
      throw new Error("the input stopped short");
    }
  }
}

/** A picture, uploaded to the switchboard in chunks: the upload's id. */
async function uploadBytes(link: Requests, bytes: Uint8Array, name: string): Promise<string> {
  let upload: string | undefined;
  let offset = 0;
  do {
    const chunk = Buffer.from(bytes.subarray(offset, offset + TRANSFER_CHUNK_BYTES));
    const reply = await link.send({
      type: "upload",
      sessionId: link.sessionId,
      data: chunk.toString("base64"),
      ...(upload === undefined ? { name } : { upload }),
    });
    if (reply.transfer === undefined) {
      throw new Error("the switchboard did not take the picture");
    }
    upload = reply.transfer.id;
    offset += chunk.length;
  } while (offset < bytes.length);
  return upload;
}
