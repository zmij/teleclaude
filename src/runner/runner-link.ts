/**
 * The runner's own link to each of its bots (docs/design/headless-runner.md#the-runners-own-link):
 * one connection per bot its config names, held while the runner runs, whether or not it runs a
 * session for that bot or any of its sessions is running. Over it the switchboard reaches the
 * runner itself: spawns, the spawn form's queries (the `/plans` dialogue's custodian among them),
 * the owner's control of its sessions, the extension channel and model calls. It takes no
 * topic and no terminal: the owner's chat is its sessions' links' (link.ts).
 *
 * An older switchboard refuses `runner-link` as unknown: the runner then keeps that connection
 * open without it and asks again once it closes (a restarted, perhaps updated, switchboard);
 * meanwhile its sessions' links carry all this, as before.
 */
import { SwitchboardError } from "../shared/client.js";
import type { ChannelAnswer, PartCallEvent, PartEventEvent } from "../shared/extension-channel.js";
import type { ModelCallEvent, ModelFacts } from "../shared/model-calls.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type {
  BusyReport,
  OtherBusyFolder,
  ProviderModels,
  RunnerExtensionInfo,
  SpawnLifetime,
} from "../shared/spawn.js";
import {
  busyFoldersOf,
  type LinkConnection,
  type ModelCallLink,
  RETRY_DELAYS_MS,
  replyPartCall,
  replySpawn,
  replySpawnQuery,
  type SpawnControlHandler,
  type SpawnHandler,
  type SpawnQueryHandler,
} from "./link.js";

/** One of the runner's bots: its own (no `bot`) or another its config names. */
export interface RunnerLinkBot {
  bot?: string;
  /** Connects to that bot's switchboard, starting it if needed. */
  connect(): Promise<LinkConnection>;
}

export interface RunnerLinkDeps {
  /** The runner's bots, its own first. */
  bots: readonly RunnerLinkBot[];
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  log(line: string): void;
  debug(line: string): void;
}

export interface RunnerLinkOptions {
  /** The link's key (`runner:<id>`), kept in the runner's state so it lasts across restarts. */
  key: string;
  /** The runner's name. */
  name: string;
  spawnDefault?: SpawnLifetime;
  spawnProtocol?: number;
  extensions?: () => RunnerExtensionInfo[];
  busy?: () => BusyReport;
  models?: () => ProviderModels[];
  modelFacts?: () => ModelFacts | undefined;
  /** The ids of the spawns the runner discarded when it started, told on each link. */
  endedSpawns?: readonly string[];
  onSpawn?: SpawnHandler;
  onSpawnQuery?: SpawnQueryHandler;
  onSpawnControl?: SpawnControlHandler;
  onPartCall?: (event: PartCallEvent) => Promise<ChannelAnswer>;
  onPartEvent?: (event: PartEventEvent) => void;
  onBusy?: (folders: OtherBusyFolder[]) => void;
  onModelCall?: (link: ModelCallLink, event: ModelCallEvent) => void;
  onModelCallCancel?: (link: ModelCallLink, call: string) => void;
  onLinkClosed?: (connection: LinkConnection) => void;
}

interface Held {
  readonly bot: string | undefined;
  readonly connect: () => Promise<LinkConnection>;
  /** The connection while the switchboard holds the link. */
  linked: LinkConnection | undefined;
}

/** Whether a refusal is an older switchboard's, which knows no `runner-link`. */
function unknownRequest(error: unknown): boolean {
  return (
    error instanceof SwitchboardError &&
    error.code === "bad-request" &&
    /unknown request type/.test(error.message)
  );
}

export class RunnerLinks {
  readonly #deps: RunnerLinkDeps;
  readonly #options: RunnerLinkOptions;
  readonly #held: readonly Held[];

