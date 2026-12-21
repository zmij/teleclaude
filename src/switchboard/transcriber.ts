import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TranscribeConfig } from "../shared/config.js";
import { transcribeCommand } from "../shared/transcription-env.js";
import { extensionFor, formatBytes, MAX_DOWNLOAD_BYTES, type MediaInfo } from "./media.js";
import type { TranscriptionState } from "./transcription.js";

/**
 * Turns voice notes (and video notes, when enabled) into text by running the
 * configured transcriber: the note is downloaded into a private temporary
 * folder, the command runs on it (an argument list with `{input}` replaced,
 * never a shell), its standard output is the text, and the folder is
 * deleted. One transcription runs at a time.
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs a program with arguments and a time limit (no shell). Faked in tests. */
export type CommandRunner = (
  program: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<CommandResult>;

export const runCommand: CommandRunner = (program, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      program,
      [...args],
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const timedOut = error !== null && (error as { killed?: boolean }).killed === true;
        const code =
          error === null ? 0 : typeof error.code === "number" ? error.code : error.code ? 127 : 1;
        resolve({
          code,
          stdout: String(stdout),
          stderr: String(stderr) || (error !== null && code === 127 ? error.message : ""),
          timedOut,
        });
      },
    );
  });

/** A transcription that could not run or did not work; the message says why, for the session. */
export class TranscribeError extends Error {
  override name = "TranscribeError";
  /** Whether the transcriber ran and failed (worth storing), as opposed to a refusal before running. */
  constructor(
    message: string,
    readonly ran = false,
  ) {
    super(message);
  }
}

export interface TranscriberOptions {
  config: TranscribeConfig | undefined;
  /** Whether transcription can run now (the managed environment may still be installing). */
  state: () => Promise<TranscriptionState>;
  /** Downloads a Telegram file to a path; returns its size. */
  download: (fileId: string, destination: string) => Promise<number>;
  run?: CommandRunner;
  /** The transcriber command, before `{input}` is replaced (tests and the managed setup). */
  command?: readonly string[];
  log?: (line: string) => void;
}

export class Transcriber {
  readonly #options: TranscriberOptions;
  readonly #run: CommandRunner;
  #queue: Promise<unknown> = Promise.resolve();
  #waiting = 0;

  constructor(options: TranscriberOptions) {
    this.#options = options;
    this.#run = options.run ?? runCommand;
  }

  /** How many transcriptions are running or waiting. */
  get queued(): number {
    return this.#waiting;
  }

  /** Whether a note of this kind and length could be transcribed with the current config. */
  accepts(media: Pick<MediaInfo, "kind" | "duration">, maxMs?: number): boolean {
    return this.#refusal(media, maxMs) === undefined;
  }

  /**
   * Checks that a note can be transcribed, then runs the transcriber (after
   * any already queued). Throws a TranscribeError saying why it cannot or did
   * not work.
   */
  async transcribe(media: MediaInfo): Promise<string> {
    const refusal = this.#refusal(media);
    if (refusal !== undefined) {
      throw new TranscribeError(refusal);
    }
    const state = await this.#options.state();
    if (state !== "ready") {
      throw new TranscribeError(
        state === "installing"
          ? "transcription is still being installed; try again in a few minutes"
          : `transcription is not ready (${state}); see /teleclaude transcription status`,
      );
    }
    this.#waiting += 1;
    const job = this.#queue.then(() => this.#runOne(media));
    this.#queue = job.catch(() => undefined);
    try {
      return await job;
    } finally {
      this.#waiting -= 1;
    }
  }

  #refusal(media: Pick<MediaInfo, "kind" | "duration">, maxMs?: number): string | undefined {
    const config = this.#options.config;
    if (config === undefined) {
      return "transcription is not set up for this bot (see docs/transcription.md)";
    }
    if (media.kind === "video_note") {
      if (!config.videoNotes) {
        return "video notes are not transcribed (set transcribe.video-notes: true to allow it)";
      }
    } else if (media.kind !== "voice") {
      return `a ${media.kind.replace("_", " ")} cannot be transcribed; only voice notes${config.videoNotes ? " and video notes" : ""}`;
    }
    const limit = Math.min(maxMs ?? config.maxDurationMs, config.maxDurationMs);
    if (media.duration !== undefined && media.duration * 1000 > limit) {
      return `the note is ${media.duration} s long; notes over ${Math.round(limit / 1000)} s are not transcribed`;
    }
    return undefined;
  }

  async #runOne(media: MediaInfo): Promise<string> {
    const config = this.#options.config as TranscribeConfig;
    // A note a backfill fetched (`envoy:` file id) comes through the envoy, without the Bot API's limit.
    if (
      media.size !== undefined &&
      media.size > MAX_DOWNLOAD_BYTES &&
      !media.fileId.startsWith("envoy:")
    ) {
      throw new TranscribeError(
        `the note is ${formatBytes(media.size)}; Telegram lets bots download at most 20 MB`,
      );
    }
    // mkdtemp creates the folder readable by this user only.
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-transcribe-"));
    try {
      const input = path.join(dir, `note.${extensionFor(media)}`);
      await this.#options.download(media.fileId, input);
      const [program, ...args] = (this.#options.command ?? transcribeCommand(config)).map((arg) =>
        arg.replaceAll("{input}", input),
      );
      if (program === undefined) {
        throw new TranscribeError("the transcribe command is empty");
      }
      const started = Date.now();
      const result = await this.#run(program, args, config.timeoutMs);
      if (result.timedOut) {
        throw new TranscribeError(
          `the transcriber was stopped after ${Math.round(config.timeoutMs / 1000)} s`,
          true,
        );
      }
      if (result.code !== 0) {
        const detail = result.stderr.trim().split("\n").pop()?.slice(0, 300) ?? "";
        throw new TranscribeError(
          `the transcriber failed (exit ${result.code})${detail ? `: ${detail}` : ""}`,
          true,
        );
      }
      this.#options.log?.(
        `transcribed a ${media.kind.replace("_", " ")} (${media.duration ?? "?"} s) in ${Date.now() - started} ms`,
      );
      return result.stdout.trim();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
