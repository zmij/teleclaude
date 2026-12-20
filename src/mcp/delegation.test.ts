import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { escalateTool, replyTool } from "./delegation.js";
import type { CtlReply } from "./session.js";

function context(latest: LatestChat | undefined, answer: CtlReply, meter?: string) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
      ...(meter !== undefined && { meter }),
    },
  };
}

describe("reply", () => {
  it("answers the latest message's chat and thread, ephemerally when it was, with the meter", async () => {
    const h = context(
      { bot: "b", chatId: -5, threadId: 7, ephemeral: { userId: 42, id: 9 } },
      { ok: true, sent: { messageIds: [3] } },
      '{"in":1}',
    );
    const result = await replyTool(h.context).call({ text: "hi", silent: true });
    expect(result).toEqual({ text: "Sent (message #3)." });
    expect(h.calls).toEqual([
      {
        args: [
          "send",
          "--silent",
          "--chat=-5",
          "--thread=7",
          "--to-user=42",
          "--reply-to-ephemeral=9",
          '--meter={"in":1}',
        ],
        bot: "b",
        stdin: "hi",
      },
    ]);
  });

  it("goes to a named chat with only its own thread, publicly elsewhere", async () => {
    const h = context(
      { bot: "b", chatId: -5, threadId: 7, ephemeral: { userId: 42, id: 9 } },
      { ok: true, sent: { messageIds: [4] } },
    );
    await replyTool(h.context).call({ text: "hi", chat_id: -6 });
    expect(h.calls.at(-1)?.args).toEqual(["send", "--chat=-6"]);
    await replyTool(h.context).call({ text: "hi", chat_id: -5, thread_id: 7 });
    expect(h.calls.at(-1)?.args).toEqual([
      "send",
      "--chat=-5",
      "--thread=7",
      "--to-user=42",
      "--reply-to-ephemeral=9",
    ]);
  });

  it("uses the latest chat only through its own bot", async () => {
    const h = context({ bot: "b", chatId: -5 }, { ok: true, sent: { messageIds: [1] } });
    await replyTool(h.context).call({ text: "hi", bot: "c" });
    expect(h.calls.at(-1)).toEqual({ args: ["send"], bot: "c", stdin: "hi" });
  });

  it("refuses an empty text and passes a failure on", async () => {
    const h = context(undefined, { ok: false, message: "not attached" });
    expect((await replyTool(h.context).call({ text: " " })).isError).toBe(true);
    expect(await replyTool(h.context).call({ text: "hi" })).toEqual({
      text: "teleclaude: not attached",
      isError: true,
    });
    expect(h.calls.at(-1)?.bot).toBe("home");
  });
});

describe("escalate", () => {
  it("asks the owner through the sandbox's bot", async () => {
    const h = context(undefined, { ok: true, ownerRequest: { requestId: 12 } });
    const result = await escalateTool(h.context).call({ summary: " another repo ", bot: "s" });
    expect(result.text).toContain("request 12");
    expect(h.calls).toEqual([{ args: ["owner-request"], bot: "s", stdin: "another repo" }]);
  });

  it("needs a summary, and passes the switchboard's refusal on", async () => {
    const h = context(
      { bot: "b", chatId: 1 },
      {
        ok: false,
        message: "only sandbox sessions put requests to the owner this way",
      },
    );
    expect((await escalateTool(h.context).call({})).isError).toBe(true);
    expect(await escalateTool(h.context).call({ summary: "x" })).toEqual({
      text: "teleclaude: only sandbox sessions put requests to the owner this way",
      isError: true,
    });
    expect(h.calls.at(-1)?.bot).toBe("b");
  });
});
