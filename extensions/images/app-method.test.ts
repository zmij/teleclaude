import { describe, expect, it, vi } from "vitest";
import type {
  AppContext,
  AppPageDefinition,
  AppPageRequest,
  AppRequestAnswer,
  ExtensionSdk,
  PermissionCheck,
  PermissionVerdict,
} from "../../src/extension-sdk/index.js";
import { DEFAULT_KEEP_MS, keepOf, registerAppMethod } from "./app-method.js";
import type { ImagesConfig } from "./config.js";
import { ImageJobs } from "./jobs.js";
import { ImageError, type ImageProvider } from "./provider.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DAY = 24 * 60 * 60 * 1000;

const app = (images?: boolean): AppContext => ({
  id: "sketch",
  title: "Sketch",
  mountPath: "/tlc/apps/sketch/",
  url: "https://example.com/tlc/apps/sketch/",
  isolation: "path",
  ...(images !== undefined && { images }),
});

function setup(
  options: { verdict?: PermissionVerdict; provider?: ImageProvider; maxKeepMs?: number } = {},
) {
  let page: AppPageDefinition | undefined;
  const answers: { id: string; answer: AppRequestAnswer }[] = [];
  const writes: { appId: string; count: number; keepMs: number | undefined }[] = [];
  const checks: PermissionCheck[] = [];
  const provider: ImageProvider = options.provider ?? {
    name: "codex",
    health: async () => ({ ok: true }),
    models: async () => [{ model: "gpt-image-2", edits: true }],
    generate: async () => ({
      images: [{ bytes: PNG, mime: "image/png" }],
      revisedPrompt: "a cat, in a hat",
    }),
    edit: async () => ({ images: [{ bytes: PNG, mime: "image/png" }] }),
  };
  const sdk = {
    config: {
      provider: "codex",
      permissionTimeoutMs: 300_000,
      ...(options.maxKeepMs !== undefined && { maxKeepMs: options.maxKeepMs }),
    } as ImagesConfig,
    permissions: {
      check: async (check: PermissionCheck) => {
        checks.push(check);
        return (
          options.verdict ?? { outcome: "allowed", reason: "grant", text: "allowed", for: "Ann" }
        );
      },
    },
    caps: { check: async () => ({ allowed: true }) },
    metering: { images: () => {} },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    apps: {
      pages: {
        register: (definition: AppPageDefinition) => {
          page = definition;
        },
      },
      requests: {
        open: () => "req-1",
        answer: (id: string, answer: AppRequestAnswer) => answers.push({ id, answer }),
      },
      files: {
        write: async (appId: string, images: unknown[], keepMs: number | undefined) => {
          writes.push({ appId, count: images.length, keepMs });
          return {
            id: "result-1",
            files: [
              {
                url: "https://example.com/tlc/apps/sketch/_tc/files/result-1/1.png",
                mime: "image/png",
              },
            ],
            ...(keepMs !== undefined && { expiresAt: Date.UTC(2026, 11, 27) }),
          };
        },
        read: async (_appId: string, result: string, index: number) =>
          result === "result-1" && index === 0 ? { bytes: PNG, mime: "image/png" } : undefined,
      },
    },
  } as unknown as ExtensionSdk<ImagesConfig>;
  const jobs = new ImageJobs({ sdk, provider: () => provider });
  registerAppMethod(sdk, jobs);
  const call = (request: { [K in keyof AppPageRequest]?: AppPageRequest[K] | undefined }) => {
    if (page === undefined) {
      throw new Error("no page");
    }
    return page.handle({
      app: app(true),
      method: "POST",
      query: new URLSearchParams(),
      headers: {},
      person: { userId: 5 },
      ...request,
    } as AppPageRequest);
  };
  return { call, answers, writes, checks, page: () => page };
}

