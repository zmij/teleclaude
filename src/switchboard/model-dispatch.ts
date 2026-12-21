/**
 * Model calls given to runners (docs/design/model-tools.md#picking-runners): the switchboard makes
 * no model calls of its own. For each call it picks, among the runners linked now, the ones whose
 * plan allows the capability, that suit the call and whose plan's limits are available, and takes
 * them in turn (owner's decisions); gives the call to the chosen runner's link as a `model-call`
 * event, its inputs held as transfers on that link; and takes back the pictures the runner
 * uploads with its `model-call-result`, only from that link. The plan's limits the runner read after
 * the call, when the result carries them, are that plan's newest reading (`planReading`).
 *
 * A call has no timeout: it ends with its result, when its caller ends it (`model-call-cancel`
 * goes to the runner), or when the runner's link closes (it fails alone: it is not given to
 * another runner, owner's decision).
 */
import { randomBytes } from "node:crypto";
import type { Capability } from "../shared/grants.js";
import {
  type GeneratedImage,
  type ImageCallFailure,
  type ImageInput,
  mimeExtension,
  sniffMime,
} from "../shared/images.js";
import type {
  ModelCallError,
  ModelCallEvent,
  ModelCallInput,
  ModelCallPicture,
  ModelCallSpec,
} from "../shared/model-calls.js";
import type { ModelCallReading } from "../shared/protocol.js";
import type { TraceContext } from "../shared/telemetry/traces.js";
import type { Servable } from "./model-facts.js";

/** A runner's link: its connection and the session it registered. */
export interface RunnerLink {
  connection: number;
  sessionId: string;
}

/** One call, as an extension asks it: one picture. */
export interface ModelCallRequest {
  capability: Capability;
  /** The bot's provider (`codex`). */
  provider: string;
  /** The config's model; undefined: the runner's first model. */
  model?: string;
  /** The person's words: data. */
  prompt: string;
  inputs?: readonly ImageInput[];
  size?: string;
  quality?: string;
  background?: ModelCallSpec["background"];
  format?: ModelCallSpec["format"];
}

/**
 * Where a call ran, for its metering: the runner as the token meters name it
 * (docs/metering.md#the-runner-and-the-plan: the identity of the runner's session, or of the link
 * that speaks for it; absent when the switchboard can't tell) and the custody plan.
 */
export interface ModelCallSource {
  runner?: string;
  plan: string;
}

/**
 * How one call ended. `runner` (the runner's id in its facts, for the log), `plan` and `source`
 * name who made it, when one was given it.
 */
export type ModelCallOutcome =
  | {
      ok: true;
      images: GeneratedImage[];
      revisedPrompt?: string;
      usage?: Record<string, number>;
      model: string;
      runner: string;
      plan: string;
      source: ModelCallSource;
    }
  | {
      ok: false;
      failure: ImageCallFailure;
      model?: string;
      runner?: string;
      plan?: string;
      source?: ModelCallSource;
    };

/** What a status line shows of a runner that serves a capability. */
export interface ModelServer {
  /** The runner's session's name. */
  runner: string;
  plan: string;
  harness: string;
  provider: string;
  models: string[];
  ready: { ok: true } | { ok: false; why: string; fix?: string };
}

export interface ModelDispatchDeps {
  /** What the linked runners serve now (src/switchboard/model-facts.ts). */
  servable(): Servable<RunnerLink>[];
  /** Sends an event on a runner's link. */
  send(link: RunnerLink, event: ModelCallEvent | { type: "model-call-cancel"; call: string }): void;
  /** Holds an input on a link for its runner to fetch: the transfer's id. */
  offer(link: RunnerLink, bytes: Uint8Array, name: string): Promise<string>;
  /** Takes a finished upload of a link (and lets it go). */
  take(link: RunnerLink, upload: string): Promise<Uint8Array>;
  /** The runner of a link as the token meters name it (none: unknown). */
  meterRunner?(link: RunnerLink): string | undefined;
  /**
   * The limits of the plan a call ran on, as the runner read them after it: kept as the plan's
   * fact, by the link's user and host.
   */
  planReading?(link: RunnerLink, plan: string, reading: ModelCallReading): void;
  /**
   * The trace context of the span current when a call is given (the call's own, `modelCall` in
   * telemetry.ts): it goes with the `model-call` event, so the runner's span of the call is its
   * child (docs/observability.md#traces). None: not tracing.
   */
  traceContext?(): TraceContext | undefined;
  now(): number;
  log(line: string): void;
}

interface Pending {
  link: RunnerLink;
  runner: string;
  plan: string;
  model: string;
  source: ModelCallSource;
  /** Who made it, as a plan's limits are kept: the user and the plan. */
  limitKey: string;
  settle: (outcome: ModelCallOutcome) => void;
}

