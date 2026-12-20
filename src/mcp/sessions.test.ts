import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import type { CtlReply } from "./session.js";
import {
  newPollTool,
  sessionNameTool,
  sessionSendTool,
  sessionsTool,
  spawnTool,
} from "./sessions.js";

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

const latest: LatestChat = { bot: "b", chatId: -100, threadId: 4 };
const poll = { id: "p1", chatId: -100, notifyVotes: false };

describe("poll", () => {
  it("asks in the latest chat, carrying the meter, with only the poll's settings", async () => {
    const h = context(latest, { ok: true, poll }, '{"in":1}');
    const result = await newPollTool(h.context).call({
      question: "Lunch?",
      options: ["yes", "no"],
      reply_to: 9,
      agentId: "x",
    });
    expect(result.text).toBe(
      "Poll sent through @b: poll_id p1, chat_id -100. It stays open until you close it with mcp__teleclaude__poll_close; the result will come to you then.",
    );
    expect(h.calls).toEqual([
      {
        args: ["poll", "--reply-to-message=9", '--meter={"in":1}'],
        bot: "b",
        stdin: JSON.stringify({
          question: "Lunch?",
          options: ["yes", "no"],
          chat_id: -100,
          thread_id: 4,
        }),
      },
    ]);
  });

  it("says when it closes, and asks another bot's chat only when named", async () => {
    const h = context(latest, {
      ok: true,
      poll: { ...poll, closesAt: Date.UTC(2026, 0, 2, 3, 4), minAnswers: 3, notifyVotes: true },
    });
    const result = await newPollTool(h.context).call({
      question: "Q",
      options: ["a"],
      bot: "other",
    });
    expect(result.text).toContain("It closes at 2026-01-02 03:04 UTC or once 3 people voted");
    expect(result.text).toContain(", and each vote as it comes.");
    expect(JSON.parse(h.calls[0]?.stdin ?? "{}").chat_id).toBeUndefined();
    expect((await newPollTool(h.context).call({ question: "Q", reply_to: "x" })).isError).toBe(
      true,
    );
  });
});

describe("session_send", () => {
  it("sends to a session through the default bot, the text on stdin", async () => {
    const h = context(undefined, {
      ok: true,
      sessionSend: { status: "delivered", to: { name: "qa", identity: "q1" } },
    });
    const result = await sessionSendTool(h.context).call({
      to: "qa",
      text: "hi",
      files: ["/a"],
      deadline: "5M",
      hold: false,
    });
    expect(result.text).toBe("Delivered to qa (q1) with 1 file(s) via home.");
    expect(h.calls.at(-1)).toEqual({
      args: ["session-send", "--target=qa", "--hold=no", '--files=["/a"]', "--deadline=5m"],
      bot: "home",
      stdin: "hi",
    });
  });

  it("multicasts, holds and collects", async () => {
    const multicast = context(latest, {
      ok: true,
      sessionSend: {
        status: "multicast",
        multicast: {
          id: "mc-0123456789ab",
          target: "role:dev",
          recipients: ["a"],
          line: "a got it.",
        },
      },
    });
    expect(
      (await sessionSendTool(multicast.context).call({ to: ["a", "b"], text: "x", bot: "b" })).text,
    ).toBe(
      "Multicast mc-0123456789ab to role:dev via b: a got it. Their answers name it and come back to you only.",
    );
    const held = context(latest, { ok: true, sessionSend: { status: "held", to: { name: "qa" } } });
    expect((await sessionSendTool(held.context).call({ to: "qa", text: "x", bot: "b" })).text).toBe(
      "qa is away: the message is held and reaches it when it attaches again.",
    );
    const collected = context(latest, {
      ok: true,
      sessionSend: { status: "collected", replyTo: "mc-0123456789ab", collected: "1 of 2." },
    });
    expect(
      (
        await sessionSendTool(collected.context).call({
          reply_to: "mc-0123456789ab",
          text: "",
          bot: "b",
        })
      ).text,
    ).toContain("Kept for the combined answer to mc-0123456789ab");
  });

  it("refuses what it can't send", async () => {
    const h = context(latest, { ok: true });
    const tool = sessionSendTool(h.context);
    for (const input of [
      { text: "x" },
      { to: "qa" },
      { to: [], text: "x" },
      { to: "qa", text: "x", deadline: "soon" },
      { to: "qa", text: "x", reply_to: "nope" },
      { to: "qa", text: "x", files: [1] },
      { to: "qa", text: "x", concerns: "x" },
    ]) {
      expect((await tool.call(input)).isError).toBe(true);
    }
    expect(h.calls).toEqual([]);
  });
});

