import type { AlertKind, AlertsConfig } from "../shared/config.js";
import type { SessionEvent } from "../shared/protocol.js";
import type { PollingEnd } from "./telegram.js";

/**
 * Owner alerts: when the switchboard is in trouble (polling stopped, Telegram
 * keeps failing, the transcription install failed, the store doesn't
 * answer), it tells the owner in Telegram even with no session attached,
 * and the attached session too (a `degraded` event).
 *
 * Each kind is a condition that is raised and later cleared. An alert is
 * sent when the condition is raised, unless one of the same kind went out
 * within the cooldown. When it clears, the alert (if it was sent) is edited in
 * place into a one-line recovery, so a short blip leaves one line rather than
 * two messages; only when that edit fails does the line go out as a new
 * (quiet) message. A condition raised again while active sends nothing new.
 * Starts and ends are also noted in the owner's status message, if any.
 */

/** Telegram API errors in the health window (5 minutes) that make an alert. */
export const ALERT_ERROR_THRESHOLD = 10;

/** How often the switchboard re-checks the conditions it can't hear about directly. */
export const ALERT_CHECK_INTERVAL_MS = 60_000;

export interface AlertsDeps {
  config: AlertsConfig;
  /** The bot's canonical name, for the messages. */
  bot: string;
  /**
   * Sends a text to the owner, as an alert or a recovery notice (see
   * NOTICE_POLICY); resolves to the sent message's id, if known.
   */
  send: (text: string, notice: "alert" | "alert-recovered") => Promise<number | undefined>;
  /** Replaces the text of an alert sent earlier; rejects when Telegram refuses. */
  edit: (messageId: number, text: string) => Promise<void>;
  /** Notes a line in the owner's status message, when there is one. */
  note?: (text: string) => void;
  /** Formats a time of day for the one-line recovery (default HH:MM, local time). */
  clock?: (at: number) => string;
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
  /** When the current condition started. */
  raisedAt?: number;
  /** The Telegram message of the current condition's alert, to edit on recovery. */
  messageId?: number | undefined;
}

function timeOfDay(at: number): string {
  return new Date(at).toTimeString().slice(0, 5);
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
    const now = deps.now();
    state.active = true;
    state.detail = detail;
    state.announced = false;
    state.raisedAt = now;
    state.messageId = undefined;
    deps.count(kind, "raised");
    deps.log("warn", "alert.raised", `alert: ${kind}`, kind);
    deps.notify({ type: "degraded", kind, detail });
    if (!deps.config.kinds[kind]) {
      return;
    }
    deps.note?.(`⚠️ ${KIND_LABEL[kind]}`);
    if (state.sentAt !== undefined && now - state.sentAt < deps.config.cooldownMs) {
      deps.count(kind, "suppressed");
      deps.log("info", "alert.suppressed", `alert ${kind} not sent: within its cooldown`, kind);
      return;
    }
    state.sentAt = now;
    state.announced = true;
    state.messageId = await this.#send(kind, alertText(kind, deps.bot, detail), "alert", "sent");
  }

  /**
   * Clears a condition: tells the session, and the owner when they were
   * alerted about it, by turning the alert into a one-line recovery. Nothing
   * happens when it wasn't raised.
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
    if (deps.config.kinds[kind]) {
      deps.note?.(`✅ ${KIND_LABEL[kind]}: over`);
    }
    if (!state.announced) {
      return;
    }
    state.announced = false;
    const clock = deps.clock ?? timeOfDay;
    const line = recoveryLine(
      kind,
      deps.bot,
      clock(state.raisedAt ?? deps.now()),
      clock(deps.now()),
    );
    const messageId = state.messageId;
    state.messageId = undefined;
    if (messageId !== undefined) {
      try {
        await deps.edit(messageId, line);
        deps.count(kind, "recovered");
        return;
      } catch (error) {
        deps.log(
          "info",
          "alert.edit_failed",
          `editing the ${kind} alert failed, sending the recovery instead: ${(error as Error).message}`,
          kind,
        );
      }
    }
    await this.#send(kind, line, "alert-recovered", "recovered");
  }

  async #send(
    kind: AlertKind,
    text: string,
    notice: "alert" | "alert-recovered",
    phase: "sent" | "recovered",
  ): Promise<number | undefined> {
    try {
      const messageId = await this.#deps.send(text, notice);
      this.#deps.count(kind, phase);
      return messageId;
    } catch (error) {
      this.#deps.count(kind, "failed");
      this.#deps.log(
        "warn",
        "alert.failed",
        `sending the ${kind} alert failed: ${(error as Error).message}`,
        kind,
      );
      return undefined;
    }
  }
}

/** A few words naming each kind's condition, for one-line notes. */
const KIND_LABEL: Readonly<Record<AlertKind, string>> = {
  polling: "polling stopped",
  "telegram-errors": "Telegram errors",
  transcription: "voice transcription install failed",
  store: "message store not answering",
};

/**
 * The one line an alert becomes once its condition clears: what it was, from
 * when to when, e.g. "✅ my_bot: Telegram errors 02:35–02:40, recovered".
 */
export function recoveryLine(kind: AlertKind, bot: string, from: string, to: string): string {
  const span = from === to ? from : `${from}–${to}`;
  return `✅ ${bot}: ${KIND_LABEL[kind]} ${span}, recovered`;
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