/** Why a call the caller ended failed. */
export const CALL_ENDED = "the call was ended before it finished";
/** Why a call whose runner went away failed. */
export const RUNNER_GONE = "the runner making it went away";

export class ModelDispatch {
  readonly #deps: ModelDispatchDeps;
  readonly #pending = new Map<string, Pending>();
  /** The next turn of each capability's round robin. */
  readonly #turns = new Map<string, number>();
  /** Plans whose limit the provider said is reached, until when: by user and plan. */
  readonly #limited = new Map<string, number>();

  constructor(deps: ModelDispatchDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#pending.size;
  }

  /** The runners that serve a capability (ready or not, and why), for `status` and `doctor`. */
  servers(capability: Capability): ModelServer[] {
    return this.#deps
      .servable()
      .filter((entry) => entry.capability.capability === capability)
      .map((entry) => ({
        runner: entry.name,
        plan: entry.capability.plan,
        harness: entry.capability.harness,
        provider: entry.capability.provider,
        models: entry.capability.models.map((model) => model.model),
        ready: entry.capability.ready,
      }));
  }

  /**
   * Makes one call on a capable runner. Never rejects: no runner, a failure, the caller's end and
   * the runner going away are each a failure of this call alone.
   */
  async call(request: ModelCallRequest, signal: AbortSignal): Promise<ModelCallOutcome> {
    if (signal.aborted) {
      return failed("failed", CALL_ENDED);
    }
    const edit = (request.inputs?.length ?? 0) > 0;
    const all = this.#deps
      .servable()
      .filter(
        (entry) =>
          entry.capability.capability === request.capability &&
          entry.capability.provider === request.provider,
      );
    const now = this.#deps.now();
    const candidates = all.filter((entry) => {
      if (!entry.capability.ready.ok) {
        return false;
      }
      const until = this.#limited.get(limitKey(entry));
      if (until !== undefined && until > now) {
        return false;
      }
      const model = modelFor(entry, request.model);
      return model !== undefined && (!edit || model.edits);
    });
    if (candidates.length === 0) {
      return { ok: false, failure: noRunner(request, all) };
    }
    const turn = this.#turns.get(request.capability) ?? 0;
    this.#turns.set(request.capability, turn + 1);
    const chosen = candidates[turn % candidates.length] as Servable<RunnerLink>;
    const model = (modelFor(chosen, request.model) as { model: string }).model;
    const meterRunner = this.#deps.meterRunner?.(chosen.link);
    const source: ModelCallSource = {
      ...(meterRunner !== undefined && { runner: meterRunner }),
      plan: chosen.capability.plan,
    };
    const who = { model, runner: chosen.runner, plan: chosen.capability.plan, source };
    const call = `mc-${randomBytes(12).toString("hex")}`;
    let inputs: ModelCallInput[] = [];
    try {
      inputs = await Promise.all(
        (request.inputs ?? []).map(async (input, n) => ({
          transfer: await this.#deps.offer(
            chosen.link,
            input.bytes,
            `${call}-${n + 1}.${mimeExtension(input.mime)}`,
          ),
          size: input.bytes.length,
          mime: input.mime,
          ...(input.name !== undefined && { name: input.name }),
        })),
      );
    } catch (error) {
      this.#deps.log(`model call ${call}: holding its inputs failed: ${(error as Error).message}`);
      return {
        ok: false,
        failure: { kind: "failed", message: "the call's inputs couldn't be handed to the runner" },
        ...who,
      };
    }
    if (signal.aborted) {
      return { ...failed("failed", CALL_ENDED), ...who };
    }
    return new Promise<ModelCallOutcome>((resolve) => {
      const onAbort = (): void => {
        if (this.#pending.get(call) === undefined) {
          return;
        }
        this.#pending.delete(call);
        this.#deps.send(chosen.link, { type: "model-call-cancel", call });
        resolve({ ...failed("failed", CALL_ENDED), ...who });
      };
      this.#pending.set(call, {
        link: chosen.link,
        runner: chosen.runner,
        plan: chosen.capability.plan,
        model,
        source,
        limitKey: limitKey(chosen),
        settle: (outcome) => {
          signal.removeEventListener("abort", onAbort);
          resolve(outcome);
        },
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.#deps.log(
        `model call ${call} (${request.capability}) given to ${chosen.name} on plan ${chosen.capability.plan}`,
      );
      this.#deps.send(chosen.link, {
        type: "model-call",
        call,
        capability: request.capability,
        provider: request.provider,
        harness: chosen.capability.harness,
        plan: chosen.capability.plan,
        ...this.#deps.traceContext?.(),
        request: {
          model,
          prompt: request.prompt,
          ...(request.size !== undefined && { size: request.size }),
          ...(request.quality !== undefined && { quality: request.quality }),
          ...(request.background !== undefined && { background: request.background }),
          ...(request.format !== undefined && { format: request.format }),
          ...(inputs.length > 0 && { inputs }),
        },
      });
    });
  }

  /**
   * A runner's result: undefined when taken, else why it is refused (a call this link wasn't
   * given, or one that is over).
   */
  async result(
    link: RunnerLink,
    result: {
      call: string;
      images?: ModelCallPicture[];
      revisedPrompt?: string;
      usage?: Record<string, number>;
      error?: ModelCallError;
      reading?: ModelCallReading;
    },
  ): Promise<string | undefined> {
    const pending = this.#pending.get(result.call);
    if (pending === undefined) {
      return "no such call: it is over, or was never given";
    }
    if (pending.link.connection !== link.connection) {
      return "that call was given to another runner";
    }
    this.#pending.delete(result.call);
    if (result.reading !== undefined) {
      // The plan the call was given on, not one the runner names.
      this.#deps.planReading?.(link, pending.plan, result.reading);
    }
    const who = {
      model: pending.model,
      runner: pending.runner,
      plan: pending.plan,
      source: pending.source,
    };
    if (result.error !== undefined) {
      const error = result.error;
      if (error.kind === "limited" && error.retryAt !== undefined) {
        // The provider said when the plan's limit lifts: not a candidate until then.
        this.#limited.set(pending.limitKey, error.retryAt);
      }
      pending.settle({ ok: false, failure: { ...error }, ...who });
      return undefined;
    }
    const images: GeneratedImage[] = [];
    for (const picture of result.images ?? []) {
      let bytes: Uint8Array;
      try {
        bytes = await this.#deps.take(link, picture.upload);
      } catch (error) {
        this.#deps.log(`model call ${result.call}: its picture: ${(error as Error).message}`);
        continue;
      }
      // A picture is taken only by its signature.
      const mime = sniffMime(bytes);
      if (mime === undefined) {
        this.#deps.log(`model call ${result.call}: the runner sent something not a picture`);
        continue;
      }
      images.push({ bytes, mime });
    }
    if (images.length === 0) {
      pending.settle({
        ok: false,
        failure: { kind: "failed", message: "the runner sent no picture" },
        ...who,
      });
      return undefined;
    }
    pending.settle({
      ok: true,
      images,
      ...(result.revisedPrompt !== undefined && { revisedPrompt: result.revisedPrompt }),
      ...(result.usage !== undefined && { usage: result.usage }),
      ...who,
    });
    return undefined;
  }

  /** A link closed: each call given to it fails alone. */
  linkClosed(connection: number): void {
    for (const [call, pending] of this.#pending) {
      if (pending.link.connection === connection) {
        this.#pending.delete(call);
        this.#deps.log(`model call ${call}: ${RUNNER_GONE}`);
        pending.settle({
          ok: false,
          failure: { kind: "failed", message: RUNNER_GONE },
          model: pending.model,
          runner: pending.runner,
          plan: pending.plan,
          source: pending.source,
        });
      }
    }
  }
}

