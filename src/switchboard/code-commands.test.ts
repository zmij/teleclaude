import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CodeCommandSpec,
  type CommandRequestEvent,
  codeButtonLabel,
  parseCodeButtonLabel,
} from "../shared/code-commands.js";
import { Logger } from "../shared/telemetry/logger.js";
import { CodeCommands, type CodeCommandsHost, type RunTarget } from "./code-commands.js";
import { Dialogs } from "./dialogs.js";
import { MessageStore } from "./store.js";

const OWNER = 1001;
const FRIEND = 2002;
const CHAT = 3003;

/**
 * A fake handler: a small Node script speaking the wire protocol by hand
 * (the first line is the call; then `{id, call, args}` out, `{id, ok, ...}` in).
 * `body` runs with `inv` (the invocation) and `call(name, args)` in scope.
 */
const handler = (body: string) => `
import { createInterface } from "node:readline";
const lines = createInterface({ input: process.stdin });
const waiting = new Map();
let inv; let next = 1;
const call = (name, args = {}) => new Promise((resolve) => {
  const id = next++;
  waiting.set(id, resolve);
  process.stdout.write(JSON.stringify({ id, call: name, args }) + "\\n");
});
lines.on("line", async (line) => {
  const message = JSON.parse(line);
  if (inv === undefined) {
    inv = message;
    await null;
    try { ${body} } catch (error) { console.error(String(error)); process.exitCode = 1; }
    lines.close();
    return;
  }
  waiting.get(message.id)?.(message);
});
`;

interface Sent {
  target: RunTarget;
  text: string;
  options: Record<string, unknown>;
}

