import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { groupAction, groupTool, membersAction, membersTool } from "./admin.js";
import type { CtlReply } from "./session.js";

function context(latest: LatestChat | undefined, answer: CtlReply) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
    },
  };
}

const now = 1_000_000_000_000;

describe("admin actions", () => {
  it("turns the tools' input into the switchboard's actions", () => {
    expect(groupAction({ action: "invite_create", name: "x", expires_in_hours: 2 }, now)).toEqual({
      kind: "invite-create",
      name: "x",
      expireDate: now / 1000 + 7200,
    });
    expect(membersAction({ action: "demote", user_id: 7, rights: { a: true } }, now)).toEqual({
      kind: "promote",
      userId: 7,
      rights: {},
    });
    expect(groupAction({ action: "nope" }, now)).toMatch(/^action must be one of pin, /);
  });
});

describe("manage_group", () => {
  it("acts in the latest chat of its bot", async () => {
    const h = context(
      { bot: "b", chatId: -100 },
      { ok: true, admin: { status: "done", summary: "pinned", result: { ok: 1 } } },
    );
    const result = await groupTool(h.context).call({ action: "pin", message_id: 5 });
    expect(result.text).toBe('Done via @b: pinned\n{\n "ok": 1\n}');
    expect(h.calls.at(-1)).toEqual({
      args: ["admin", "--chat=-100"],
      bot: "b",
      stdin: JSON.stringify({ kind: "pin", messageId: 5 }),
    });
  });

  it("says when the owner has to confirm", async () => {
    const h = context(undefined, {
      ok: true,
      admin: { status: "pending", actionId: 3, summary: "ban Bob" },
    });
    const result = await membersTool(h.context).call({ action: "ban", user_id: 9, chat_id: -5 });
    expect(result.text).toBe(
      "Waiting for the owner's confirmation in Telegram (action #3): ban Bob. Nothing has happened yet; the outcome comes to you as a message.",
    );
    expect(h.calls.at(-1)?.args).toEqual(["admin", "--chat=-5"]);
    expect(h.calls.at(-1)?.bot).toBe("home");
  });

  it("refuses an unknown action and passes a failure on", async () => {
    const h = context(undefined, { ok: false, message: "not an admin" });
    expect((await membersTool(h.context).call({ action: "kick" })).isError).toBe(true);
    const failed = await groupTool(h.context).call({ action: "admins", chat_id: -5 });
    expect(failed).toEqual({ text: "teleclaude: not an admin", isError: true });
  });
});
