import type { SwitchboardConnection } from "../shared/client.js";
import type { SessionEvent } from "../shared/protocol.js";

/**
 * The per-session bridge loop: keeps one registered connection to the bot's
 * switchboard and reports everything to the mod as output lines. When the
 * connection drops (the switchboard exited or restarted), it reconnects and
 * registers again, but never re-attaches: attachment is only ever restored by
 * an explicit connect.
 */

/** Lines the bridge writes for the mod, one JSON value each. */
export type BridgeOutput =
  /**
   * The bot this bridge serves, first: `remote` for another OS user's switchboard
   * (on this host or over ssh), which this session never starts, so it waits
   * for it however long it is away.
   */
  | { type: "target"; bot: string; remote: boolean }
  /** Registered with the switchboard; `reconnect` is true after a lost connection. */
  | { type: "ready"; bot: string; reconnect: boolean }
  | { type: "event"; event: SessionEvent }
  /** The connection to the switchboard dropped; the bridge is reconnecting. */
  | { type: "switchboard-lost" }
  | { type: "error"; message: string };

/** What the bridge uses of its connection (a runner's is traced: src/runner/traces.ts). */
export type BridgeConnection = Pick<
  SwitchboardConnection,
  "request" | "onEvent" | "onClose" | "close"
>;

export interface BridgeOptions {
  bot: string;
  sessionId: string;
  label: string;
  /** Connects to the switchboard, starting it if needed. */
  connect: () => Promise<BridgeConnection>;
  emit: (output: BridgeOutput) => void;
  /** Called with each connection once it registered (the periodic facts report over it). */
  onRegistered?: (connection: BridgeConnection) => void;
  /** Waits between reconnection attempts, growing up to the last value. */
  retryDelaysMs?: readonly number[];
  signal?: AbortSignal;
}

const DEFAULT_RETRY_DELAYS_MS = [250, 1000, 2000, 5000, 10_000];

/**
 * For another OS user's switchboard, which may be down for maintenance or
 * restarted on its owner's cadence: retried for good, backing off to a
 * minute (each try over ssh is a login).
 */
export const REMOTE_RETRY_DELAYS_MS = [250, 1000, 2000, 5000, 10_000, 30_000, 60_000];

export async function runBridge(options: BridgeOptions): Promise<void> {
  const { bot, sessionId, label, emit, signal } = options;
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let registeredBefore = false;
  let failures = 0;

  while (!signal?.aborted) {
    let connection: BridgeConnection | undefined;
    try {
      connection = await options.connect();
      const closed = new Promise<void>((resolve) => connection?.onClose(resolve));
      connection.onEvent((event) => emit({ type: "event", event }));
      await connection.request({ type: "register", sessionId, label });
      emit({ type: "ready", bot, reconnect: registeredBefore });
      options.onRegistered?.(connection);
      registeredBefore = true;
      failures = 0;

      const aborted = new Promise<void>((resolve) =>
        signal?.addEventListener("abort", () => resolve(), { once: true }),
      );
      await Promise.race([closed, aborted]);
      if (signal?.aborted) {
        connection.close();
        return;
      }
      emit({ type: "switchboard-lost" });
    } catch (error) {
      connection?.close();
      // Report the first failure of a streak, not every retry.
      if (failures === 0) {
        emit({ type: "error", message: (error as Error).message });
      }
      failures++;
    }
    const wait = delays[Math.min(failures, delays.length - 1)] ?? 1000;
    await sleep(wait, signal);
  }
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
