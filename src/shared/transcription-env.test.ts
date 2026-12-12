import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ManagedTranscribeConfig } from "./config.js";
import {
  downloadModel,
  envState,
  envStatus,
  installEnv,
  listModels,
  MARKER,
  modelRepo,
  type Runner,
  removeModel,
  transcribeCommand,
  transcriberScript,
  uninstallEnv,
  WHISPER_MODELS,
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

  describe("models", () => {
    const ready = async (): Promise<void> => {
      await mkdir(path.join(venv, "models"), { recursive: true });
      await writeFile(path.join(venv, MARKER), JSON.stringify({ status: "ready", model: "tiny" }));
    };
    const fakeModel = async (repo: string, bytes: number): Promise<string> => {
      const folder = path.join(venv, "models", `models--${repo.replace("/", "--")}`);
      await mkdir(path.join(folder, "blobs"), { recursive: true });
      await writeFile(path.join(folder, "blobs", "model.bin"), "x".repeat(bytes));
      return folder;
    };

    it("maps model names to their repositories, aliases included", () => {
      expect(modelRepo("small")).toBe("Systran/faster-whisper-small");
      expect(modelRepo("turbo")).toBe(modelRepo("large-v3-turbo"));
      expect(modelRepo("someone/custom-ct2")).toBe("someone/custom-ct2");
      expect(modelRepo("../etc")).toBeUndefined();
      expect(Object.keys(WHISPER_MODELS)).toContain("distil-large-v3.5");
    });

    it("lists the downloaded models with sizes, aliases and the configured one", async () => {
      await ready();
      await fakeModel("mobiuslabsgmbh/faster-whisper-large-v3-turbo", 300);
      await fakeModel("Systran/faster-whisper-tiny", 100);
      await fakeModel("someone/custom-ct2", 10);
      await writeFile(path.join(venv, "models", "CACHEDIR.TAG"), "");
      const list = await listModels(config({ model: "turbo" }));
      expect(list.configured).toBe("turbo");
      expect(list.downloaded).toEqual([
        {
          names: ["large-v3-turbo", "turbo"],
          repo: "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
          bytes: 300,
          configured: true,
        },
        { names: ["someone/custom-ct2"], repo: "someone/custom-ct2", bytes: 10, configured: false },
        { names: ["tiny"], repo: "Systran/faster-whisper-tiny", bytes: 100, configured: false },
      ]);
      expect(list.known).toContain("small");
    });

    it("lists nothing when the models folder is missing", async () => {
      const list = await listModels(config());
      expect(list.downloaded).toEqual([]);
    });

    it("downloads a known model with an argument list, under the lock", async () => {
      await ready();
      const progress: string[] = [];
      await downloadModel(config(), "small", {
        run,
        script: "/plugin/scripts/transcribe.py",
        progress: (line) => progress.push(line),
      });
      expect(calls).toEqual([
        [
          path.join(venv, "bin", "python"),
          "/plugin/scripts/transcribe.py",
          "--download-only",
          "--model",
          "small",
          "--model-dir",
          path.join(venv, "models"),
        ],
      ]);
      expect(progress).toEqual(["downloading the small model"]);
      await expect(envStatus(config())).resolves.toMatchObject({ installing: false });
    });

    it("refuses unknown names, a missing or unfinished environment, and a running job", async () => {
      await expect(downloadModel(config(), "huge", { run })).rejects.toThrow(/unknown model/);
      await expect(downloadModel(config(), "small; rm -rf ~", { run })).rejects.toThrow(
        /unknown model/,
      );
      await expect(downloadModel(config(), "small", { run })).rejects.toThrow(/not installed/);
      await mkdir(venv, { recursive: true });
      await writeFile(path.join(venv, MARKER), JSON.stringify({ status: "failed", model: "tiny" }));
      await expect(downloadModel(config(), "small", { run })).rejects.toThrow(/not installed/);
      await ready();
      await writeFile(`${venv}.lock`, String(process.pid));
      await expect(downloadModel(config(), "small", { run })).rejects.toThrow(/is running/);
      expect(calls).toEqual([]);
    });

    it("reports a failed download", async () => {
      await ready();
      failOn = "--download-only";
      await expect(downloadModel(config(), "small", { run, script: "s" })).rejects.toThrow(
        /downloading small failed: boom/,
      );
    });

    it("never refuses a foreign folder quietly", async () => {
      await mkdir(venv, { recursive: true });
      await writeFile(path.join(venv, "notes.txt"), "mine");
      await expect(downloadModel(config(), "small", { run })).rejects.toThrow(/not created by/);
      await expect(removeModel(config(), "small")).rejects.toThrow(/not created by/);
    });

    it("removes a downloaded model but never the configured one", async () => {
      await ready();
      const small = await fakeModel("Systran/faster-whisper-small", 10);
      const turbo = await fakeModel("mobiuslabsgmbh/faster-whisper-large-v3-turbo", 10);
      await expect(removeModel(config({ model: "large-v3-turbo" }), "turbo")).rejects.toThrow(
        /configured model/,
      );
      expect(await removeModel(config({ model: "turbo" }), "small")).toBe(true);
      expect(await envState(small)).toEqual({ state: "missing" });
      expect(await removeModel(config({ model: "turbo" }), "small")).toBe(false);
      expect(await envState(turbo)).not.toEqual({ state: "missing" });
    });
  });

  it("counts and removes shared blobs a model links to, keeping ones still used", async () => {
    await mkdir(path.join(venv, "models", "blobs", "aa"), { recursive: true });
    await writeFile(path.join(venv, MARKER), JSON.stringify({ status: "ready", model: "tiny" }));
    const shared = path.join(venv, "models", "blobs", "aa", "shared");
    const own = path.join(venv, "models", "blobs", "aa", "own");
    await writeFile(shared, "s".repeat(50));
    await writeFile(own, "o".repeat(200));
    const link = async (repo: string, name: string, target: string): Promise<void> => {
      const blobs = path.join(venv, "models", `models--${repo.replace("/", "--")}`, "blobs");
      await mkdir(blobs, { recursive: true });
      await symlink(path.relative(blobs, target), path.join(blobs, name));
    };
    await link("Systran/faster-whisper-small", "a", own);
    await link("Systran/faster-whisper-small", "b", shared);
    await link("Systran/faster-whisper-tiny", "c", shared);
    const list = await listModels(config());
    expect(list.downloaded.map((model) => [model.names[0], model.bytes])).toEqual([
      ["small", 250],
      ["tiny", 50],
    ]);
    expect(await removeModel(config(), "small")).toBe(true);
    expect(await envState(own)).toEqual({ state: "missing" });
    expect(await readFile(shared, "utf8")).toHaveLength(50);
  });

  it("finds the bundled script next to the build, or in the checkout", () => {
    expect(transcriberScript()).toBe(
      path.resolve(import.meta.dirname, "../../scripts/transcribe.py"),
    );
  });
});
