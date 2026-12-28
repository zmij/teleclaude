import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AskButton } from "./asks.js";
import {
  killButtons,
  mayRunShell,
  SHELL_CONTEXT_MAX,
  SHELL_REFRESH_MS,
  SHELL_SHOWN_MAX,
  SHELL_UNAVAILABLE,
  SHELL_USAGE,
  ShellCommands,
  type ShellExit,
  type ShellOut,
  type ShellSpawn,
  shellCommandOf,
  shellContext,
  shellEnv,
  spawnShell,
  stripAnsi,
} from "./shell.js";

class FakeOut implements ShellOut {
  readonly sent: { id: number; text: string; buttons?: AskButton[][] }[] = [];
  readonly edits: { id: number; text: string; buttons?: AskButton[][]; removeButtons?: boolean }[] =
    [];
  readonly files: { name: string; data: string; caption: string }[] = [];
  #next = 10;

  async send(text: string, options: { buttons?: AskButton[][] }): Promise<number[]> {
    const id = this.#next++;
    this.sent.push({
      id,
      text,
      ...(options.buttons !== undefined && { buttons: options.buttons }),
    });
    return [id];
  }

  async edit(
    id: number,
    text: string,
    options: { buttons?: AskButton[][]; removeButtons?: boolean } = {},
  ): Promise<void> {
    this.edits.push({ id, text, ...options });
  }

  async sendFile(name: string, data: Buffer, caption: string): Promise<boolean> {
    this.files.push({ name, data: data.toString(), caption });
    return true;
  }
}

/** A command started by the fake spawn: its output and its end are driven by the test. */
interface FakeRun {
  command: string;
  write(stream: "stdout" | "stderr", chunk: string): void;
  exit(exit: ShellExit): void;
  kills: string[];
}

function fakeSpawn(): { spawn: ShellSpawn; runs: FakeRun[] } {
  const runs: FakeRun[] = [];
  const spawn: ShellSpawn = (command, onData) => {
    let exit: (value: ShellExit) => void = () => {};
    const done = new Promise<ShellExit>((resolve) => {
      exit = resolve;
    });
    const run: FakeRun = { command, write: onData, exit: (value) => exit(value), kills: [] };
    runs.push(run);
    return { kill: (signal) => run.kills.push(signal), done };
  };
  return { spawn, runs };
}

function setup(spawn?: ShellSpawn) {
  const out = new FakeOut();
  const logs: string[] = [];
  const delivered: string[] = [];
  let now = 1_000_000;
  const timers: { at: number; run: () => void; cancelled: boolean }[] = [];
  let chain = Promise.resolve();
  const shell = new ShellCommands({
    out,
    spawn,
    now: () => now,
    setTimer: (ms, run) => {
      const timer = { at: now + ms, run, cancelled: false };
      timers.push(timer);
      return { cancel: () => (timer.cancelled = true) };
    },
    enqueue: (step) => {
      chain = chain.then(step);
    },
    deliver: (text) => delivered.push(text),
    log: (line) => logs.push(line),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.splice(0)) {
      if (timer.cancelled) {
        continue;
      }
      if (timer.at <= now) {
        timer.run();
      } else {
        timers.push(timer);
      }
    }
  };
  const settled = async () => {
    // The end comes through a promise, then the Telegram chain.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await chain;
  };
  return { out, logs, delivered, shell, advance, settled };
}

