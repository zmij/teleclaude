import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { ephemeralArgs, formatArgs, replyArgs, sendTool, sentLabel } from "./send.js";
import type { CtlReply } from "./session.js";

function send(
  latest?: LatestChat,
  answer: CtlReply = { ok: true, bot: "b", sent: { messageIds: [9] } },
) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  const tool = sendTool({
    ctl: async (args, options = {}) => {
      calls.push({ args, ...options });
      return args[0] === "bots" ? { ok: true, default: "home" } : answer;
    },
    latest: async () => latest,
  });
  return { tool, calls };
}

describe("send", () => {
  it("answers the latest chat through its bot, the text on stdin", async () => {
    const { tool, calls } = send({ bot: "b", chatId: -100, threadId: 3 });
    expect(await tool.call({ text: "hello" })).toEqual({
      text: "Sent to Telegram via b (message #9).",
    });
    expect(calls).toEqual([
      { args: ["send", "--chat=-100", "--thread=3"], bot: "b", stdin: "hello" },
    ]);
  });

  it("goes to the default bot's owner when no message came yet", async () => {
    const { tool, calls } = send();
    await tool.call({ text: "hello" });
    expect(calls.at(-1)).toEqual({ args: ["send"], bot: "home", stdin: "hello" });
  });

  it("answers an ephemeral message ephemerally, unless asked for a public answer", async () => {
    const latest = { bot: "b", chatId: -100, ephemeral: { userId: 42, id: 7 } };
    const { tool, calls } = send(latest);
    await tool.call({ text: "psst" });
    expect(calls.at(-1)?.args).toEqual([
      "send",
      "--chat=-100",
      "--to-user=42",
      "--reply-to-ephemeral=7",
    ]);
    await tool.call({ text: "all", public: true });
    expect(calls.at(-1)?.args).toEqual(["send", "--chat=-100"]);
    await tool.call({ text: "re", reply_to: 12 });
    expect(calls.at(-1)?.args).toEqual(["send", "--reply-to-message=12", "--chat=-100"]);
    // The same chat named: still the answer to it.
    await tool.call({ text: "x", chat_id: -100 });
    expect(calls.at(-1)?.args).toEqual([
      "send",
      "--chat=-100",
      "--to-user=42",
      "--reply-to-ephemeral=7",
    ]);
  });

  it("passes its options on", async () => {
    const { tool, calls } = send({ bot: "b", chatId: 1 });
    await tool.call({
      text: "*hi*",
      bot: "other",
      chat_id: 5,
      thread_id: 6,
      format: "markdown",
      link_preview: false,
      pin: true,
      silent: true,
      notify_reactions: true,
      buttons: [[{ text: "Yes" }]],
      once: true,
      who: "owner",
    });
    expect(calls.at(-1)).toEqual({
      args: [
        "send",
        "--format=markdown",
        "--link-preview=false",
        "--pin",
        "--silent",
        "--notify-reactions",
        '--buttons=[[{"text":"Yes"}]]',
        "--once",
        "--who=owner",
        "--chat=5",
        "--thread=6",
      ],
      bot: "other",
      stdin: "*hi*",
    });
  });

  it("answers an @all where it came from", async () => {
    const { tool, calls } = send({ bot: "b", chatId: 1 });
    await tool.call({ text: "", fan_out: "fo-0123456789ab" });
    expect(calls.at(-1)).toEqual({
      args: ["send", "--fan-out=fo-0123456789ab"],
      bot: "b",
      stdin: "",
    });
    expect((await tool.call({ text: "x", fan_out: "nope" })).isError).toBe(true);
    expect((await tool.call({ text: "x", fan_out: "fo-0123456789ab", reply_to: 3 })).isError).toBe(
      true,
    );
  });

  it("refuses an empty text and bad options, and reports a failed send", async () => {
    const { tool } = send(
      { bot: "b", chatId: 1 },
      { ok: false, error: "refused", message: "teleclaude: not allowed" },
    );
    expect(await tool.call({ text: " " })).toEqual({
      text: "text must not be empty",
      isError: true,
    });
    expect((await tool.call({ text: "x", reply_to: "a" })).isError).toBe(true);
    expect(await tool.call({ text: "x" })).toEqual({
      text: "teleclaude: not allowed",
      isError: true,
    });
  });

  it("tells of reactions and presses to come", async () => {
    const { tool } = send({ bot: "b", chatId: 1 });
    expect(
      (await tool.call({ text: "x", notify_reactions: true, buttons: [[{ text: "A" }]] })).text,
    ).toBe(
      "Sent to Telegram via b (message #9); you will hear about reactions to it. Presses of its buttons by people with access come to you as messages.",
    );
  });
});

describe("the pieces", () => {
  it("reads reply_to and quote", () => {
    expect(replyArgs(undefined, undefined)).toEqual({ args: [], explicit: false });
    expect(replyArgs(false, undefined)).toEqual({
      args: ["--reply-to-message=none"],
      explicit: false,
    });
    expect(replyArgs(undefined, "q")).toEqual({
      args: ["--reply-to-message=latest", "--quote=q"],
      explicit: true,
    });
    expect(replyArgs(false, "q")).toHaveProperty("refused");
  });

  it("reads format and link preview", () => {
    expect(formatArgs("plain", undefined)).toEqual([]);
    expect(formatArgs("html", { url: "https://e.test" })).toEqual([
      "--format=html",
      '--link-preview={"url":"https://e.test"}',
    ]);
  });

  it("sends to a named user ephemerally", () => {
    expect(ephemeralArgs(undefined, 5, false, false)).toEqual(["--to-user=5"]);
  });

  it("labels what was sent", () => {
    expect(sentLabel({ messageIds: [], ephemeralIds: [3] })).toBe(
      " ephemerally (only its recipient sees it; ephemeral #e3)",
    );
    expect(sentLabel({ messageIds: [1], fallback: "private chat", pinned: true })).toBe(
      " (message #1); not ephemeral: private chat; pinned",
    );
    expect(sentLabel({ messageIds: [], collected: "2 of 3." })).toContain(
      "kept for the combined reply",
    );
  });
});