describe("the images app method", () => {
  it("is a session page for POST", () => {
    expect(setup().page()).toMatchObject({ path: "generate", session: true, methods: ["POST"] });
  });

  it("refuses apps that didn't declare images, and visitors without a person", async () => {
    const { call, answers } = setup();
    expect(await call({ app: app(), body: { prompt: "a cat" } })).toMatchObject({ status: 403 });
    expect(await call({ person: undefined, body: { prompt: "a cat" } })).toMatchObject({
      status: 403,
    });
    expect(await call({ body: { prompt: "" } })).toMatchObject({ status: 400 });
    expect(await call({ body: { prompt: "a cat", keep: "soon" } })).toMatchObject({ status: 400 });
    expect(
      await call({ body: { prompt: "a cat", inputs: [{ data: "bm90IGFuIGltYWdl" }] } }),
    ).toMatchObject({
      status: 400,
    });
    expect(
      await call({ body: { prompt: "a cat", inputs: [{ result: "gone", index: 0 }] } }),
    ).toMatchObject({
      status: 404,
    });
    expect(answers).toEqual([]);
  });

  it("answers 202 at once, then the result's files on the person's channel", async () => {
    const { call, answers, writes, checks } = setup();
    const accepted = await call({
      body: { prompt: "a cat", inputs: [{ result: "result-1", index: 0 }] },
    });
    expect(accepted).toEqual({
      status: 202,
      json: { request: "req-1", pending: true },
      headers: { "x-teleclaude-request": "req-1" },
    });
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(checks[0]?.attribution).toMatchObject({ app: { person: { userId: 5 } } });
    expect(writes).toEqual([{ appId: "sketch", count: 1, keepMs: DEFAULT_KEEP_MS }]);
    expect(answers[0]).toEqual({
      id: "req-1",
      answer: {
        status: 200,
        body: {
          id: "result-1",
          images: [
            {
              url: "https://example.com/tlc/apps/sketch/_tc/files/result-1/1.png",
              mime: "image/png",
            },
          ],
          expires: "2026-12-27T00:00:00.000Z",
        },
      },
    });
  });

  it("answers a denial as 403 and a provider's refusal as 500 with its words", async () => {
    const denied = setup({
      verdict: { outcome: "denied", reason: "denied-once", text: "no", for: "Ann" },
    });
    await denied.call({ body: { prompt: "a cat" } });
    await vi.waitFor(() => expect(denied.answers).toHaveLength(1));
    expect(denied.answers[0]?.answer).toEqual({
      status: 403,
      body: { error: { code: "denied", message: "no" } },
    });
    expect(denied.writes).toEqual([]);
    const refused = setup({
      provider: {
        name: "codex",
        health: async () => ({ ok: true }),
        models: async () => [],
        generate: async () => {
          throw new ImageError("refused", "the model refused", { providerMessage: "not that" });
        },
        edit: async () => ({ images: [] }),
      },
    });
    await refused.call({ body: { prompt: "a cat", count: 2 } });
    await vi.waitFor(() => expect(refused.answers).toHaveLength(1));
    expect(refused.answers[0]?.answer).toMatchObject({
      status: 500,
      body: { error: { code: "failed" }, providerMessage: "not that" },
    });
  });

  it("answers the pictures made, with the others' failures, when part of a batch failed", async () => {
    const partial = setup({
      provider: {
        name: "codex",
        health: async () => ({ ok: true }),
        models: async () => [],
        generate: async () =>
          ({
            images: [{ bytes: PNG, mime: "image/png" }],
            failures: [{ kind: "failed", message: "one picture failed", detail: "socket hang up" }],
          }) as Awaited<ReturnType<ImageProvider["generate"]>>,
        edit: async () => ({ images: [] }),
      },
    });
    await partial.call({ body: { prompt: "two cats", count: 2 } });
    await vi.waitFor(() => expect(partial.answers).toHaveLength(1));
    expect(partial.answers[0]?.answer).toMatchObject({
      status: 200,
      body: {
        id: "result-1",
        partial: true,
        failures: [{ kind: "failed", message: "one picture failed" }],
      },
    });
    expect(JSON.stringify(partial.answers)).not.toContain("socket hang up");
    expect(partial.writes).toEqual([{ appId: "sketch", count: 1, keepMs: DEFAULT_KEEP_MS }]);
  });

  it("keeps results 7 days by default, as asked, or for ever, never past max-keep", () => {
    expect(keepOf(undefined, undefined)).toEqual({ keepMs: 7 * DAY });
    expect(keepOf("12h", undefined)).toEqual({ keepMs: 12 * 60 * 60 * 1000 });
    expect(keepOf("forever", undefined)).toEqual({ keepMs: undefined });
    expect(keepOf("forever", 30 * DAY)).toEqual({ keepMs: 30 * DAY });
    expect(keepOf("90d", 30 * DAY)).toEqual({ keepMs: 30 * DAY });
    expect(keepOf(undefined, DAY)).toEqual({ keepMs: DAY });
    expect(typeof keepOf("soon", undefined)).toBe("string");
  });
});