describe("shell commands: parsing and the owner", () => {
  it("takes what follows a leading !", () => {
    expect(shellCommandOf("!ls -la")).toBe("ls -la");
    expect(shellCommandOf("!  git status ")).toBe("git status");
    expect(shellCommandOf("!")).toBe("");
    expect(shellCommandOf("! ")).toBe("");
    expect(shellCommandOf("ls")).toBeUndefined();
    expect(shellCommandOf(" !ls")).toBeUndefined();
  });

  it("lets the owner only", () => {
    expect(mayRunShell({ id: 7, access: "owner" })).toBe(true);
    expect(mayRunShell({ id: 8, access: "dm" })).toBe(false);
    expect(mayRunShell({ id: 8, access: "both" })).toBe(false);
    expect(mayRunShell({ id: 8 })).toBe(false);
  });

  it("strips terminal escapes", () => {
    expect(stripAnsi("\u001b[31mred\u001b[0m \u001b]0;title\u0007ok\rx")).toBe("red ok\nx");
  });

  it("puts the session's variables over the runner's, removing those set to undefined", () => {
    expect(shellEnv({ A: "1", B: "2" }, { B: "3", A: undefined, C: "4" })).toEqual({
      B: "3",
      C: "4",
    });
  });

  it("records a command as Claude Code's ! does", () => {
    expect(shellContext("ls", { text: "a\n", cut: 0 }, { text: "", cut: 0 }, undefined)).toBe(
      "<bash-input>ls</bash-input>\n<bash-stdout>a\n</bash-stdout><bash-stderr></bash-stderr>",
    );
    expect(shellContext("false", { text: "", cut: 0 }, { text: "", cut: 0 }, "[exit code 1]")).toBe(
      "<bash-input>false</bash-input>\n<bash-stdout></bash-stdout><bash-stderr>[exit code 1]</bash-stderr>",
    );
  });
});

