import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { TranscribeConfig } from "../shared/config.js";
import type { MediaInfo } from "./media.js";
import { type CommandResult, Transcriber } from "./transcriber.js";

const config: TranscribeConfig = {
  kind: "command",
  command: ["stt", "{input}"],
  videoNotes: false,
  maxDurationMs: 60_000,
  timeoutMs: 1000,
};
const note = (duration: number): MediaInfo => ({
  kind: "voice",
  fileId: `f${duration}`,
  fileUniqueId: `u${duration}`,
  duration,
});
const download = async (_id: string, destination: string) => {
  await writeFile(destination, "ogg");
  return 3;
};

describe("Transcriber", () => {
  it("runs one transcription at a time", async () => {
    let running = 0;
    let most = 0;
    const transcriber = new Transcriber({
      config,
      state: async () => "ready",
      download,
      run: async (): Promise<CommandResult> => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 20));
        running -= 1;
        return { code: 0, stdout: "text", stderr: "", timedOut: false };
      },
    });
    const texts = await Promise.all([1, 2, 3].map((n) => transcriber.transcribe(note(n))));
    expect(texts).toEqual(["text", "text", "text"]);
    expect(most).toBe(1);
    expect(transcriber.queued).toBe(0);
  });

  it("refuses while the environment is not ready, and kinds it cannot handle", async () => {
    const transcriber = new Transcriber({
      config,
      state: async () => "installing",
      download,
      run: async () => ({ code: 0, stdout: "", stderr: "", timedOut: false }),
    });
    await expect(transcriber.transcribe(note(5))).rejects.toThrow(/still being installed/);
    await expect(
      transcriber.transcribe({ kind: "photo", fileId: "p", fileUniqueId: "q" }),
    ).rejects.toThrow(/cannot be transcribed/);
    expect(transcriber.accepts(note(30), 20_000)).toBe(false);
    expect(transcriber.accepts(note(10), 20_000)).toBe(true);
  });

  it("is off without a config", async () => {
    const transcriber = new Transcriber({
      config: undefined,
      state: async () => "ready",
      download,
    });
    await expect(transcriber.transcribe(note(5))).rejects.toThrow(/not set up/);
  });
});
