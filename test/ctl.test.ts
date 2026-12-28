import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { identityDir, identityPath, writeIdentity } from "../src/shared/identity.js";
import { latestChatPath, readLatestChat } from "../src/shared/latest-chat.js";
import { botPaths } from "../src/shared/paths.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * The bundled ctl as the mod runs it: options as --key=value, so negative
 * group chat ids and names starting with "-" are not taken for options.
 */
describe("ctl command line", () => {
  let dir: string;
  let ctl: string;
  let env: NodeJS.ProcessEnv;

  const run = (args: string[], input = "", extraEnv: NodeJS.ProcessEnv = {}) => {
    const result = spawnSync(process.execPath, [ctl, ...args], {
      env: { ...env, ...extraEnv },
      input,
      encoding: "utf8",
    });
    return { code: result.status, out: JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}") };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ctl-"));
    ctl = path.join(dir, "ctl.mjs");
    await build({
      entryPoints: [path.join(import.meta.dirname, "../src/ctl/main.ts")],
      outfile: ctl,
      bundle: true,
      platform: "node",
      format: "esm",
      logLevel: "silent",
      banner: {
        js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
      },
    });
    const config = path.join(dir, "config.yaml");
    await writeFile(
      config,
      `telegram:\n  "-dash_bot":\n    api-key: "111:${"A".repeat(35)}"\n    owner-id: 1\n` +
        `telegram-test:\n  probe:\n    api-key: "222:${"B".repeat(35)}"\n` +
        `default-bot: "-dash_bot"\n`,
    );
    await chmod(config, 0o600);
    env = { ...process.env, TELECLAUDE_CONFIG: config, XDG_RUNTIME_DIR: dir };
    delete env.TELECLAUDE_BOT;
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps a session's latest chat for its MCP server", async () => {
    expect(run(["latest-chat"], "{}").out).toMatchObject({ ok: false });
    expect(run(["latest-chat", "--session=s9"], '{"bot":"b"}').out).toMatchObject({ ok: false });
    expect(
      run(["latest-chat", "--session=s9"], '{"bot":"-dash_bot","chatId":-100,"threadId":4}').out,
    ).toEqual({ ok: true });
    expect(await readLatestChat(latestChatPath("s9", path.join(dir, "teleclaude")))).toEqual({
      bot: "-dash_bot",
      chatId: -100,
      threadId: 4,
    });
  });

  it("lists bots without a session", () => {
    expect(run(["bots"]).out).toEqual({
      ok: true,
      bots: ["-dash_bot", "test:probe"],
      default: "-dash_bot",
      test: ["test:probe"],
      setup: ["test:probe"],
    });
  });

  it("lists the bots a session may resume, read from their stores without a switchboard", async () => {
    const data = path.join(dir, "data");
    expect(run(["resumable"]).out).toMatchObject({ ok: false });
    expect(run(["resumable", "--session=s1"], "", { XDG_DATA_HOME: data }).out).toEqual({
      ok: true,
      resumable: [],
    });
    const store = MessageStore.open(path.join(data, "teleclaude", "-dash_bot.sqlite"));
    const { identity } = store.sessions.resolveIdentity("s1", { name: "proj" }, 1000);
    store.sessions.attached("s1", "proj (s1)", identity.id, undefined, 1000);
    store.sessions.ended("s1", "dropped", 2000);
    store.close();
    const env = { XDG_DATA_HOME: data, XDG_STATE_HOME: path.join(dir, "state") };
    expect(run(["resumable", "--session=s1"], "", env).out).toEqual({
      ok: true,
      resumable: [{ bot: "-dash_bot", label: "proj (s1)", droppedAt: 2000 }],
    });
    expect(run(["resumable", "--session=s2"], "", env).out).toEqual({
      ok: true,
      resumable: [],
    });
    // A session that restarted under a new id resumes by the identity it stored (#225).
    const project = path.join(dir, "proj");
    await writeIdentity(identityPath(identityDir(env), "-dash_bot", project, "proj"), {
      id: identity.id,
      bot: "-dash_bot",
      project,
      name: "proj",
    });
    expect(
      run(["resumable", "--session=s2", `--project=${project}`, "--name=proj"], "", env).out,
    ).toEqual({
      ok: true,
      resumable: [{ bot: "-dash_bot", label: "proj (s1)", droppedAt: 2000 }],
    });
  });

  it("lists another OS user's bot to resume when the session has an identity on it", async () => {
    const config = path.join(dir, "remote.yaml");
    await writeFile(
      config,
      "telegram:\n  tcl:\n    remote: { socket: /srv/teleclaude/tcl.sock }\n",
    );
    await chmod(config, 0o600);
    const project = path.join(dir, "remote-proj");
    const env = {
      TELECLAUDE_CONFIG: config,
      XDG_DATA_HOME: path.join(dir, "remote-data"),
      XDG_STATE_HOME: path.join(dir, "remote-state"),
    };
    const args = ["resumable", "--session=s9", `--project=${project}`, "--name=poc"];
    // No identity yet: nothing to try.
    expect(run(args, "", env).out).toEqual({ ok: true, resumable: [] });
    await writeIdentity(identityPath(identityDir(env), "tcl", project, "poc"), {
      id: "01a26b10-53db-79db-8c44-db06b557eb3a",
      bot: "tcl",
      project,
      name: "poc",
    });
    // Its store is the other user's: the switchboard decides when the session attaches.
    expect(run(args, "", env).out).toEqual({
      ok: true,
      resumable: [{ bot: "tcl", label: "poc", remote: true }],
    });
  });

  it("accepts a negative group chat id and a bot name starting with a dash", () => {
    const info = run(["info", "--session=s", "--bot=-dash_bot", "--chat=-1001894224892"]);
    expect(info.out).toMatchObject({ ok: false, error: "not-running" });

    const send = run(
      ["send", "--session=s", "--bot=-dash_bot", "--chat=-1001894224892", "--thread=7"],
      "hello",
    );
    expect(send.out).toMatchObject({ ok: false, error: "not-running" });
  });

  it("takes ephemeral options for send and refuses malformed ones", () => {
    const send = run(
      ["send", "--session=s", "--chat=-1001894224892", "--to-user=7", "--reply-to-ephemeral=42"],
      "psst",
    );
    expect(send.out).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["send", "--session=s", "--to-user=abc"], "psst").out).toMatchObject({
      ok: false,
      message: "--to-user must be an integer",
    });
  });

  it("stamps a meter on any request and checks it, and usage options, before the switchboard", () => {
    const meter = JSON.stringify({
      route: "agent",
      models: [{ model: "claude-opus-5-5", input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }],
    });
    expect(run(["send", "--session=s", `--meter=${meter}`], "hi").out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["meter", "--session=s", `--meter=${meter}`]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["meter", "--session=s"]).out).toMatchObject({
      ok: false,
      message: "--meter is required",
    });
    expect(run(["send", "--session=s", "--meter={oops"], "hi").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^--meter must be JSON/),
    });
    expect(
      run(["send", "--session=s", '--meter={"route":"agent","models":[]}'], "hi").out,
    ).toMatchObject({ ok: false, message: "meter.models must list 1 to 16 models" });
    expect(run(["usage", "--session=s", "--range=7d", "--by=day"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["usage", "--session=s", "--range=1y"]).out).toMatchObject({
      ok: false,
      message: "--range must be today, 7d, 30d",
    });
  });

  it("takes --silent for send", () => {
    expect(run(["send", "--session=s", "--silent"], "quiet").out).toMatchObject({
      ok: false,
      error: "not-running",
    });
  });

  it("takes yes/no options as --flag=value and reports bad values as JSON", () => {
    for (const value of ["yes", "true", "1", "no", "false", "0", "YES"]) {
      expect(run(["send", "--session=s", `--silent=${value}`], "quiet").out).toMatchObject({
        ok: false,
        error: "not-running",
      });
    }
    const bad = run(["send", "--session=s", "--silent=maybe"], "quiet");
    expect(bad.code).toBe(2);
    expect(bad.out).toEqual({
      ok: false,
      error: "bad-arguments",
      message: '--silent takes true, false, yes, no, 1 or 0, not "maybe"',
    });
    expect(run(["bots", "--no-such-option"]).out).toMatchObject({
      ok: false,
      error: "bad-arguments",
    });
  });

  it("restarts without a session, reporting when nothing was running", () => {
    expect(run(["restart", "--bot=-dash_bot"]).out).toEqual({
      ok: true,
      bot: "-dash_bot",
      stopped: "not-running",
    });
  });

  it("leaves a running switchboard alone when this build refuses the bot's config", async () => {
    // A key this build does not read (as a config written for a newer build would have).
    const config = path.join(dir, "newer.yaml");
    await writeFile(
      config,
      `telegram:\n  newer_bot:\n    api-key: "333:${"C".repeat(35)}"\n    owner-id: 1\n` +
        "    inline:\n      handlers:\n        link:\n          type: static\n" +
        '          access: not-yet\n          results:\n            - title: "x"\n              text: "y"\n' +
        `  other_bot:\n    api-key: "444:${"D".repeat(35)}"\n    owner-id: 1\n`,
    );
    await chmod(config, 0o600);
    const paths = botPaths("newer_bot", path.join(dir, "teleclaude"));
    await mkdir(path.dirname(paths.socket), { recursive: true, mode: 0o700 });
    let reached = 0;
    const running = createServer((socket) => {
      reached++;
      socket.destroy();
    });
    await new Promise<void>((resolve) => running.listen(paths.socket, resolve));
    await writeFile(paths.lock, `${process.pid}\n`);
    try {
      const result = spawnSync(process.execPath, [ctl, "restart", "--bot=newer_bot"], {
        env: { ...env, TELECLAUDE_CONFIG: config },
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      const out = JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}");
      expect(out).toMatchObject({ ok: false, bot: "newer_bot", error: "restart-failed" });
      expect(out.message).toMatch(/newer_bot.*not usable.*access/);
      expect(out.message).toMatch(/The running switchboard was left alone\.$/);
      expect(reached).toBe(0);
    } finally {
      await new Promise((resolve) => running.close(resolve));
      await rm(paths.lock, { force: true });
    }
  });

  it("reports health down, exit 2, when no switchboard runs, without a session", () => {
    const health = run(["health", "--bot=-dash_bot"]);
    expect(health.code).toBe(2);
    expect(health.out).toMatchObject({ ok: true, running: false, health: { status: "down" } });
  });

  it("asks for metrics without a session, failing plainly when no switchboard runs", () => {
    expect(run(["metrics", "--bot=-dash_bot"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["metrics", "--bot=-dash_bot", "--format=prometheus"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["metrics", "--format=xml"]).out).toMatchObject({
      ok: false,
      message: "--format must be json or prometheus",
    });
  });

  it("reports a malformed chat id instead of guessing", () => {
    expect(run(["info", "--session=s", "--chat=abc"]).out).toMatchObject({
      ok: false,
      message: "--chat must be an integer",
    });
  });

  it("parses the project file the plugin pipes in, naming it in errors", () => {
    const where = "--project-file=/p/.claude/teleclaude.md";
    expect(
      run(["commands", "--session=s", where], "---\ncommands:\n  deploy: {description: Go}\n---\n")
        .out,
    ).toMatchObject({ ok: false, error: "not-running" });
    // An unknown frontmatter key is ignored with a warning on stderr; no switchboard runs here.
    expect(run(["commands", "--session=s", where], "---\nmodel: x\n---\n").out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(
      run(["commands", "--session=s", where], "---\ncommands:\n  deploy: {}\n---\n").out,
    ).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^\/p\/\.claude\/teleclaude\.md commands/),
    });
    expect(run(["delegate-settings", where], "Be brief.\n").out).toMatchObject({
      ok: true,
      delegate: { instructions: "Be brief." },
      instructionSources: ["/p/.claude/teleclaude.md"],
    });
  });

  it("builds history requests from options and refuses mixed ranges", () => {
    expect(run(["history", "--session=s", "--chat=-100123", "--last=5"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["history", "--session=s", "--since=2h", "--until=30m"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["history", "--session=s", "--last=5", "--since=1h"]).out).toMatchObject({
      ok: false,
      message:
        "give one range: after_instruction, ids, last, since_id, from_id/to_id, or since/until",
    });
    expect(run(["history", "--session=s", "--ids=3948,3949"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(
      run(["history-count", "--session=s", "--after-instruction", "--unread"]).out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["history", "--session=s", "--last=5", "--tag=bug"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["history", "--session=s", "--after-instruction", "--last=2"]).out).toMatchObject({
      ok: false,
      message:
        "give one range: after_instruction, ids, last, since_id, from_id/to_id, or since/until",
    });
    expect(run(["history", "--session=s", "--ids=3948,x"]).out).toMatchObject({
      ok: false,
      message: "ids must be a positive integer",
    });
    expect(run(["history", "--session=s", "--since=yesterday"]).out).toMatchObject({
      ok: false,
      message: "since must be a span such as 30m, 2h or 1d, or an ISO time",
    });
  });

  it("validates poll settings before reaching the switchboard", () => {
    const poll = (input: unknown) => run(["poll", "--session=s"], JSON.stringify(input)).out;
    expect(poll({ question: "Ship?", options: ["yes", "no"], close_after: "2h" })).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(poll({ question: "Ship?", options: ["yes"] })).toMatchObject({
      ok: false,
      message: "a poll needs at least 2 options, unless voters may add options",
    });
    expect(run(["poll", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: "the poll settings must be JSON",
    });
    expect(run(["poll-close", "--session=s"]).out).toMatchObject({
      ok: false,
      message: "--poll is required",
    });
    expect(run(["polls", "--session=s", "--open"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
  });

  it("builds contacts requests and refuses an unknown kind", () => {
    expect(run(["contacts", "--session=s", "--kind=groups", "--limit=10"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["contacts", "--session=s", "--kind=everyone"]).out).toMatchObject({
      ok: false,
      message: "--kind must be users, groups or all",
    });
  });

  it("builds topics requests and refuses a malformed chat id", () => {
    expect(run(["topics", "--session=s", "--chat=-100777"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["topics", "--session=s", "--chat=team"]).out).toMatchObject({
      ok: false,
      message: "--chat must be an integer",
    });
  });

  it("builds secretary requests and refuses an unknown action", () => {
    expect(run(["secretary", "--session=s"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["secretary", "--session=s", "--action=forget"]).out).toMatchObject({
      ok: false,
      message:
        "--action must be connections, chats, history, reply, reply-media, set, transcribe or draft",
    });
    // reply-media's files or copies as JSON on stdin.
    expect(
      run(["secretary", "--session=s", "--action=reply-media", "--chat=7"], "not json").out,
    ).toMatchObject({ ok: false, message: "reply-media reads a JSON object on stdin" });
    expect(
      run(
        ["secretary", "--session=s", "--action=reply-media", "--chat=7"],
        JSON.stringify({ copy: [5] }),
      ).out,
    ).toMatchObject({ ok: false, error: "not-running" });
    // history's window: a span back or an ISO time, read before the switchboard is asked.
    expect(
      run(["secretary", "--session=s", "--action=history", "--chat=7", "--since=yesterday"]).out,
    ).toMatchObject({
      ok: false,
      message: "since must be a span such as 30m, 2h or 1d, or an ISO time",
    });
    expect(
      run(["secretary", "--session=s", "--action=history", "--chat=7", "--before-id=x"]).out,
    ).toMatchObject({ ok: false, message: "--before-id must be an integer" });
  });

  it("checks download and send-media arguments before reaching the switchboard", () => {
    expect(run(["download", "--session=s", "--message=5"]).out).toMatchObject({
      ok: false,
      message: "--dir is required: the directory to write the file to",
    });
    expect(run(["download", "--session=s", "--dir=/tmp"]).out).toMatchObject({
      ok: false,
      message: "--message is required",
    });
    expect(run(["download", "--session=s", "--message=5", "--dir=/tmp"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["send-media", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: "send-media reads a JSON object on stdin",
    });
    expect(
      run(
        ["send-media", "--session=s", "--chat=-100123"],
        JSON.stringify({ files: [{ path: "/a.png" }] }),
      ).out,
    ).toMatchObject({ ok: false, error: "not-running" });
  });

  it("checks transcribe arguments before reaching the switchboard", () => {
    expect(run(["transcribe", "--session=s"]).out).toMatchObject({
      ok: false,
      message: "--message is required",
    });
    expect(run(["transcribe", "--session=s", "--message=5", "--retry"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
  });

  it("checks react and reaction subscription arguments before reaching the switchboard", () => {
    expect(run(["react", "--session=s", "--emoji=👍"]).out).toMatchObject({
      ok: false,
      message: "--message is required",
    });
    expect(run(["react", "--session=s", "--message=5", "--emoji=👍"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["react", "--session=s", "--message=5", "--custom-emoji=12345"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["react", "--session=s", "--message=5", "--custom-emoji=abc"]).out).toMatchObject({
      ok: false,
      message: "--custom-emoji must be a custom emoji id (digits)",
    });
    expect(
      run(["react", "--session=s", "--message=5", "--emoji=👍", "--custom-emoji=1"]).out,
    ).toMatchObject({ ok: false, message: "give --emoji or --custom-emoji, not both" });
    expect(
      run(["chat-action", "--session=s", "--action=upload_photo", "--seconds=30"]).out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["chat-action", "--session=s", "--stop"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["chat-action", "--session=s", "--action=dancing"]).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--action must be one of/),
    });
    expect(run(["chat-action", "--session=s", "--action=typing", "--stop"]).out).toMatchObject({
      ok: false,
      message: "give --action or --stop, not both",
    });
    expect(
      run(["chat-action", "--session=s", "--action=typing", "--seconds=301"]).out,
    ).toMatchObject({ ok: false, message: "--seconds must be between 1 and 300" });
    expect(run(["reactions-subscribe", "--session=s", "--chat=-100123"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["send", "--session=s", "--notify-reactions"], "ok?").out).toMatchObject({
      ok: false,
      error: "not-running",
    });
  });

  it("reports and refuses transcription environments without a switchboard or Telegram", async () => {
    const config = path.join(dir, "transcribe.yaml");
    const venv = path.join(dir, "whisper");
    await writeFile(
      config,
      `transcribe:\n  venv: ${venv}\n  model: tiny\ntelegram:\n  t_bot:\n    api-key: "111:${"A".repeat(35)}"\n    owner-id: 1\n  own_bot:\n    api-key: "222:${"B".repeat(35)}"\n    owner-id: 1\n    transcribe:\n      command: [stt, "{input}"]\n`,
    );
    await chmod(config, 0o600);
    const withConfig = { TELECLAUDE_CONFIG: config };
    expect(run(["transcription", "status", "--bot=t_bot"], "", withConfig).out).toEqual({
      ok: true,
      bot: "t_bot",
      transcription: { kind: "managed", venv, state: "missing", installing: false },
    });
    expect(run(["transcription", "uninstall", "--bot=own_bot"], "", withConfig).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/uses its own transcribe command/),
    });
    expect(run(["transcription", "upgrade", "--bot=t_bot"], "", withConfig).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/use status, install, uninstall, models/),
    });
    expect(run(["transcription", "models", "--bot=t_bot"], "", withConfig).out).toMatchObject({
      ok: true,
      bot: "t_bot",
      models: {
        venv,
        configured: "tiny",
        downloaded: [],
        known: expect.arrayContaining(["small"]),
      },
    });
    expect(run(["transcription", "download", "--bot=t_bot"], "", withConfig).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/needs --model=<name>/),
    });
    expect(
      run(["transcription", "download", "--model=huge", "--bot=t_bot"], "", withConfig).out,
    ).toMatchObject({ ok: false, message: expect.stringMatching(/unknown model "huge"/) });
    expect(
      run(["transcription", "download", "--model=small", "--bot=t_bot"], "", withConfig).out,
    ).toMatchObject({ ok: false, message: expect.stringMatching(/not installed/) });
    expect(
      run(["transcription", "remove-model", "--model=tiny", "--bot=t_bot"], "", withConfig).out,
    ).toMatchObject({ ok: false, message: expect.stringMatching(/configured model/) });
  });

  it("checks buttons and button-presses arguments before reaching the switchboard", () => {
    expect(
      run(["send", "--session=s", '--buttons=[[{"text":"Yes","label":"y"}]]', "--once"], "ok?").out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["send", "--session=s", "--buttons=[[{oops"], "ok?").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--buttons must be JSON/),
    });
    expect(
      run(["send", "--session=s", '--buttons=[[{"text":"a","url":"http://x"}]]'], "x").out,
    ).toMatchObject({ ok: false, message: expect.stringMatching(/https:\/\/ or tg:\/\//) });
    expect(run(["send", "--session=s", "--once"], "x").out).toMatchObject({
      ok: false,
      message: "--once needs --buttons",
    });
    expect(run(["send", "--session=s", "--who=owner"], "x").out).toMatchObject({
      ok: false,
      message: "--who needs --buttons",
    });
    expect(
      run(["send", "--session=s", '--buttons=[[{"text":"Go"}]]', "--who=admins"], "x").out,
    ).toMatchObject({ ok: false, message: "--who must be owner or access" });
    expect(
      run(["send", "--session=s", '--buttons=[[{"text":"Go"}]]', "--who=owner"], "x").out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["button-presses", "--session=s"]).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--message is required/),
    });
    expect(run(["button-presses", "--session=s", "--message=5"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
  });

  it("sends managed-bots requests to the switchboard, apart from the bot listing", () => {
    // `bots` stays the configured-bot listing, even with a session and input.
    expect(run(["bots", "--session=s"], '{"action":"list"}').out).toMatchObject({
      ok: true,
      bots: ["-dash_bot", "test:probe"],
    });
    // The managed-bots request reaches for the switchboard (none runs here).
    expect(run(["managed-bots", "--session=s"], '{"action":"list"}').out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["managed-bots", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/managed-bots reads a JSON object/),
    });
  });

  it("reads admin actions as JSON on stdin and checks them before reaching the switchboard", () => {
    expect(
      run(["admin", "--session=s", "--chat=-1001"], '{"kind":"pin","messageId":4}').out,
    ).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["admin", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/admin reads the action as JSON/),
    });
    expect(run(["admin", "--session=s"], '{"kind":"ban"}').out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/userId/),
    });
  });

  it("reads widget actions as JSON and prints the widget handler defaults", () => {
    expect(run(["widget", "--session=s"], '{"kind":"list"}').out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["widget", "--session=s"], "nope").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/widget reads the action as JSON/),
    });
    expect(
      run(["widget", "--session=s"], '{"kind":"create","layoutPath":"w.html"}').out,
    ).toMatchObject({
      ok: false,
      message: expect.stringMatching(/absolute path/),
    });
    expect(run(["widget-settings"]).out).toMatchObject({
      ok: true,
      widgets: { default: { route: "agent" }, types: {} },
    });
  });

  it("checks formatting, edit and delete-own arguments before reaching the switchboard", () => {
    expect(
      run(["send", "--session=s", "--format=markdown", "--link-preview=false", "--pin"], "**x**")
        .out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["send", "--session=s", "--format=rtf"], "x").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--format must be one of/),
    });
    expect(run(["send", "--session=s", "--link-preview=maybe"], "x").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--link-preview/),
    });
    expect(run(["edit", "--session=s"], '{"messageId":4,"text":"new"}').out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["edit", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/edit reads a JSON object/),
    });
    expect(run(["delete-own", "--session=s", "--ids=4,5"]).out).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["delete-own", "--session=s", "--ids=4,x"]).out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/--ids/),
    });
  });

  it("reads a logs query from stdin, with spans for since and until", () => {
    expect(
      run(["logs", "--session=s"], '{"since":"2h","level":"warn","mode":"summary"}').out,
    ).toMatchObject({
      ok: false,
      error: "not-running",
    });
    expect(run(["logs", "--session=s"], "").out).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["logs", "--session=s"], "not json").out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/must be JSON/),
    });
    expect(run(["logs", "--session=s"], '{"since":"yesterday"}').out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/since must be a span/),
    });
    expect(run(["logs", "--session=s"], '{"level":"loud"}').out).toMatchObject({
      ok: false,
      message: expect.stringMatching(/level must be one of/),
    });
  });
});