/** The model a runner would make a call with: the config's when it names one, else its first. */
function modelFor(entry: Servable<RunnerLink>, model: string | undefined) {
  const models = entry.capability.models;
  return model === undefined ? models[0] : models.find((info) => info.model === model);
}

function limitKey(entry: Servable<RunnerLink>): string {
  return `${entry.user}\n${entry.capability.plan}`;
}

function failed(kind: ImageCallFailure["kind"], message: string): ModelCallOutcome {
  return { ok: false, failure: { kind, message } };
}

/** Why no runner can make a call: what the runners that serve it say, with a fix when one has. */
function noRunner(
  request: ModelCallRequest,
  servers: readonly Servable<RunnerLink>[],
): ImageCallFailure {
  const reasons: string[] = [];
  let fix: string | undefined;
  for (const entry of servers) {
    const ready = entry.capability.ready;
    if (!ready.ok) {
      reasons.push(`${entry.name} on plan ${entry.capability.plan}: ${ready.why}`);
      fix ??= ready.fix;
    }
  }
  const what =
    request.capability === "images.generate" ? "make images" : `serve ${request.capability}`;
  return {
    kind: "unavailable",
    message: `no runner can ${what} now${reasons.length === 0 ? "" : ` (${reasons.join("; ")})`}`,
    ...(fix !== undefined && { fix }),
  };
}
