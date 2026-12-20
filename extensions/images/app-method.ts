import type {
  AppPageRequest,
  AppRequestAnswer,
  AppRouteAnswer,
  ExtensionSdk,
} from "../../src/extension-sdk/index.js";
import { formatDuration, parseDuration } from "../../src/shared/config.js";
import type { ImagesConfig } from "./config.js";
import { type ImageJobEnd, type ImageJobs, newJobId } from "./jobs.js";
import { type ImageInput, sniffMime } from "./provider.js";

/**
 * The app method (docs/design/model-tools.md#the-app-method): `app.images.generate(...)` in the
 * client library calls `<mount>_tc/images/generate`, which this page serves with the app's
 * session. An app whose manifest doesn't declare `"images": true` gets 403; public visitors are
 * refused (nobody to attribute the call to). It answers 202 with a request id at once; the
 * answer comes later on the person's `user` channel (`_tc/requests/<id>` as the fallback), with
 * the result's files written into the app's results folder and served under its own mount.
 */

/** How long a result is kept when the call gives no `keep` (owner's decision). */
export const DEFAULT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

type Refusal = { status: 400 | 403 | 404; code: string; message: string };

const refuse = (status: Refusal["status"], code: string, message: string): AppRouteAnswer => ({
  status,
  json: { error: { code, message } },
});

/**
 * How long to keep a result: the call's `keep` (a duration, or forever), or the default when it
 * gives none. A `keep` past the config's max-keep is refused, not shortened (owner's decision),
 * `forever` too when max-keep is a duration; the default alone is held to max-keep, since the
 * call asked for nothing.
 */
export function keepOf(
  keep: unknown,
  maxKeepMs: number | undefined,
): { keepMs: number | undefined } | string {
  if (keep === undefined) {
    return {
      keepMs: maxKeepMs === undefined ? DEFAULT_KEEP_MS : Math.min(DEFAULT_KEEP_MS, maxKeepMs),
    };
  }
  let asked: number | undefined;
  if (keep === "forever") {
    asked = undefined;
  } else {
    try {
      asked = parseDuration(keep, "keep");
    } catch {
      return "keep must be a duration such as 7d or 12h, or forever";
    }
  }
  if (maxKeepMs !== undefined && (asked === undefined || asked > maxKeepMs)) {
    return `keep is at most ${formatDuration(maxKeepMs)} on this bot (its max-keep): ask for that or less`;
  }
  return { keepMs: asked };
}

/** The page's body, checked; inputs still to be read (an earlier result's file by its id). */
interface GenerateBody {
  prompt: string;
  inputs: ({ data: string; name?: string } | { result: string; index: number })[];
  size?: string;
  count: number;
  keep?: unknown;
}

function parseBody(body: unknown): GenerateBody | string {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "the body must be a JSON object with prompt";
  }
  const { prompt, inputs, size, count, keep } = body as Record<string, unknown>;
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return "prompt must be the text of what to draw";
  }
  if (size !== undefined && (typeof size !== "string" || !/^[\w-]{1,32}$/.test(size))) {
    return "size must be one of the model's sizes, such as 1024x1024 or auto";
  }
  if (count !== undefined && (typeof count !== "number" || !Number.isInteger(count) || count < 1)) {
    return "count must be a whole number, 1 or more";
  }
  const parsed: GenerateBody["inputs"] = [];
  if (inputs !== undefined) {
    if (!Array.isArray(inputs)) {
      return "inputs must be a list";
    }
    for (const item of inputs) {
      const record = item as Record<string, unknown> | null;
      if (record !== null && typeof record === "object" && typeof record.data === "string") {
        parsed.push({
          data: record.data,
          ...(typeof record.name === "string" && { name: record.name.slice(0, 120) }),
        });
      } else if (
        record !== null &&
        typeof record === "object" &&
        typeof record.result === "string" &&
        typeof record.index === "number" &&
        Number.isInteger(record.index) &&
        record.index >= 0
      ) {
        parsed.push({ result: record.result, index: record.index });
      } else {
        return "each input is { data } (base64 image) or { result, index } (an earlier result's image)";
      }
    }
  }
  return {
    prompt,
    inputs: parsed,
    ...(size !== undefined && { size: size as string }),
    count: (count as number | undefined) ?? 1,
    ...(keep !== undefined && { keep }),
  };
}

