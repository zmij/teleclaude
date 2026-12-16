import { describe, expect, it } from "vitest";
import { CommandTopics, type CommandTopicsDeps } from "./command-topics.js";

const OWNER = 41;
const FORUM = -1001;
const GROUP = -1002;

function topics(overrides: Partial<CommandTopicsDeps> = {}) {
  const created: { chatId: number; name: string }[] = [];
  const remembered: { chatId: number; threadId: number; name: string }[] = [];
  let ownerTopics = true;
  const t = new CommandTopics({
    ownerId: OWNER,
    dmTopics: { named: async (name) => (ownerTopics ? (name === "Errors" ? 7 : 8) : undefined) },
    describeGroup: async (chatId) => ({ isForum: chatId === FORUM, canCreate: true }),
    seen: (chatId) =>
      chatId === FORUM
        ? [
            { threadId: 1, name: "General", closed: false },
            { threadId: 20, name: "Errors", closed: false },
            { threadId: 21, name: "Old", closed: true },
          ]
        : [],
    create: async (chatId, name) => {
      created.push({ chatId, name });
      return 30;
    },
    remember: (chatId, threadId, name) => remembered.push({ chatId, threadId, name }),
    log: () => {},
    ...overrides,
  });
  return {
    t,
    created,
    remembered,
    noOwnerTopics: () => {
      ownerTopics = false;
    },
  };
}

describe("CommandTopics", () => {
  it("uses the owner's DM topic when the owner's chat has topics", async () => {
    const { t, created } = topics();
    expect(await t.choose(OWNER, "Errors", true)).toEqual({ threadId: 7 });
    expect(created).toEqual([]);
  });

  it("sends to the plain owner's chat when it has no topics", async () => {
    const x = topics();
    x.noOwnerTopics();
    expect(await x.t.choose(OWNER, "Errors", true)).toEqual({
      note: "the owner's chat has no topics: sent to the chat",
    });
  });

  it("finds a forum topic by name, or creates it once the bot may", async () => {
    const { t, created, remembered } = topics();
    expect(await t.choose(FORUM, " errors ", true)).toEqual({ threadId: 20 });
    expect(await t.choose(FORUM, "Old", true)).toEqual({ threadId: 30, created: true });
    expect(created).toEqual([{ chatId: FORUM, name: "Old" }]);
    expect(remembered).toEqual([{ chatId: FORUM, threadId: 30, name: "Old" }]);
    expect((await t.choose(FORUM, "New", false)).note).toMatch(/enough topics/);
  });

  it("falls back when the bot may not create topics, or creating fails", async () => {
    const denied = topics({ describeGroup: async () => ({ isForum: true, canCreate: false }) });
    expect((await denied.t.choose(FORUM, "New", true)).note).toMatch(/may not create/);
    const failing = topics({
      create: async () => {
        throw new Error("Bad Request: not enough rights");
      },
    });
    expect(await failing.t.choose(FORUM, "New", true)).toEqual({
      note: "creating the topic failed (Bad Request: not enough rights): sent to this thread",
    });
  });

  it("sends to the chat in groups without topics and in other private chats", async () => {
    const { t, created } = topics();
    expect((await t.choose(GROUP, "Errors", true)).note).toBe(
      "the chat has no topics: sent to the chat",
    );
    expect((await t.choose(42, "Errors", true)).note).toMatch(/only in the owner's private chat/);
    expect(created).toEqual([]);
  });
});
