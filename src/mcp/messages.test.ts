import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { editTool, forwardTool, ownMessageTarget, sendMediaTool } from "./messages.js";
import type { CtlReply } from "./session.js";

function context(latest: LatestChat | undefined, answer: CtlReply, meter?: string) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  const metered: (string | undefined)[] = [];
  return {
    calls,
    metered,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
      ...(meter !== undefined && { meter }),
      onMetered: (_reply: CtlReply, bot: string | undefined) => metered.push(bot),
    },
  };
}

const latest: LatestChat = { bot: "b", chatId: -100, threadId: 4 };

describe("edit", () => {
  it("changes the bot's message in the latest chat, carrying the meter", async () => {
    const h = context(latest, { ok: true, own: { summary: "edited #5" } }, '{"in":1}');
    const result = await editTool(h.context).call({ message_id: 5, text: "new", format: "html" });
    expect(result).toEqual({ text: "teleclaude: edited #5." });
    expect(h.calls).toEqual([
      {
        args: ["edit", "--chat=-100", '--meter={"in":1}'],
        bot: "b",
        stdin: JSON.stringify({ messageId: 5, text: "new", format: "html" }),
      },
    ]);
    expect(h.metered).toEqual(["b"]);
  });

  it("says when the text went out plain, and passes a refusal on", async () => {
    const plain = context(latest, {
      ok: true,
      own: { summary: "edited #5", formatFallback: "bad tag" },
    });
    expect((await editTool(plain.context).call({ message_id: 5, text: "x" })).text).toBe(
      "teleclaude: edited #5. Not formatted: bad tag.",
    );
    const refused = context(latest, {
      ok: false,
      error: "refused",
      message: "not the bot's message",
    });
    expect(await editTool(refused.context).call({ message_id: 5 })).toEqual({
      text: "teleclaude: not the bot's message",
      isError: true,
    });
  });
});

describe("forward", () => {
  it("forwards from and to the latest chat by default", async () => {
    const h = context(latest, { ok: true, sent: { messageIds: [77, 78] } });
    const result = await forwardTool(h.context).call({
      message_ids: [1, 2],
      copy: true,
      silent: true,
    });
    expect(result.text).toBe("Copied 2 messages via b (sent as #77, #78).");
    expect(h.calls[0]?.args).toEqual([
      "forward",
      "--chat=-100",
      "--ids=1,2",
      "--from-chat=-100",
      "--copy",
      "--silent",
    ]);
  });

  it("goes to a named chat and topic, through the default bot without a latest chat", async () => {
    const h = context(undefined, { ok: true, sent: { messageIds: [] } });
    await forwardTool(h.context).call({
      message_ids: [3],
      chat_id: 9,
      thread_id: 2,
      from_chat_id: 8,
    });
    expect(h.calls.at(-1)).toEqual({
      args: ["forward", "--chat=9", "--ids=3", "--from-chat=8", "--thread=2"],
      bot: "home",
    });
    expect((await forwardTool(h.context).call({ message_ids: [] })).isError).toBe(true);
  });
});

describe("send_media", () => {
  it("sends files to the latest chat, ephemerally back to an ephemeral message", async () => {
    const h = context(
      { ...latest, ephemeral: { userId: 42, id: 6 } },
      { ok: true, bot: "b", sent: { messageIds: [], ephemeralIds: [3] } },
    );
    const result = await sendMediaTool(h.context).call({ paths: ["/f/a.png"], caption: "look" });
    expect(result.text).toBe(
      "Sent the file to Telegram via b ephemerally (only its recipient sees it; ephemeral #e3); Telegram has them, so your copies can be deleted.",
    );
    expect(h.calls[0]).toEqual({
      args: ["send-media", "--chat=-100", "--thread=4", "--to-user=42", "--reply-to-ephemeral=6"],
      bot: "b",
      stdin: JSON.stringify({ files: [{ path: "/f/a.png" }], caption: "look" }),
    });
  });

  it("sends an album publicly, and answers an @all where it came from", async () => {
    const h = context(
      { ...latest, ephemeral: { userId: 42, id: 6 } },
      { ok: true, bot: "b", sent: { messageIds: [1, 2] } },
    );
    await sendMediaTool(h.context).call({ paths: ["/a.jpg", "/b.jpg"], kinds: ["photo"] });
    expect(h.calls[0]?.args).toEqual(["send-media", "--chat=-100", "--thread=4"]);
    await sendMediaTool(h.context).call({ paths: ["/a.jpg"], fan_out: "fo-0123456789ab" });
    expect(h.calls[1]?.args).toEqual(["send-media", "--to-user=42", "--reply-to-ephemeral=6"]);
    expect(JSON.parse(h.calls[1]?.stdin ?? "{}").fanOut).toBe("fo-0123456789ab");
  });

  it("refuses what it can't send", async () => {
    const h = context(latest, { ok: true });
    const tool = sendMediaTool(h.context);
    expect((await tool.call({ paths: [] })).isError).toBe(true);
    expect((await tool.call({ paths: ["/a"], fan_out: "x" })).isError).toBe(true);
    expect(
      (await tool.call({ paths: ["/a"], fan_out: "fo-0123456789ab", reply_to: 3 })).isError,
    ).toBe(true);
    expect(h.calls).toEqual([]);
  });
});

describe("ownMessageTarget", () => {
  it("names the chat given, else the latest one through its bot", () => {
    expect(ownMessageTarget(latest, undefined, 5)).toEqual({ bot: "b", args: ["--chat=5"] });
    expect(ownMessageTarget(latest, "c", undefined)).toEqual({ bot: "c", args: [] });
    expect(ownMessageTarget(undefined, undefined, undefined)).toEqual({ args: [] });
  });
});
