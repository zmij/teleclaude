import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acquireLock } from "../switchboard/lock.js";
import type { ManagedTranscribe, TranscribeConfig } from "./config.js";

/**
 * The per-user transcription environment teleclaude manages: a Python virtual
 * environment with faster-whisper and a model, in a folder the config names.
 * teleclaude only ever installs into a missing or empty folder, and only
 * removes a folder that carries its marker file, so it never touches a folder
 * it did not create. Programs run with argument lists, never through a shell.
 */

/** The marker file in a managed environment's folder. */
export const MARKER = ".teleclaude-whisper";

/**
 * The model names faster-whisper 1.2.1 downloads by name, and the Hugging Face
 * repository each comes from (its `utils._MODELS`). Aliases share a repository.
 */
export const WHISPER_MODELS: Readonly<Record<string, string>> = {
  "tiny.en": "Systran/faster-whisper-tiny.en",
  tiny: "Systran/faster-whisper-tiny",
  "base.en": "Systran/faster-whisper-base.en",
  base: "Systran/faster-whisper-base",
  "small.en": "Systran/faster-whisper-small.en",
  small: "Systran/faster-whisper-small",
  "medium.en": "Systran/faster-whisper-medium.en",
  medium: "Systran/faster-whisper-medium",
  "large-v1": "Systran/faster-whisper-large-v1",
  "large-v2": "Systran/faster-whisper-large-v2",
  "large-v3": "Systran/faster-whisper-large-v3",
  large: "Systran/faster-whisper-large-v3",
  "distil-large-v2": "Systran/faster-distil-whisper-large-v2",
  "distil-medium.en": "Systran/faster-distil-whisper-medium.en",
  "distil-small.en": "Systran/faster-distil-whisper-small.en",
  "distil-large-v3": "Systran/faster-distil-whisper-large-v3",
  "distil-large-v3.5": "distil-whisper/distil-large-v3.5-ct2",
  "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
  turbo: "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
};

/** The Hugging Face repository a model name (or a repository id) downloads from. */
export function modelRepo(model: string): string | undefined {
  return WHISPER_MODELS[model] ?? (/^\w[\w.-]*\/\w[\w.-]*$/.test(model) ? model : undefined);
}

/** The folder of a repository in the models cache (Hugging Face's layout). */
function repoFolder(modelsDir: string, repo: string): string {
  return path.join(modelsDir, `models--${repo.replace("/", "--")}`);
}

/** The pinned Python packages (PyAV 16 breaks faster-whisper's audio decoding). */
export const PACKAGES = ["faster-whisper==1.2.1", "av<16"];
/** NVIDIA's CUDA libraries as pip wheels, for the GPU. */
export const GPU_PACKAGES = ["nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"];

export interface Marker {
  status: "installing" | "ready" | "failed";
  model: string;
  gpuLibraries: boolean;
  fasterWhisper?: string;
  installedAt: string;
  error?: string;
}

export type EnvState =
  | { state: "missing" }
  | { state: "empty" }
  | { state: "managed"; marker: Marker }
  /** A folder with content but without teleclaude's marker: never touched. */
  | { state: "foreign" };

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program with arguments (no shell). Faked in tests. */
export type Runner = (program: string, args: readonly string[]) => Promise<RunResult>;

export const runProgram: Runner = (program, args) =>
  new Promise((resolve) => {
    execFile(
      program,
      [...args],
      { maxBuffer: 16 * 1024 * 1024, timeout: 60 * 60 * 1000 },
      (error, stdout, stderr) => {
        const code =
          error === null ? 0 : typeof error.code === "number" ? error.code : error.code ? 127 : 1;
        resolve({
          code,
          stdout: String(stdout),
          stderr: String(stderr) || (error !== null && code === 127 ? error.message : ""),
        });
      },
    );
  });

export class TranscriptionEnvError extends Error {
  override name = "TranscriptionEnvError";
}

export async function envState(dir: string): Promise<EnvState> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { state: "missing" };
    }
    if (code === "ENOTDIR") {
      return { state: "foreign" };
    }
    throw error;
  }
  if (entries.length === 0) {
    return { state: "empty" };
  }
  if (!entries.includes(MARKER)) {
    return { state: "foreign" };
  }
  try {
    const marker = JSON.parse(await readFile(path.join(dir, MARKER), "utf8")) as Marker;
    return { state: "managed", marker };
  } catch {
    // Our marker name with unreadable content: still ours, in an unknown state.
    return {
      state: "managed",
      marker: {
        status: "failed",
        model: "",
        gpuLibraries: false,
        installedAt: "",
        error: "marker unreadable",
      },
    };
  }
}

