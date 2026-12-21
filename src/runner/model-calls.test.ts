import { describe, expect, it, vi } from "vitest";
import type { Reply } from "../shared/client.js";
import type { PlanInfo, PlanLimits } from "../shared/custody.js";
import { ImageError } from "../shared/images.js";
import type { ModelCallEvent } from "../shared/model-calls.js";
import type { RequestBody } from "../shared/protocol.js";
import type { ModelJobNews } from "./conversion.js";
import type { ModelCallJob } from "./harness/events.js";
import type { LinkConnection, ModelCallLink } from "./link.js";
import { CANCELLED_REASON, ModelCalls } from "./model-calls.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const CALL = "mc-0123456789abcdef01234567";
const PLAN: PlanInfo = {
  name: "work",
  provider: "codex",
  kind: "codex-home",
  allow: ["images.generate"],
} as PlanInfo;

const event = (extra: Partial<ModelCallEvent> = {}): ModelCallEvent => ({
  type: "model-call",
  call: CALL,
  capability: "images.generate",
  provider: "codex",
  harness: "codex",
  plan: "work",
  request: { model: "gpt-image-2", prompt: "a cat" },
  ...extra,
});

/** A fake link: answers fetches with an input, takes uploads, keeps every request. */
function fakeLink(input?: Uint8Array) {
  const requests: RequestBody[] = [];
  const connection: LinkConnection = {
    request: async (body) => {
      requests.push(body);
      if (body.type === "fetch") {
        return {
          type: "response",
          id: 1,
          ok: true,
          chunk: { data: Buffer.from(input ?? new Uint8Array()).toString("base64"), eof: true },
        } as Reply;
      }
      if (body.type === "upload") {
        return { type: "response", id: 1, ok: true, transfer: { id: "up1", size: 1 } } as Reply;
      }
      return { type: "response", id: 1, ok: true } as Reply;
    },
    onEvent: () => {},
    onClose: () => {},
    close: () => {},
  };
  const link: ModelCallLink = { connection, sessionId: "s1" };
  const result = () => requests.find((each) => each.type === "model-call-result");
  return { link, requests, result };
}

function calls(
  make: (
    job: ModelCallJob,
    signal: AbortSignal,
  ) => Promise<{ images: { bytes: Uint8Array; mime: string }[] }>,
  plans: PlanInfo[] = [PLAN],
  readLimits?: (plan: string) => Promise<PlanLimits | undefined>,
) {
  const jobs: ModelCallJob[] = [];
  const envs: unknown[] = [];
  const news: ModelJobNews[] = [];
  const running = new ModelCalls({
    adapters: {
      codex: {
        provider: "codex",
        modelCall: async (job, env, signal) => {
          jobs.push(job);
          envs.push(env);
          return make(job, signal);
        },
      },
      claude: {},
    },
    plans: async () => plans,
    planEnv: async (plan) => ({ CODEX_HOME: `/custody/${plan.name}` }),
    ...(readLimits !== undefined && { readLimits }),
    log: () => {},
  });
  return {
    running,
    jobs,
    envs,
    news,
    watch: { news: (each: ModelJobNews) => news.push(each) },
  };
}

/** A call that runs until its signal aborts. */
const hang = (_job: ModelCallJob, signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });

