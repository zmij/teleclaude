/**
 * Where telemetry files live and how they are written: a private folder in
 * the user's state directory (it survives reboots, unlike the runtime dir),
 * synchronous appends (the last lines survive a crash), size rotation.
 */
import {
  appendFileSync,
  chmodSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TelemetryConfig } from "../config.js";
import type { LogSink } from "./logger.js";
import { type Attributes, encodeLogLine, type Scope } from "./otlp.js";
import { encodeSpanLine, Tracer } from "./traces.js";

/** The default telemetry folder: `$XDG_STATE_HOME/teleclaude/otel` (macOS `~/Library/Logs/teleclaude/otel`). */
export function defaultTelemetryDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  if (platform === "darwin") {
    return path.join(home, "Library", "Logs", "teleclaude", "otel");
  }
  const base = env.XDG_STATE_HOME || path.join(home, ".local", "state");
  return path.join(base, "teleclaude", "otel");
}

/** The log file of a bot in a telemetry folder; rotated copies add `.1`, `.2`, … */
export function logFilePath(dir: string, bot: string): string {
  return path.join(dir, `${bot}.logs.jsonl`);
}

/** A bot's metrics file (OTLP/JSON metrics snapshots). */
export function metricsFilePath(dir: string, bot: string): string {
  return path.join(dir, `${bot}.metrics.jsonl`);
}

/** A bot's traces file (OTLP/JSON spans). */
export function tracesFilePath(dir: string, bot: string): string {
  return path.join(dir, `${bot}.traces.jsonl`);
}

/**
 * A runner's traces file: `runner-<name>.traces.jsonl`, its name made safe for a file name (a
 * runner is named after its folder, or `--name`).
 */
export function runnerTracesFilePath(dir: string, name: string): string {
  return processTracesFilePath(dir, "runner", name);
}

/** A part of a file name made safe: other characters as `_`, no leading dot, at most 64. */
function safePart(part: string): string {
  return (
    part
      .replace(/[^A-Za-z0-9_.-]/g, "_")
      .replace(/^\.+/, "_")
      .slice(0, 64) || "_"
  );
}

/**
 * The traces file of a process that isn't a bot's switchboard: `<kind>[-<part>…].traces.jsonl`,
 * each part made safe for a file name (`runner-<name>`, `bridge-<bot>-<session>`, `ctl-<bot>`).
 */
export function processTracesFilePath(dir: string, kind: string, ...parts: string[]): string {
  return path.join(dir, `${[kind, ...parts.map(safePart)].join("-")}.traces.jsonl`);
}

/** The custodian's traces file (one custodian per OS user). */
export function custodianTracesFilePath(dir: string): string {
  return path.join(dir, "custodian.traces.jsonl");
}

/** The envoy's traces file (one envoy per OS user). */
export function envoyTracesFilePath(dir: string): string {
  return path.join(dir, "envoy.traces.jsonl");
}

/**
 * The telemetry section whose traces a process that serves several bots writes by (a runner,
 * the custodian): the first of theirs that writes traces; none: it writes none.
 */
export function tracingSection(
  sections: readonly (TelemetryConfig | undefined)[],
): TelemetryConfig | undefined {
  return sections.find((section) => section?.traces === true);
}

export interface FileTracerOptions {
  /** The telemetry section it writes by; none, or traces off: a disabled tracer, no file. */
  telemetry: TelemetryConfig | undefined;
  /** The file in the telemetry folder. */
  file: (dir: string) => string;
  resource: Attributes;
  scope: Scope;
  /** Applied to string attribute values (the logger's token redaction). */
  redact?: (text: string) => string;
  /** Told when the file can't be made (the tracer is disabled then). */
  warn: (line: string) => void;
  /**
   * Other processes write the same file too (one-shot commands: each `ctl` run of a bot): its
   * size is read again before each line, so it rotates at its size whoever wrote it.
   */
  shared?: boolean;
}

/**
 * A tracer writing each finished span as an OTLP/JSON line to a rotating file in the telemetry
 * folder (`telemetry.dir`, the log files' size and count): the switchboard's, a runner's, the
 * custodian's. Off, or the file can't be made: a disabled tracer, and no file.
 */
