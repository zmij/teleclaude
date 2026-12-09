import type { AlertKind, AlertsConfig } from "../shared/config.js";
import type { SessionEvent } from "../shared/protocol.js";
import type { PollingEnd } from "./telegram.js";

/**
 * Owner alerts: when the sidecar is in trouble (polling stopped, Telegram
 * keeps failing, the transcription install failed, the store doesn't
 * answer), it tells the owner in Telegram even with no session attached,
 * and the attached session too (a `degraded` event).
 *
 * Each kind is a condition that is raised and later cleared. An alert is
 * sent when the condition is raised, unless one of the same kind went out
 * within the cooldown; a recovery message follows when it clears, if its
 * alert was sent. A condition raised again while active sends nothing new.
 */

/** Telegram API errors in the health window (5 minutes) that make an alert. */
export const ALERT_ERROR_THRESHOLD = 10;

/** How often the sidecar re-checks the conditions it can't hear about directly. */
export const ALERT_CHECK_INTERVAL_MS = 60_000;

export interface AlertsDeps {
  config: AlertsConfig;
  /** The bot's canonical name, for the messages. */
  bot: string;
  /** Sends a text to the owner, as an alert or a recovery notice (see NOTICE_POLICY). */
  send: (text: string, notice: "alert" | "alert-recovered") => Promise<void>;
  /** Tells the attached session, if any. */
  notify: (event: SessionEvent) => void;
  /** Structured log records (OpenTelemetry). */
  log: (level: "info" | "warn", event: string, body: string, kind: AlertKind) => void;
  /** Counts each phase of an alert. */
  count: (
    kind: AlertKind,
    phase: "raised" | "sent" | "suppressed" | "recovered" | "failed",
  ) => void;
  now: () => number;
}

interface KindState {
  active: boolean;
  detail?: string;
  /** Whether the owner was told about the current condition (so a recovery follows). */
  announced: boolean;
  /** When an alert of this kind was last sent. */
  sentAt?: number;
}

export class Alerts {
  readonly #deps: AlertsDeps;
  readonly #state = new Map<AlertKind, KindState>();

  constructor(deps: AlertsDeps) {
    this.#deps = deps;
  }

  /** Whether a kind's condition is raised. */
  active(kind: AlertKind): boolean {
    return this.#state.get(kind)?.active === true;
  }

  /**
   * Raises a condition: tells the session and logs it every time it starts,
   * and alerts the owner unless the kind is off or within its cooldown.
   * Resolves once the alert went out (or failed); never rejects.
   */
  async raise(kind: AlertKind, detail: string): Promise<void> {
    const state = this.#state.get(kind) ?? { active: false, announced: false };
    this.#state.set(kind, state);
    if (state.active) {
      state.detail = detail;
      return;
    }
    const deps = this.#deps;
    state.active = true;
    state.detail = detail;
    state.announced = false;
    deps.count(kind, "raised");
    deps.log("warn", "alert.raised", `alert: ${kind}`, kind);
    deps.notify({ type: "degraded", kind, detail });
    if (!deps.config.kinds[kind]) {
      return;
    }
    const now = deps.now();
    if (state.sentAt !== undefined && now - state.sentAt < deps.config.cooldownMs) {
      deps.count(kind, "suppressed");
      deps.log("info", "alert.suppressed", `alert ${kind} not sent: within its cooldown`, kind);
      return;
    }
    state.sentAt = now;
    state.announced = true;
    await this.#send(kind, alertText(kind, deps.bot, detail), "alert", "sent");
  }

  /**
   * Clears a condition: tells the session, and the owner when they were
   * alerted about it. Nothing happens when it wasn't raised.
   */
  async clear(kind: AlertKind): Promise<void> {
    const state = this.#state.get(kind);
    if (state === undefined || !state.active) {
      return;
    }
    const deps = this.#deps;
    state.active = false;
    deps.log("info", "alert.cleared", `alert cleared: ${kind}`, kind);
    deps.notify({ type: "degraded", kind, detail: recoveryText(kind, deps.bot), recovered: true });
    if (state.announced) {
      state.announced = false;
      await this.#send(kind, recoveryText(kind, deps.bot), "alert-recovered", "recovered");
    }
  }

  async #send(
    kind: AlertKind,
    text: string,
    notice: "alert" | "alert-recovered",
    phase: "sent" | "recovered",
  ): Promise<void> {
    try {
      await this.#deps.send(text, notice);
      this.#deps.count(kind, phase);
    } catch (error) {
      this.#deps.count(kind, "failed");
      this.#deps.log(
        "warn",
        "alert.failed",
        `sending the ${kind} alert failed: ${(error as Error).message}`,
        kind,
      );
    }
  }
}

/** What the owner reads when a condition starts. */
export function alertText(kind: AlertKind, bot: string, detail: string): string {
  switch (kind) {
    case "polling":
      return `⚠️ ${bot} stopped receiving Telegram messages: ${detail}. Messages to it wait until polling resumes (/teleclaude resume ${bot} in Claude Code).`;
    case "telegram-errors":
      return `⚠️ ${bot} keeps failing to talk to Telegram: ${detail}. /teleclaude logs ${bot} in Claude Code shows more.`;
    case "transcription":
      return `⚠️ ${bot}: installing voice transcription failed: ${detail}. Try again with /teleclaude transcription install ${bot}.`;
    case "store":
      return `⚠️ ${bot}: its message store does not answer, so messages may not be kept or found. /teleclaude doctor in Claude Code checks the setup.`;
  }
}

/** Why polling stopped, as the polling alert puts it. */
export function pollingStopDetail(end: Exclude<PollingEnd, { kind: "stopped" }>): string {
  switch (end.kind) {
    case "conflict":
      return "another program polls the same bot";
    case "unauthorized":
      return "Telegram refused the bot's token";
    case "error":
      return end.message;
  }
}

/** What the owner reads when it clears. */
export function recoveryText(kind: AlertKind, bot: string): string {
  switch (kind) {
    case "polling":
      return `✅ ${bot} receives Telegram messages again.`;
    case "telegram-errors":
      return `✅ ${bot} talks to Telegram without errors again.`;
    case "transcription":
      return `✅ ${bot}: voice transcription is ready.`;
    case "store":
      return `✅ ${bot}: its message store answers again.`;
  }
}
