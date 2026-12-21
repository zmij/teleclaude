import { randomBytes } from "node:crypto";
import type {
  Caller,
  ExtensionSdk,
  ImageFailure,
  ModelCallOutcome,
  PermissionCheck,
  PermissionVerdict,
} from "../../src/extension-sdk/index.js";
import type {
  GeneratedImage,
  ImageCallFailure,
  ImageInput,
  ImageResult,
} from "../../src/shared/images.js";
import type { ImagesConfig } from "./config.js";

/**
 * One image job, whoever asks it (a session's tool, an app's page): the per-user grant check,
 * the cap hook, the calls and the metering (one record per call, under its runner and plan), in
 * that order (docs/design/model-tools.md). The
 * switchboard makes no model call of its own: each picture is one call, given to a linked runner
 * whose custody plan allows it (`sdk.models.call`), so a job's calls run in parallel across the
 * runners that can make them. A job has no timeout: only the owner's prompt waits for a time
 * (`permission-timeout`); a call runs until it ends, the owner cancels it under the stall notice
 * of the runner making it, its runner goes away, or the switchboard stops.
 */

/** The capability image calls need (docs/design/model-tools.md#grants-and-denials). */
export const IMAGES_CAPABILITY = "images.generate";

/** What a call asks for, after its input's checks. */
export interface ImageAsk {
  prompt: string;
  inputs: ImageInput[];
  size?: string;
  count: number;
}

/** How a call ended. */
export type ImageJobEnd =
  | {
      /** `partial`: some of a batch's pictures failed (`failures`); at least one was made. */
      outcome: "done" | "partial";
      result: ImageResult;
      verdict: PermissionVerdict;
      model: string;
      failures: ImageFailure[];
    }
  | {
      outcome: "denied" | "timed-out" | "failed" | "unavailable";
      reason: string;
      providerMessage?: string;
      verdict?: PermissionVerdict;
    };

/** Who makes a call: a session (the caller) or an app. */
export type JobCaller =
  | { kind: "session"; name: string; session: Caller }
  | { kind: "app"; name: string };

/** What a job needs of the running extension. */
export interface JobContext {
  sdk: Pick<
    ExtensionSdk<ImagesConfig>,
    "permissions" | "caps" | "metering" | "log" | "config" | "models"
  >;
}

/** A job's id: short, random, safe in a file name. */
export function newJobId(): string {
  return `img-${randomBytes(6).toString("hex")}`;
}

/** The lines the owner's prompt shows about a call (data). */
function askLines(ask: ImageAsk): string[] {
  return [
    ...(ask.size === undefined ? [] : [ask.size]),
    `${ask.count} image${ask.count === 1 ? "" : "s"}`,
    ...(ask.inputs.length === 0
      ? []
      : [`edits ${ask.inputs.length} input${ask.inputs.length === 1 ? "" : "s"}`]),
  ];
}

/** The jobs in flight, so a stopping switchboard ends them. */
export class ImageJobs {
  readonly #context: JobContext;
  readonly #running = new Map<
    string,
    { abort: AbortController; end: (end: ImageJobEnd) => void; finished: Promise<void> }
  >();

  constructor(context: JobContext) {
    this.#context = context;
  }

  get size(): number {
    return this.#running.size;
  }

