import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExtensionDefinition, ExtensionSdk } from "../src/extension-sdk/index.js";
import { parseExtensionSections } from "../src/shared/config.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import { EventRouter } from "../src/switchboard/event-router.js";
import { ExtensionHost } from "../src/switchboard/extensions.js";
import { MessageStore } from "../src/switchboard/store.js";

// A document an extension waits for from the owner (a GitHub App's key): a fake Telegram.
describe("takeOwnerDocument", () => {
  let dir: string;
  let store: MessageStore;
  let deleted: { chatId: number; messageId: number }[];
  let downloads: string[];
  let sdk: ExtensionSdk | undefined;
  let deleteFails: boolean;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-doc-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    deleted = [];
    downloads = [];
    deleteFails = false;
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function host(): Promise<ExtensionHost> {
    const events = new Logger({ level: "info", sinks: [] });
    const extension: ExtensionDefinition = {
      name: "keys",
      activate: (given) => {
        sdk = given;
      },
    };
    const extensions = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections({ keys: true }, "telegram.alpha_bot.extensions"),
      load: async () => extension,
      events,
      dataDir: dir,
      router: new EventRouter({
        store: store.watch,
        events,
        toSession: () => true,
        post: async () => undefined,
      }),
      telegram: {
        send: async () => [1],
        download: async (fileId) => {
          downloads.push(fileId);
          return Buffer.from(`contents of ${fileId}`);
        },
        deleteMessage: async (chatId, messageId) => {
          if (deleteFails) {
            throw new Error("message can't be deleted");
          }
          deleted.push({ chatId, messageId });
        },
      },
    });
    await extensions.start();
    return extensions;
  }

  const message = (
    fields: Partial<{ chatType: string; from: number; name: string; caption: string }> = {},
  ) => ({
    message_id: 77,
    chat: { id: fields.from ?? 1001, type: fields.chatType ?? "private" },
    from: { id: fields.from ?? 1001 },
    ...(fields.caption !== undefined && { caption: fields.caption }),
    document: { file_id: "f-1", file_name: fields.name ?? "app.private-key.pem", file_size: 1700 },
  });

  const claim = () =>
    sdk?.telegram.takeOwnerDocument({
      timeoutMs: 60_000,
      maxBytes: 4096,
      accepts: (name) => name?.endsWith(".pem") === true,
    });

  it("takes the owner's document: deleted from Telegram first, read into memory, never routed", async () => {
    const extensions = await host();
    const waiting = claim();
    expect(await extensions.takeDocument(message({ caption: "42" }))).toBe(true);
    const taken = await waiting?.document;
    expect(taken).toEqual({
      bytes: Buffer.from("contents of f-1"),
      fileName: "app.private-key.pem",
      caption: "42",
      deleted: true,
    });
    expect(deleted).toEqual([{ chatId: 1001, messageId: 77 }]);
    // Taken once: the next one goes on as usual.
    expect(await extensions.takeDocument(message())).toBe(false);
    await extensions.stop();
  });

  it("leaves everything else alone: no claim, others, groups and other files", async () => {
    const extensions = await host();
    expect(await extensions.takeDocument(message())).toBe(false);
    const waiting = claim();
    expect(await extensions.takeDocument(message({ from: 2002 }))).toBe(false);
    expect(await extensions.takeDocument(message({ chatType: "supergroup" }))).toBe(false);
    expect(await extensions.takeDocument(message({ name: "notes.txt" }))).toBe(false);
    expect(downloads).toEqual([]);
    expect(deleted).toEqual([]);
    waiting?.cancel();
    expect(await waiting?.document).toBeUndefined();
    await extensions.stop();
  });

  it("still takes it when Telegram won't delete it, saying so", async () => {
    deleteFails = true;
    const extensions = await host();
    const waiting = claim();
    expect(await extensions.takeDocument(message())).toBe(true);
    expect((await waiting?.document)?.deleted).toBe(false);
    await extensions.stop();
  });

  it("refuses a file larger than the claim takes, without downloading it", async () => {
    const extensions = await host();
    const waiting = sdk?.telegram.takeOwnerDocument({
      timeoutMs: 60_000,
      maxBytes: 100,
      accepts: () => true,
    });
    expect(await extensions.takeDocument(message())).toBe(true);
    await expect(waiting?.document).rejects.toThrow(/larger than 100 bytes/);
    expect(downloads).toEqual([]);
    expect(deleted).toHaveLength(1);
    await extensions.stop();
  });

  it("gives up when the time runs out", async () => {
    const extensions = await host();
    const waiting = sdk?.telegram.takeOwnerDocument({
      timeoutMs: 20,
      maxBytes: 4096,
      accepts: () => true,
    });
    expect(await waiting?.document).toBeUndefined();
    expect(await extensions.takeDocument(message())).toBe(false);
    await extensions.stop();
  });
});