  constructor(deps: RunnerLinkDeps, options: RunnerLinkOptions) {
    this.#deps = deps;
    this.#options = options;
    this.#held = deps.bots.map((bot) => ({
      bot: bot.bot,
      connect: bot.connect,
      linked: undefined,
    }));
  }

  /** Whether the runner's own bot holds its link now. */
  get linked(): boolean {
    return this.#held[0]?.linked !== undefined;
  }

  /** Keeps every bot's link up until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    await Promise.all(this.#held.map((held) => this.#keep(held, signal)));
  }

  /** How a log line names a bot: nothing for the own bot. */
  #of(held: Held): string {
    return held.bot === undefined ? "" : ` of ${held.bot}`;
  }

  async #keep(held: Held, signal: AbortSignal): Promise<void> {
    let failures = 0;
    let toldOld = false;
    while (!signal.aborted) {
      let connection: LinkConnection | undefined;
      try {
        const opened = await held.connect();
        connection = opened;
        const closed = new Promise<void>((resolve) =>
          opened.onClose(() => {
            this.#options.onLinkClosed?.(opened);
            resolve();
          }),
        );
        opened.onEvent((event) => this.#onEvent(held, opened, event));
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        let older = false;
        try {
          await opened.request(this.#request());
        } catch (error) {
          if (!unknownRequest(error)) {
            throw error;
          }
          older = true;
        }
        if (older) {
          // An older switchboard: its sessions' links carry it all; asked again once it restarts.
          if (!toldOld) {
            toldOld = true;
            this.#deps.log(
              `the switchboard${this.#of(held)} is older and takes no runner link: spawns and /plans reach this runner only through its running sessions there`,
            );
          }
        } else {
          held.linked = opened;
          toldOld = false;
          this.#deps.log(`the runner linked to the switchboard${this.#of(held)}`);
        }
        failures = 0;
        await Promise.race([closed, aborted]);
        held.linked = undefined;
        if (signal.aborted) {
          opened.close();
          return;
        }
        if (!older) {
          this.#deps.log(
            `the runner's link to the switchboard${this.#of(held)} dropped; linking again`,
          );
        }
      } catch (error) {
        held.linked = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(
            `linking the runner to the switchboard${this.#of(held)} failed: ${(error as Error).message}`,
          );
        }
        failures += 1;
      }
      const wait = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)] ?? 1_000;
      await this.#deps.sleep(wait, signal);
    }
  }

  #request(): RequestBody {
    const options = this.#options;
    const modelFacts = options.modelFacts?.();
    const ended = options.endedSpawns ?? [];
    return {
      type: "runner-link" as const,
      sessionId: options.key,
      name: options.name,
      ...(options.spawnDefault !== undefined && { spawnDefault: options.spawnDefault }),
      ...(options.spawnProtocol !== undefined && { spawnProtocol: options.spawnProtocol }),
      ...(options.extensions !== undefined && { extensions: options.extensions() }),
      ...(options.busy !== undefined && { busy: options.busy() }),
      ...(options.models !== undefined && { models: options.models() }),
      ...(modelFacts !== undefined && { modelFacts }),
      ...(ended.length > 0 && { endedSpawns: [...ended] }),
    };
  }

  #onEvent(held: Held, connection: LinkConnection, event: SessionEvent): void {
    const { key } = this.#options;
    const options = this.#options;
    const link: ModelCallLink = {
      connection,
      sessionId: key,
      ...(held.bot !== undefined && { bot: held.bot }),
    };
    if (event.type === "spawn") {
      void replySpawn(connection, key, event, options.onSpawn, this.#deps.log);
    } else if (event.type === "spawn-query" || event.type === "spawn-control") {
      void replySpawnQuery(
        connection,
        key,
        event,
        { query: options.onSpawnQuery, control: options.onSpawnControl },
        this.#deps.debug,
      );
    } else if (event.type === "part-call") {
      void replyPartCall(connection, key, event, options.onPartCall, this.#deps.debug);
    } else if (event.type === "part-event") {
      options.onPartEvent?.(event);
    } else if (event.type === "busy-folders") {
      options.onBusy?.(busyFoldersOf(event.folders));
    } else if (event.type === "model-call") {
      options.onModelCall?.(link, event);
    } else if (event.type === "model-call-cancel") {
      options.onModelCallCancel?.(link, event.call);
    }
  }

  /** Sends a report on every bot's link held now (else it goes with the next `runner-link`). */
  #report(what: string, request: RequestBody): void {
    for (const held of this.#held) {
      held.linked
        ?.request(request)
        .catch((error: unknown) =>
          this.#deps.debug(`reporting the ${what} failed: ${(error as Error).message}`),
        );
    }
  }

  /** The runner's models for spawns changed. */
  reportModels(): void {
    const models = this.#options.models?.();
    if (models !== undefined) {
      this.#report("models", { type: "spawn-models", sessionId: this.#options.key, models });
    }
  }

  /** The runner's model tools changed. */
  reportModelFacts(): void {
    const facts = this.#options.modelFacts?.();
    if (facts !== undefined) {
      this.#report("model tools", {
        type: "model-capabilities",
        sessionId: this.#options.key,
        facts,
      });
    }
  }

  /** The runner's busy folders changed. */
  reportBusy(): void {
    const busy = this.#options.busy?.();
    if (busy !== undefined) {
      this.#report("busy folders", { type: "busy-folders", sessionId: this.#options.key, busy });
    }
  }

  /**
   * An extension part's call to its switchboard part, on the own bot's link. Never rejects: a
   * link that is down, or a switchboard that refuses the request, is `no-head`.
   */
  async partCall(
    extension: string,
    method: string,
    input: unknown,
    timeoutMs: number,
  ): Promise<ChannelAnswer> {
    const connection = this.#held[0]?.linked;
    if (connection === undefined) {
      return { error: "the runner is not linked to its switchboard now", code: "no-head" };
    }
    try {
      const reply = await connection.request({
        type: "part-call",
        sessionId: this.#options.key,
        extension,
        method,
        input,
        timeoutMs,
      });
      return reply.partCall ?? { error: "the switchboard sent no answer", code: "no-head" };
    } catch (error) {
      return {
        error: `the switchboard refused the call: ${(error as Error).message}`.slice(0, 1000),
        code: "no-head",
      };
    }
  }

  /** An extension part's event for its switchboard part; dropped when the own bot's link is down. */
  partEmit(extension: string, event: string, data: unknown): void {
    const connection = this.#held[0]?.linked;
    connection
      ?.request({ type: "part-event", sessionId: this.#options.key, extension, event, data })
      .catch((error: unknown) =>
        this.#deps.debug(`an extension's event was refused: ${(error as Error).message}`),
      );
  }
}
