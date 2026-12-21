import { describe, expect, it } from "vitest";
import type { ModelCallEvent, ModelCapability } from "../shared/model-calls.js";
import { ModelDispatch, RUNNER_GONE, type RunnerLink } from "./model-dispatch.js";
import type { Servable } from "./model-facts.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

const capability = (plan: string, extra: Partial<ModelCapability> = {}): ModelCapability => ({
  capability: "images.generate",
  provider: "codex",
  harness: "codex",
  plan,
  models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
  ready: { ok: true },
  ...extra,
});

const entry = (connection: number, plan: string, extra: Partial<ModelCapability> = {}) =>
  ({
    runner: `runner-${connection}`,
    name: `session-${connection}`,
    user: "local",
    link: { connection, sessionId: `s${connection}` },
    capability: capability(plan, extra),
  }) satisfies Servable<RunnerLink>;

function dispatch(servable: Servable<RunnerLink>[], now = () => 1_000) {
  const sent: { link: RunnerLink; event: ModelCallEvent | { type: string; call: string } }[] = [];
  const models = new ModelDispatch({
    servable: () => servable,
    send: (link, event) => sent.push({ link, event }),
    offer: async () => "aaaaaaaaaaaaaaaa",
    take: async () => PNG,
    now,
    log: () => {},
  });
  const given = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    const last = sent.at(-1);
    if (last?.event.type !== "model-call") {
      throw new Error("no call given");
    }
    return { link: last.link, event: last.event as ModelCallEvent };
  };
  return { models, sent, given };
}

const request = { capability: "images.generate" as const, provider: "codex", prompt: "a cat" };
const signal = () => new AbortController().signal;

describe("model dispatch", () => {
  it("says why no runner can make a call, with the first fix", async () => {
    const { models } = dispatch([
      entry(1, "work", { ready: { ok: false, why: "not signed in", fix: "codex login" } }),
    ]);
    expect(await models.call(request, signal())).toEqual({
      ok: false,
      failure: {
        kind: "unavailable",
        message: "no runner can make images now (session-1 on plan work: not signed in)",
        fix: "codex login",
      },
    });
  });

  it("gives a call only to runners that have the model, and edits only to those that edit", async () => {
    const { models, given } = dispatch([
      entry(1, "a", { models: [{ model: "gpt-image-2", edits: false }] }),
      entry(2, "b", { models: [{ model: "gpt-image-3", edits: true }] }),
    ]);
    void models.call({ ...request, model: "gpt-image-3" }, signal());
    expect((await given()).event).toMatchObject({ plan: "b", request: { model: "gpt-image-3" } });
    void models.call({ ...request, inputs: [{ bytes: PNG, mime: "image/png" }] }, signal());
    expect((await given()).event).toMatchObject({
      plan: "b",
      request: { model: "gpt-image-3", inputs: [{ transfer: "aaaaaaaaaaaaaaaa" }] },
    });
    expect(await models.call({ ...request, model: "gpt-image-9" }, signal())).toMatchObject({
      ok: false,
      failure: { kind: "unavailable" },
    });
  });

  it("takes a plan out after a limit only until the time it lifts, and not without one", async () => {
    let now = 1_000;
    const { models, given } = dispatch([entry(1, "a"), entry(2, "b")], () => now);
    const limit = async (retryAt?: number) => {
      const pending = models.call(request, signal());
      const { link, event } = await given();
      await models.result(link, {
        call: event.call,
        error: {
          kind: "limited",
          message: "limit",
          ...(retryAt !== undefined && { retryAt }),
        },
      });
      await pending;
      return event.plan;
    };
    // No time given: nothing excluded, the turns go on.
    expect(await limit()).toBe("a");
    expect(await limit(5_000)).toBe("b");
    // b is out until 5000: a, a.
    expect(await limit()).toBe("a");
    expect(await limit()).toBe("a");
    now = 5_000;
    expect(await limit()).toBe("a");
    expect(await limit()).toBe("b");
  });

  it("fails a call whose link closed, and ignores a result after", async () => {
    const { models, given } = dispatch([entry(1, "a")]);
    const pending = models.call(request, signal());
    const { link, event } = await given();
    models.linkClosed(2);
    expect(models.size).toBe(1);
    models.linkClosed(1);
    expect(await pending).toMatchObject({ ok: false, failure: { message: RUNNER_GONE } });
    expect(
      await models.result(link, { call: event.call, images: [{ upload: "u", mime: "image/png" }] }),
    ).toMatch(/no such call/);
  });

  it("lists the runners that serve a capability", () => {
    const { models } = dispatch([entry(1, "a")]);
    expect(models.servers("images.generate")).toEqual([
      {
        runner: "session-1",
        plan: "a",
        harness: "codex",
        provider: "codex",
        models: ["gpt-image-2"],
        ready: { ok: true },
      },
    ]);
  });
});
