import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ManagedTranscribeConfig } from "../shared/config.js";
import type { Runner } from "../shared/transcription-env.js";
import { Transcription } from "./transcription.js";

describe("Transcription (sidecar)", () => {
  let root: string;
  let config: ManagedTranscribeConfig;
  let log: string[];
  let release: () => void;
  let failPip: boolean;

  const run: Runner = async (_program, args) => {
    if (args[0] === "-m" && args[1] === "venv") {
      await mkdir(args[2] as string, { recursive: true });
    }
    if (args[0] === "install" && args.includes("faster-whisper==1.2.1")) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (failPip) {
        return { code: 1, stdout: "", stderr: "no network" };
      }
    }
    return { code: 0, stdout: "", stderr: "" };
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "teleclaude-sidecar-whisper-"));
    config = {
      kind: "managed",
      venv: path.join(root, "whisper"),
      model: "tiny",
      device: "cpu",
      gpuLibraries: false,
      videoNotes: false,
      maxDurationMs: 1,
      timeoutMs: 1,
    };
    log = [];
    failPip = false;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("installs a missing environment in the background and reports the progress", async () => {
    const transcription = new Transcription(config, (line) => log.push(line), { run, script: "s" });
    await transcription.start();
    expect(await transcription.state()).toBe("installing");
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await transcription.settled();
    expect(await transcription.state()).toBe("ready");
    expect(log).toContain("transcription: installing faster-whisper");
  });

  it("keeps a failure without retrying", async () => {
    failPip = true;
    const transcription = new Transcription(config, (line) => log.push(line), { run, script: "s" });
    await transcription.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await transcription.settled();
    expect(await transcription.state()).toMatch(
      /^failed: installing faster-whisper failed: no network/,
    );
  });

  it("does not install over a foreign folder, and knows when nothing is configured", async () => {
    await mkdir(config.venv);
    await writeFile(path.join(config.venv, "x"), "y");
    const transcription = new Transcription(config, (line) => log.push(line), { run, script: "s" });
    await transcription.start();
    expect(await transcription.state()).toMatch(/^failed: .* was not created by teleclaude/);

    const off = new Transcription(undefined, () => {});
    await off.start();
    expect(await off.state()).toBe("not-configured");
    const own = new Transcription(
      {
        kind: "command",
        command: ["stt", "{input}"],
        videoNotes: false,
        maxDurationMs: 1,
        timeoutMs: 1,
      },
      () => {},
    );
    await own.start();
    expect(await own.state()).toBe("ready");
  });
});
