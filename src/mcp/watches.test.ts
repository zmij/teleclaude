import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { manageTopicsTool, topicsAction } from "./admin.js";
import type { CtlReply } from "./session.js";
import { tagWatchTool, topicWatchTool } from "./watches.js";

function context(latest: LatestChat | undefined, answer: (args: string[]) => CtlReply) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer(args);
      },
      latest: async () => latest,
    },
  };
}

const watch = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag,
  from: "all",
  ...extra,
});

describe("tag_watch", () => {
  it("changes the switchboard's own list of this session's changes", async () => {
    const tags = {
      config: [watch("bug", { route: "agent" })],
      overrides: [{ tag: "old", watch: watch("old", { route: "triage", retention: 7_200_000 }) }],
      effective: [watch("bug", { route: "agent" }), watch("old", { route: "triage" })],
    };
    const h = context({ bot: "b", chatId: -100 }, () => ({ ok: true, tags }));
    const result = await tagWatchTool(h.context).call({
      action: "add",
      tag: "#News",
      route: "delegate",
      instructions: "answer from the README",
    });
    expect(result.isError).toBeUndefined();
    expect(h.calls.at(-1)).toEqual({
      args: ["tags", "--set"],
      bot: "b",
      stdin: JSON.stringify([
        { tag: "old", watch: { route: "triage", from: "all", retention: "2h" } },
        { tag: "news", watch: { route: "delegate", instructions: "answer from the README" } },
      ]),
    });
  });

  it("lists, and refuses what it cannot do", async () => {
    const tags = { config: [], overrides: [], effective: [] };
    const h = context(undefined, () => ({ ok: true, tags }));
    const tool = tagWatchTool(h.context);
    expect((await tool.call({})).text).toBe("home watches no hashtags.");
    expect(await tool.call({ action: "remove", tag: "x" })).toEqual({
      text: "teleclaude: home does not watch #x",
      isError: true,
    });
    expect((await tool.call({ action: "add", tag: "x", session: "a", role: "r" })).isError).toBe(
      true,
    );
  });
});

describe("topic_watch", () => {
  const mine = {
    chatId: -100,
    threadId: 7,
    route: "agent",
    from: "all",
    events: ["message", "topic-closed", "topic-reopened", "topic-renamed"],
  };

  it("removes one of this session's watches, as the switchboard reports them", async () => {
    const other = { ...mine, threadId: 8, events: ["message"] };
    const topicWatches = { config: [], session: [mine, other], effective: [mine, other] };
    const h = context({ bot: "b", chatId: -100 }, () => ({ ok: true, topicWatches }));
    await topicWatchTool(h.context).call({ action: "remove", thread_id: 7 });
    expect(h.calls.at(-1)).toEqual({
      args: ["topic-watches", "--set"],
      bot: "b",
      stdin: JSON.stringify([
        { chat: -100, topic: 8, route: "agent", from: "all", events: ["message"] },
      ]),
    });
  });

  it("says when the config watches the topic", async () => {
    const topicWatches = { config: [mine], session: [], effective: [mine] };
    const h = context({ bot: "b", chatId: -100 }, () => ({ ok: true, topicWatches }));
    const result = await topicWatchTool(h.context).call({ action: "remove", thread_id: 7 });
    expect(result.text).toMatch(/watched by the config/);
  });
});

describe("manage_topics", () => {
  it("creates a topic watched for this session", async () => {
    expect(topicsAction({ action: "create", name: "Q", route: "triage", session: " a " })).toEqual({
      kind: "topic-create",
      name: "Q",
      watch: { route: "triage", session: "a" },
    });
    expect(topicsAction({ action: "close", thread_id: 3, route: "agent" })).toMatch(
      /^route applies only to create/,
    );
  });

  it("runs through the admin request", async () => {
    const h = context({ bot: "b", chatId: -100 }, () => ({
      ok: true,
      admin: { status: "done", summary: "closed" },
    }));
    const result = await manageTopicsTool(h.context).call({ action: "close", thread_id: 3 });
    expect(result.text).toBe("Done via @b: closed");
    expect(h.calls.at(-1)).toEqual({
      args: ["admin", "--chat=-100"],
      bot: "b",
      stdin: JSON.stringify({ kind: "topic-close", threadId: 3 }),
    });
  });
});
