import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionDefinition } from "../../src/extension-sdk/index.js";
import { parseExtensionSections } from "../../src/shared/config.js";
import type { ImageProvider, ProviderHealth } from "../../src/shared/images.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { type ImagesExtensionHandle, imagesExtension, type ProviderOptions } from "./index.js";

function fakeProvider(health: () => Promise<ProviderHealth>): ImageProvider {
  return {
    name: "codex",
    health,
    models: async () => [],
    generate: async () => {
      throw new Error("not in this step");
    },
    edit: async () => {
      throw new Error("not in this step");
    },
  };
}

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

  function host(sections: Record<string, unknown>, definition: ExtensionDefinition) {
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
      load: async (name) => (name === "images" ? definition : undefined),
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
    });
  }

  it("is off without its section: no tools", async () => {
    const made: (string | undefined)[] = [];
    const definition = imagesExtension({
      providers: {
        codex: (options) => {
          made.push(options.model);
          return fakeProvider(async () => ({ ok: true }));
        },
      },
    }) as unknown as ExtensionDefinition;
    const extensions = host({}, definition);
    await extensions.start();
    expect(extensions.describe()).toEqual([]);
    expect(extensions.tools()).toEqual([]);
    expect(made).toEqual([]);
    await extensions.stop();
  });

  it("with its section makes the configured provider and shows its health", async () => {
    const made: ProviderOptions[] = [];
    let health: ProviderHealth = {
      ok: false,
      why: "the Codex CLI isn't installed",
      fix: "install the Codex CLI, then codex login",
    };
    const handle: ImagesExtensionHandle = {};
    const definition = imagesExtension(
      {
        providers: {
          codex: (options) => {
            made.push(options);
            return fakeProvider(async () => health);
          },
        },
      },
      handle,
    ) as unknown as ExtensionDefinition;
    const extensions = host(
      { images: { provider: "codex", model: "gpt-image-2.5", "max-count": 3 } },
      definition,
    );
    await extensions.start();
    expect(made).toEqual([{ model: "gpt-image-2.5", maxCount: 3 }]);
    expect(extensions.tools().map((tool) => tool.name)).toEqual(["images_generate"]);
    await vi.waitFor(() => expect(handle.health).toBeDefined());
    expect(extensions.describe()).toEqual([
      "extension images: on, failing: provider codex, gpt-image-2.5: the Codex CLI isn't installed (fix: install the Codex CLI, then codex login)",
    ]);
    expect(extensions.health()).toEqual([
      {
        extension: "images",
        ok: false,
        message:
          "provider codex, gpt-image-2.5: the Codex CLI isn't installed (fix: install the Codex CLI, then codex login)",
      },
    ]);
    health = { ok: true };
    // Each status ask starts a fresh check (unless one is running) for the next one.
    await vi.waitFor(() => {
      extensions.describe();
      expect(handle.health).toEqual({ ok: true });
    });
    expect(extensions.describe()).toEqual([
      "extension images: on",
      "  provider codex, gpt-image-2.5: ready",
    ]);
    await extensions.stop();
  });

  it("is off, saying why, with a section it can't use", async () => {
    const definition = imagesExtension({
      providers: { codex: () => fakeProvider(async () => ({ ok: true })) },
    }) as unknown as ExtensionDefinition;
    const extensions = host({ images: { provider: "elsewhere" } }, definition);
    await extensions.start();
    expect(extensions.describe()).toEqual([
      "extension images: off (telegram.alpha_bot.extensions.images.provider must be one of codex)",
    ]);
    await extensions.stop();
  });
});
