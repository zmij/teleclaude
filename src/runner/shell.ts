/**
 * The owner's shell commands in a runner session's chat (docs/design/headless-runner.md#shell-commands):
 * a message that starts with `!` is run by the runner itself, as Claude Code's `!` bash mode runs
 * it, in the session's folder and with the environment the runner gives the session's harness.
 * Its output comes back to the chat; once it ends, the command and its output go to the session
 * it ran in as a message of their own, a `<teleclaude-shell>` envelope holding Claude Code's
 * record of a `!` (`<bash-input>`, `<bash-stdout>`, `<bash-stderr>`).
 *
 * Owner only ({@link mayRunShell}). A command runs beside the session's turns, like a second
 * terminal, with a Kill button while it runs; it has no time limit. The runner logs that a
 * command ran, its exit and how long it took, never its text or output.
 *
 * Starting a process sits behind {@link ShellSpawn} and Telegram behind {@link ShellOut}, so the
 * logic is tested with fakes; {@link spawnShell} is the real one.
 */

import { spawn } from "node:child_process";
import { formatSpan } from "../shared/clock.js";
import type { SenderRef } from "../shared/protocol.js";
import type { AskButton } from "./asks.js";

/**
 * Whether a sender may run shell commands in a runner session's chat: the bot's owner only, by
 * the access the switchboard reports with the message. Widen it here, and only here.
 */
export function mayRunShell(from: SenderRef): boolean {
  return from.access === "owner";
}

/**
 * The shell command a message holds: what follows its leading `!` (spaces after it dropped);
 * `""` for a bare `!`; undefined when it isn't one.
 */
export function shellCommandOf(text: string): string | undefined {
  return text.startsWith("!") ? text.slice(1).trim() : undefined;
}

/** How a command ended: its exit code, or the signal that ended it. */
export interface ShellExit {
  code: number | null;
  signal: string | null;
}

/** A running command. */
export interface ShellProcess {
  /** Signals the command and everything it started (its process group). */
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  /** Resolves once it has exited and its output is all read. */
  done: Promise<ShellExit>;
}

/** Starts a command; its output comes to `onData` as it is written, stdout and stderr apart. */
export type ShellSpawn = (
  command: string,
  onData: (stream: "stdout" | "stderr", chunk: string) => void,
) => ShellProcess;

/**
 * Runs commands with `shell -c <command>` in `cwd`, with `env`: the text is the single argument
 * after `-c`, never put into another command line. Each command leads a process group of its
 * own, so Kill ends what it started too; its stdin is closed.
 */