export function fileTracer(options: FileTracerOptions): Tracer {
  const { telemetry } = options;
  if (telemetry?.traces !== true) {
    return new Tracer({ enabled: false });
  }
  const file = options.file(telemetry.dir ?? defaultTelemetryDir());
  let rotating: RotatingFile;
  try {
    rotating = new RotatingFile({
      file,
      maxBytes: telemetry.logMaxBytes,
      keep: telemetry.logFiles,
      ...(options.shared === true && { shared: true }),
    });
  } catch (error) {
    options.warn(`no telemetry file ${file}: ${(error as Error).message}`);
    return new Tracer({ enabled: false });
  }
  return new Tracer({
    enabled: true,
    ...(options.redact !== undefined && { redact: options.redact }),
    sink: (span) => rotating.append(encodeSpanLine(span, options.resource, options.scope)),
  });
}

/** Creates the folder (0700) if needed and refuses one that isn't a directory. */
export function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
  if ((info.mode & 0o077) !== 0) {
    chmodSync(dir, 0o700);
  }
}

export interface RotatingFileOptions {
  file: string;
  /** Rotate once the file would grow past this many bytes. */
  maxBytes: number;
  /** How many rotated files to keep besides the current one. */
  keep: number;
  /** Other processes append to it too: its size is read again before each line. */
  shared?: boolean;
}

/** Appends lines to a file (0600), rotating it by size. */
export class RotatingFile {
  readonly #options: RotatingFileOptions;
  #size: number;

  constructor(options: RotatingFileOptions) {
    this.#options = options;
    ensurePrivateDir(path.dirname(options.file));
    try {
      this.#size = statSync(options.file).size;
    } catch {
      this.#size = 0;
    }
  }

  append(line: string): void {
    const bytes = Buffer.byteLength(line) + 1;
    if (this.#options.shared === true) {
      try {
        this.#size = statSync(this.#options.file).size;
      } catch {
        this.#size = 0;
      }
    }
    if (this.#size > 0 && this.#size + bytes > this.#options.maxBytes) {
      this.#rotate();
    }
    appendFileSync(this.#options.file, `${line}\n`, { mode: 0o600 });
    this.#size += bytes;
  }

  #rotate(): void {
    const { file, keep } = this.#options;
    if (keep <= 0) {
      rmSync(file, { force: true });
    } else {
      rmSync(`${file}.${keep}`, { force: true });
      for (let i = keep - 1; i >= 1; i--) {
        try {
          renameSync(`${file}.${i}`, `${file}.${i + 1}`);
        } catch {
          // Not there yet.
        }
      }
      try {
        renameSync(file, `${file}.1`);
      } catch {
        // Nothing to rotate.
      }
    }
    this.#size = 0;
  }
}

/** A sink writing OTLP/JSON log lines to a rotating file. */
export function otlpFileSink(file: RotatingFile, resource: Attributes, scope: Scope): LogSink {
  return (record) => file.append(encodeLogLine(record, resource, scope));
}

/** The files of a log, oldest first (rotated copies, then the current one). */
export function logFiles(file: string, keep: number): string[] {
  const files: string[] = [];
  for (let i = keep; i >= 1; i--) {
    files.push(`${file}.${i}`);
  }
  files.push(file);
  return files;
}

/** OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES (key=value,…, percent-decoded) on top of ours. */
export function resourceAttributes(
  base: Attributes,
  env: NodeJS.ProcessEnv = process.env,
): Attributes {
  const extra: Attributes = {};
  for (const pair of (env.OTEL_RESOURCE_ATTRIBUTES ?? "").split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) {
      const key = pair.slice(0, at).trim();
      const raw = pair.slice(at + 1).trim();
      let value = raw;
      try {
        value = decodeURIComponent(raw);
      } catch {
        // Keep it as given.
      }
      if (key !== "") {
        extra[key] = value;
      }
    }
  }
  const service = env.OTEL_SERVICE_NAME?.trim();
  return {
    ...base,
    ...extra,
    ...(service !== undefined && service !== "" && { "service.name": service }),
  };
}