/** A job's end as the page's answer. */
function answerOf(end: ImageJobEnd, files?: Awaited<ReturnType<WriteFiles>>): AppRequestAnswer {
  switch (end.outcome) {
    case "done":
    case "partial":
      return {
        status: 200,
        body: {
          id: files?.id,
          images: files?.files ?? [],
          ...(end.result.revisedPrompt !== undefined && {
            revisedPrompt: end.result.revisedPrompt,
          }),
          // Some of a batch's pictures failed: what happened to each (never log-only details).
          ...(end.outcome === "partial" && { partial: true, failures: end.failures }),
          expires: files?.expiresAt === undefined ? null : new Date(files.expiresAt).toISOString(),
        },
      };
    case "denied":
      return { status: 403, body: { error: { code: "denied", message: end.reason } } };
    case "timed-out":
      return { status: 403, body: { error: { code: "timed_out", message: end.reason } } };
    case "unavailable":
      return { status: 503, body: { error: { code: "unavailable", message: end.reason } } };
    case "failed":
      return {
        status: 500,
        body: {
          error: { code: "failed", message: end.reason },
          // The provider's own words (a refusal's): the person's page shows them as data.
          ...(end.providerMessage !== undefined && { providerMessage: end.providerMessage }),
        },
      };
  }
}

type WriteFiles = ExtensionSdk<ImagesConfig>["apps"]["files"]["write"];

/** Registers `<mount>_tc/images/generate`. */
export function registerAppMethod(sdk: ExtensionSdk<ImagesConfig>, jobs: ImageJobs): void {
  sdk.apps.pages.register({
    path: "generate",
    session: true,
    methods: ["POST"],
    // Input pictures come base64 in the body: it is bound by the bot's upload limit, asked at
    // each request, and a larger one is refused (413) before anything else.
    maxBodyBytes: () => sdk.apps.uploadMaxBytes(),
    handle: (request) => generate(sdk, jobs, request),
  });
}

async function generate(
  sdk: ExtensionSdk<ImagesConfig>,
  jobs: ImageJobs,
  request: AppPageRequest,
): Promise<AppRouteAnswer> {
  if (request.app.images !== true) {
    return refuse(403, "forbidden", 'the app\'s manifest does not declare "images": true');
  }
  const person = request.person;
  if (person === undefined) {
    return refuse(403, "forbidden", "only a person signed in to the app may make images");
  }
  const body = parseBody(request.body);
  if (typeof body === "string") {
    return refuse(400, "bad_request", body);
  }
  const keep = keepOf(body.keep, sdk.config.maxKeepMs);
  if (typeof keep === "string") {
    return refuse(400, "bad_request", keep);
  }
  const inputs: ImageInput[] = [];
  for (const input of body.inputs) {
    if ("data" in input) {
      const bytes = Buffer.from(input.data, "base64");
      const mime = sniffMime(bytes);
      if (mime === undefined) {
        return refuse(400, "bad_request", "an input is not a PNG, JPEG or WebP image");
      }
      inputs.push({ bytes, mime, ...(input.name !== undefined && { name: input.name }) });
      continue;
    }
    const earlier = await sdk.apps.files.read(request.app.id, input.result, input.index);
    if (earlier === undefined) {
      return refuse(
        404,
        "not_found",
        `no image ${input.index} in result ${input.result} (or it is no longer kept)`,
      );
    }
    inputs.push({ bytes: earlier.bytes, mime: earlier.mime });
  }
  const call = { app: request.app, person };
  const id = sdk.apps.requests.open(call);
  const job = newJobId();
  void jobs.run(
    job,
    {
      prompt: body.prompt,
      inputs,
      ...(body.size !== undefined && { size: body.size }),
      count: body.count,
    },
    { app: call },
    { kind: "app", name: request.app.id },
    async (end) => {
      let answer: AppRequestAnswer;
      if (end.outcome === "done" || end.outcome === "partial") {
        try {
          const files = await sdk.apps.files.write(request.app.id, end.result.images, keep.keepMs);
          answer = answerOf(end, files);
        } catch (error) {
          sdk.log.warn("app-files-failed", "an app's images could not be kept", {
            job,
            app: request.app.id,
            error: (error as Error).message,
          });
          answer = answerOf({
            outcome: "failed",
            reason: "the images were made, but could not be kept for the app",
          });
        }
      } else {
        answer = answerOf(end);
      }
      sdk.apps.requests.answer(id, answer);
    },
  );
  return {
    status: 202,
    json: { request: id, pending: true },
    headers: { "x-teleclaude-request": id },
  };
}
