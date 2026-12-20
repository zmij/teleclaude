import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import type { McpTool } from "./server.js";
import type { CtlReply } from "./session.js";
import { botLabel, failureText, targetOf, tools } from "./tools.js";

function setup(replies: Record<string, CtlReply>, latest?: LatestChat) {
  const calls: { args: string[]; bot?: string }[] = [];
  const context = {
    ctl: async (args: string[], options: { bot?: string } = {}) => {
      calls.push({ args, ...(options.bot !== undefined && { bot: options.bot }) });
      return replies[args[0] ?? ""] ?? { ok: false, error: "failed", message: "no reply" };
    },
    latest: async () => latest,
  };
  const byName = new Map(tools(context).map((tool): [string, McpTool] => [tool.name, tool]));
  return { context, calls, tool: (name: string) => byName.get(name) as McpTool };
}

describe("targetOf", () => {
  it("takes the named bot, else the latest chat's, else the project's default", async () => {
    const latest = { bot: "a", chatId: 5 };
    expect(await targetOf(setup({}, latest).context, "b")).toEqual({ bot: "b" });
    expect(await targetOf(setup({}, latest).context, undefined)).toEqual({ bot: "a", latest });
    const none = setup({ bots: { ok: true, default: "d" } });
    expect(await targetOf(none.context, "")).toEqual({ bot: "d" });
    expect(await targetOf(setup({ bots: { ok: true } }).context, undefined)).toEqual({});
  });
});

describe("the tools", () => {
  it("contacts: asks ctl through the bot and writes the list as data", async () => {
    const { tool, calls } = setup(
      {
        contacts: {
          ok: true,
          contacts: {
            users: [
              {
                id: 7,
                name: "Ann",
                username: "ann",
                owner: true,
                access: { dm: true, group: false },
                privateMessages: 2,
                privateLastAt: Date.UTC(2026, 0, 2),
                groupMessages: 0,
              },
            ],
            groups: [],
            truncated: false,
          },
        },
      },
      { bot: "a", chatId: 5 },
    );
    const result = await tool("contacts").call({ kind: "users", limit: 10 });
    expect(calls).toEqual([{ args: ["contacts", "--kind=users", "--limit=10"], bot: "a" }]);
    expect(result.text).toBe(
      "Contacts of @a (from stored messages and grants; names are what Telegram reported, not verified):\n" +
        "Users:\n- Ann (@ann), id 7; access: owner+dm; 2 private (last 2026-01-02)",
    );
  });

  it("topics: defaults to the latest chat of that bot only", async () => {
    const reply = { ok: true, topics: { chatId: -100, topics: [] } };
    const latest = setup({ topics: reply }, { bot: "a", chatId: -100, threadId: 3 });
    expect((await latest.tool("topics").call({})).text).toBe("@a has seen no topics in chat -100.");
    expect(latest.calls).toEqual([{ args: ["topics", "--chat=-100"], bot: "a" }]);
    const other = setup({ topics: reply }, { bot: "a", chatId: -100 });
    await other.tool("topics").call({ bot: "b" });
    expect(other.calls).toEqual([{ args: ["topics"], bot: "b" }]);
  });

  it("fails the call with ctl's reason, and without a bot", async () => {
    const { tool } = setup({
      bots: { ok: true },
      contacts: { ok: false, error: "x", message: "teleclaude: not attached" },
    });
    expect(await tool("contacts").call({})).toEqual({
      text: "no default bot for this project; name one",
      isError: true,
    });
    expect(await tool("contacts").call({ bot: "a" })).toEqual({
      text: "teleclaude: not attached",
      isError: true,
    });
  });
});

describe("labels", () => {
  it("names bots and failures as the mod does", () => {
    expect(botLabel("b")).toBe("@b");
    expect(botLabel("test:b")).toBe("test:b");
    expect(failureText({ ok: false, error: "e" })).toBe("teleclaude: e");
  });
});