export function spawnShell(options: {
  shell: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): ShellSpawn {
  return (command, onData) => {
    const child = spawn(options.shell, ["-c", command], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => onData("stdout", chunk));
    child.stderr.on("data", (chunk: string) => onData("stderr", chunk));
    const done = new Promise<ShellExit>((resolve) => {
      child.once("error", (error) => {
        onData("stderr", `${options.shell}: ${error.message}\n`);
        resolve({ code: 127, signal: null });
      });
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    return {
      kill: (signal) => {
        if (child.pid === undefined) {
          return;
        }
        try {
          // The group: the shell and what it started.
          process.kill(-child.pid, signal);
        } catch {
          // Gone already, or never a group leader: the shell itself.
          child.kill(signal);
        }
      },
      done,
    };
  };
}

/**
 * A command's environment: the runner's own with the session's on top, as its harness gets it
 * (a variable set to undefined is removed).
 */
export function shellEnv(
  base: NodeJS.ProcessEnv,
  session: Readonly<Record<string, string | undefined>>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const [name, value] of Object.entries(session)) {
    if (value === undefined) {
      delete env[name];
    } else {
      env[name] = value;
    }
  }
  return env;
}

/** Telegram, as the shell commands use it: the session's chat (or its topic). */
export interface ShellOut {
  send(
    text: string,
    options: { html?: boolean; silent?: boolean; buttons?: AskButton[][] },
  ): Promise<number[] | undefined>;
  edit(
    messageId: number,
    text: string,
    options?: { html?: boolean; buttons?: AskButton[][]; removeButtons?: boolean },
  ): Promise<void>;
  /** Sends a text file (the whole output); resolves false when it could not. */
  sendFile?(name: string, data: Buffer, caption: string): Promise<boolean>;
}

export interface ShellDeps {
  out: ShellOut;
  /** Starts a command in the session's folder; none: the session can't run any (it is refused). */
  spawn: ShellSpawn | undefined;
  now(): number;
  setTimer(ms: number, run: () => void): { cancel(): void };
  /** Runs a Telegram step in the conversation's order. */
  enqueue(step: () => Promise<void>): void;
  /** Hands a finished command's envelope to the session it ran in, as a message of its own. */
  deliver(text: string): void;
  log(line: string): void;
}

/** How often a running command's message shows its latest output. */
export const SHELL_REFRESH_MS = 3_000;
/**
 * The most of a command's output its message shows (its tail), in characters: Telegram's
 * message holds 4096, and the command line and the status share it.
 */
export const SHELL_SHOWN_MAX = 3_500;
/** The most of the command line its messages show. */
export const SHELL_COMMAND_SHOWN = 200;
/**
 * The most of each of stdout and stderr the session's context gets (their start), in characters:
 * Claude Code's own default for a command's output (`BASH_MAX_OUTPUT_LENGTH`, 30000).
 */
export const SHELL_CONTEXT_MAX = 30_000;
/** The most of the whole output kept for the file: the most a bot may send Telegram (50 MB). */
export const SHELL_FILE_MAX = 50 * 1024 * 1024;

export const SHELL_USAGE =
  "!<command> runs a shell command in the session's folder, as Claude Code's ! does: the output comes here, and goes to the session once it ends.";

export const SHELL_REFUSED = "Only the bot's owner may run shell commands here.";

export const SHELL_UNAVAILABLE = "Shell commands can't be run in this session.";

/** Strips terminal escape sequences (colours, cursor moves, titles) and lone carriage returns. */
export function stripAnsi(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes are control characters.
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes are control characters.
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes are control characters.
      .replace(/\u001b[@-_]/g, "")
      .replace(/\r(?!\n)/g, "\n")
  );
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The Kill button under a running command's message. */
export function killButtons(n: number): AskButton[][] {
  return [[{ text: "⏹ Kill", label: `shell:${n}:kill` }]];
}

/** A stream's start as kept, and how much of it was not. */
interface Kept {
  text: string;
  cut: number;
}

function keptText(kept: Kept): string {
  const text = stripAnsi(kept.text);
  return kept.cut === 0 ? text : `${text}\n[${kept.cut} more characters not shown]`;
}

/**
 * What the session's context gets of a command, as Claude Code's `!` records it: the command,
 * then its stdout and stderr (`ended` added to stderr: how it ended, when not with 0).
 */
export function shellContext(
  command: string,
  stdout: Kept,
  stderr: Kept,
  ended: string | undefined,
): string {
  const out = keptText(stdout);
  const err = keptText(stderr);
  const errEnded = ended === undefined ? err : `${err}${err === "" ? "" : "\n"}${ended}`;
  return `<bash-input>${command}</bash-input>\n<bash-stdout>${out}</bash-stdout><bash-stderr>${errEnded}</bash-stderr>`;
}

/**
 * The message a finished command sends to the session it ran in: its record (as Claude Code's
 * `!` writes it) in an envelope saying where it came from and how it ended.
 */
export function shellEnvelope(record: string, ended: string, tookMs: number): string {
  return `<teleclaude-shell ended="${ended}" took-ms="${tookMs}">
<!-- The bot's owner ran this shell command in your working folder from Telegram (their ! command), and the runner ran it, not you. Its output, as Claude Code's ! records it. They saw the output in the chat already: answer only if there is something to add. -->
${record}
</teleclaude-shell>`;
}

function keep(kept: Kept, chunk: string): void {
  const room = Math.max(0, SHELL_CONTEXT_MAX - kept.text.length);
  kept.text += chunk.slice(0, room);
  kept.cut += Math.max(0, chunk.length - room);
}

interface Running {
  n: number;
  command: string;
  process: ShellProcess;
  startedAt: number;
  /** The whole output, stdout and stderr as they came, up to SHELL_FILE_MAX bytes. */
  chunks: string[];
  bytes: number;
  /** Bytes past SHELL_FILE_MAX, not kept. */
  dropped: number;
  /** The latest output, for the message while it runs (raw, at most a little over twice the shown). */
  tail: string;
  /** What the session's context gets of each stream. */
  stdout: Kept;
  stderr: Kept;
  /** The message that shows it, once sent. */
  messageId?: number | undefined;
  /** What the message shows now, to skip an edit that changes nothing. */
  shown?: string;
  timer?: { cancel(): void } | undefined;
  /** Kill was pressed: SIGTERM went; a second press sends SIGKILL. */
  killing?: "SIGTERM" | "SIGKILL";
  finished: boolean;
}

/** The owner's shell commands in one session's chat. */
export class ShellCommands {
  readonly #deps: ShellDeps;
  readonly #running = new Map<number, Running>();
  #next = 1;

  constructor(deps: ShellDeps) {
    this.#deps = deps;
  }

  /** Commands that run now. */
  get running(): number {
    return this.#running.size;
  }

  /** Runs the owner's command (the text after `!`), or answers why it doesn't. */
  run(command: string): void {
    if (command === "") {
      this.#say(SHELL_USAGE);
      return;
    }
    const spawnIt = this.#deps.spawn;
    if (spawnIt === undefined) {
      this.#say(SHELL_UNAVAILABLE);
      return;
    }
    const n = this.#next++;
    // Output that comes before `run` is set (a spawn that writes at once) waits for it.
    let run: Running | undefined;
    const early: ["stdout" | "stderr", string][] = [];
    const child = spawnIt(command, (stream, chunk) => {
      if (run === undefined) {
        early.push([stream, chunk]);
      } else {
        this.#output(run, stream, chunk);
      }
    });
    run = {
      n,
      command,
      process: child,
      startedAt: this.#deps.now(),
      chunks: [],
      bytes: 0,
      dropped: 0,
      tail: "",
      stdout: { text: "", cut: 0 },
      stderr: { text: "", cut: 0 },
      finished: false,
    };
    const started = run;
    for (const [stream, chunk] of early) {
      this.#output(started, stream, chunk);
    }
    this.#running.set(n, started);
    this.#deps.log(`shell command ${n} started`);
    this.#deps.enqueue(async () => {
      if (started.finished) {
        return;
      }
      const text = this.#runningText(started);
      started.shown = text;
      started.messageId = (
        await this.#deps.out.send(text, { html: true, silent: true, buttons: killButtons(n) })
      )?.[0];
    });
    this.#arm(started);
    void started.process.done.then((exit) => this.#finish(started, exit));
  }

  /** A press under a command's message: Kill. Whether it was one of the shell's. */
  onPress(label: string): boolean {
    const kill = /^shell:(\d+):kill$/.exec(label);
    if (kill === null) {
      return false;
    }
    const run = this.#running.get(Number(kill[1]));
    if (run === undefined) {
      return true;
    }
    // First SIGTERM, so it can clean up; pressed again, SIGKILL.
    const signal = run.killing === undefined ? "SIGTERM" : "SIGKILL";
    run.killing = signal;
    this.#deps.log(`shell command ${run.n}: the owner pressed Kill (${signal})`);
    run.process.kill(signal);
    this.#refresh(run);
    return true;
  }

  /** Ends every running command (the runner is stopping): their ends are told as they come. */
  killAll(): void {
    for (const run of this.#running.values()) {
      run.killing = "SIGKILL";
      run.process.kill("SIGKILL");
    }
  }

  #say(text: string): void {
    this.#deps.enqueue(async () => {
      await this.#deps.out.send(text, { silent: true });
    });
  }

  #output(run: Running, stream: "stdout" | "stderr", chunk: string): void {
    keep(stream === "stdout" ? run.stdout : run.stderr, chunk);
    const size = Buffer.byteLength(chunk);
    if (run.bytes + size <= SHELL_FILE_MAX) {
      run.chunks.push(chunk);
      run.bytes += size;
    } else {
      run.dropped += size;
    }
    run.tail = (run.tail + chunk).slice(-2 * SHELL_SHOWN_MAX);
  }

  #arm(run: Running): void {
    run.timer = this.#deps.setTimer(SHELL_REFRESH_MS, () => {
      run.timer = undefined;
      if (run.finished) {
        return;
      }
      this.#refresh(run);
      this.#arm(run);
    });
  }

  /** The running command's message shows its latest output (when it changed). */
  #refresh(run: Running): void {
    this.#deps.enqueue(async () => {
      if (run.finished || run.messageId === undefined) {
        return;
      }
      const text = this.#runningText(run);
      if (text === run.shown) {
        return;
      }
      run.shown = text;
      await this.#deps.out.edit(run.messageId, text, {
        html: true,
        buttons: killButtons(run.n),
      });
    });
  }

  #headLine(run: Running): string {
    const shown =
      run.command.length <= SHELL_COMMAND_SHOWN
        ? run.command
        : `${run.command.slice(0, SHELL_COMMAND_SHOWN)}…`;
    return `<b>$</b> <code>${escapeHtml(shown)}</code>`;
  }

  /** The output's tail as the message shows it: `<pre>`, or nothing when there is none. */
  #outputBlock(output: string): string {
    const clean = stripAnsi(output).replace(/\s+$/, "");
    if (clean === "") {
      return "";
    }
    const shown = clean.length <= SHELL_SHOWN_MAX ? clean : `…${clean.slice(-SHELL_SHOWN_MAX)}`;
    return `\n<pre>${escapeHtml(shown)}</pre>`;
  }

  #runningText(run: Running): string {
    const status =
      run.killing === undefined
        ? `⏳ running, ${formatSpan(this.#deps.now() - run.startedAt)}`
        : run.killing === "SIGTERM"
          ? "⏹ killing (SIGTERM); press Kill again for SIGKILL"
          : "⏹ killing (SIGKILL)";
    return `${this.#headLine(run)}${this.#outputBlock(run.tail)}\n${status}`;
  }

  #finish(run: Running, exit: ShellExit): void {
    run.finished = true;
    run.timer?.cancel();
    this.#running.delete(run.n);
    const tookMs = this.#deps.now() - run.startedAt;
    const ended =
      exit.signal !== null
        ? `killed (${exit.signal})`
        : `exit ${exit.code === null ? "unknown" : exit.code}`;
    this.#deps.log(`shell command ${run.n} ended: ${ended} after ${tookMs} ms`);
    const whole = stripAnsi(run.chunks.join(""));
    const long = whole.replace(/\s+$/, "").length > SHELL_SHOWN_MAX || run.dropped > 0;
    const mark = exit.signal !== null ? "⏹" : exit.code === 0 ? "✅" : "❌";
    const status = `${mark} ${ended} · ${formatSpan(tookMs)}${
      long ? `\nThe whole output (${sizeText(run.bytes + run.dropped)}) is in the file below.` : ""
    }`;
    const empty = whole.trim() === "";
    const text = `${this.#headLine(run)}${empty ? "\n(no output)" : this.#outputBlock(whole)}\n${status}`;
    this.#deps.deliver(
      shellEnvelope(
        shellContext(
          run.command,
          run.stdout,
          run.stderr,
          exit.signal !== null
            ? `[killed by ${exit.signal}]`
            : exit.code !== 0
              ? `[exit code ${exit.code === null ? "unknown" : exit.code}]`
              : undefined,
        ),
        ended,
        tookMs,
      ),
    );
    this.#deps.enqueue(async () => {
      if (run.messageId === undefined) {
        await this.#deps.out.send(text, { html: true, silent: true });
      } else {
        await this.#deps.out.edit(run.messageId, text, { html: true, removeButtons: true });
      }
      if (!long) {
        return;
      }
      const cut =
        run.dropped > 0 ? `\n[${sizeText(run.dropped)} more not kept: past Telegram's 50 MB]` : "";
      const sent =
        this.#deps.out.sendFile !== undefined &&
        (await this.#deps.out.sendFile(
          `shell-${run.n}.txt`,
          Buffer.from(`$ ${run.command}\n${whole}${cut}`),
          `$ ${run.command.length <= SHELL_COMMAND_SHOWN ? run.command : `${run.command.slice(0, SHELL_COMMAND_SHOWN)}…`}`,
        ));
      if (!sent) {
        await this.#deps.out.send("⚠️ The whole output could not be sent as a file.", {
          silent: true,
        });
      }
    });
  }
}

function sizeText(bytes: number): string {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
