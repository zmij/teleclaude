import { describe, expect, it } from "vitest";
import type {
  Caller,
  CapVerdict,
  MeteredImageCall,
  PermissionCheck,
  PermissionVerdict,
  WatchedJob,
} from "../../src/extension-sdk/index.js";
import {
  ImageError,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../../src/shared/images.js";
import type { ImagesConfig } from "./config.js";
import {
  CANCELLED_REASON,
  IMAGES_CAPABILITY,
  type ImageJobEnd,
  ImageJobs,
  type JobContext,
} from "./jobs.js";

const allowed: PermissionVerdict = {
  outcome: "allowed",
  reason: "grant",
  text: "allowed by a grant",
  for: "Ann (@ann, 1234)",
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Fakes {
  verdict?: PermissionVerdict | (() => Promise<PermissionVerdict>);
  cap?: CapVerdict;
  provider?: ImageProvider;
  config?: Partial<ImagesConfig>;
}

function fakeProvider(
  run: (request: ImageRequest, signal: AbortSignal) => Promise<ImageResult>,
  calls: { kind: string; request: ImageRequest }[] = [],
): ImageProvider {
  return {
    name: "codex",
    health: async () => ({ ok: true }),
    models: async () => [{ model: "gpt-image-2", edits: true }],
    generate: async (request, signal) => {
      calls.push({ kind: "generate", request });
      return run(request, signal);
    },
    edit: async (request, signal) => {
      calls.push({ kind: "edit", request });
      return run(request, signal);
    },
  };
}

function jobs(fakes: Fakes) {
  const checks: PermissionCheck[] = [];
  const metered: MeteredImageCall[] = [];
  const caps: unknown[] = [];
  const watched: WatchedJob[] = [];
  const unwatched: string[] = [];
  /** What happened, in order: the stall clock's pauses and the grant checks. */
  const clock: string[] = [];
  const config = {
    provider: "codex",
    permissionTimeoutMs: 300_000,
    ...fakes.config,
  } as ImagesConfig;
  const sdk = {
    config,
    permissions: {
      check: async (check: PermissionCheck) => {
        checks.push(check);
        clock.push("check");
        const verdict = fakes.verdict ?? allowed;
        return typeof verdict === "function" ? verdict() : verdict;
      },
    },
    caps: {
      check: async (call: unknown) => {
        caps.push(call);
        return fakes.cap ?? { allowed: true };
      },
    },
    metering: { images: (call: MeteredImageCall) => metered.push(call) },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    jobs: {
      watch: (job: WatchedJob) => {
        watched.push(job);
        return {
          end: () => unwatched.push(job.id),
          pause: () => clock.push("pause"),
          resume: () => clock.push("resume"),
        };
      },
    },
  } as unknown as JobContext["sdk"];
  const running = new ImageJobs({ sdk, provider: () => fakes.provider });
  const run = async (inputs = 0, count = 1): Promise<ImageJobEnd> => {
    let ended: ImageJobEnd | undefined;
    await running.run(
      "img-1",
      {
        prompt: "a cat in a hat",
        inputs: Array.from({ length: inputs }, () => ({ bytes: PNG, mime: "image/png" })),
        count,
      },
      { kind: "session", sessionId: "s1" } as unknown as PermissionCheck["attribution"],
      { kind: "session", name: "dev", session: SESSION },
      async (end) => {
        ended = end;
      },
    );
    if (ended === undefined) {
      throw new Error("not settled");
    }
    return ended;
  };
  return { running, run, checks, metered, caps, watched, unwatched, clock };
}

const SESSION = { identity: "id-dev", name: "dev", roles: [] } as unknown as Caller;

describe("image jobs", () => {
  it("asks the grant check with the prompt as data and the configured timeout, then calls the provider", async () => {
    const calls: { kind: string; request: ImageRequest }[] = [];
    const provider = fakeProvider(
      async () => ({ images: [{ bytes: PNG, mime: "image/png" }], usage: { input_tokens: 10 } }),
      calls,
    );
    const { run, checks, metered, caps } = jobs({ provider });
    const end = await run(0, 3);
    expect(end.outcome).toBe("done");
    expect(checks).toEqual([
      expect.objectContaining({
        capability: IMAGES_CAPABILITY,
        timeoutMs: 300_000,
        ask: { what: "🎨 Image", details: ["3 images"], preview: "a cat in a hat" },
      }),
    ]);
    expect(caps).toHaveLength(1);
    // count goes to the provider as it is: no loop here.
    expect(calls).toEqual([
      { kind: "generate", request: { model: "gpt-image-2", prompt: "a cat in a hat", count: 3 } },
    ]);
    expect(metered).toEqual([
      expect.objectContaining({
        provider: "codex",
        model: "gpt-image-2",
        outcome: "done",
        edit: false,
        images: 1,
        spent: { input_tokens: 10 },
      }),
    ]);
  });

  it("edits when it has inputs, with the configured model", async () => {
    const calls: { kind: string; request: ImageRequest }[] = [];
    const provider = fakeProvider(
      async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }),
      calls,
    );
    const { run, metered } = jobs({ provider, config: { model: "gpt-image-2.5" } });
    expect((await run(1)).outcome).toBe("done");
    expect(calls[0]).toMatchObject({ kind: "edit", request: { model: "gpt-image-2.5" } });
    expect(metered[0]).toMatchObject({ edit: true, model: "gpt-image-2.5" });
  });

  it("ends partial when some of a batch's pictures failed, without their log-only details", async () => {
    const provider = fakeProvider(async () => ({
      images: [{ bytes: PNG, mime: "image/png" }],
      failures: [
        {
          kind: "limited",
          message: "the plan's limit is reached",
          retryAt: 1_800_000_000_000,
          detail: "HTTP 429 from upstream",
        },
      ],
    }));
    const { run, metered } = jobs({ provider });
    const end = await run(0, 2);
    expect(end).toMatchObject({
      outcome: "partial",
      failures: [
        { kind: "limited", message: "the plan's limit is reached", retryAt: 1_800_000_000_000 },
      ],
    });
    expect(JSON.stringify(end)).not.toContain("HTTP 429");
    expect(metered[0]).toMatchObject({ outcome: "done", images: 1 });
  });

  it("ends denied or timed out without calling the provider", async () => {
    const calls: { kind: string; request: ImageRequest }[] = [];
    const provider = fakeProvider(async () => ({ images: [] }), calls);
    const denied = jobs({
      provider,
      verdict: {
        outcome: "denied",
        reason: "denied-once",
        text: "the owner denied it",
        for: "Ann",
      },
    });
    expect(await denied.run()).toMatchObject({ outcome: "denied", reason: "the owner denied it" });
    expect(denied.metered[0]).toMatchObject({ outcome: "denied", images: 0 });
    const late = jobs({
      provider,
      verdict: { outcome: "timed-out", reason: "timeout", text: "no answer in 5m", for: "Ann" },
    });
    expect(await late.run()).toMatchObject({ outcome: "timed-out" });
    expect(calls).toEqual([]);
  });

  it("ends denied when the cap hook says no", async () => {
    const { run, metered } = jobs({
      provider: fakeProvider(async () => ({ images: [] })),
      cap: { allowed: false, why: "over today's cap" },
    });
    expect(await run()).toMatchObject({ outcome: "denied", reason: "over today's cap" });
    expect(metered[0]).toMatchObject({ outcome: "denied" });
  });

  it("ends unavailable without a provider, and maps the provider's errors", async () => {
    expect((await jobs({}).run()).outcome).toBe("unavailable");
    const refused = jobs({
      provider: fakeProvider(async () => {
        throw new ImageError("refused", "the model refused the prompt", {
          providerMessage: "safety system",
        });
      }),
    });
    expect(await refused.run()).toMatchObject({
      outcome: "failed",
      reason: "refused: the model refused the prompt",
      providerMessage: "safety system",
    });
    expect(refused.metered[0]).toMatchObject({ outcome: "refused" });
    const down = jobs({
      provider: fakeProvider(async () => {
        throw new ImageError("unavailable", "the proxy is down", {
          fix: "teleclaude proxy install",
        });
      }),
    });
    expect(await down.run()).toMatchObject({
      outcome: "unavailable",
      reason: "unavailable: the proxy is down; fix: teleclaude proxy install",
    });
  });

  it("tells a running job it failed when the switchboard stops", async () => {
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const provider = fakeProvider(
      (_request, signal) =>
        new Promise((_resolve, reject) => {
          started();
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const fake = jobs({ provider });
    const ending = fake.run();
    await running;
    expect(fake.running.size).toBe(1);
    await fake.running.stop();
    expect(await ending).toMatchObject({ outcome: "failed" });
    expect(fake.running.size).toBe(0);
  });

  it("is watched for hangs by its session's runner until it ends, with Cancel", async () => {
    const fake = jobs({ provider: fakeProvider(async () => ({ images: [] })) });
    await fake.run();
    expect(fake.watched).toEqual([
      expect.objectContaining({
        id: "img-1",
        line: "🎨 Image job img-1",
        session: SESSION,
        cancel: expect.objectContaining({ text: "✖ Cancel" }),
      }),
    ]);
    expect(fake.unwatched).toEqual(["img-1"]);
  });

  it("stops its stall clock while the grant prompt waits", async () => {
    let answer: (verdict: PermissionVerdict) => void = () => {};
    const fake = jobs({
      verdict: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      provider: fakeProvider(async () => ({ images: [] })),
    });
    const ending = fake.run();
    await new Promise((resolve) => setImmediate(resolve));
    expect(fake.clock).toEqual(["pause", "check"]);
    answer(allowed);
    await ending;
    expect(fake.clock).toEqual(["pause", "check", "resume"]);
    // A denial resumes it too (the job ends right after).
    const denied = jobs({
      verdict: { outcome: "denied", reason: "denied-once", text: "denied", for: "Ann" },
    });
    await denied.run();
    expect(denied.clock).toEqual(["pause", "check", "resume"]);
  });

  it("ends on the owner's Cancel: the call is aborted, and the job failed", async () => {
    let signal: AbortSignal | undefined;
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const provider = fakeProvider(
      (_request, given) =>
        new Promise((_resolve, reject) => {
          signal = given;
          started();
          given.addEventListener("abort", () => reject(given.reason));
        }),
    );
    const fake = jobs({ provider });
    const ending = fake.run();
    await running;
    fake.watched[0]?.cancel?.run();
    expect(await ending).toEqual({ outcome: "failed", reason: CANCELLED_REASON });
    expect(signal?.aborted).toBe(true);
    expect(fake.running.size).toBe(0);
    expect(fake.unwatched).toEqual(["img-1"]);
    expect(fake.running.cancel("img-1")).toBe(false);
  });

  it("goes no further when cancelled while the owner's prompt waits", async () => {
    let answer: (verdict: PermissionVerdict) => void = () => {};
    const calls: { kind: string; request: ImageRequest }[] = [];
    const fake = jobs({
      verdict: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      provider: fakeProvider(async () => ({ images: [] }), calls),
    });
    const ending = fake.run();
    await new Promise((resolve) => setImmediate(resolve));
    expect(fake.running.cancel("img-1")).toBe(true);
    expect(await ending).toMatchObject({ outcome: "failed", reason: CANCELLED_REASON });
    answer(allowed);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([]);
    expect(fake.caps).toEqual([]);
  });
});
