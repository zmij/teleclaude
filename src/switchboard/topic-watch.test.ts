import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Logger } from "../shared/telemetry/logger.js";
import type { TopicWatch } from "../shared/topic-watch.js";
import type { IncomingMessage } from "./server.js";
import { MessageStore } from "./store.js";
import { matchTopic, TopicQueue } from "./topic-watch.js";

const watch = (extra: Partial<TopicWatch>): TopicWatch => ({
  chatId: -100,
  threadId: 7,
  route: "agent",
  from: "all",
  events: ["message", "topic-closed", "topic-reopened", "topic-renamed"],
  ...extra,
});

describe("matchTopic", () => {
  it("carries the watch's session, and the strangers' route inherits it (#225)", () => {
    expect(matchTopic(watch({ session: "coder" }), true, false).dispatch?.session).toBe("coder");
    const strangers = watch({ session: "coder", stranger: { route: "triage" } });
    expect(matchTopic(strangers, false, true).dispatch?.session).toBe("coder");
    const own = watch({ session: "coder", stranger: { route: "triage", session: "support" } });
    expect(matchTopic(own, false, true).dispatch?.session).toBe("support");
  });
});

describe("TopicQueue", () => {
  const message = (text: string): IncomingMessage =>
    ({
      chat: { id: -100, type: "supergroup", threadId: 7 },
      from: { id: 1 },
      text,
      date: 0,
    }) as unknown as IncomingMessage;

  it("doesn't touch the store once it handed all over, until more comes", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-topic-queue-"));
    const store = MessageStore.open(path.join(dir, "bot.sqlite"));
    let open = true;
    const delivered: string[] = [];
    const queue = new TopicQueue({
      store: store.watch,
      events: new Logger({ level: "debug", sinks: [] }),
      watches: () => [watch({})],
      staleAfterMs: () => 0,
      deliver: async (incoming) => {
        delivered.push((incoming as { text?: string }).text ?? "");
        return true;
      },
      notify: () => true,
      now: () => 1_000,
    });
    try {
      queue.message(message("first"), 1_000);
      await queue.flush();
      expect(delivered).toEqual(["first"]);
      // Nothing queued now: a flush with the store closed reads nothing.
      store.close();
      open = false;
      await expect(queue.flush()).resolves.toBeUndefined();
      expect(delivered).toEqual(["first"]);
    } finally {
      if (open) {
        store.close();
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps what the session didn't take, and reads the store again", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-topic-queue-"));
    const store = MessageStore.open(path.join(dir, "bot.sqlite"));
    let attached = false;
    const delivered: string[] = [];
    const queue = new TopicQueue({
      store: store.watch,
      events: new Logger({ level: "debug", sinks: [] }),
      watches: () => [watch({})],
      staleAfterMs: () => 0,
      deliver: async (incoming) => {
        if (!attached) {
          return false;
        }
        delivered.push((incoming as { text?: string }).text ?? "");
        return true;
      },
      notify: () => attached,
      now: () => 1_000,
    });
    try {
      queue.message(message("kept"), 1_000);
      await queue.flush();
      expect(delivered).toEqual([]);
      expect(queue.counts().get("-100:7")?.queued).toBe(1);
      attached = true;
      await queue.flush();
      expect(delivered).toEqual(["kept"]);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