export interface InstallDeps {
  run?: Runner;
  /** The transcriber script (scripts/transcribe.py). */
  script?: string;
  /** Progress, one short line per step. */
  progress?: (line: string) => void;
  /** Whether this machine has an NVIDIA GPU (for `gpu-libraries: auto`). */
  hasNvidiaGpu?: () => Promise<boolean>;
  /** The Python to create the environment with. */
  python?: string;
}

/**
 * Installs (or completes, or updates) the managed environment. Refuses a
 * folder that has content but no marker, and a concurrent install.
 */
export async function installEnv(
  config: ManagedTranscribe,
  deps: InstallDeps = {},
): Promise<Marker> {
  const run = deps.run ?? runProgram;
  const progress = deps.progress ?? (() => {});
  const python = deps.python ?? "python3";
  const script = deps.script ?? transcriberScript();
  const dir = config.venv;

  const before = await envState(dir);
  if (before.state === "foreign") {
    throw new TranscriptionEnvError(
      `${dir} is not empty and was not created by teleclaude; point transcribe.venv at an empty or missing folder`,
    );
  }
  await mkdir(path.dirname(dir), { recursive: true });
  const lock = await acquireLock(`${dir}.lock`, { isServing: async () => true });
  if (lock === undefined) {
    throw new TranscriptionEnvError(`another process is installing into ${dir}`);
  }
  const gpu =
    config.gpuLibraries === "auto"
      ? config.device !== "cpu" && (await (deps.hasNvidiaGpu ?? hasNvidiaGpu)())
      : config.gpuLibraries;
  const marker: Marker = {
    status: "installing",
    model: config.model,
    gpuLibraries: gpu,
    installedAt: new Date().toISOString(),
  };
  const step = async (
    label: string,
    program: string,
    args: readonly string[],
  ): Promise<RunResult> => {
    progress(label);
    const result = await run(program, args);
    if (result.code !== 0) {
      throw new TranscriptionEnvError(
        `${label} failed: ${lastLines(result.stderr || result.stdout)}`,
      );
    }
    return result;
  };
  try {
    if (before.state !== "managed") {
      const check = await run(python, ["-c", "import venv, ensurepip"]);
      if (check.code !== 0) {
        throw new TranscriptionEnvError(
          `${python} cannot create virtual environments; install python3-venv (Debian/Ubuntu: sudo apt install python3-venv)`,
        );
      }
      await step(`creating the environment in ${dir}`, python, ["-m", "venv", dir]);
      await writeMarker(dir, marker);
    }
    const bin = path.join(dir, "bin");
    await step("installing faster-whisper", path.join(bin, "pip"), [
      "install",
      "--disable-pip-version-check",
      ...PACKAGES,
    ]);
    if (gpu) {
      await step("installing the CUDA libraries (about 2.5 GB)", path.join(bin, "pip"), [
        "install",
        "--disable-pip-version-check",
        ...GPU_PACKAGES,
      ]);
    }
    await step(`downloading the ${config.model} model`, path.join(bin, "python"), [
      script,
      "--download-only",
      "--model",
      config.model,
      "--model-dir",
      path.join(dir, "models"),
    ]);
    const version = await run(path.join(bin, "python"), [
      "-c",
      "import faster_whisper; print(faster_whisper.__version__)",
    ]);
    const ready: Marker = {
      ...marker,
      status: "ready",
      ...(version.code === 0 && { fasterWhisper: version.stdout.trim() }),
    };
    await writeMarker(dir, ready);
    progress("transcription is ready");
    return ready;
  } catch (error) {
    if ((await envState(dir)).state === "managed") {
      await writeMarker(dir, { ...marker, status: "failed", error: (error as Error).message });
    }
    throw error;
  } finally {
    await lock.release();
  }
}

/** A model in the managed environment's models folder. */
export interface DownloadedModel {
  /** Its names (aliases share one download), or its repository id when unknown. */
  names: string[];
  repo: string;
  bytes: number;
  /** Whether the config uses it. */
  configured: boolean;
}

export interface ModelsList {
  venv: string;
  configured: string;
  downloaded: DownloadedModel[];
  /** Every model name teleclaude can download. */
  known: string[];
}

