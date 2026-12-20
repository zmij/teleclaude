import { randomBytes } from "node:crypto";
import type {
  ExtensionSdk,
  ImageFailure,
  PermissionCheck,
  PermissionVerdict,
} from "../../src/extension-sdk/index.js";
import type { ImagesConfig } from "./config.js";
import {
  ImageError,
  type ImageInput,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "./provider.js";

/**
 * One image call, whoever makes it (a session's tool, an app's page): the per-user grant check,
 * the cap hook, the provider's call and the metering, in that order
 * (docs/design/model-tools.md). The call has no timeout: only the owner's prompt waits for a
 * time (`permission-timeout`); the model's call runs until it ends, or the switchboard stops.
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

/** What a job needs of the running extension. */
export interface JobContext {
  sdk: Pick<ExtensionSdk<ImagesConfig>, "permissions" | "caps" | "metering" | "log" | "config">;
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
    caller: { kind: "session" | "app"; name: string },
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
    caller: { kind: "session" | "app"; name: string },
    signal: AbortSignal,
  ): Promise<ImageJobEnd> {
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
        caller,
        ...(verdict !== undefined && { verdict }),
        ...(ask.size !== undefined && { size: ask.size }),
        outcome,
        edit,
        images: result?.images.length ?? 0,
        ...(result?.usage !== undefined && { spent: result.usage }),
      });
    const configured = config.model ?? "";
    const verdict = await sdk.permissions.check({
      capability: IMAGES_CAPABILITY,
      attribution,
      ask: { what: "🎨 Image", details: askLines(ask), preview: ask.prompt },
      timeoutMs: config.permissionTimeoutMs,
    });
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
      const failures = batchFailures(result).map((failure) => {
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
      const { failures: _raw, ...made } = result as ImageResult & { failures?: unknown };
      return {
        outcome: failures.length > 0 && result.images.length > 0 ? "partial" : "done",
        result: made,
        verdict,
        model,
        failures,
      };
    } catch (error) {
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

/**
 * One failed call of a batch, as the provider reports it in `ImageResult.failures`
 * (#519's shape, read here without depending on it): `detail` is for the log only.
 */
interface BatchFailure {
  kind: string;
  message: string;
  fix?: string;
  retryAt?: number;
  limit?: string;
  providerMessage?: string;
  detail?: string;
}

function batchFailures(result: ImageResult): BatchFailure[] {
  const failures = (result as ImageResult & { failures?: unknown }).failures;
  return Array.isArray(failures)
    ? failures.filter(
        (failure): failure is BatchFailure =>
          failure !== null &&
          typeof failure === "object" &&
          typeof (failure as BatchFailure).kind === "string" &&
          typeof (failure as BatchFailure).message === "string",
      )
    : [];
}

/** A batch failure without its log-only detail. */
function publicFailure(failure: BatchFailure): ImageFailure {
  return {
    kind: failure.kind,
    message: failure.message,
    ...(typeof failure.fix === "string" && { fix: failure.fix }),
    ...(typeof failure.retryAt === "number" && { retryAt: failure.retryAt }),
    ...(typeof failure.limit === "string" && { limit: failure.limit }),
    ...(typeof failure.providerMessage === "string" && {
      providerMessage: failure.providerMessage,
    }),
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
