import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ManagedTranscribeConfig } from "./config.js";
import {
  envState,
  envStatus,
  installEnv,
  MARKER,
  type Runner,
  transcribeCommand,
  transcriberScript,
  uninstallEnv,
} from "./transcription-env.js";

describe("managed transcription environment", () => {
  let root: string;
  let venv: string;
  let calls: string[][];
  let failOn: string | undefined;

  // Stands in for python and pip: creates the folder on `-m venv`, fails where asked.
  const run: Runner = async (program, args) => {
    calls.push([program, ...args]);
    if (failOn !== undefined && [program, ...args].join(" ").includes(failOn)) {
      return { code: 1, stdout: "", stderr: `boom: ${failOn}` };
    }
    if (args[0] === "-m" && args[1] === "venv") {
      await mkdir(args[2] as string, { recursive: true });
    }
    return { code: 0, stdout: args.includes("-c") ? "1.2.1\n" : "", stderr: "" };
  };

  const config = (extra: Partial<ManagedTranscribeConfig> = {}): ManagedTranscribeConfig => ({
    kind: "managed",
    venv,
    model: "tiny",
    device: "auto",
    gpuLibraries: "auto",
    videoNotes: false,
    maxDurationMs: 600_000,
    timeoutMs: 300_000,
    ...extra,
  });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "teleclaude-whisper-"));
    venv = path.join(root, "whisper");
    calls = [];
    failOn = undefined;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("tells missing, empty, managed and foreign folders apart", async () => {
    expect(await envState(venv)).toEqual({ state: "missing" });
    await mkdir(venv);
    expect(await envState(venv)).toEqual({ state: "empty" });
    await writeFile(path.join(venv, "notes.txt"), "mine");
    expect(await envState(venv)).toEqual({ state: "foreign" });
    await writeFile(path.join(venv, MARKER), JSON.stringify({ status: "ready", model: "tiny" }));
    expect(await envState(venv)).toMatchObject({ state: "managed", marker: { status: "ready" } });
  });

  it("installs step by step with argument lists, the GPU libraries only with a GPU", async () => {
    const progress: string[] = [];
    const marker = await installEnv(config(), {
      run,
      script: "/plugin/scripts/transcribe.py",
      hasNvidiaGpu: async () => true,
      progress: (line) => progress.push(line),
    });
    expect(marker).toMatchObject({
      status: "ready",
      model: "tiny",
      gpuLibraries: true,
      fasterWhisper: "1.2.1",
    });
    expect(calls.slice(0, 5)).toEqual([
      ["python3", "-c", "import venv, ensurepip"],
      ["python3", "-m", "venv", venv],
      [
        path.join(venv, "bin/pip"),
        "install",
        "--disable-pip-version-check",
        "faster-whisper==1.2.1",
        "av<16",
      ],
      [
        path.join(venv, "bin/pip"),
        "install",
        "--disable-pip-version-check",
        "nvidia-cublas-cu12",
        "nvidia-cudnn-cu12==9.*",
      ],
      [
        path.join(venv, "bin/python"),
        "/plugin/scripts/transcribe.py",
        "--download-only",
        "--model",
        "tiny",
        "--model-dir",
        path.join(venv, "models"),
      ],
    ]);
    expect(progress.at(-1)).toBe("transcription is ready");
    expect(JSON.parse(await readFile(path.join(venv, MARKER), "utf8"))).toMatchObject({
      status: "ready",
    });

    calls = [];
    await rm(venv, { recursive: true });
    await installEnv(config(), { run, script: "s", hasNvidiaGpu: async () => false });
    expect(calls.some((call) => call.includes("nvidia-cublas-cu12"))).toBe(false);
    calls = [];
    await rm(venv, { recursive: true });
    await installEnv(config({ device: "cpu" }), {
      run,
      script: "s",
      hasNvidiaGpu: async () => true,
    });
    expect(calls.some((call) => call.includes("nvidia-cublas-cu12"))).toBe(false);
  });

  it("says to install python3-venv when Python cannot make environments", async () => {
    failOn = "import venv";
    await expect(installEnv(config(), { run, script: "s" })).rejects.toThrow(
      /install python3-venv/,
    );
    expect(await envState(venv)).toEqual({ state: "missing" });
  });

  it("marks a failed install so it can be retried or removed", async () => {
    failOn = "faster-whisper";
    await expect(
      installEnv(config(), { run, script: "s", hasNvidiaGpu: async () => false }),
    ).rejects.toThrow(/installing faster-whisper failed: boom/);
    expect(await envState(venv)).toMatchObject({ state: "managed", marker: { status: "failed" } });

    failOn = undefined;
    calls = [];
    await installEnv(config(), { run, script: "s", hasNvidiaGpu: async () => false });
    // Retrying a managed folder does not create the environment again.
    expect(calls.some((call) => call.includes("venv") && call.includes("-m"))).toBe(false);
    expect(await envState(venv)).toMatchObject({ marker: { status: "ready" } });
  });

  it("never installs into or removes a folder it did not create", async () => {
    await mkdir(venv);
    await writeFile(path.join(venv, "important.txt"), "keep me");
    await expect(installEnv(config(), { run, script: "s" })).rejects.toThrow(
      /not created by teleclaude/,
    );
    await expect(uninstallEnv(venv)).rejects.toThrow(/not created by teleclaude/);
    expect(await readFile(path.join(venv, "important.txt"), "utf8")).toBe("keep me");
  });

  it("removes a managed environment, and reports a missing one", async () => {
    await installEnv(config(), { run, script: "s", hasNvidiaGpu: async () => false });
    await mkdir(path.join(venv, "models"), { recursive: true });
    await writeFile(path.join(venv, "models", "model.bin"), "x".repeat(1000));
    expect(await envStatus(config())).toMatchObject({
      kind: "managed",
      state: "managed",
      modelsBytes: 1000,
      installing: false,
    });
    expect(await uninstallEnv(venv)).toBe(true);
    expect(await envState(venv)).toEqual({ state: "missing" });
    expect(await uninstallEnv(venv)).toBe(false);
  });

  it("refuses a second install while one holds the lock", async () => {
    await writeFile(`${venv}.lock`, String(process.pid));
    await expect(installEnv(config(), { run, script: "s" })).rejects.toThrow(
      /another process is installing/,
    );
    await expect(envStatus(config())).resolves.toMatchObject({ installing: true });
  });

  it("builds the transcribe command for the managed environment or the user's own", () => {
    expect(
      transcribeCommand(config({ device: "cuda", language: "ru" }), "/p/transcribe.py"),
    ).toEqual([
      path.join(venv, "bin/python"),
      "/p/transcribe.py",
      "--model",
      "tiny",
      "--model-dir",
      path.join(venv, "models"),
      "--device",
      "cuda",
      "--language",
      "ru",
      "{input}",
    ]);
    expect(
      transcribeCommand({
        kind: "command",
        command: ["stt", "{input}"],
        videoNotes: false,
        maxDurationMs: 1,
        timeoutMs: 1,
      }),
    ).toEqual(["stt", "{input}"]);
  });

  it("finds the bundled script next to the build, or in the checkout", () => {
    expect(transcriberScript()).toBe(
      path.resolve(import.meta.dirname, "../../scripts/transcribe.py"),
    );
  });
});
