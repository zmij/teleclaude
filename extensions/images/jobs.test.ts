import { describe, expect, it } from "vitest";
import type {
  Caller,
  CapVerdict,
  MeteredImageCall,
  ModelCallOutcome,
  ModelCallRequest,
  PermissionCheck,
  PermissionVerdict,
} from "../../src/extension-sdk/index.js";
import type { ImagesConfig } from "./config.js";
import { IMAGES_CAPABILITY, type ImageJobEnd, ImageJobs, type JobContext } from "./jobs.js";

const allowed: PermissionVerdict = {
  outcome: "allowed",
  reason: "grant",
  text: "allowed by a grant",
  for: "Ann (@ann, 1234)",
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type Call = (request: ModelCallRequest, signal: AbortSignal) => Promise<ModelCallOutcome>;

interface Fakes {
  verdict?: PermissionVerdict | (() => Promise<PermissionVerdict>);
  cap?: CapVerdict;
  /** How each call ends (default: one picture on runner r1, plan work). */
  call?: Call;
  config?: Partial<ImagesConfig>;
}

const made = (extra: Partial<Extract<ModelCallOutcome, { ok: true }>> = {}): ModelCallOutcome => ({
  ok: true,
  images: [{ bytes: PNG, mime: "image/png" }],
  model: "gpt-image-2",
  runner: "r1",
  plan: "work",
  source: { runner: "laptop", plan: "work" },
  ...extra,
});

function jobs(fakes: Fakes) {
  const checks: PermissionCheck[] = [];
  const metered: MeteredImageCall[] = [];
  const caps: unknown[] = [];
  const calls: ModelCallRequest[] = [];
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
    models: {
      call: async (request: ModelCallRequest, signal: AbortSignal) => {
        calls.push(request);
        return (fakes.call ?? (async () => made()))(request, signal);
      },
      servers: () => [],
    },
  } as unknown as JobContext["sdk"];
  const running = new ImageJobs({ sdk });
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
  return { running, run, checks, metered, caps, calls };
}

const SESSION = { identity: "id-dev", name: "dev", roles: [] } as unknown as Caller;

describe("image jobs", () => {
  it("asks the grant check with the prompt as data, then gives one call per picture", async () => {
    const { run, checks, metered, caps, calls } = jobs({
      call: async () => made({ usage: { input_tokens: 10 } }),
    });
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
    expect(calls).toEqual(
      Array.from({ length: 3 }, () => ({
        capability: IMAGES_CAPABILITY,
        provider: "codex",
        prompt: "a cat in a hat",
      })),
    );
    expect("result" in end && end.result.images).toHaveLength(3);
    // One record per call, each under the runner and plan that made it.
    expect(metered).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({
          provider: "codex",
          model: "gpt-image-2",
          outcome: "done",
          edit: false,
          images: 1,
          spent: { input_tokens: 10 },
          source: { runner: "laptop", plan: "work" },
        }),
      ),
    );
  });

  it("runs a job's calls in parallel", async () => {
    let started = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = jobs({
      call: async () => {
        started += 1;
        await gate;
        return made();
      },
    });
    const ending = fake.run(0, 2);
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toBe(2);
    release();
    expect((await ending).outcome).toBe("done");
  });

  it("edits when it has inputs, with the configured model", async () => {
    const { run, metered, calls } = jobs({
      config: { model: "gpt-image-2.5" },
      call: async () => made({ model: "gpt-image-2.5" }),
    });
    expect((await run(1)).outcome).toBe("done");
    expect(calls[0]).toMatchObject({ model: "gpt-image-2.5", inputs: [{ mime: "image/png" }] });
    expect(metered[0]).toMatchObject({ edit: true, model: "gpt-image-2.5" });
  });

  it("ends partial when some of its calls failed", async () => {
    let n = 0;
    const { run, metered } = jobs({
      call: async () =>
        n++ === 0
          ? made()
          : {
              ok: false,
              failure: {
                kind: "limited",
                message: "the plan's limit is reached",
                retryAt: 1_800_000_000_000,
              },
            },
    });
    const end = await run(0, 2);
    expect(end).toMatchObject({
      outcome: "partial",
      failures: [
        { kind: "limited", message: "the plan's limit is reached", retryAt: 1_800_000_000_000 },
      ],
    });
    expect(metered).toEqual([
      expect.objectContaining({
        outcome: "done",
        images: 1,
        source: { runner: "laptop", plan: "work" },
      }),
      expect.objectContaining({ outcome: "failed", images: 0 }),
    ]);
    expect(metered[1]).not.toHaveProperty("source");
  });

  it("ends denied or timed out without a call", async () => {
    const denied = jobs({
      verdict: {
        outcome: "denied",
        reason: "denied-once",
        text: "the owner denied it",
        for: "Ann",
      },
    });
    expect(await denied.run()).toMatchObject({ outcome: "denied", reason: "the owner denied it" });
    expect(denied.metered).toEqual([expect.objectContaining({ outcome: "denied", images: 0 })]);
    expect(denied.metered[0]).not.toHaveProperty("source");
    expect(denied.calls).toEqual([]);
    const late = jobs({
      verdict: { outcome: "timed-out", reason: "timeout", text: "no answer in 5m", for: "Ann" },
    });
    expect(await late.run()).toMatchObject({ outcome: "timed-out" });
    expect(late.calls).toEqual([]);
  });

  it("ends denied when the cap hook says no", async () => {
    const { run, metered, calls } = jobs({ cap: { allowed: false, why: "over today's cap" } });
    expect(await run()).toMatchObject({ outcome: "denied", reason: "over today's cap" });
    expect(metered[0]).toMatchObject({ outcome: "denied" });
    expect(calls).toEqual([]);
  });

  it("refuses more pictures than max-count, after the grant", async () => {
    const { run, checks, calls } = jobs({ config: { maxCount: 2 } });
    expect(await run(0, 3)).toMatchObject({
      outcome: "failed",
      reason: "invalid: at most 2 images a call (max-count); 3 were asked",
    });
    expect(checks).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it("ends unavailable after the grant when no runner can make it, and maps failures", async () => {
    const none = jobs({
      call: async () => ({
        ok: false,
        failure: { kind: "unavailable", message: "no runner can make images now" },
      }),
    });
    expect(await none.run()).toMatchObject({
      outcome: "unavailable",
      reason: "unavailable: no runner can make images now",
    });
    expect(none.checks).toHaveLength(1);
    const refused = jobs({
      call: async () => ({
        ok: false,
        failure: {
          kind: "refused",
          message: "the model refused the prompt",
          providerMessage: "safety system",
        },
        runner: "r1",
        plan: "work",
        source: { runner: "laptop", plan: "work" },
      }),
    });
    expect(await refused.run()).toMatchObject({
      outcome: "failed",
      reason: "refused: the model refused the prompt",
      providerMessage: "safety system",
    });
    expect(refused.metered[0]).toMatchObject({ outcome: "refused" });
  });

  it("tells a running job it failed when the switchboard stops, and ends its calls", async () => {
    let given: AbortSignal | undefined;
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fake = jobs({
      call: (_request, signal) =>
        new Promise((resolve) => {
          given = signal;
          started();
          signal.addEventListener("abort", () =>
            resolve({ ok: false, failure: { kind: "failed", message: "ended" } }),
          );
        }),
    });
    const ending = fake.run();
    await running;
    expect(fake.running.size).toBe(1);
    await fake.running.stop();
    expect(await ending).toMatchObject({ outcome: "failed" });
    expect(given?.aborted).toBe(true);
    expect(fake.running.size).toBe(0);
  });
});