  /**
   * Runs a job to its end; `settle` gets how it ended, once (also when the switchboard stops
   * first). Never rejects.
   */
  run(
    id: string,
    ask: ImageAsk,
    attribution: PermissionCheck["attribution"],
    caller: JobCaller,
    settle: (end: ImageJobEnd) => Promise<void>,
  ): Promise<void> {
    const abort = new AbortController();
    let settled = false;
    let done: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      done = resolve;
    });
    const end = (result: ImageJobEnd): void => {
      if (settled) {
        return;
      }
      settled = true;
      this.#running.delete(id);
      settle(result)
        .catch((error: unknown) => {
          this.#context.sdk.log.warn("result-failed", "an image job's result was not delivered", {
            job: id,
            error: (error as Error).message,
          });
        })
        .finally(done);
    };
    this.#running.set(id, { abort, end, finished });
    this.#call(id, ask, attribution, caller, abort.signal).then(end, (error: unknown) => {
      this.#context.sdk.log.warn("job-failed", "an image job failed", {
        job: id,
        error: (error as Error).message,
      });
      end({ outcome: "failed", reason: "the image job failed; the switchboard's log has why" });
    });
    return finished;
  }

  /** Ends every job in flight (the switchboard stops): each is told it failed. */
  async stop(): Promise<void> {
    const jobs = [...this.#running.values()];
    for (const job of jobs) {
      job.abort.abort();
      job.end({ outcome: "failed", reason: "the switchboard stopped while it ran; ask again" });
    }
    await Promise.all(jobs.map((job) => job.finished));
  }

  async #call(
    id: string,
    ask: ImageAsk,
    attribution: PermissionCheck["attribution"],
    caller: JobCaller,
    signal: AbortSignal,
  ): Promise<ImageJobEnd> {
    // A job ended while it waited (the switchboard stopping) goes no further.
    const over: ImageJobEnd = {
      outcome: "failed",
      reason: "the switchboard stopped while it ran; ask again",
    };
    const { sdk } = this.#context;
    const config = sdk.config;
    const edit = ask.inputs.length > 0;
    const meter = (
      outcome: "done" | "denied" | "refused" | "failed",
      model: string,
      verdict: PermissionVerdict | undefined,
      result?: ImageResult,
      source?: ModelCallOutcome["source"],
    ): void =>
      sdk.metering.images({
        provider: config.provider,
        model,
        caller: { kind: caller.kind, name: caller.name },
        ...(verdict !== undefined && { verdict }),
        ...(ask.size !== undefined && { size: ask.size }),
        outcome,
        edit,
        images: result?.images.length ?? 0,
        ...(result?.usage !== undefined && { spent: result.usage }),
        ...(source !== undefined && { source }),
      });
    const configured = config.model ?? "";
    // The grant prompt always comes first: a job is unavailable only after it (owner's decision).
    const verdict = await sdk.permissions.check({
      capability: IMAGES_CAPABILITY,
      attribution,
      ask: { what: "🎨 Image", details: askLines(ask), preview: ask.prompt },
      timeoutMs: config.permissionTimeoutMs,
    });
    if (signal.aborted) {
      return over;
    }
    if (verdict.outcome !== "allowed") {
      meter("denied", configured, verdict);
      if (verdict.reason === "stopped") {
        return {
          outcome: "failed",
          reason: "the switchboard stopped while it waited; ask again",
          verdict,
        };
      }
      return {
        outcome: verdict.outcome === "timed-out" ? "timed-out" : "denied",
        reason: verdict.text,
        verdict,
      };
    }
    const cap = await sdk.caps.check({
      capability: IMAGES_CAPABILITY,
      attribution: verdict.call?.attribution,
      caller:
        caller.kind === "session"
          ? { kind: "session", name: caller.name }
          : { kind: "app", id: caller.name },
      request: {
        ...(ask.size !== undefined && { size: ask.size }),
        count: ask.count,
        inputs: ask.inputs.length,
      },
    });
    if (signal.aborted) {
      return over;
    }
    if (!cap.allowed) {
      meter("denied", configured, verdict);
      return { outcome: "denied", reason: cap.why, verdict };
    }
    if (config.maxCount !== undefined && ask.count > config.maxCount) {
      meter("failed", configured, verdict);
      return {
        outcome: "failed",
        reason: `invalid: at most ${config.maxCount} ${config.maxCount === 1 ? "image" : "images"} a call (max-count); ${ask.count} were asked`,
        verdict,
      };
    }
    sdk.log.info("job-started", "an image job gave its calls to runners", {
      job: id,
      provider: config.provider,
      count: ask.count,
      inputs: ask.inputs.length,
    });
    // One call per picture, in parallel: each goes to a capable runner, in turn among them.
    const outcomes = await Promise.all(
      Array.from({ length: ask.count }, () =>
        sdk.models.call(
          {
            capability: IMAGES_CAPABILITY,
            provider: config.provider,
            ...(config.model !== undefined && { model: config.model }),
            prompt: ask.prompt,
            ...(edit && { inputs: ask.inputs }),
            ...(ask.size !== undefined && { size: ask.size }),
          },
          signal,
        ),
      ),
    );
    if (signal.aborted) {
      return over;
    }
    const images: GeneratedImage[] = [];
    const failures: ImageCallFailure[] = [];
    let revisedPrompt: string | undefined;
    let usage: Record<string, number> | undefined;
    let model: string | undefined;
    for (const outcome of outcomes) {
      model ??= outcome.model;
      if (!outcome.ok) {
        failures.push(outcome.failure);
        continue;
      }
      images.push(...outcome.images);
      revisedPrompt ??= outcome.revisedPrompt;
      usage = addUsage(usage, outcome.usage);
    }
    // One record per call, each under the runner and plan that made it.
    for (const outcome of outcomes) {
      logCall(sdk, id, outcome);
      if (outcome.ok) {
        meter(
          "done",
          outcome.model,
          verdict,
          { images: outcome.images, ...(outcome.usage !== undefined && { usage: outcome.usage }) },
          outcome.source,
        );
      } else {
        meter(
          outcome.failure.kind === "refused" ? "refused" : "failed",
          outcome.model ?? configured,
          verdict,
          undefined,
          outcome.source,
        );
      }
    }
    const used = model ?? configured;
    const [first] = failures;
    if (images.length === 0 && first !== undefined) {
      return {
        outcome: first.kind === "unavailable" ? "unavailable" : "failed",
        reason: reasonOf(first),
        ...(first.providerMessage !== undefined && { providerMessage: first.providerMessage }),
        verdict,
      };
    }
    const result: ImageResult = {
      images,
      ...(revisedPrompt !== undefined && { revisedPrompt }),
      ...(usage !== undefined && { usage }),
    };
    return {
      outcome: failures.length > 0 ? "partial" : "done",
      result,
      verdict,
      model: used,
      failures: failures.map(publicFailure),
    };
  }
}