describe("spawn", () => {
  it("asks for a session with its first message", async () => {
    const h = context(latest, {
      ok: true,
      spawn: { name: "fix-it", folder: "/w/app", lifetime: "task", runner: "main" },
    });
    const result = await spawnTool(h.context).call({
      name: " fix-it ",
      roles: ["dev", "qa"],
      folder_spec: { kind: "worktree" },
      message: "Fix the build",
    });
    expect(result.text).toBe(
      'Spawned fix-it (task) in /w/app, run by main\'s runner. It attaches to home on its own; message it with mcp__teleclaude__session_send (to: "fix-it").',
    );
    expect(h.calls.at(-1)).toEqual({
      args: ["spawn", "--spawn-name=fix-it", "--roles=dev,qa", '--folder-spec={"kind":"worktree"}'],
      bot: "home",
      stdin: "Fix the build",
    });
  });

  it("refuses bad options", async () => {
    const h = context(latest, { ok: true });
    const tool = spawnTool(h.context);
    expect((await tool.call({ name: "" })).isError).toBe(true);
    expect((await tool.call({ roles: "dev" })).isError).toBe(true);
    expect((await tool.call({ folder_spec: [] })).isError).toBe(true);
    expect((await tool.call({ message: 3 })).isError).toBe(true);
  });
});

describe("sessions", () => {
  const now = () => 10 * 60_000;
  const session = {
    name: "main",
    label: "app 1234",
    project: "app",
    host: "box",
    user: "me",
    attachedAt: 0,
    frontDesk: true,
    roles: [],
    self: true,
  };

  it("lists the sessions, the front desk first, and the sandboxes", async () => {
    const h = context(latest, {
      ok: true,
      sessions: [
        session,
        {
          ...session,
          name: "dev",
          frontDesk: false,
          self: false,
          roles: ["dev"],
          available: false,
        },
      ],
      sandboxHealth: [
        { profile: "kids", session: "sb", runner: false, attached: false, missing: "runner" },
      ],
    });
    const result = await sessionsTool(h.context, now).call({});
    expect(result.text).toBe(
      [
        "Sessions attached to home (2); new messages go to the front desk:",
        "  • main (app, me@box), attached 10m ago, roles: generic [front desk, this session]",
        "  • dev (app, me@box), attached 10m ago, roles: dev [out of usage]",
        "Sandbox sessions (1, 1 missing):",
        "  • sb: MISSING: no runner has claimed it; profile kids; for everyone it serves; last in never, out never, turn never",
      ].join("\n"),
    );
    expect(h.calls.at(-1)).toEqual({ args: ["sessions"], bot: "home" });
  });

  it("lists one role's holders", async () => {
    const h = context(latest, { ok: true, sessions: [] });
    const result = await sessionsTool(h.context, now).call({ bot: "b", role: " Dev " });
    expect(result.text).toBe("No attached session of b holds the dev role.");
    expect(h.calls.at(-1)).toEqual({ args: ["sessions", "--role=dev"], bot: "b" });
    expect((await sessionsTool(h.context).call({ role: "no such" })).isError).toBe(true);
  });

  it("hands held messages over", async () => {
    const h = context(latest, {
      ok: true,
      handoff: { count: 2, from: "old", to: "new", delivered: false },
    });
    const result = await sessionsTool(h.context).call({
      action: "handoff",
      from: "old ",
      to: "new",
    });
    expect(result.text).toBe("2 held item(s) of old are now held for new, who is away.");
    expect(h.calls.at(-1)).toEqual({
      args: ["handoff", "--from-session=old", "--target=new"],
      bot: "home",
    });
    expect((await sessionsTool(h.context).call({ action: "handoff", from: "old" })).isError).toBe(
      true,
    );
  });
});

describe("session_name", () => {
  const renaming = (replies: Record<string, CtlReply>) => {
    const calls: { args: string[]; bot?: string }[] = [];
    return {
      calls,
      context: {
        ctl: async (args: string[], options: { bot?: string } = {}) => {
          calls.push({ args, ...options });
          return args[0] === "bots"
            ? { ok: true, bots: Object.keys(replies), default: "a" }
            : (replies[options.bot ?? ""] ?? { ok: false });
        },
        latest: async () => undefined,
      },
    };
  };

  it("names the session on every bot it is attached to, passing over the others", async () => {
    const h = renaming({
      a: { ok: true, identity: { id: "i", name: "tlc" } },
      b: { ok: false, error: "not-attached", message: "not attached" },
      c: { ok: false, error: "not-running", message: "no switchboard" },
      d: { ok: false, error: "bad-request", message: "another attached session goes by tlc" },
    });
    const result = await sessionNameTool(h.context).call({ name: "tlc" });
    expect(result).toEqual({
      text: "This session goes by tlc on a now.\nd: another attached session goes by tlc",
    });
    expect(h.calls.filter((call) => call.args[0] === "rename")).toHaveLength(4);
    expect(h.calls.at(-1)?.args).toEqual(["rename", "--new-name=tlc"]);
  });

  it("names it on the bot given, and says when it is attached to none", async () => {
    const h = renaming({
      a: { ok: false, error: "not-attached", message: "this session is not attached to the bot" },
    });
    expect(await sessionNameTool(h.context).call({ name: "x", bot: "a" })).toEqual({
      text: "teleclaude: a: this session is not attached to the bot",
      isError: true,
    });
    expect(await sessionNameTool(h.context).call({ name: "x" })).toEqual({
      text: "teleclaude: this session is not attached to a bot; connect first",
      isError: true,
    });
    expect((await sessionNameTool(h.context).call({ name: " " })).isError).toBe(true);
  });
});
