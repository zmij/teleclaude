import { stat } from "node:fs/promises";
import type { TranscribeConfig } from "../shared/config.js";
import { envState, type InstallDeps, installEnv } from "../shared/transcription-env.js";

/**
 * The switchboard's view of transcription: whether it can run, and the one-off
 * background install of the managed environment when its folder is missing
 * or empty. A failed install is not retried until the next start (or an
 * explicit install command).
 */
export type TranscriptionState =
  | "not-configured"
  | "not-installed"
  | "installing"
  | "ready"
  | `failed: ${string}`;

export class Transcription {
  readonly #config: TranscribeConfig | undefined;
  readonly #log: (line: string) => void;
  readonly #deps: InstallDeps;
  #installing: Promise<void> | undefined;
  #state: TranscriptionState = "not-configured";

  constructor(
    config: TranscribeConfig | undefined,
    log: (line: string) => void,
    deps: InstallDeps = {},
  ) {
    this.#config = config;
    this.#log = log;
    this.#deps = deps;
  }

  /** Works out the state, and installs in the background when the folder is missing or empty. */
  async start(): Promise<void> {
    const config = this.#config;
    if (config === undefined) {
      this.#state = "not-configured";
      return;
    }
    if (config.kind === "command") {
      this.#state = "ready";
      return;
    }
    const current = await envState(config.venv);
    if (current.state === "missing" || current.state === "empty") {
      this.#state = "installing";
      this.#log(`transcription: installing into ${config.venv}`);
      this.#installing = installEnv(config, {
        ...this.#deps,
        progress: (line) => this.#log(`transcription: ${line}`),
      }).then(
        () => {
          this.#state = "ready";
        },
        (error: unknown) => {
          this.#state = `failed: ${(error as Error).message}`;
          this.#log(`transcription: install failed: ${(error as Error).message}`);
        },
      );
      return;
    }
    this.#state = await this.#stateOf(config.venv);
  }

  /** The current state; re-read from disk unless an install runs here. */
  async state(): Promise<TranscriptionState> {
    const config = this.#config;
    if (config === undefined || config.kind === "command" || this.#installing === undefined) {
      if (config?.kind === "managed") {
        this.#state = await this.#stateOf(config.venv);
      }
      return this.#state;
    }
    return this.#state;
  }

  /** Resolves when a background install (if any) has ended; for tests and shutdown. */
  async settled(): Promise<void> {
    await this.#installing;
  }

  async #stateOf(dir: string): Promise<TranscriptionState> {
    const current = await envState(dir);
    switch (current.state) {
      case "missing":
      case "empty":
        return "not-installed";
      case "foreign":
        return `failed: ${dir} was not created by teleclaude`;
      case "managed": {
        const { marker } = current;
        if (marker.status === "ready") {
          return "ready";
        }
        if (marker.status === "failed") {
          return `failed: ${marker.error ?? "unknown error"}`;
        }
        // An install elsewhere (ctl) holds the lock while it runs; without it, one was interrupted.
        const locked = await stat(`${dir}.lock`).catch(() => undefined);
        return locked !== undefined ? "installing" : "failed: an install was interrupted";
      }
    }
  }
}
