import { randomBytes } from "node:crypto";
import type {
  Caller,
  ExtensionSdk,
  ImageFailure,
  JobWatch,
  PermissionCheck,
  PermissionVerdict,
} from "../../src/extension-sdk/index.js";
import {
  type ImageCallFailure,
  ImageError,
  type ImageInput,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../../src/shared/images.js";
import type { ImagesConfig } from "./config.js";

/**
 * One image call, whoever makes it (a session's tool, an app's page): the per-user grant check,
 * the cap hook, the provider's call and the metering, in that order
 * (docs/design/model-tools.md). The call has no timeout: only the owner's prompt waits for a
 * time (`permission-timeout`); the model's call runs until it ends, the owner cancels it, or the
 * switchboard stops. A session's job is watched for hangs by its runner's stall checks
 * (`sdk.jobs.watch`), whose notice offers Cancel; an app's job isn't watched yet.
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

/** Who makes a call: a session (the caller, whose runner watches the job) or an app. */
export type JobCaller =
  | { kind: "session"; name: string; session: Caller }
  | { kind: "app"; name: string };

/** Why a cancelled job failed, for its caller. */
export const CANCELLED_REASON = "the bot's owner cancelled it";

/** What a job needs of the running extension. */
export interface JobContext {
  sdk: Pick<
    ExtensionSdk<ImagesConfig>,
    "permissions" | "caps" | "metering" | "log" | "config" | "jobs"
  >;
  provider: () => ImageProvider | undefined;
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
   * Runs a call to its end; `settle` gets how it ended, once (also when the switchboard stops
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
    // A session's job is watched for hangs by its runner from now until its result is out; Cancel
    // ends it, nothing else. Nothing watches an app's job yet (no runner runs it).
    const watch = this.#context.sdk.jobs.watch({
      id,
      line: `🎨 Image job ${id}`,
      ...(caller.kind === "session" && { session: caller.session }),
      cancel: { text: "✖ Cancel", run: () => void this.cancel(id) },
    });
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
        .finally(() => {
          // Watched until its result is out (the session's image-result, the app's answer).
          watch.end();
          done();
        });
    };
    this.#running.set(id, { abort, end, finished });
    this.#call(id, ask, attribution, caller, abort.signal, watch).then(end, (error: unknown) => {
      this.#context.sdk.log.warn("job-failed", "an image job failed", {
        job: id,
        error: (error as Error).message,
      });
      end({ outcome: "failed", reason: "the image job failed; the switchboard's log has why" });
    });
    return finished;
  }

  /**
   * Ends a job in flight (the owner pressed Cancel under its stall notice): its call is aborted
   * and its caller told it failed. False when it is no longer running.
   */
  cancel(id: string): boolean {
    const job = this.#running.get(id);
    if (job === undefined) {
      return false;
    }
    this.#context.sdk.log.info("job-cancelled", "the owner cancelled an image job", { job: id });
    job.abort.abort(new Error(CANCELLED_REASON));
    job.end({ outcome: "failed", reason: CANCELLED_REASON });
    return true;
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
    watch: JobWatch,
  ): Promise<ImageJobEnd> {
    // A job ended while it waited (cancelled, the switchboard stopping) goes no further.
    const over: ImageJobEnd = { outcome: "failed", reason: CANCELLED_REASON };
    const { sdk } = this.#context;
    const config = sdk.config;
    const provider = this.#context.provider();
    const edit = ask.inputs.length > 0;
    const meter = (
      outcome: "done" | "denied" | "refused" | "failed",
      model: string,
      verdict: PermissionVerdict | undefined,
      result?: ImageResult,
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
      });
    const configured = config.model ?? "";
    // Waiting on the owner's answer stops the stall clock (owner's decision).
    watch.pause();
    const verdict = await sdk.permissions
      .check({
        capability: IMAGES_CAPABILITY,
        attribution,
        ask: { what: "🎨 Image", details: askLines(ask), preview: ask.prompt },
        timeoutMs: config.permissionTimeoutMs,
      })
      .finally(() => watch.resume());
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
    if (provider === undefined) {
      meter("failed", configured, verdict);
      return { outcome: "unavailable", reason: "the image provider is not set up", verdict };
    }
    let model = configured;
    try {
      if (model === "") {
        model = (await provider.models())[0]?.model ?? "";
      }
      if (signal.aborted) {
        return over;
      }
      const request: ImageRequest = {
        model,
        prompt: ask.prompt,
        ...(edit && { inputs: ask.inputs }),
        ...(ask.size !== undefined && { size: ask.size }),
        count: ask.count,
      };
      sdk.log.info("job-started", "an image job called its provider", {
        job: id,
        provider: provider.name,
        count: ask.count,
        inputs: ask.inputs.length,
      });
      const result = edit
        ? await provider.edit(request, signal)
        : await provider.generate(request, signal);
      meter("done", model, verdict, result);
      const failures = (result.failures ?? []).map((failure) => {
        if (failure.detail !== undefined) {
          sdk.log.warn("provider-failed", "a picture of a batch failed", {
            job: id,
            kind: failure.kind,
            detail: failure.detail,
          });
        }
        return publicFailure(failure);
      });
      // The raw failures (with their log-only details) stay here: only `failures` goes on.
      const { failures: _raw, ...made } = result;
      return {
        outcome: failures.length > 0 && result.images.length > 0 ? "partial" : "done",
        result: made,
        verdict,
        model,
        failures,
      };
    } catch (error) {
      if (signal.aborted) {
        return over;
      }
      if (!(error instanceof ImageError)) {
        throw error;
      }
      meter(error.kind === "refused" ? "refused" : "failed", model, verdict);
      if (error.detail !== undefined) {
        sdk.log.warn("provider-failed", "the image provider failed", {
          job: id,
          kind: error.kind,
          detail: error.detail,
        });
      }
      return {
        outcome: error.kind === "unavailable" ? "unavailable" : "failed",
        reason: reasonOf(error),
        ...(error.providerMessage !== undefined && { providerMessage: error.providerMessage }),
        verdict,
      };
    }
  }
}

/** A batch failure without its log-only detail. */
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

/** A provider's failure in teleclaude's words, with the fix or when the limit lifts. */
export function reasonOf(error: ImageError): string {
  const parts = [`${error.kind}: ${error.message}`];
  if (error.fix !== undefined) {
    parts.push(`fix: ${error.fix}`);
  }
  if (error.retryAt !== undefined) {
    parts.push(`lifts at ${new Date(error.retryAt).toISOString()}`);
  }
  return parts.join("; ");
}