/** The models downloaded into the managed environment, and the ones it can download. */
export async function listModels(config: ManagedTranscribe): Promise<ModelsList> {
  const modelsDir = path.join(config.venv, "models");
  const configuredRepo = modelRepo(config.model);
  const entries = await readdir(modelsDir, { withFileTypes: true }).catch(() => []);
  const downloaded: DownloadedModel[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("models--")) {
      continue;
    }
    const repo = entry.name.slice("models--".length).replace("--", "/");
    const names = Object.keys(WHISPER_MODELS).filter((name) => WHISPER_MODELS[name] === repo);
    downloaded.push({
      names: names.length > 0 ? names : [repo],
      repo,
      bytes: await modelSize(path.join(modelsDir, entry.name)),
      configured: repo === configuredRepo,
    });
  }
  downloaded.sort((a, b) => a.repo.localeCompare(b.repo, "en"));
  return {
    venv: config.venv,
    configured: config.model,
    downloaded,
    known: Object.keys(WHISPER_MODELS),
  };
}

/** Checks a model name for download or removal: only the names faster-whisper knows. */
function knownModel(model: string): string {
  const repo = WHISPER_MODELS[model];
  if (repo === undefined) {
    throw new TranscriptionEnvError(
      `unknown model "${model}"; use one of ${Object.keys(WHISPER_MODELS).join(", ")}`,
    );
  }
  return repo;
}

/** The environment must be installed and ready before models come and go. */
async function readyEnv(dir: string): Promise<void> {
  const state = await envState(dir);
  if (state.state === "foreign") {
    throw new TranscriptionEnvError(`${dir} was not created by teleclaude (no ${MARKER} marker)`);
  }
  if (state.state !== "managed" || state.marker.status !== "ready") {
    throw new TranscriptionEnvError(
      `transcription is not installed in ${dir}; run /teleclaude transcription install first`,
    );
  }
}

const BUSY = "an install, download or removal is running there; try again when it ends";

/**
 * Downloads one more model into the managed environment's models folder,
 * without changing the config. Refuses while an install or another download runs.
 */
export async function downloadModel(
  config: ManagedTranscribe,
  model: string,
  deps: Pick<InstallDeps, "run" | "script" | "progress"> = {},
): Promise<void> {
  knownModel(model);
  const dir = config.venv;
  await readyEnv(dir);
  const lock = await acquireLock(`${dir}.lock`, { isServing: async () => true });
  if (lock === undefined) {
    throw new TranscriptionEnvError(`${dir}: ${BUSY}`);
  }
  try {
    (deps.progress ?? (() => {}))(`downloading the ${model} model`);
    const result = await (deps.run ?? runProgram)(path.join(dir, "bin", "python"), [
      deps.script ?? transcriberScript(),
      "--download-only",
      "--model",
      model,
      "--model-dir",
      path.join(dir, "models"),
    ]);
    if (result.code !== 0) {
      throw new TranscriptionEnvError(
        `downloading ${model} failed: ${lastLines(result.stderr || result.stdout)}`,
      );
    }
  } finally {
    await lock.release();
  }
}

/**
 * Removes a downloaded model (with its aliases, which share the download).
 * Never the configured one. Returns whether there was anything to remove.
 */
export async function removeModel(config: ManagedTranscribe, model: string): Promise<boolean> {
  const repo = knownModel(model);
  if (repo === modelRepo(config.model)) {
    throw new TranscriptionEnvError(
      `${model} is the configured model (transcribe.model: ${config.model}); switch the config to another model first`,
    );
  }
  const dir = config.venv;
  await readyEnv(dir);
  const folder = repoFolder(path.join(dir, "models"), repo);
  if (!existsSync(folder)) {
    return false;
  }
  const lock = await acquireLock(`${dir}.lock`, { isServing: async () => true });
  if (lock === undefined) {
    throw new TranscriptionEnvError(`${dir}: ${BUSY}`);
  }
  try {
    const modelsDir = path.join(dir, "models");
    const used = await linkTargets(folder, modelsDir);
    await rm(folder, { recursive: true, force: true });
    // Newer downloads keep the large files in a shared models/blobs folder and
    // link to them: remove the ones no other model still links to.
    const kept = new Set<string>();
    for (const entry of await readdir(modelsDir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && entry.name.startsWith("models--")) {
        for (const target of await linkTargets(path.join(modelsDir, entry.name), modelsDir)) {
          kept.add(target);
        }
      }
    }
    for (const target of used) {
      if (!kept.has(target)) {
        await rm(target, { force: true });
      }
    }
  } finally {
    await lock.release();
  }
  return true;
}