describe("ShellCommands", () => {
  it("answers a bare ! with its usage, and runs nothing", async () => {
    const { spawn, runs } = fakeSpawn();
    const { out, shell, settled } = setup(spawn);
    shell.run("");
    await settled();
    expect(out.sent.map((m) => m.text)).toEqual([SHELL_USAGE]);
    expect(runs).toEqual([]);
  });

  it("refuses without a way to run commands", async () => {
    const { out, shell, settled } = setup(undefined);
    shell.run("ls");
    await settled();
    expect(out.sent.map((m) => m.text)).toEqual([SHELL_UNAVAILABLE]);
  });

  it("shows a running command with Kill, then its output and exit; its record waits", async () => {
    const { spawn, runs } = fakeSpawn();
    const { out, logs, delivered, shell, settled } = setup(spawn);
    shell.run("echo hi");
    await settled();
    expect(runs.map((run) => run.command)).toEqual(["echo hi"]);
    expect(out.sent).toEqual([
      {
        id: 10,
        text: "<b>$</b> <code>echo hi</code>\n⏳ running, 0 s",
        buttons: killButtons(1),
      },
    ]);
    runs[0]?.write("stdout", "\u001b[1mhi\u001b[0m\n");
    runs[0]?.exit({ code: 0, signal: null });
    await settled();
    expect(out.edits).toEqual([
      {
        id: 10,
        text: "<b>$</b> <code>echo hi</code>\n<pre>hi</pre>\n✅ exit 0 · 0 s",
        html: true,
        removeButtons: true,
      },
    ]);
    // To the session at once, in an envelope of its own, with the command and its output.
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatch(/^<teleclaude-shell ended="exit 0" took-ms="0">\n/);
    expect(delivered[0]).toContain(
      "<bash-input>echo hi</bash-input>\n<bash-stdout>hi\n</bash-stdout><bash-stderr></bash-stderr>\n</teleclaude-shell>",
    );
    // The log says that it ran and how it ended, never what it was or wrote.
    expect(logs.join("\n")).not.toContain("echo");
    expect(logs.join("\n")).not.toContain("hi\n");
    expect(logs).toContain("shell command 1 ended: exit 0 after 0 ms");
  });

  it("refreshes the running message with the latest output", async () => {
    const { spawn, runs } = fakeSpawn();
    const { out, shell, advance, settled } = setup(spawn);
    shell.run("make");
    await settled();
    runs[0]?.write("stderr", "building <x>\n");
    advance(SHELL_REFRESH_MS);
    await settled();
    expect(out.edits.at(-1)).toEqual({
      id: 10,
      text: "<b>$</b> <code>make</code>\n<pre>building &lt;x&gt;</pre>\n⏳ running, 3 s",
      html: true,
      buttons: killButtons(1),
    });
    // Nothing new: no edit.
    const edits = out.edits.length;
    advance(SHELL_REFRESH_MS);
    await settled();
    expect(out.edits.at(-1)?.text).toContain("running, 6 s");
    expect(out.edits.length).toBe(edits + 1);
  });

  it("kills on the owner's press: SIGTERM, then SIGKILL", async () => {
    const { spawn, runs } = fakeSpawn();
    const { out, delivered, shell, settled } = setup(spawn);
    shell.run("sleep 1000");
    await settled();
    expect(shell.onPress("shell:1:kill")).toBe(true);
    expect(shell.onPress("shell:1:kill")).toBe(true);
    expect(runs[0]?.kills).toEqual(["SIGTERM", "SIGKILL"]);
    runs[0]?.exit({ code: null, signal: "SIGKILL" });
    await settled();
    expect(out.edits.at(-1)).toMatchObject({
      text: "<b>$</b> <code>sleep 1000</code>\n(no output)\n⏹ killed (SIGKILL) · 0 s",
      removeButtons: true,
    });
    expect(delivered.join("\n")).toContain("<bash-stderr>[killed by SIGKILL]</bash-stderr>");
    // A press after it ended, and another's buttons: not for a command that runs.
    expect(shell.onPress("shell:1:kill")).toBe(true);
    expect(runs[0]?.kills).toHaveLength(2);
    expect(shell.onPress("stop:3")).toBe(false);
  });

  it("sends long output as a file, with its tail in the message", async () => {
    const { spawn, runs } = fakeSpawn();
    const { out, shell, settled } = setup(spawn);
    shell.run("seq 100000");
    await settled();
    const lines = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n");
    runs[0]?.write("stdout", `${lines}\n`);
    runs[0]?.exit({ code: 0, signal: null });
    await settled();
    const last = out.edits.at(-1)?.text ?? "";
    expect(last).toContain("line 1999</pre>");
    expect(last).not.toContain("line 0\n");
    expect(last).toContain("The whole output (");
    expect(last.length).toBeLessThan(SHELL_SHOWN_MAX + 300);
    expect(out.files).toEqual([
      { name: "shell-1.txt", data: `$ seq 100000\n${lines}\n`, caption: "$ seq 100000" },
    ]);
  });

  it("gives the context the start of each stream, with how much was cut", async () => {
    const { spawn, runs } = fakeSpawn();
    const { delivered, shell, settled } = setup(spawn);
    shell.run("yes");
    runs[0]?.write("stdout", "y".repeat(SHELL_CONTEXT_MAX + 10));
    runs[0]?.exit({ code: 0, signal: null });
    await settled();
    expect(delivered.join("\n")).toContain(
      `${"y".repeat(10)}\n[10 more characters not shown]</bash-stdout>`,
    );
  });

  it("kills every running command when the runner stops", async () => {
    const { spawn, runs } = fakeSpawn();
    const { shell, settled } = setup(spawn);
    shell.run("sleep 1");
    shell.run("sleep 2");
    await settled();
    expect(shell.running).toBe(2);
    shell.killAll();
    expect(runs.map((run) => run.kills)).toEqual([["SIGKILL"], ["SIGKILL"]]);
  });
});

describe("spawnShell", () => {
  it("runs a command through the shell in the folder, with the environment", async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), "tc-shell-")));
    try {
      const run = spawnShell({ shell: "/bin/sh", cwd: dir, env: { ...process.env, TC_X: "x" } });
      const seen = { stdout: "", stderr: "" };
      const done = await run('pwd; echo "$TC_X"; echo err >&2; exit 3', (stream, chunk) => {
        seen[stream] += chunk;
      }).done;
      expect(done).toEqual({ code: 3, signal: null });
      expect(seen).toEqual({ stdout: `${dir}\nx\n`, stderr: "err\n" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("kills the command's whole group", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tc-shell-"));
    try {
      const run = spawnShell({ shell: "/bin/sh", cwd: dir, env: process.env })(
        "sleep 30 & wait",
        () => {},
      );
      setTimeout(() => run.kill("SIGTERM"), 100);
      const done = await run.done;
      expect(done.signal ?? done.code).toBeTruthy();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