describe("the runner's model calls", () => {
  it("fetches the inputs, makes the call on the plan, uploads the picture and answers", async () => {
    const fake = calls(async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }));
    const { link, requests, result } = fakeLink(PNG);
    fake.running.start(
      link,
      event({
        request: {
          model: "gpt-image-2",
          prompt: "a cat",
          inputs: [{ transfer: "aaaaaaaaaaaaaaaa", size: PNG.length, mime: "image/png" }],
        },
      }),
      fake.watch,
    );
    await vi.waitFor(() => expect(result()).toBeDefined());
    expect(fake.jobs[0]).toMatchObject({
      plan: { name: "work", provider: "codex", allow: ["images.generate"] },
      prompt: "a cat",
      inputs: [{ bytes: PNG, mime: "image/png" }],
    });
    expect(fake.envs).toEqual([{ CODEX_HOME: "/custody/work" }]);
    expect(requests.map((each) => each.type)).toEqual(["fetch", "upload", "model-call-result"]);
    expect(result()).toEqual({
      type: "model-call-result",
      sessionId: "s1",
      call: CALL,
      images: [{ upload: "up1", mime: "image/png" }],
    });
    expect(fake.news.map((each) => each.state)).toEqual(["running", "ended"]);
    expect(fake.news[0]).toMatchObject({ job: CALL, cancellable: true });
    expect(fake.running.size).toBe(0);
  });

  it("answers unavailable for a plan or harness it doesn't offer, without calling", async () => {
    for (const [given, plans] of [
      [event({ plan: "other" }), [PLAN]],
      [event(), [{ ...PLAN, allow: [] }]],
      [event(), [{ ...PLAN, problem: "its folder is missing" }]],
      [event({ provider: "claude" }), [PLAN]],
      [event({ harness: "claude" }), [PLAN]],
    ] as [ModelCallEvent, PlanInfo[]][]) {
      const fake = calls(async () => ({ images: [] }), plans);
      const { link, result } = fakeLink();
      fake.running.start(link, given);
      await vi.waitFor(() => expect(result()).toBeDefined());
      expect(result()).toMatchObject({ error: { kind: "unavailable" } });
      expect(fake.jobs).toEqual([]);
    }
  });

  it("passes the provider's error on, without its log-only detail", async () => {
    const fake = calls(async () => {
      throw new ImageError("limited", "the plan's limit is reached", {
        retryAt: 1_800_000_000_000,
        detail: "HTTP 429",
      });
    });
    const { link, result } = fakeLink();
    fake.running.start(link, event());
    await vi.waitFor(() => expect(result()).toBeDefined());
    expect(result()).toMatchObject({
      error: {
        kind: "limited",
        message: "the plan's limit is reached",
        retryAt: 1_800_000_000_000,
      },
    });
    expect(JSON.stringify(result())).not.toContain("HTTP 429");
  });

  it("has the custodian read the plan's limits after the call, and answers with them", async () => {
    const READ: PlanLimits = {
      windows: [{ kind: "five_hour", percentUsed: 42, resetsAt: 1_800_000_000_000 }],
      limited: false,
      at: 1_700_000_000_000,
    };
    const asked: string[] = [];
    const fake = calls(
      async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }),
      [PLAN],
      async (plan) => {
        asked.push(plan);
        return READ;
      },
    );
    const { link, result } = fakeLink();
    fake.running.start(link, event());
    await vi.waitFor(() => expect(result()).toBeDefined());
    expect(asked).toEqual(["work"]);
    // The custodian's reading, without when it read it: the switchboard stamps its fact.
    expect(result()).toEqual({
      type: "model-call-result",
      sessionId: "s1",
      call: CALL,
      images: [{ upload: "up1", mime: "image/png" }],
      reading: { windows: READ.windows, limited: false },
    });
  });

  it("reads the limits after a failed call too, and answers without one it can't read", async () => {
    const LIMITED: PlanLimits = {
      windows: [{ kind: "seven_day", percentUsed: 100, resetsAt: 1_800_000_000_000 }],
      limited: true,
      resetsAt: 1_800_000_000_000,
      at: 1_700_000_000_000,
    };
    const failing = calls(
      async () => {
        throw new ImageError("limited", "the plan's limit is reached");
      },
      [PLAN],
      async () => LIMITED,
    );
    const first = fakeLink();
    failing.running.start(first.link, event());
    await vi.waitFor(() => expect(first.result()).toBeDefined());
    expect(first.result()).toMatchObject({
      error: { kind: "limited" },
      reading: { windows: LIMITED.windows, limited: true, resetsAt: 1_800_000_000_000 },
    });

    const unread = calls(
      async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }),
      [PLAN],
      async () => undefined,
    );
    const second = fakeLink();
    unread.running.start(second.link, event());
    await vi.waitFor(() => expect(second.result()).toBeDefined());
    expect(second.result()).not.toHaveProperty("reading");

    const broken = calls(
      async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }),
      [PLAN],
      async () => {
        throw new Error("the custodian closed the connection");
      },
    );
    const third = fakeLink();
    broken.running.start(third.link, event());
    await vi.waitFor(() => expect(third.result()).toBeDefined());
    expect(third.result()).toMatchObject({ images: [{ upload: "up1" }] });
    expect(third.result()).not.toHaveProperty("reading");
  });

  it("reads nothing for a call refused before it was made, or one the owner cancelled", async () => {
    const read = vi.fn(async () => ({ windows: [], limited: false, at: 1 }));
    const refused = calls(async () => ({ images: [] }), [{ ...PLAN, allow: [] }], read);
    const first = fakeLink();
    refused.running.start(first.link, event());
    await vi.waitFor(() => expect(first.result()).toBeDefined());
    const cancelled = calls(hang, [PLAN], read);
    const second = fakeLink();
    cancelled.running.start(second.link, event());
    await vi.waitFor(() => expect(cancelled.jobs).toHaveLength(1));
    cancelled.running.cancel(CALL);
    await vi.waitFor(() => expect(second.result()).toBeDefined());
    expect(second.result()).not.toHaveProperty("reading");
    expect(read).not.toHaveBeenCalled();
  });

  it("answers the owner's Cancel as a failure", async () => {
    const fake = calls(hang);
    const { link, result } = fakeLink();
    fake.running.start(link, event(), fake.watch);
    await vi.waitFor(() => expect(fake.jobs).toHaveLength(1));
    expect(fake.running.cancel(CALL)).toBe(true);
    await vi.waitFor(() => expect(result()).toBeDefined());
    expect(result()).toMatchObject({ error: { kind: "failed", message: CANCELLED_REASON } });
    expect(fake.running.cancel(CALL)).toBe(false);
    expect(fake.news.at(-1)).toEqual({ job: CALL, state: "ended" });
  });

  it("answers nothing when the switchboard ended the call or its link closed", async () => {
    const fake = calls(hang);
    const first = fakeLink();
    fake.running.start(first.link, event(), fake.watch);
    await vi.waitFor(() => expect(fake.jobs).toHaveLength(1));
    // Another link can't end it.
    fake.running.ended(fakeLink().link, CALL);
    expect(fake.running.size).toBe(1);
    fake.running.ended(first.link, CALL);
    await vi.waitFor(() => expect(fake.running.size).toBe(0));
    const second = fakeLink();
    const other = "mc-aaaaaaaaaaaaaaaaaaaaaaaa";
    fake.running.start(second.link, event({ call: other }));
    await vi.waitFor(() => expect(fake.jobs).toHaveLength(2));
    fake.running.linkClosed(second.link.connection);
    await vi.waitFor(() => expect(fake.running.size).toBe(0));
    expect(first.result()).toBeUndefined();
    expect(second.result()).toBeUndefined();
  });
});
