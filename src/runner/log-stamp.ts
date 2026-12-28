/**
 * Timestamps on the runner's log lines where nothing else stamps them. Under launchd the
 * runner's stderr goes straight into a file (`StandardErrorPath`), with no time on its lines;
 * the journal stamps each line itself, and a terminal needs none. So the runner's stderr is
 * wrapped once at start: every complete line written to it gets an ISO-8601 UTC time with
 * milliseconds in front, whoever wrote it (the runner's `log`, its commands, claude's stderr
 * that the runner relays).
 *
 * Children that inherit the fd write past the wrapper; those the runner starts while it runs
 * either are piped and relayed (claude, the harness, git, the envoy) or have their own log
 * (the switchboard, the custodian), so nothing reaches the file unstamped but a crash's trace.
 */
import { fstatSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

/**
 * Whether lines written to stderr need a time: not when it is a terminal, nor when it is the
 * journal (JOURNAL_STREAM names the stream systemd connected, `<device>:<inode>`, and is only
 * trusted when stderr is still that stream: children inherit the variable, not the stream).
 */
export function stderrNeedsStamps(options: {
  isTTY: boolean;
  journalStream: string | undefined;
  /** stderr's device and inode, if it can be read. */
  stat: () => { dev: number | bigint; ino: number | bigint } | undefined;
}): boolean {
  if (options.isTTY) {
    return false;
  }
  if (options.journalStream === undefined || options.journalStream === "") {
    return true;
  }
  const stat = options.stat();
  if (stat === undefined) {
    return true;
  }
  return options.journalStream !== `${stat.dev}:${stat.ino}`;
}

/** Splits written text into lines and writes each complete one with a time in front. */
export class LineStamper {
  #pending = "";

  constructor(
    private readonly write: (text: string) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Writes the complete lines of `text`; an unfinished one waits for the rest. */
  push(text: string): void {
    const all = this.#pending + text;
    const end = all.lastIndexOf("\n");
    if (end < 0) {
      this.#pending = all;
      return;
    }
    this.#pending = all.slice(end + 1);
    const stamp = this.now().toISOString();
    const lines = all.slice(0, end).split("\n");
    this.write(lines.map((line) => `${stamp} ${line}\n`).join(""));
  }

  /** Writes an unfinished line, if any, ending it. */
  flush(): void {
    if (this.#pending !== "") {
      const line = this.#pending;
      this.#pending = "";
      this.write(`${this.now().toISOString()} ${line}\n`);
    }
  }
}

type WriteCallback = (error?: Error | null) => void;

let installed = false;

/**
 * Wraps `process.stderr.write` so its lines are stamped, when they need it (see
 * stderrNeedsStamps). Once per process; whether it wrapped.
 */
export function stampStderr(stream: NodeJS.WriteStream = process.stderr): boolean {
  if (installed) {
    return false;
  }
  const needs = stderrNeedsStamps({
    isTTY: stream.isTTY === true,
    journalStream: process.env.JOURNAL_STREAM,
    stat: () => {
      try {
        return fstatSync(2);
      } catch {
        return undefined;
      }
    },
  });
  if (!needs) {
    return false;
  }
  installed = true;
  const original = stream.write.bind(stream) as (
    chunk: string | Uint8Array,
    callback?: WriteCallback,
  ) => boolean;
  const stamper = new LineStamper((text) => {
    original(text);
  });
  // Bytes (relayed output) may end inside a character: kept until the rest comes.
  const decoder = new StringDecoder("utf8");
  stream.write = ((
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | WriteCallback,
    callback?: WriteCallback,
  ): boolean => {
    const done = typeof encoding === "function" ? encoding : callback;
    const text = typeof chunk === "string" ? chunk : decoder.write(Buffer.from(chunk));
    stamper.push(text);
    if (done !== undefined) {
      process.nextTick(done);
    }
    return true;
  }) as typeof stream.write;
  process.once("exit", () => stamper.flush());
  return true;
}
