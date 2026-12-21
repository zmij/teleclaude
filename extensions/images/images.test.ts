import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExtensionDefinition, ModelServer } from "../../src/extension-sdk/index.js";
import { parseExtensionSections } from "../../src/shared/config.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { imagesExtension, statusOf } from "./index.js";

const server = (extra: Partial<ModelServer> = {}): ModelServer => ({
  runner: "laptop",
  plan: "work",
  harness: "codex",
  provider: "codex",
  models: ["gpt-image-2"],
  ready: { ok: true },
  ...extra,
});

describe("the images extension", () => {
  let dir: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-images-ext-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  function host(sections: Record<string, unknown>, servers: () => ModelServer[] = () => []) {
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      post: async () => {},
    });
    return new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections(sections, "telegram.alpha_bot.extensions"),
      load: async (name) =>
        name === "images" ? (imagesExtension() as unknown as ExtensionDefinition) : undefined,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      modelServers: () => servers(),
    });
  }

  it("is off without its section: no tools", async () => {
    const extensions = host({});
    await extensions.start();
    expect(extensions.describe()).toEqual([]);
    expect(extensions.tools()).toEqual([]);
    await extensions.stop();
  });

  it("with its section shows the runners that make the calls, by their facts", async () => {
    let servers: ModelServer[] = [
      server({
        ready: {
          ok: false,
          why: "the Codex CLI isn't signed in",
          fix: "codex login",
        },
      }),
    ];
    const extensions = host(
      { images: { provider: "codex", model: "gpt-image-2", "max-count": 3 } },
      () => servers,
    );
    await extensions.start();
    expect(extensions.tools().map((tool) => tool.name)).toEqual(["images_generate"]);
    const problem =
      "provider codex, gpt-image-2: no runner makes images now; laptop (plan work): the Codex CLI isn't signed in (fix: codex login)";
    expect(extensions.describe()).toEqual([`extension images: on, failing: ${problem}`]);
    expect(extensions.health()).toEqual([{ extension: "images", ok: false, message: problem }]);
    servers = [server()];
    expect(extensions.describe()).toEqual([
      "extension images: on",
      "  provider codex, gpt-image-2: made by laptop (plan work)",
    ]);
    await extensions.stop();
  });

  it("is off, saying why, with a section it can't use", async () => {
    const extensions = host({ images: { provider: "elsewhere" } });
    await extensions.start();
    expect(extensions.describe()).toEqual([
      "extension images: off (telegram.alpha_bot.extensions.images.provider must be one of codex)",
    ]);
    await extensions.stop();
  });

  it("says when no linked runner's plan allows images, and skips runners of another model", () => {
    const config = { provider: "codex", model: "gpt-image-3", permissionTimeoutMs: 1 };
    expect(statusOf(config, [])).toEqual({
      ok: false,
      problem:
        "provider codex, gpt-image-3: no runner makes images now (none linked whose custody plan allows images.generate)",
    });
    expect(statusOf(config, [server()]).ok).toBe(false);
    expect(statusOf(config, [server({ models: ["gpt-image-3"] })])).toEqual({
      ok: true,
      lines: ["provider codex, gpt-image-3: made by laptop (plan work)"],
    });
  });
});