/** The files inside `within` that symbolic links under `folder` point to. */
async function linkTargets(folder: string, within: string): Promise<Set<string>> {
  const targets = new Set<string>();
  const base = await realpath(within).catch(() => within);
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      const target = await realpath(path.join(entry.parentPath, entry.name)).catch(() => undefined);
      if (target !== undefined && target.startsWith(`${base}${path.sep}`)) {
        targets.add(target);
      }
    }
  }
  return targets;
}

/** Bytes of a downloaded model: its own files, and the shared ones it links to. */
async function modelSize(folder: string): Promise<number> {
  let total = 0;
  const seen = new Set<string>();
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile() || entry.isSymbolicLink()) {
      const file = await realpath(path.join(entry.parentPath, entry.name)).catch(() => undefined);
      if (file === undefined || seen.has(file)) {
        continue;
      }
      seen.add(file);
      const info = await stat(file).catch(() => undefined);
      total += info?.isFile() ? info.size : 0;
    }
  }
  return total;
}

/** Removes the managed environment; refuses a folder without teleclaude's marker. */
export async function uninstallEnv(dir: string): Promise<boolean> {
  const state = await envState(dir);
  if (state.state === "missing") {
    return false;
  }
  if (state.state !== "managed") {
    throw new TranscriptionEnvError(
      `${dir} was not created by teleclaude (no ${MARKER} marker); remove it yourself if you want it gone`,
    );
  }
  const lock = await acquireLock(`${dir}.lock`, { isServing: async () => true });
  if (lock === undefined) {
    throw new TranscriptionEnvError(`an install into ${dir} is running; try again when it ends`);
  }
  try {
    await rm(dir, { recursive: true, force: true });
  } finally {
    await lock.release();
  }
  return true;
}

export interface EnvStatus {
  kind: "managed" | "command" | "not-configured";
  venv?: string;
  state?: EnvState["state"];
  marker?: Marker;
  /** Bytes in the models folder. */
  modelsBytes?: number;
  /** Whether an install holds the lock right now. */
  installing?: boolean;
  command?: readonly string[];
}

export async function envStatus(config: TranscribeConfig | undefined): Promise<EnvStatus> {
  if (config === undefined) {
    return { kind: "not-configured" };
  }
  if (config.kind === "command") {
    return { kind: "command", command: config.command };
  }
  const state = await envState(config.venv);
  const lock = await stat(`${config.venv}.lock`).catch(() => undefined);
  return {
    kind: "managed",
    venv: config.venv,
    state: state.state,
    ...(state.state === "managed" && { marker: state.marker }),
    ...(state.state === "managed" && {
      modelsBytes: await folderSize(path.join(config.venv, "models")),
    }),
    installing: lock !== undefined,
  };
}

/** The command that transcribes `{input}` with this config. */
export function transcribeCommand(
  config: TranscribeConfig,
  script = transcriberScript(),
): string[] {
  if (config.kind === "command") {
    return [...config.command];
  }
  return [
    path.join(config.venv, "bin", "python"),
    script,
    "--model",
    config.model,
    "--model-dir",
    path.join(config.venv, "models"),
    ...(config.device !== "auto" ? ["--device", config.device] : []),
    ...(config.language !== undefined ? ["--language", config.language] : []),
    "{input}",
  ];
}

/**
 * The bundled transcriber: next to the built files in a release
 * (`dist/../scripts/transcribe.py`), or in the checkout when run from source.
 */
export function transcriberScript(from = import.meta.url): string {
  const here = path.dirname(fileURLToPath(from));
  const candidates = [
    path.resolve(here, "..", "scripts", "transcribe.py"),
    path.resolve(here, "..", "..", "scripts", "transcribe.py"),
  ];
  return candidates.find((file) => existsSync(file)) ?? (candidates[0] as string);
}

export async function hasNvidiaGpu(run: Runner = runProgram): Promise<boolean> {
  const result = await run("nvidia-smi", ["-L"]);
  return result.code === 0 && /GPU/.test(result.stdout);
}

async function writeMarker(dir: string, marker: Marker): Promise<void> {
  await writeFile(path.join(dir, MARKER), `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });
}

async function folderSize(dir: string): Promise<number> {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile()) {
      const info = await stat(path.join(entry.parentPath, entry.name)).catch(() => undefined);
      total += info?.size ?? 0;
    }
  }
  return total;
}

function lastLines(text: string): string {
  return text.trim().split("\n").slice(-3).join(" / ").slice(0, 500);
}