/** Where each call of a job went and how it ended: ids, never prompts or pictures. */
function logCall(sdk: JobContext["sdk"], job: string, outcome: ModelCallOutcome): void {
  const where = {
    job,
    ...(outcome.runner !== undefined && { runner: outcome.runner }),
    ...(outcome.plan !== undefined && { plan: outcome.plan }),
  };
  if (outcome.ok) {
    sdk.log.info("call-done", "a runner made a picture", {
      ...where,
      images: outcome.images.length,
    });
    return;
  }
  sdk.log.warn("call-failed", "an image call failed", {
    ...where,
    kind: outcome.failure.kind,
    message: outcome.failure.message,
  });
}

/** Two usage reports added up, key by key. */
function addUsage(
  total: Record<string, number> | undefined,
  more: Readonly<Record<string, number>> | undefined,
): Record<string, number> | undefined {
  if (more === undefined) {
    return total;
  }
  const sum = { ...total };
  for (const [key, value] of Object.entries(more)) {
    sum[key] = (sum[key] ?? 0) + value;
  }
  return sum;
}

/** A failure without its log-only detail. */
function publicFailure(failure: ImageCallFailure): ImageFailure {
  return {
    kind: failure.kind,
    message: failure.message,
    ...(failure.fix !== undefined && { fix: failure.fix }),
    ...(failure.retryAt !== undefined && { retryAt: failure.retryAt }),
    ...(failure.limit !== undefined && { limit: failure.limit }),
    ...(failure.providerMessage !== undefined && { providerMessage: failure.providerMessage }),
  };
}

/** A call's failure in teleclaude's words, with the fix or when the limit lifts. */
export function reasonOf(
  failure: Pick<ImageCallFailure, "kind" | "message" | "fix" | "retryAt">,
): string {
  const parts = [`${failure.kind}: ${failure.message}`];
  if (failure.fix !== undefined) {
    parts.push(`fix: ${failure.fix}`);
  }
  if (failure.retryAt !== undefined) {
    parts.push(`lifts at ${new Date(failure.retryAt).toISOString()}`);
  }
  return parts.join("; ");
}