describe("CodeCommands", () => {
  let dir: string;
  let store: MessageStore;
  let sent: Sent[];
  let pushed: CommandRequestEvent[];
  let answers: string[];
  let attached: boolean;
  let stickerCalls: { action: Record<string, unknown>; actor: unknown }[];
  let actions: { chatId: number; action: string | undefined; ms: number }[];
  let threaded: boolean;
  let topicAsks: { chatId: number; name: string; mayCreate: boolean }[];
  let mediaCalls: { target: RunTarget; options: Record<string, unknown> }[];
  let refuseCrossReplies: boolean;
  let commands: CodeCommands;
  let now: number;
  let stash: Map<string, { fileId: string; format: string }>;

  const host = (): CodeCommandsHost => ({
    send: async (target, text, options) => {
      if (refuseCrossReplies && options.replyTo !== undefined && target.threadId === 90) {
        throw new Error("Bad Request: message to be replied not found");
      }
      sent.push({ target, text, options: options as Record<string, unknown> });
      return { messages: [100 + sent.length] };
    },
    edit: async () => "edited",
    react: async () => {},
    media: async (target, _files, options) => {
      mediaCalls.push({ target, options: options as Record<string, unknown> });
      return { messages: [1] };
    },
    delete: async () => "deleted",
    history: async (_target, last) => ({ last }),
    notifySession: (event) => {
      pushed.push(event);
      return attached;
    },
    sendAnswer: async (_target, text) => {
      answers.push(text);
    },
    stickers: async (action, actor) => {
      stickerCalls.push({ action, actor });
      return { summary: "ok" };
    },
    topic: async (chatId, name, mayCreate) => {
      topicAsks.push({ chatId, name, mayCreate });
      if (chatId === OWNER) {
        return threaded ? { threadId: 77 } : { note: "the owner's chat has no topics" };
      }
      return mayCreate ? { threadId: 90, created: true } : { note: "enough topics" };
    },
    chatAction: (target, action, ms) => {
      actions.push({ chatId: target.chatId, action, ms });
    },
    stash: {
      add: async (command, file, as) => {
        const id = `s${stash.size + 1}`;
        const format = as === "photo" ? "photo" : "static";
        stash.set(`${command} ${id}`, { fileId: `FILE-${path.basename(file)}`, format });
        return { id, format, notes: [] };
      },
      drop: (command, id) => stash.delete(`${command} ${id}`),
      list: (command) =>
        [...stash.keys()]
          .filter((key) => key.startsWith(`${command} `))
          .map((key) => ({ id: key.slice(command.length + 1), format: "static" })),
      file: (command, id) => stash.get(`${command} ${id}`),
    },
  });

  async function spec(
    body: string,
    extra: Partial<CodeCommandSpec> & { timeoutMs?: number } = {},
  ): Promise<CodeCommandSpec> {
    const file = `h${Math.random().toString(36).slice(2)}.mjs`;
    await writeFile(path.join(dir, file), handler(body));
    return {
      handler: { type: "code", dir, run: file, args: [] },
      access: extra.access ?? "access",
      limits: {
        rate: { count: 10, windowMs: 60_000 },
        timeoutMs: extra.timeoutMs ?? 20_000,
      },
      ...(extra.capabilities !== undefined && { capabilities: extra.capabilities }),
    };
  }

  const call = (userId = FRIEND) => ({
    kind: "command" as const,
    args: "hello there",
    chat: { id: CHAT, type: "group" },
    message: 55,
    user: { id: userId, access: "group" },
  });
  const target = (userId = FRIEND) => ({
    chatId: CHAT,
    threadId: undefined,
    userId,
    replyToEphemeral: undefined,
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-code-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    sent = [];
    pushed = [];
    answers = [];
    stickerCalls = [];
    actions = [];
    threaded = true;
    topicAsks = [];
    mediaCalls = [];
    refuseCrossReplies = false;
    attached = true;
    stash = new Map();
    now = 1_000_000;
    commands = new CodeCommands({
      host: host(),
      ownerId: OWNER,
      stateRoot: path.join(dir, "state"),
      events: new Logger({ level: "error", sinks: [] }),
      now: () => now,
    });
  });

  afterEach(async () => {
    commands.stop();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  describe("a program's lines", () => {
    const MiB = 1024 * 1024;
    // A call padded with spaces to `size` bytes, written as one line.
    const padded = (size: number, text: string) => `
      const head = '{"id":99,"call":"send",';
      const tail = '"args":{"text":"${text}"}}';
      process.stdout.write(head + " ".repeat(${size} - head.length - tail.length) + tail + "\\n");
    `;

    beforeEach(() => {
      commands.stop();
      commands = new CodeCommands({
        host: host(),
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
        uploadMaxBytes: () => 3 * MiB,
      });
    });

    it("may be as long as the bot's upload limit lets them", async () => {
      const command = await spec(
        `${padded(2 * MiB, "long line")} await call("send", { text: "after" });`,
      );
      const outcome = await commands.run("long", command, call(), target());
      expect(outcome).toMatchObject({ ok: true, exitCode: 0, calls: 2 });
      expect(sent.map((one) => one.text).sort()).toEqual(["after", "long line"]);
    });

    it("stops the run at a line over it, naming the setting", async () => {
      const command = await spec(
        `${padded(4 * MiB, "too long")} await call("send", { text: "after" });`,
      );
      const outcome = await commands.run("long", command, call(), target());
      expect(outcome).toMatchObject({ ok: true, exitCode: null, calls: 0 });
      expect(outcome.ok && outcome.error).toMatch(
        /a line over 3MiB \(apps\.links\.upload-max-size\): the run was stopped/,
      );
      expect(sent).toEqual([]);
    });
  });

  it("passes the call on the first line and sends what the handler asks", async () => {
    const command = await spec(`
      const result = await call("send", { text: "args: " + inv.args + " in " + inv.stateDir.endsWith("echo"), reply: true });
      await call("send", { text: "sent " + JSON.stringify(result.result.messages) });
    `);
    const outcome = await commands.run("echo", command, call(), target());
    expect(outcome).toMatchObject({ ok: true, exitCode: 0, calls: 2 });
    expect(sent.map((one) => one.text)).toEqual(["args: hello there in true", "sent [101]"]);
    expect(sent[0]?.options).toMatchObject({ replyTo: 55 });
    expect(sent[0]?.target).toMatchObject({ chatId: CHAT, by: "command /echo" });
  });

  describe("the run's environment", () => {
    const source: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: "/home/someone",
      TMPDIR: "/tmp/someone",
      LANG: "en_GB.UTF-8",
      LC_TIME: "en_GB.UTF-8",
      TZ: "Europe/London",
      TELECLAUDE_TEST_SECRET: "token-of-the-switchboard",
      TELECLAUDE_SOCKET: "/run/teleclaude.sock",
      SOME_API_KEY: "sk-fake",
      NODE_OPTIONS: "--require /tmp/evil.cjs",
      CAT_PACK: "cats",
    };
    // Variables the OS or the shell adds to every process: PWD, SHLVL and _ (shells), and
    // __CF_USER_TEXT_ENCODING (macOS sets it in every process it starts).
    const seen = `await call("send", { text: JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([name]) => !["PWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"].includes(name)))) });`;

    beforeEach(() => {
      commands.stop();
      commands = new CodeCommands({
        host: host(),
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        sdkPath: "/opt/teleclaude/sdk.mjs",
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
        environment: source,
      });
    });

    it("is the minimal one and the SDK's, never the switchboard's other variables", async () => {
      const command = await spec(seen);
      await commands.run("env", command, call(), target());
      const env = JSON.parse(sent[0]?.text ?? "{}") as Record<string, string>;
      expect(env).toEqual({
        PATH: process.env.PATH,
        HOME: "/home/someone",
        TMPDIR: "/tmp/someone",
        LANG: "en_GB.UTF-8",
        LC_TIME: "en_GB.UTF-8",
        TZ: "Europe/London",
        TELECLAUDE_COMMAND: "env",
        TELECLAUDE_STATE_DIR: path.join(dir, "state", "env"),
        TELECLAUDE_SDK: "/opt/teleclaude/sdk.mjs",
      });
    });

    it("adds the variables the program declares, and only those", async () => {
      const command = await spec(seen);
      command.handler.env = ["CAT_PACK", "NOT_SET_ANYWHERE"];
      await commands.run("env", command, call(), target());
      const env = JSON.parse(sent[0]?.text ?? "{}") as Record<string, string>;
      expect(env.CAT_PACK).toBe("cats");
      expect("NOT_SET_ANYWHERE" in env).toBe(false);
      expect(env.TELECLAUDE_TEST_SECRET).toBeUndefined();
      expect(env.SOME_API_KEY).toBeUndefined();
      expect(env.NODE_OPTIONS).toBeUndefined();
    });
  });

  it("answers a bad call with an error, and the run goes on", async () => {
    const command = await spec(`
      const bad = await call("shell", { text: "rm -rf /" });
      const empty = await call("send", { text: "" });
      await call("send", { text: [bad.ok, bad.error.includes("call must be"), empty.ok].join(" ") });
    `);
    await commands.run("bad", command, call(), target());
    expect(sent.map((one) => one.text)).toEqual(["false true false"]);
  });

  it("ties a callback button's label to the command, leaving links alone", async () => {
    const command = await spec(`
      await call("send", { text: "pick", buttons: [[{ text: "More", label: "more" }, { text: "Docs", url: "https://example.com" }]] });
    `);
    await commands.run("cat", command, call(), target());
    const buttons = sent[0]?.options.buttons as { label?: string; url?: string }[][];
    expect(buttons[0]?.[0]?.label).toBe(codeButtonLabel("cat", "more"));
    expect(parseCodeButtonLabel(buttons[0]?.[0]?.label ?? "")).toEqual({
      command: "cat",
      label: "more",
    });
    expect(buttons[0]?.[1]).toEqual({ text: "Docs", url: "https://example.com" });
  });

  it("keeps a button's icon and style, and refuses ones Telegram wouldn't take", async () => {
    const command = await spec(`
      await call("send", { text: "pick", buttons: [[
        { text: "Hit", label: "hit", icon: "5368324170671202286", style: "success" },
        { text: "Docs", url: "https://example.com", style: "primary" },
      ]] });
      const bad = await call("send", { text: "x", buttons: [[{ text: "A", style: "pink" }]] });
      await call("send", { text: bad.error });
    `);
    await commands.run("cat", command, call(), target());
    const buttons = sent[0]?.options.buttons as Record<string, string>[][];
    expect(buttons[0]?.[0]).toMatchObject({
      text: "Hit",
      icon: "5368324170671202286",
      style: "success",
    });
    expect(buttons[0]?.[1]).toEqual({ text: "Docs", url: "https://example.com", style: "primary" });
    expect(sent[1]?.text).toMatch(/style must be danger, success, primary/);
  });

  it("refuses people the command is not for, and the owner always may", async () => {
    const command = await spec(`await call("send", { text: "hi" });`, { access: "owner" });
    expect(await commands.run("mine", command, call(FRIEND), target(FRIEND))).toEqual({
      ok: false,
      refused: "/mine is not for you.",
    });
    expect(await commands.run("mine", command, call(OWNER), target(OWNER))).toMatchObject({
      ok: true,
    });
    const listed = await spec(`await call("send", { text: "hi" });`, { access: [FRIEND] });
    expect(await commands.run("listed", listed, call(FRIEND), target(FRIEND))).toMatchObject({
      ok: true,
    });
  });

  it("runs a command open to anyone for people without access, with no push to a model", async () => {
    const STRANGER = 999;
    const stranger = {
      kind: "command" as const,
      args: "",
      chat: { id: STRANGER, type: "private" },
      user: { id: STRANGER, access: "none" },
    };
    const there = {
      chatId: STRANGER,
      threadId: undefined,
      userId: STRANGER,
      replyToEphemeral: undefined,
    };
    const body = `
      const got = await call("push", { to: "triage", task: "x" });
      await call("send", { text: got.ok ? "pushed" : got.error });
    `;
    const open = await spec(body, { access: "any" });
    expect(await commands.run("game", open, stranger, there)).toMatchObject({ ok: true });
    expect(sent[0]?.text).toMatch(
      /push is not for runs by people whose messages here don't reach a session/,
    );
    expect(pushed).toEqual([]);
    // A command not open to anyone refuses them, whatever let the call through.
    const closed = await spec(body);
    expect(await commands.run("closed", closed, stranger, there)).toEqual({
      ok: false,
      refused: "/closed is not for you.",
    });
    await expect(
      commands.inline("closed", closed, {
        user: { id: STRANGER, access: "none" },
        inline: { query: "", offset: "" },
      }),
    ).rejects.toThrow(/not for this person/);
    // Their rate is the command's, as anyone's.
    open.limits.rate = { count: 1, windowMs: 60_000 };
    expect(await commands.run("game2", open, stranger, there)).toMatchObject({ ok: true });
    expect(await commands.run("game2", open, stranger, there)).toMatchObject({ ok: false });
  });

  it("pushes only for people whose messages in the run's chat reach a session", async () => {
    const body = `
      const got = await call("push", { to: "triage", task: "x" });
      await call("send", { text: got.ok ? "pushed" : "refused" });
    `;
    const command = await spec(body, { access: "any" });
    const runAs = async (access: string, chatType: "private" | "group") => {
      const chatId = chatType === "private" ? FRIEND : CHAT;
      await commands.run(
        "ask",
        command,
        {
          kind: "command",
          args: "",
          chat: { id: chatId, type: chatType },
          user: { id: FRIEND, access },
        },
        { chatId, threadId: undefined, userId: FRIEND, replyToEphemeral: undefined },
      );
      return sent.at(-1)?.text;
    };
    // Group-only access: their private messages reach no session, so no push there.
    expect(await runAs("group", "private")).toBe("refused");
    expect(await runAs("group", "group")).toBe("pushed");
    // DM-only access: the other way round.
    expect(await runAs("dm", "private")).toBe("pushed");
    expect(await runAs("dm", "group")).toBe("refused");
    expect(await runAs("both", "private")).toBe("pushed");
    expect(await runAs("none", "private")).toBe("refused");
    expect(await runAs("owner", "private")).toBe("pushed");
    expect(pushed).toHaveLength(4);
  });

  it("forgets a person's rate entries once their window passed", async () => {
    const command = await spec(`await call("log", { text: "ran" });`, { access: "any" });
    command.limits.rate = { count: 5, windowMs: 60_000 };
    const STRANGER = 999;
    const stranger = {
      kind: "command" as const,
      args: "",
      chat: { id: STRANGER, type: "private" },
      user: { id: STRANGER, access: "none" },
    };
    const there = {
      chatId: STRANGER,
      threadId: undefined,
      userId: STRANGER,
      replyToEphemeral: undefined,
    };
    await commands.run("game", command, stranger, there);
    await commands.run("game", command, call(), target());
    expect(commands.rateEntries).toBe(2);
    // Within the window: kept.
    now += 30_000;
    commands.sweepRates();
    expect(commands.rateEntries).toBe(2);
    // The friend runs again; the stranger's window passes and the sweep drops them.
    await commands.run("game", command, call(), target());
    now += 31_000;
    commands.sweepRates();
    expect(commands.rateEntries).toBe(1);
    // A later run starts a fresh entry; the friend's, past its window, goes at the sweep.
    now += 60_000;
    await commands.run("game", command, stranger, there);
    commands.sweepRates();
    expect(commands.rateEntries).toBe(1);
  });

  it("limits how often one person runs a command", async () => {
    const command = await spec(`await call("log", { text: "ran" });`);
    command.limits.rate = { count: 2, windowMs: 60_000 };
    expect(await commands.run("r", command, call(), target())).toMatchObject({ ok: true });
    expect(await commands.run("r", command, call(), target())).toMatchObject({ ok: true });
    expect(await commands.run("r", command, call(), target())).toMatchObject({ ok: false });
    // Someone else has their own allowance; and the window passes.
    expect(await commands.run("r", command, call(OWNER), target(OWNER))).toMatchObject({
      ok: true,
    });
    now += 61_000;
    expect(await commands.run("r", command, call(), target())).toMatchObject({ ok: true });
  });

  it("stops a run that takes too long", async () => {
    const command = await spec(`await new Promise(() => setInterval(() => {}, 1000));`, {
      timeoutMs: 300,
    });
    const outcome = await commands.run("slow", command, call(), target());
    expect(outcome).toMatchObject({ ok: true, timedOut: true });
  });

  it("reports a crash with the end of standard error", async () => {
    const command = await spec(`throw new Error("boom");`);
    const outcome = await commands.run("crash", command, call(), target());
    expect(outcome).toMatchObject({ ok: true, exitCode: 1 });
    expect(outcome.ok && outcome.error).toContain("boom");
  });

  it("keeps no data for programs: storage is no call, the state folder is theirs", async () => {
    const command = await spec(`
      const { readFileSync, writeFileSync } = await import("node:fs");
      const file = inv.stateDir + "/runs";
      let runs = 0;
      try { runs = Number(readFileSync(file, "utf8")); } catch {}
      writeFileSync(file, String(runs + 1));
      const stored = await call("storage", { op: "incr", key: "runs" });
      await call("send", { text: [runs + 1, stored.ok, stored.error].join(" ") });
    `);
    await commands.run("store", command, call(FRIEND), target(FRIEND));
    await commands.run("store", command, call(OWNER), target(OWNER));
    expect(sent.map((one) => one.text)).toEqual([
      expect.stringMatching(/^1 false .*storage/),
      expect.stringMatching(/^2 false .*storage/),
    ]);
  });

  it("hands a push to the session and gives the handler the answer when it waits", async () => {
    const command = await spec(`
      const got = await call("push", { to: "triage", task: "Name this cat", data: { said: inv.args }, wait: true });
      await call("send", { text: got.ok ? got.result.text : "failed: " + got.error });
    `);
    const running = commands.run("ask", command, call(), target());
    await expect.poll(() => pushed.length, { timeout: 10_000 }).toBe(1);
    const event = pushed[0];
    expect(event).toMatchObject({
      type: "command-request",
      command: "ask",
      handler: "triage",
      task: "Name this cat",
      data: { said: "hello there" },
      wait: true,
      chat: { id: CHAT },
    });
    expect(event?.request).toMatch(/^c[A-Za-z0-9_-]{8,40}$/);
    expect(commands.answer(event?.request ?? "", { text: "Whiskers" }, "triage")).toContain(
      "handler has it",
    );
    await running;
    expect(sent.map((one) => one.text)).toEqual(["Whiskers"]);
    expect(() => commands.answer(event?.request ?? "", { text: "again" })).toThrow(/not waiting/);
  });

  it("sends the answer to a push nobody waited for into the chat", async () => {
    const command = await spec(`
      const got = await call("push", { to: "agent", task: "Say hi" });
      await call("log", { text: got.result.request });
    `);
    await commands.run("later", command, call(), target());
    const request = pushed[0]?.request ?? "";
    commands.answer(request, { text: "Hi from the agent" });
    await expect.poll(() => answers).toEqual(["Hi from the agent"]);
  });

  it("refuses a push when no session is attached", async () => {
    attached = false;
    const command = await spec(`
      const got = await call("push", { to: "agent", task: "Say hi" });
      await call("send", { text: got.error });
    `);
    await commands.run("nobody", command, call(), target());
    expect(sent[0]?.text).toContain("no Claude session");
  });

  it("refuses a call the program doesn't declare, and a chat it doesn't", async () => {
    const declared = await spec(
      `
      const results = [];
      for (const [name, args] of [["react", { message: 5, emoji: "👍" }], ["send", { text: "hi" }], ["send", { text: "you", to: "owner" }]]) {
        const got = await call(name, args);
        results.push(got.ok ? "ok" : got.error);
      }
      await call("log", { text: "logged" });
      await call("send", { text: JSON.stringify(results), to: "owner" });
    `,
      { capabilities: { calls: ["send"], chats: ["owner"] } },
    );
    await commands.run("tidy", declared, call(), target());
    const results = JSON.parse(sent.at(-1)?.text ?? "[]");
    expect(results).toEqual([
      "react is not among the calls the program declares (capabilities.calls)",
      expect.stringMatching(/send in chat -?\d+: not a chat the program declares/),
      "ok",
    ]);
  });

  it("hands tc.jobs to the host for anyone's run, naming the program", async () => {
    const asked: unknown[] = [];
    commands = new CodeCommands({
      host: {
        ...host(),
        jobs: (program, args) => {
          asked.push({ program, args });
          return { jobs: [] };
        },
      },
      ownerId: OWNER,
      stateRoot: path.join(dir, "state"),
      events: new Logger({ level: "error", sinks: [] }),
      now: () => now,
    });
    const command = await spec(`
      const listed = await call("jobs", { op: "list" });
      await call("send", { text: JSON.stringify(listed.ok ? listed.result : listed.error) });
    `);
    await commands.run("digest", command, call(), target());
    expect(JSON.parse(sent[0]?.text ?? "")).toEqual({ jobs: [] });
    expect(asked).toEqual([{ program: { kind: "command", name: "digest" }, args: { op: "list" } }]);
  });

  it("restarts and reloads for the owner's runs only, keeping the restart's notice", async () => {
    const restarts: { command: string; reason: string; notice: unknown }[] = [];
    commands = new CodeCommands({
      host: {
        ...host(),
        restart: async (command, reason, notice) => {
          restarts.push({ command, reason, notice });
        },
        reloadConfig: async () => ({ unchanged: true, applied: [], restart: [] }),
      },
      ownerId: OWNER,
      stateRoot: path.join(dir, "state"),
      events: new Logger({ level: "error", sinks: [] }),
      now: () => now,
    });
    const command = await spec(`
      const reloaded = await call("reloadConfig");
      const restarted = await call("restart", { reason: "new settings", message: 55, text: "<b>Set</b>", data: { step: 2 } });
      await call("send", { text: JSON.stringify([reloaded.ok ? reloaded.result : reloaded.error, restarted.ok ? "ok" : restarted.error]) });
    `);
    await commands.run("settings", command, call(), target());
    expect(JSON.parse(sent[0]?.text ?? "")).toEqual([
      "reloadConfig is only for runs by the bot's owner",
      "restart is only for runs by the bot's owner",
    ]);
    expect(restarts).toEqual([]);
    await commands.run("settings", command, call(OWNER), target(OWNER));
    expect(JSON.parse(sent[1]?.text ?? "")).toEqual([
      { unchanged: true, applied: [], restart: [] },
      "ok",
    ]);
    expect(restarts).toEqual([
      {
        command: "settings",
        reason: "new settings",
        // Plain text by default: escaped for the HTML edit.
        notice: { chatId: CHAT, messageId: 55, html: "&lt;b&gt;Set&lt;/b&gt;", data: { step: 2 } },
      },
    ]);
  });

  it("keeps sticker calls to the run's chat", async () => {
    const command = await spec(`
      const elsewhere = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0, chatId: 1 });
      await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0 });
      await call("stickers", { kind: "pack", op: "add", name: "cats", source: { messageId: 7 } });
      await call("send", { text: elsewhere.error });
    `);
    await commands.run("st", command, call(), target());
    expect(sent[0]?.text).toContain("stay in the chat");
    expect(stickerCalls.map((one) => one.action)).toEqual([
      { kind: "pack", op: "send", name: "cats", position: 0, chatId: CHAT },
      { kind: "pack", op: "add", name: "cats", source: { messageId: 7, chatId: CHAT } },
    ]);
    expect(stickerCalls[0]?.actor).toEqual({ userId: FRIEND, owner: false, by: "command /st" });
  });

  it("shows a chat action in the run's chat until it sends a message", async () => {
    const command = await spec(`
      const bad = await call("chatAction", { action: "dancing" });
      const long = await call("chatAction", { action: "typing", durationMs: 3_600_000 });
      await call("chatAction", { action: "choose_sticker", durationMs: 30_000 });
      await call("send", { text: [bad.error.includes("action must be"), long.error.includes("durationMs")].join(" ") });
    `);
    await commands.run("cat", command, call(), target());
    expect(sent[0]?.text).toBe("true true");
    expect(actions).toEqual([
      { chatId: CHAT, action: "choose_sticker", ms: 30_000 },
      { chatId: CHAT, action: undefined, ms: 0 },
    ]);
  });

  it("stops a chat action the run left on when it ends, and stops on request", async () => {
    const command = await spec(`
      await call("chatAction", { action: "typing" });
      await call("chatAction", { stop: true });
      await call("chatAction", { action: "choose_sticker" });
    `);
    await commands.run("cat", command, call(), target());
    expect(actions.map((one) => one.action)).toEqual([
      "typing",
      undefined,
      "choose_sticker",
      undefined,
    ]);
    expect(actions[0]?.ms).toBe(60_000);
  });

  it("writes to the owner's chat, in a named topic when it has them", async () => {
    const command = await spec(`
      const a = await call("send", { to: "owner", topic: "Errors", text: "boom" });
      await call("send", { to: "owner", text: "no topic" });
      const errors = [
        await call("send", { to: "owner", thread: 5, text: "x" }),
        await call("send", { to: "owner", text: "x", buttons: [[{ text: "Go" }]] }),
        await call("send", { to: "someone", text: "x" }),
        await call("send", { to: "owner", topic: "two\\nlines", text: "x" }),
      ].map((got) => got.error);
      await call("send", { text: JSON.stringify(a.result) + " | " + errors.join(" | ") });
    `);
    await commands.run("cat", command, call(), target());
    expect(
      sent.map((one) => [one.target.chatId, one.target.threadId, one.text.split(" | ")[0]]),
    ).toEqual([
      [OWNER, 77, "boom"],
      [OWNER, undefined, "no topic"],
      [CHAT, undefined, '{"messages":[101],"thread":77}'],
    ]);
    const report = sent[2]?.text ?? "";
    expect(report).toContain("give topic");
    expect(report).toContain("buttons is not for messages to the owner");
    expect(report).toContain('to must be "owner"');
    expect(report).toContain("one line");
    expect(sent[0]?.target.userId).toBe(FRIEND);
  });

  it("says so when the owner's chat has no topics, and limits messages to the owner", async () => {
    threaded = false;
    const command = await spec(`
      const first = await call("send", { to: "owner", topic: "Errors", text: "n0" });
      let failed = "";
      for (let i = 1; i < 21; i++) {
        const got = await call("send", { to: "owner", text: "n" + i });
        if (!got.ok) failed = got.error;
      }
      await call("send", { text: first.result.note + " | " + failed });
    `);
    await commands.run("cat", command, call(), target());
    expect(sent.filter((one) => one.target.chatId === OWNER)).toHaveLength(20);
    expect(sent[0]?.target.threadId).toBeUndefined();
    expect(sent.at(-1)?.text).toBe(
      "the owner's chat has no topics | /cat sent the owner 20 messages this hour; try again later",
    );
  });

  it("sends to a named topic of the run's own chat, creating a few at most", async () => {
    const command = await spec(`
      const results = [];
      for (let i = 0; i < 6; i++) {
        const got = await call("send", { topic: "T" + i, text: "t" + i });
        results.push(got.result.thread ?? got.result.note);
      }
      const ephemeral = await call("send", { topic: "T0", text: "x", ephemeral: true });
      await call("send", { text: results.join(",") + " | " + ephemeral.error });
    `);
    await commands.run("cat", command, call(), { ...target(), threadId: 3 });
    expect(topicAsks.map((ask) => ask.mayCreate)).toEqual([true, true, true, true, true, false]);
    expect(topicAsks.every((ask) => ask.chatId === CHAT)).toBe(true);
    expect(sent.slice(0, 6).map((one) => one.target.threadId)).toEqual([90, 90, 90, 90, 90, 3]);
    expect(sent.at(-1)?.text).toBe(
      "90,90,90,90,90,enough topics | ephemeral is not for messages to a topic",
    );
  });
  it("replies to the command's message from a named topic, across topics", async () => {
    const command = await spec(`
      const text = await call("send", { topic: "Playground", text: "meow", reply: true });
      const media = await call("media", { files: ["/tmp/cat.png"], topic: "Playground", reply: true });
      const sticker = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 2, topic: "Playground", reply: true });
      await call("send", { text: [text.result.thread, media.result.thread, sticker.result.thread].join(",") });
    `);
    await commands.run("cat", command, call(), { ...target(), threadId: 3 });
    expect(sent[0]?.target.threadId).toBe(90);
    expect(sent[0]?.options).toMatchObject({ replyTo: 55 });
    expect(mediaCalls[0]?.target.threadId).toBe(90);
    expect(mediaCalls[0]?.options).toMatchObject({ replyTo: 55 });
    expect(stickerCalls[0]?.action).toMatchObject({
      kind: "pack",
      op: "send",
      name: "cats",
      position: 2,
      chatId: CHAT,
      threadId: 90,
      replyTo: 55,
    });
    expect(stickerCalls[0]?.action).not.toHaveProperty("topic");
    expect(stickerCalls[0]?.action).not.toHaveProperty("reply");
    expect(sent.at(-1)?.text).toBe("90,90,90");
  });

  it("sends without the reply, with a note, when Telegram refuses it across topics", async () => {
    refuseCrossReplies = true;
    const command = await spec(`
      const got = await call("send", { topic: "Playground", text: "meow", reply: true });
      await call("send", { text: got.result.thread + " | " + got.result.note });
    `);
    await commands.run("cat", command, call(), { ...target(), threadId: 3 });
    expect(sent[0]?.target.threadId).toBe(90);
    expect(sent[0]?.options.replyTo).toBeUndefined();
    expect(sent.at(-1)?.text).toBe(
      "90 | sent without the reply: Telegram refused a reply across topics",
    );
  });

  it("keeps a sticker send's topic and reply to sends, and in the run's chat", async () => {
    const command = await spec(`
      const both = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0, topic: "P", threadId: 4 });
      const info = await call("stickers", { kind: "pack", op: "info", name: "cats", topic: "P" });
      const raw = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0, replyTo: 9 });
      const plain = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0 });
      await call("send", { text: [both.error, info.error, raw.error, plain.ok].join(" | ") });
    `);
    await commands.run("cat", command, call(), { ...target(), threadId: 3 });
    expect(sent.at(-1)?.text).toBe(
      "give topic (a topic's name) or threadId, not both | topic is only for sending a sticker (kind pack, op send) | give reply (true for the command's message, or a message id) | true",
    );
    expect(stickerCalls).toHaveLength(1);
    expect(stickerCalls[0]?.action).toMatchObject({ chatId: CHAT, threadId: 3 });
  });

  describe("extensions' asks (helpers.ask)", () => {
    let session: string | undefined;

    beforeEach(() => {
      session = "s-front";
      commands.stop();
      commands = new CodeCommands({
        host: { ...host(), attachedSession: () => session },
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const lastRequest = () => (pushed.at(-1) as CommandRequestEvent).request;

    it("waits past any fixed time without timeoutMs, with no deadline on the event", async () => {
      vi.useFakeTimers();
      const asked = commands.ask("knowledge", { task: "extract", side: true });
      const event = pushed.at(-1) as CommandRequestEvent;
      expect(event.side).toBe(true);
      expect(event.deadline).toBeUndefined();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(commands.answer(event.request, { data: { add: [] } }, "triage")).toContain(
        "the /knowledge handler has it",
      );
      await expect(asked).resolves.toEqual({ data: { add: [] } });
    });

    it("still gives up after timeoutMs when one is given", async () => {
      vi.useFakeTimers();
      const asked = commands.ask("github", { task: "slug", timeoutMs: 8000 });
      expect((pushed.at(-1) as CommandRequestEvent).deadline).toBe(now + 8000);
      const caught = expect(asked).rejects.toThrow(/no answer came in time/);
      await vi.advanceTimersByTimeAsync(8000);
      await caught;
    });

    it("rejects at once when the session declines it", async () => {
      const asked = commands.ask("knowledge", { task: "extract", side: true });
      expect(
        commands.answer(lastRequest(), { error: "the small model gave no answer" }, "triage"),
      ).toBe(`declined request ${lastRequest()}`);
      await expect(asked).rejects.toThrow("not answered: the small model gave no answer");
      expect(() => commands.answer(lastRequest(), { text: "late" })).toThrow(/not waiting/);
    });

    it("rejects when the session it went to detaches, not when another does", async () => {
      const asked = commands.ask("knowledge", { task: "extract", side: true });
      let settled = false;
      void asked.catch(() => {}).finally(() => (settled = true));
      commands.sessionsChanged(["s-front", "s-other"]);
      commands.sessionsChanged(["s-front"]);
      await Promise.resolve();
      expect(settled).toBe(false);
      commands.sessionsChanged(["s-other"]);
      await expect(asked).rejects.toThrow("not answered: the session that had it detached");
    });

    it("rejects at once when no session is attached", async () => {
      attached = false;
      await expect(commands.ask("knowledge", { task: "extract", side: true })).rejects.toThrow(
        /no Claude session/,
      );
    });
  });

  describe("inline runs", () => {
    const query = (userId = FRIEND, text = "") => ({
      user: { id: userId, access: "dm" },
      inline: { query: text, offset: "", chatType: "private" },
    });
    const ended = () => vi.waitFor(() => expect(commands.running).toBe(0), { timeout: 10_000 });

    it("answers with what the handler gives, and the run goes on after", async () => {
      const command = await spec(`
        const added = await call("stickers", { kind: "stash", op: "add", source: { path: "/tmp/cat.png" } });
        const photo = await call("stickers", { kind: "stash", op: "add", as: "photo", source: { path: "/tmp/cat.jpg" } });
        const answered = await call("inline", {
          results: [
            { type: "sticker", id: added.result.id, stash: added.result.id,
              buttons: [[{ text: "🐱 Another", switchInline: "cat" }]] },
            { type: "photo", id: "pic", stash: photo.result.id, caption: "**meow**", format: "markdown" },
            { type: "article", id: "joke", title: "No cats", text: "No cats for " + inv.inline.query },
          ],
        });
        await call("log", { text: "answered " + answered.result.results });
        await call("send", { to: "owner", text: inv.kind });
      `);
      const answer = await commands.inline("cat", command, query(FRIEND, "please"));
      expect(answer).toEqual({
        cacheTime: 0,
        results: [
          {
            type: "sticker",
            id: "s1",
            sticker_file_id: "FILE-cat.png",
            reply_markup: {
              inline_keyboard: [[{ text: "🐱 Another", switch_inline_query_current_chat: "cat" }]],
            },
          },
          {
            type: "photo",
            id: "pic",
            photo_file_id: "FILE-cat.jpg",
            caption: "meow",
            caption_entities: [{ type: "bold", offset: 0, length: 4 }],
          },
          {
            type: "article",
            id: "joke",
            title: "No cats",
            input_message_content: { message_text: "No cats for please" },
          },
        ],
      });
      await ended();
      expect(sent.map((one) => [one.target.chatId, one.text])).toEqual([[OWNER, "inline"]]);
    });

    it("refuses calls that write to a chat, and a second answer", async () => {
      const command = await spec(`
        const results = [];
        for (const [name, args] of [
          ["send", { text: "hi" }],
          ["media", { files: ["/tmp/x.png"] }],
          ["history", {}],
          ["push", { to: "agent", task: "x" }],
          ["stickers", { kind: "pack", op: "send", name: "p", position: 0 }],
          ["inline", { results: [{ type: "sticker", stash: "nope" }] }],
          ["inline", { results: [{ type: "photo", stash: "nope" }] }],
          ["inline", { results: [] }],
          ["inline", { results: [] }],
        ]) {
          const got = await call(name, args);
          results.push(got.ok ? "ok" : got.error);
        }
        await call("send", { to: "owner", text: JSON.stringify(results) });
      `);
      expect(await commands.inline("cat", command, query())).toEqual({ results: [], cacheTime: 0 });
      await ended();
      const results = JSON.parse(sent[0]?.text ?? "[]") as string[];
      expect(results.slice(0, 5).every((error) => /not for inline runs/.test(error))).toBe(true);
      expect(results[5]).toMatch(/no stashed sticker nope/);
      expect(results[6]).toMatch(/no stashed photo nope/);
      expect(results[7]).toBe("ok");
      expect(results[8]).toMatch(/already answered/);
    });

    it("gives up on a run that does not answer in time, or ends without answering", async () => {
      const slow = await spec(`await new Promise((r) => setTimeout(r, 1500));`);
      await expect(commands.inline("cat", slow, query(), 300)).rejects.toThrow(/no answer within/);
      const quiet = await spec(`await call("log", { text: "nothing to say" });`);
      await expect(commands.inline("cat", quiet, query())).rejects.toThrow(/without answering/);
      await ended();
    });

    it("stops a person's unanswered run when their next query comes", async () => {
      const slow = await spec(`await new Promise((r) => setTimeout(r, 5000));`);
      const first = commands.inline("cat", slow, query(FRIEND, "c"));
      await new Promise((r) => setTimeout(r, 200));
      const fast = await spec(`await call("inline", { results: [] });`);
      const second = commands.inline("cat", fast, query(FRIEND, "ca"));
      await expect(first).rejects.toThrow(/newer query/);
      await expect(second).resolves.toEqual({ results: [], cacheTime: 0 });
      await ended();
    });

    it("does not count inline runs against the command's rate; posted results count", async () => {
      const fast = await spec(`await call("inline", { results: [] });`);
      for (let i = 0; i < 12; i++) {
        await commands.inline("cat", fast, query());
      }
      await ended();
      const chosen = await spec(
        `await call("stickers", { kind: "stash", op: "drop", id: inv.inline.result });`,
      );
      stash.set("cat s9", { fileId: "FILE", format: "static" });
      const target = {
        chatId: 0,
        threadId: undefined,
        userId: FRIEND,
        replyToEphemeral: undefined,
      };
      const run = () =>
        commands.run(
          "cat",
          chosen,
          {
            kind: "inline-chosen",
            args: "",
            user: query().user,
            inline: { query: "", result: "s9" },
          },
          target,
        );
      expect(await run()).toMatchObject({ ok: true, exitCode: 0 });
      expect(stash.has("cat s9")).toBe(false);
      for (let i = 0; i < 9; i++) {
        await run();
      }
      expect(await run()).toEqual({ ok: false, refused: expect.stringMatching(/too often/) });
    });

    describe("inline cards", () => {
      let edits: { inlineMessageId: string; edit: Record<string, unknown> }[];
      let cards: CodeCommands;

      beforeEach(() => {
        edits = [];
        cards = new CodeCommands({
          host: {
            ...host(),
            inlineCards: {
              mint: (meaning) => store.inlineCards.mint(meaning),
              edit: async (inlineMessageId, edit) => {
                edits.push({ inlineMessageId, edit: edit as Record<string, unknown> });
              },
            },
          },
          ownerId: OWNER,
          stateRoot: path.join(dir, "state"),
          events: new Logger({ level: "error", sinks: [] }),
          now: () => now,
        });
      });

      afterEach(() => {
        cards.stop();
      });

      it("refuses callback buttons where no inline cards are kept, and checks a thumbnail", async () => {
        const command = await spec(`
          const results = [];
          for (const result of [
            { type: "article", title: "A", text: "a", buttons: [[{ text: "Go" }]] },
            { type: "article", title: "A", text: "a", thumbnail: "http://example.com/a.png" },
            { type: "article", title: "A", text: "a", buttons: [[{ text: "Go", app: "dice" }]] },
            { type: "article", title: "A", text: "a", buttons: [[{ text: "Go", label: "" }]] },
          ]) {
            const got = await call("inline", { results: [result] });
            results.push(got.ok ? "ok" : got.error);
          }
          await call("inline", { results: [] });
          await call("send", { to: "owner", text: JSON.stringify(results) });
        `);
        await commands.inline("cat", command, query());
        await ended();
        expect(JSON.parse(sent[0]?.text ?? "[]")).toEqual([
          "results[0].buttons[0][0]: callback buttons on inline results are not kept here",
          "results[0].thumbnail must be an https URL of up to 2048 characters",
          "results[0].buttons[0][0] must be a link (url), a switchInline button, or a callback button ({text, label, toast})",
          "results[0].buttons[0][0].label must be text of 1 to 256 characters",
        ]);
      });

      it("mints a token per callback button, for the querying person and the result", async () => {
        const command = await spec(`
          await call("inline", { results: [
            { type: "article", id: "r1", title: "A", text: "a",
              buttons: [[{ text: "Go" }, { text: "Stop", label: "stop", toast: "Stopped" }]] },
          ] });
        `);
        const answer = await cards.inline("cat", command, query(FRIEND));
        const row = (
          answer.results[0]?.reply_markup as
            | { inline_keyboard: Record<string, string>[][] }
            | undefined
        )?.inline_keyboard[0];
        expect(row?.map((button) => button.text)).toEqual(["Go", "Stop"]);
        expect(store.inlineCards.button(row?.[0]?.callback_data)).toMatchObject({
          command: "cat",
          label: "Go",
          text: "Go",
          poster: FRIEND,
          result: "r1",
        });
        expect(store.inlineCards.button(row?.[1]?.callback_data)).toMatchObject({
          label: "stop",
          toast: "Stopped",
        });
        await vi.waitFor(() => expect(cards.running).toBe(0), { timeout: 10_000 });
      });

      it("puts icons, styles and custom emoji on an article, and refuses bad ones", async () => {
        const command = await spec(`
          const bad = await call("inline", { results: [
            { type: "article", title: "A", text: "a", buttons: [[{ text: "Go", icon: "x1" }]] },
          ] });
          await call("send", { to: "owner", text: bad.error });
          await call("inline", { results: [
            { type: "article", id: "r1", title: "A", format: "html",
              text: 'Rock <tg-emoji emoji-id="5368324170671202286">🪨</tg-emoji>',
              buttons: [[
                { text: "Rock", label: "rock", icon: "5368324170671202286", style: "primary" },
                { text: "Site", url: "https://example.com", style: "danger" },
                { text: "Again", switchInline: "rps", icon: "42" },
              ]] },
          ] });
        `);
        const answer = await cards.inline("cat", command, query(FRIEND));
        expect(sent[0]?.text).toBe(
          "results[0].buttons[0][0]: icon must be a custom emoji's id, its digits as text",
        );
        const result = answer.results[0] as {
          input_message_content: { message_text: string; entities: unknown[] };
          reply_markup: { inline_keyboard: Record<string, string>[][] };
        };
        expect(result.input_message_content).toMatchObject({
          message_text: "Rock 🪨",
          entities: [
            { type: "custom_emoji", offset: 5, length: 2, custom_emoji_id: "5368324170671202286" },
          ],
        });
        const row = result.reply_markup.inline_keyboard[0];
        expect(row?.[0]).toMatchObject({
          text: "Rock",
          icon_custom_emoji_id: "5368324170671202286",
          style: "primary",
        });
        // The token stands for the press's meaning only: the look goes with the markup.
        expect(store.inlineCards.button(row?.[0]?.callback_data)).toMatchObject({ label: "rock" });
        expect(row?.[1]).toEqual({ text: "Site", url: "https://example.com", style: "danger" });
        expect(row?.[2]).toEqual({
          text: "Again",
          switch_inline_query_current_chat: "rps",
          icon_custom_emoji_id: "42",
        });
        await vi.waitFor(() => expect(cards.running).toBe(0), { timeout: 10_000 });
      });

      it("keeps icons, styles and custom emoji in a card's edits", async () => {
        const command = await spec(`
          await call("inline", { op: "editText", text: "won ![🏆](tg://emoji?id=42)",
            format: "markdown", buttons: [[{ text: "Again", label: "again", style: "success" }]] });
          await call("inline", { op: "editMarkup",
            buttons: [[{ text: "Rematch", icon: "7", style: "danger" }]] });
        `);
        const outcome = await cards.run(
          "cat",
          command,
          {
            kind: "button",
            args: "",
            user: { id: FRIEND, access: "dm" },
            button: { label: "go", text: "Go" },
            inline: { query: "", inlineMessageId: "im-9" },
          },
          {
            chatId: 0,
            threadId: undefined,
            userId: FRIEND,
            replyToEphemeral: undefined,
            card: { inlineMessageId: "im-9", poster: OWNER, result: "r1" },
          },
        );
        expect(outcome).toMatchObject({ ok: true, exitCode: 0 });
        expect(edits[0]?.edit.text).toEqual({
          text: "won 🏆",
          entities: [{ type: "custom_emoji", offset: 4, length: 2, custom_emoji_id: "42" }],
        });
        const markup = (edit: number) =>
          (edits[edit]?.edit.markup as { inline_keyboard: Record<string, string>[][] } | undefined)
            ?.inline_keyboard[0]?.[0];
        expect(markup(0)).toMatchObject({ text: "Again", style: "success" });
        expect(markup(1)).toMatchObject({
          text: "Rematch",
          icon_custom_emoji_id: "7",
          style: "danger",
        });
        expect(store.inlineCards.button(markup(1)?.callback_data)).toMatchObject({
          label: "Rematch",
          poster: OWNER,
        });
      });

      it("edits only the run's own card, with fresh pressable buttons", async () => {
        const command = await spec(`
          const results = [
            await call("inline", { op: "editText", text: "**won**", format: "markdown",
              buttons: [[{ text: "Again", label: "again" }]] }),
            await call("inline", { op: "editMarkup", buttons: null }),
            await call("inline", { op: "editText", text: "x", buttons: [[{ text: "A" }]], removeButtons: true }),
            await call("edit", { message: 5, text: "chat edit" }),
          ];
          await call("send", { to: "owner", text: JSON.stringify(results.map((got) => got.ok ? "ok" : got.error)) });
        `);
        const outcome = await cards.run(
          "cat",
          command,
          {
            kind: "button",
            args: "",
            user: { id: FRIEND, access: "dm" },
            button: { label: "go", text: "Go" },
            inline: { query: "", inlineMessageId: "im-9" },
          },
          {
            chatId: 0,
            threadId: undefined,
            userId: FRIEND,
            replyToEphemeral: undefined,
            card: { inlineMessageId: "im-9", poster: OWNER, result: "r1" },
          },
        );
        expect(outcome).toMatchObject({ ok: true, exitCode: 0 });
        expect(JSON.parse(sent[0]?.text ?? "[]")).toEqual([
          "ok",
          "ok",
          "give buttons or removeButtons, not both",
          "edit is not for presses on an inline card: it names no chat",
        ]);
        expect(edits[0]?.inlineMessageId).toBe("im-9");
        expect(edits[0]?.edit.text).toEqual({
          text: "won",
          entities: [{ type: "bold", offset: 0, length: 3 }],
        });
        const again = (
          edits[0]?.edit.markup as { inline_keyboard: Record<string, string>[][] } | undefined
        )?.inline_keyboard[0]?.[0];
        // The new button is the card poster's, as the first ones were.
        expect(store.inlineCards.button(again?.callback_data)).toMatchObject({
          command: "cat",
          label: "again",
          poster: OWNER,
          result: "r1",
        });
        expect(edits[1]).toEqual({
          inlineMessageId: "im-9",
          edit: { markup: { inline_keyboard: [] } },
        });
      });

      it("refuses the edits outside a card's runs", async () => {
        const command = await spec(`
          const got = await call("inline", { op: "editMarkup", buttons: null });
          await call("send", { to: "owner", text: got.ok ? "ok" : got.error });
          if (inv.kind === "inline") await call("inline", { results: [] });
        `);
        await cards.inline("cat", command, query());
        await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 });
        await cards.run("cat", command, call(), target());
        await vi.waitFor(() => expect(sent).toHaveLength(2), { timeout: 10_000 });
        for (const one of sent) {
          expect(one.text).toMatch(/^inline\.editMarkup is for runs of an inline card/);
        }
        expect(edits).toEqual([]);
      });
    });

    it("refuses people the command is not for", async () => {
      const fast = await spec(`await call("inline", { results: [] });`);
      await expect(
        commands.inline("cat", { ...fast, access: "owner" }, query(FRIEND)),
      ).rejects.toThrow(/not for this person/);
    });
  });

  describe("pick runs (a pick role's chooser)", () => {
    const pickCall = {
      user: { id: FRIEND, access: "group" },
      pick: {
        role: "coder",
        holders: [
          { name: "alpha", roles: ["coder"] },
          { name: "beta", roles: ["coder", "reviewer"] },
        ],
        work: {
          kind: "message" as const,
          text: "review my pull request",
          from: { id: FRIEND },
          chat: { id: CHAT, type: "group" },
        },
      },
    };

    it("resolves with the holder the handler names, and keeps its folder under the role", async () => {
      const chooser = await spec(`
        const { existsSync, writeFileSync } = await import("node:fs");
        const reviewer = inv.pick.holders.find((h) => h.roles.includes("reviewer"));
        const first = !existsSync(inv.stateDir + "/picked");
        writeFileSync(inv.stateDir + "/picked", "1");
        const holder = first ? reviewer.name : "alpha";
        await call("pick", { holder: inv.kind === "pick" && inv.command === "pick-coder" ? holder : "wrong" });
      `);
      expect(await commands.pick(chooser, pickCall)).toBe("beta");
      // Its folder lasts between runs: the second one turns to alpha.
      expect(await commands.pick(chooser, pickCall)).toBe("alpha");
    });

    it("writes to no chat but the owner's, and rejects when no holder is named", async () => {
      const chooser = await spec(`
        const chat = await call("send", { text: "hi" });
        const owner = await call("send", { text: "picked nobody", to: "owner" });
        const twice = await call("react", { message: 1 });
        await call("log", { text: chat.error + " | " + twice.error + " | " + owner.ok });
      `);
      await expect(commands.pick(chooser, pickCall)).rejects.toThrow(
        /ended without naming a holder/,
      );
      expect(sent.map((one) => [one.target.chatId, one.text])).toEqual([[OWNER, "picked nobody"]]);
    });

    it("rejects when the handler takes too long, and refuses pick in a command's run", async () => {
      const slow = await spec("await new Promise((r) => setTimeout(r, 5000));", {
        timeoutMs: 300,
      });
      await expect(commands.pick(slow, pickCall)).rejects.toThrow(/stopped after/);
      const command = await spec(`
        const result = await call("pick", { holder: "alpha" });
        await call("send", { text: result.error });
      `);
      await commands.run("echo", command, call(), target());
      expect(sent.map((one) => one.text)).toEqual(["pick is for pick runs (kind pick)"]);
    });
  });

  describe("job runs (a scheduled job)", () => {
    const due = Date.parse("2026-12-17T17:07:00Z");
    const jobCall = {
      user: { id: OWNER, access: "owner" },
      chat: { id: CHAT, type: "supergroup" },
      thread: 9,
    };

    it("posts in the job's chat and topic, with its own folder, and knows its minute", async () => {
      const job = await spec(`
        const { basename } = await import("node:path");
        await call("send", { text: [inv.kind, inv.command, inv.job.name, inv.job.scheduled, basename(inv.stateDir)].join(" ") });
        const sticker = await call("stickers", { kind: "pack", op: "send", name: "cats", position: 0, reply: 55 });
        await call("send", { text: sticker.ok ? "sent" : sticker.error, to: "owner" });
      `);
      expect(await commands.job("cats", job, due, jobCall)).toMatchObject({ ok: true, calls: 3 });
      expect(sent.map((one) => [one.target.chatId, one.target.threadId, one.text])).toEqual([
        [CHAT, 9, "job job-cats cats 2026-12-17T17:07:00.000Z job-cats"],
        [OWNER, undefined, "sent"],
      ]);
      expect(sent[0]?.target.by).toBe("job cats");
      expect(stickerCalls).toEqual([
        {
          action: {
            kind: "pack",
            op: "send",
            name: "cats",
            position: 0,
            chatId: CHAT,
            threadId: 9,
            replyTo: 55,
          },
          actor: { userId: OWNER, owner: true, by: "job cats" },
        },
      ]);
    });

    it("refuses what needs a person, and what acts for the owner", async () => {
      const job = await spec(`
        const tries = [
          await call("send", { text: "x", buttons: [[{ text: "Go" }]] }),
          await call("send", { text: "x", forceReply: true }),
          await call("push", { to: "triage", task: "x" }),
          await call("dialog", { op: "start" }),
          await call("restart", {}),
          await call("reloadConfig", {}),
        ];
        await call("send", { text: tries.map((one) => one.ok || !one.error.includes("not for jobs")).join(" ") });
      `);
      await commands.job("cats", job, due, jobCall);
      expect(sent.map((one) => one.text)).toEqual(["false false false false false false"]);
    });

    it("has no rate of its own: the schedule is the rate", async () => {
      const job = await spec("");
      job.limits.rate = { count: 1, windowMs: 60_000 };
      expect((await commands.job("cats", job, due, jobCall)).ok).toBe(true);
      expect((await commands.job("cats", job, due, jobCall)).ok).toBe(true);
    });
  });

  describe("timers (tc.timers) and timer runs", () => {
    let timerCalls: { setter: unknown; args: Record<string, unknown> }[];
    let edits: { inlineMessageId: string; edit: Record<string, unknown> }[];

    beforeEach(() => {
      timerCalls = [];
      edits = [];
      commands.stop();
      commands = new CodeCommands({
        host: {
          ...host(),
          inlineCards: {
            mint: (meaning) => store.inlineCards.mint(meaning),
            edit: async (inlineMessageId, edit) => {
              edits.push({ inlineMessageId, edit: edit as Record<string, unknown> });
            },
          },
          timer: (setter, args) => {
            timerCalls.push({ setter, args });
            if (args.op === "cancel") {
              throw new Error("no such timer");
            }
            return { summary: "Timer set." };
          },
        },
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
      });
    });

    it("hands a command's and a job's timer calls to the switchboard, as their program", async () => {
      const program = await spec(`
        const set = await call("timer", { op: "set", timer: { in: "1h", data: { n: 1 } } });
        const gone = await call("timer", { op: "cancel", name: "x" });
        await call("send", { text: set.result.summary + " | " + gone.error });
      `);
      await commands.run("remind", program, call(), target());
      await commands.job("digest", program, Date.parse("2026-12-17T17:07:00Z"), {
        user: { id: OWNER, access: "owner" },
        chat: { id: CHAT, type: "supergroup" },
        thread: 9,
      });
      expect(sent.map((one) => one.text)).toEqual([
        "Timer set. | no such timer",
        "Timer set. | no such timer",
      ]);
      expect(timerCalls.map((one) => one.setter)).toEqual([
        { kind: "code", program: "command", name: "remind", chatId: CHAT },
        { kind: "code", program: "command", name: "remind", chatId: CHAT },
        { kind: "code", program: "job", name: "digest", chatId: CHAT, threadId: 9 },
        { kind: "code", program: "job", name: "digest", chatId: CHAT, threadId: 9 },
      ]);
      expect(timerCalls[0]?.args).toEqual({ op: "set", timer: { in: "1h", data: { n: 1 } } });
    });

    it("runs the program again as kind timer, as the owner, with a job run's limits", async () => {
      const program = await spec(`
        const buttons = await call("send", { text: "x", buttons: [[{ text: "Go" }]] });
        await call("send", { text: [inv.kind, inv.user.id, inv.timer.name, inv.timer.data.n, buttons.error].join(" ") });
      `);
      const outcome = await commands.timer(
        { kind: "code", program: "command", name: "remind", chatId: CHAT, threadId: 4 },
        program,
        {
          id: "tm-1",
          name: "later",
          data: { n: 7 },
          scheduled: "2026-12-17T18:00:00.000Z",
          fired: "2026-12-17T18:00:00.000Z",
        },
        "supergroup",
      );
      expect(outcome).toMatchObject({ ok: true });
      expect(sent.map((one) => [one.target.chatId, one.target.threadId, one.text])).toEqual([
        [
          CHAT,
          4,
          `timer ${OWNER} later 7 buttons is not for timer runs: no person started the run`,
        ],
      ]);
      expect(sent[0]?.target.by).toBe("timer later");
    });

    it("lets a timer run edit buttons under a message, as its command's, but send none", async () => {
      const chatEdits: Record<string, unknown>[] = [];
      commands.stop();
      commands = new CodeCommands({
        host: {
          ...host(),
          edit: async (_target, _messageId, options) => {
            chatEdits.push(options);
            return "edited";
          },
        },
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
      });
      const program = await spec(`
        const card = await call("edit", { message: 5, text: "3", buttons: [[{ text: "Hit", label: "hit" }]] });
        const plain = await call("edit", { message: 5, text: "2" });
        const bare = await call("edit", { message: 5, removeButtons: true });
        const fresh = await call("send", { text: "x", buttons: [[{ text: "Go" }]] });
        const prompt = await call("send", { text: "x", forceReply: true });
        await call("send", { text: [card.ok, plain.ok, bare.ok, fresh.error, prompt.error].join(" | ") });
      `);
      const outcome = await commands.timer(
        { kind: "code", program: "command", name: "duel", chatId: CHAT },
        program,
        {
          id: "tm-2",
          name: "tick",
          scheduled: "2026-12-17T18:00:00.000Z",
          fired: "2026-12-17T18:00:00.000Z",
        },
        "supergroup",
      );
      expect(outcome).toMatchObject({ ok: true });
      expect(sent.map((one) => one.text)).toEqual([
        "true | true | true | buttons is not for timer runs: no person started the run | forceReply is not for timer runs: no person started the run",
      ]);
      expect(chatEdits).toEqual([
        {
          text: "3",
          buttons: [[{ text: "Hit", label: codeButtonLabel("duel", "hit") }]],
          inheritFrom: "duel",
        },
        { text: "2" },
        { removeButtons: true },
      ]);
    });

    describe("on an inline card", () => {
      const CARD = { inlineMessageId: "im-7", poster: FRIEND, result: "game" };
      const cardSetter = {
        kind: "code" as const,
        program: "command" as const,
        name: "duel",
        chatId: 0,
        card: CARD,
      };
      const press = (kind: "button" | "inline-chosen" = "button") =>
        ({
          kind,
          args: "",
          user: { id: FRIEND, access: "dm" },
          ...(kind === "button" && { button: { label: "go", text: "Go" } }),
          inline: { query: "", inlineMessageId: CARD.inlineMessageId, result: CARD.result },
        }) as const;
      const cardTarget = {
        chatId: 0,
        threadId: undefined,
        userId: FRIEND,
        replyToEphemeral: undefined,
        card: CARD,
      };

      it("sets timers for the card from a press and an inline-chosen run", async () => {
        const program = await spec(`
          const set = await call("timer", { op: "set", timer: { name: "tick:im-7", in: "5s" } });
          await call("send", { to: "owner", text: set.ok ? "set" : set.error });
        `);
        expect(await commands.run("duel", program, press(), cardTarget)).toMatchObject({
          ok: true,
        });
        expect(
          await commands.run("duel", program, press("inline-chosen"), cardTarget),
        ).toMatchObject({ ok: true });
        expect(sent.map((one) => one.text)).toEqual(["set", "set"]);
        expect(timerCalls.map((one) => one.setter)).toEqual([cardSetter, cardSetter]);
      });

      it("refuses timers in inline queries and in inline-chosen runs without a card", async () => {
        const program = await spec(`
          const set = await call("timer", { op: "set", timer: { in: "5s" } });
          await call("send", { to: "owner", text: set.ok ? "set" : set.error });
          if (inv.kind === "inline") await call("inline", { results: [] });
        `);
        await commands.inline("duel", program, {
          user: { id: FRIEND, access: "dm" },
          inline: { query: "", offset: "" },
        });
        await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 });
        await commands.run(
          "duel",
          program,
          { ...press("inline-chosen"), inline: { query: "", result: "game" } },
          { chatId: 0, threadId: undefined, userId: FRIEND, replyToEphemeral: undefined },
        );
        expect(sent).toHaveLength(2);
        for (const one of sent) {
          expect(one.text).toMatch(/^timer is not for inline runs but those of a posted card/);
        }
        expect(timerCalls).toEqual([]);
      });

      it("runs the timer for its card: edits that card only, no chat calls", async () => {
        const program = await spec(`
          const got = [
            inv.kind, inv.chat === undefined, inv.inline.inlineMessageId, inv.inline.result,
            inv.timer.data.left,
          ];
          for (const [name, args] of [
            ["inline", { op: "editText", text: "⏳ 0:25", buttons: [[{ text: "Stop", label: "stop" }]] }],
            ["inline", { op: "editMarkup", buttons: null, message: 99 }],
            ["send", { text: "to the chat" }],
            ["edit", { message: 5, text: "x" }],
            ["react", { message: 5, emoji: "👍" }],
            ["inline", { results: [] }],
            ["timer", { op: "set", timer: { name: "tick:im-7", in: "5s" } }],
          ]) {
            const answer = await call(name, args);
            got.push(answer.ok ? "ok" : answer.error);
          }
          await call("send", { to: "owner", text: JSON.stringify(got) });
        `);
        const outcome = await commands.timer(
          cardSetter,
          program,
          {
            id: "tm-1",
            name: "tick:im-7",
            data: { left: 25 },
            scheduled: "2026-12-17T18:00:00.000Z",
            fired: "2026-12-17T18:00:00.000Z",
          },
          "",
        );
        expect(outcome).toMatchObject({ ok: true });
        expect(JSON.parse(sent[0]?.text ?? "[]")).toEqual([
          "timer",
          true,
          "im-7",
          "game",
          25,
          "ok",
          "ok",
          "send (but to the owner) is not for an inline card's timer runs: it names no chat",
          "edit is not for an inline card's timer runs: it names no chat",
          "react is not for an inline card's timer runs: it names no chat",
          "inline is for inline runs (kind inline)",
          "ok",
        ]);
        // Only the timer's own card: a message id given is not looked at.
        expect(edits.map((one) => one.inlineMessageId)).toEqual(["im-7", "im-7"]);
        const stop = (
          edits[0]?.edit.markup as { inline_keyboard: Record<string, string>[][] } | undefined
        )?.inline_keyboard[0]?.[0];
        // New buttons are the card poster's, as the first ones were.
        expect(store.inlineCards.button(stop?.callback_data)).toMatchObject({
          command: "duel",
          label: "stop",
          poster: FRIEND,
          result: "game",
        });
        // Re-armed from its own run, for the same card.
        expect(timerCalls.map((one) => one.setter)).toEqual([cardSetter]);
        expect(sent[0]?.target.by).toBe("timer tick:im-7");
      });
    });
  });

  describe("dialogs and prompts", () => {
    let dialogs: Dialogs;
    let endings: string[];

    beforeEach(() => {
      endings = [];
      dialogs = new Dialogs({
        store: store.dialogs,
        onEnd: (dialog, reason) => endings.push(`${dialog.command} ${reason}`),
        now: () => now,
      });
      commands.stop();
      commands = new CodeCommands({
        host: host(),
        ownerId: OWNER,
        stateRoot: path.join(dir, "state"),
        events: new Logger({ level: "error", sinks: [] }),
        now: () => now,
        dialogs,
      });
    });

    afterEach(() => dialogs.stop());

    const key = { chatId: CHAT, threadId: undefined, userId: FRIEND };

    it("opens, sets and ends a dialog, keeping the prompt sent before it", async () => {
      const command = await spec(`
        await call("send", { text: "Name?", forceReply: { placeholder: "a name" } });
        const started = await call("dialog", { op: "start", state: { step: 1 }, timeout: 60 });
        await call("dialog", { op: "set", state: { step: 2 } });
        await call("send", { text: started.result.expires });
      `);
      await commands.run("ask", command, call(), target());
      expect(dialogs.newestOf("ask", key)).toMatchObject({
        state: { step: 2 },
        prompt: 101,
        chatType: "group",
        timeoutMs: 60_000,
      });
      expect(sent[1]?.text).toBe(new Date(now + 60_000).toISOString());

      const ender = await spec(`
        const first = await call("dialog", { op: "end" });
        const again = await call("dialog", { op: "end" });
        const set = await call("dialog", { op: "set", state: 1 });
        await call("send", { text: [first.result.ended, again.result.ended, set.error].join(" | ") });
      `);
      await commands.run("ask", ender, call(), target());
      expect(sent.at(-1)?.text).toBe("true | false | no dialogue of /ask is open here");
      expect(endings).toEqual([]);
    });

    it("refuses a bad state or timeout, and a start in an end run", async () => {
      const command = await spec(`
        const big = await call("dialog", { op: "start", state: "x".repeat(20000) });
        const short = await call("dialog", { op: "start", timeout: 1 });
        const op = await call("dialog", { op: "open" });
        await call("send", { text: [big.error, short.error, op.error].join(" | ") });
      `);
      await commands.run("ask", command, call(), target());
      expect(sent.at(-1)?.text).toBe(
        "state must be JSON of at most 16384 bytes | timeout must be whole seconds from 10 to 86400 | op must be start, set or end",
      );
      const end = await spec(`
        const again = await call("dialog", { op: "start" });
        await call("send", { text: inv.kind + " " + inv.dialog.reason + ": " + again.error });
      `);
      await commands.run(
        "ask",
        end,
        {
          ...call(),
          kind: "dialog-end",
          dialog: { id: 1, started: "", expires: "", reason: "timeout" },
        },
        { ...target(), dialog: 1 },
        { system: true },
      );
      expect(sent.at(-1)?.text).toBe(
        "dialog-end timeout: a dialogue's end run cannot start another one there",
      );
      expect(dialogs.at(key)).toEqual([]);
    });

    it("acts on the run's own dialog, and opens several for a concurrent command", async () => {
      const opener = await spec(`
        const opened = await call("dialog", { op: "start", state: inv.args });
        await call("send", { text: "Q " + inv.args, forceReply: true });
        await call("send", { text: "opened " + opened.result.id });
      `);
      const concurrent = { ...(await spec("")), dialog: "concurrent" as const };
      const opening = { ...concurrent, handler: opener.handler };
      await commands.run("ask", opening, { ...call(), args: "a" }, target());
      await commands.run("ask", opening, { ...call(), args: "b" }, target());
      const [a, b] = dialogs.at(key);
      expect([a?.state, a?.prompt, b?.state, b?.prompt]).toEqual(["a", 101, "b", 103]);
      // A dialog-message run of the first: set and end act on it, not on the newest.
      const answer = await spec(`
        await call("dialog", { op: "set", state: "a2" });
        const ended = await call("dialog", { op: "end" });
        await call("send", { text: "ended " + ended.result.ended });
      `);
      await commands.run(
        "ask",
        { ...concurrent, handler: answer.handler },
        { ...call(), kind: "dialog-message", text: "x" },
        { ...target(), dialog: a?.id ?? 0 },
      );
      expect(dialogs.at(key).map((one) => one.state)).toEqual(["b"]);
      expect(endings).toEqual([]);
      // Without concurrent, a second start restarts the command's own silently.
      await commands.run("ask", opener, { ...call(), args: "c" }, target());
      expect(dialogs.at(key).map((one) => one.state)).toEqual(["c"]);
      expect(endings).toEqual([]);
    });

    it("an end run goes even past the command's access and rate", async () => {
      const end = await spec(`await call("send", { text: "tidied" });`, { access: "owner" });
      const refused = await commands.run("ask", end, call(), target());
      expect(refused).toEqual({ ok: false, refused: "/ask is not for you." });
      await commands.run("ask", end, { ...call(), kind: "dialog-end" }, target(), {
        system: true,
      });
      expect(sent.map((one) => one.text)).toEqual(["tidied"]);
    });

    it("sends a prompt: private plain, in groups selective and replying to the person", async () => {
      const prompt = await spec(`await call("send", { text: "Name?", forceReply: true });`);
      await commands.run(
        "ask",
        prompt,
        { ...call(OWNER), chat: { id: OWNER, type: "private" } },
        { ...target(OWNER), chatId: OWNER },
      );
      expect(sent[0]?.options).toEqual({ forceReply: {} });
      await commands.run("ask", prompt, call(), target());
      expect(sent[1]?.options).toEqual({ replyTo: 55, forceReply: { selective: true } });
      // A press has no message of the person's to reply to: it mentions them instead.
      await commands.run(
        "ask",
        prompt,
        {
          ...call(),
          kind: "button",
          button: { label: "go", text: "Go" },
          user: { id: FRIEND, name: "Ann", access: "group" },
        },
        target(),
      );
      expect(sent[2]?.options).toEqual({
        forceReply: { selective: true },
        mention: { userId: FRIEND, name: "Ann" },
      });
    });

    it("refuses forceReply with buttons, ephemeral, to the owner, or in an inline run", async () => {
      const command = await spec(`
        const buttons = await call("send", { text: "a", forceReply: true, buttons: [[{ text: "Skip" }]] });
        const ephemeral = await call("send", { text: "b", forceReply: true, ephemeral: true });
        const owner = await call("send", { text: "c", forceReply: true, to: "owner" });
        const long = await call("send", { text: "d", forceReply: { placeholder: "x".repeat(65) } });
        await call("log", { text: "x" });
        await call("send", { text: [buttons.error, ephemeral.error, owner.error, long.error].join(" | ") });
      `);
      await commands.run("ask", command, call(), target());
      expect(sent.map((one) => one.text)).toEqual([
        "forceReply does not go with buttons: Telegram takes one or the other under a message | " +
          "forceReply does not go with ephemeral | forceReply is not for messages to the owner | " +
          "forceReply.placeholder must be a non-empty text of up to 64 characters",
      ]);
      const inline = await spec(`
        const started = await call("dialog", { op: "start" });
        await call("inline", { results: [{ type: "article", title: "t", text: started.error }] });
      `);
      const answer = await commands.inline("ask", inline, {
        user: { id: FRIEND, access: "group" },
        inline: { query: "" },
      });
      expect(JSON.stringify(answer.results)).toContain("dialog is not for inline runs");
    });
  });
});
