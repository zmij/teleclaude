import { randomBytes } from "node:crypto";
import type { TgEntity } from "../shared/format.js";
import {
  configGrantFor,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  type GrantFor,
  type GrantSubject,
  type GrantsConfig,
  grantForOf,
  isCapability,
} from "../shared/grants.js";
import type { PersonAttribution, WorkAttribution } from "../shared/session-trust.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { UsageTrigger } from "../shared/usage-trigger.js";
import type { GrantSource, GrantStore, GrantVerdict } from "./grant-store.js";
import { PREVIEW_SHOWN } from "./permission-relay.js";
import type { CallbackPress, TelegramPort } from "./telegram.js";

/**
 * Per-user grants (docs/design/model-tools.md#permission-per-user-grants): a
 * model tool's call is checked here, in this order: a call for a peer bot is
 * denied; a stored denial denies; a stored grant or a matching `grants:`
 * entry allows; else the owner is asked in their private chat, with Allow
 * once, Allow always, Deny and Deny always. Only the owner's press counts;
 * the buttons carry a nonce. A prompt left unanswered for its timeout is a
 * soft deny: nothing is stored, and the next call asks again. There is no
 * exception for the owner: their own calls are asked about too.
 *
 * Prompts live in memory: a switchboard that stops refuses the calls still
 * waiting, and a press on a prompt it no longer knows only takes its buttons off.
 */

/** How a check ended. */
export type PermissionOutcome = "allowed" | "denied" | "timed-out";

/** Why a check ended so. */
export type PermissionReason =
  /** A `grants:` entry of the config allowed it. */
  | "config"
  /** A grant the owner gave before allowed it. */
  | "grant"
  /** The owner allowed it now: this once, or always. */
  | "allowed-once"
  | "allowed-always"
  /** The work is a peer bot's: never asked. */
  | "peer-bot"
  /** A denial the owner gave before. */
  | "denial"
  /** The owner denied it now: this once, or always. */
  | "denied-once"
  | "denied-always"
  /** The owner did not answer in time (a soft deny: nothing stored). */
  | "timeout"
  /** The bot has no owner to ask. */
  | "no-owner"
  /** Asking the owner failed. */
  | "failed"
  /** The switchboard stopped while the prompt waited. */
  | "stopped"
  /** The capability is not one teleclaude knows. */
  | "unknown-capability"
  /** Nothing tells whom the call is for (the calling session is not attached). */
  | "unattributed";

/** What a check came to, with the reason and whom the call was for, in words. */
export interface PermissionVerdict {
  outcome: PermissionOutcome;
  reason: PermissionReason;
  /** One line saying why, for the session or the person (no prompt text in it). */
  text: string;
  /** Whom the call was attributed to, in words ("Ann (@ann, 1234)", "timer tm-…"). */
  for: string;
  /**
   * The call as the switchboard attributed it, when it could (an extension passes it on to the
   * result, the cap hook and the metering): whom the work is for, its role, what started it.
   */
  call?: CheckedCall;
}

/** Whom a checked call was for, from the switchboard's own records. */
export interface CheckedCall {
  attribution: WorkAttribution;
  role?: string;
  trigger: UsageTrigger;
}

/**
 * What the caller shows the owner about the call: what it is (`🎨 Image`),
 * short details (`1024x1024`, `1 image`), and the request's text (a prompt),
 * shown as data, shortened, in a collapsed quote. All of it is data.
 */
export interface PermissionAsk {
  what: string;
  details?: readonly string[];
  preview?: string;
}

/** Where a call comes from: a session (its name and roles) or an app. */
export type GrantCallSource =
  | { kind: "session"; name: string; roles: readonly string[] }
  | { kind: "app"; id: string; title: string };

/** A call to check, attributed by the switchboard, never by the caller. */
export interface GrantCall {
  capability: string;
  attribution: WorkAttribution;
  /** The role the work is for. */
  role?: string;
  /** The calling session's sandbox profile. */
  sandbox?: string;
  /** The sandbox session's creator, in a `per: creator` profile: the prompt names them. */
  sandboxCreator?: number;
  source: GrantCallSource;
  ask: PermissionAsk;
  /** How long the prompt waits (default 5 minutes). */
  timeoutMs?: number;
  /** The thread of the owner's private chat the prompt goes to (a session's own topic). */
  threadId?: number;
}

export interface GrantGateDeps {
  telegram: Pick<TelegramPort, "send" | "answerCallback" | "removeButtons" | "callApi">;
  ownerId: number;
  store: Pick<GrantStore, "get" | "put">;
  /** The config's grants as the switchboard runs them now. */
  config: () => GrantsConfig | undefined;
  /** A person's name and username, where the bot knows them. */
  person?: (userId: number) => { name?: string; username?: string } | undefined;
  log: (line: string) => void;
  /** Records a prompt sent to the owner in the bot's history, as the switchboard's message. */
  recordSent?: (sent: { threadId?: number; messageIds: number[]; text: string }) => void;
  /** Records a prompt's edit with its verdict in the bot's history. */
  recordEdit?: (messageId: number, text: string) => void;
  /** Structured events: ids, capabilities, outcomes and timings; never a call's text. */
  events?: Logger;
  now?: () => number;
}

/** The longest name a button carries. */
const BUTTON_NAME = 24;

interface Pending {
  id: number;
  nonce: string;
  messageId: number;
  call: GrantCall;
  subject?: GrantSubject;
  /** The prompt as asked, for the verdict that replaces it. */
  lines: { head: string; line: string; preview: string };
  forText: string;
  askedAt: number;
  timer: NodeJS.Timeout;
  settle: (verdict: PermissionVerdict) => void;
}

type Answer = "once" | "always" | "no" | "never";

const ANSWERS: Record<string, Answer> = { o: "once", a: "always", n: "no", d: "never" };

function compose(lines: { head: string; line?: string; preview: string; tail?: string }): {
  text: string;
  entities: TgEntity[];
} {
  let text = lines.head;
  const entities: TgEntity[] = [{ type: "bold", offset: 0, length: lines.head.length }];
  if (lines.line !== undefined && lines.line !== "") {
    text += `\n${lines.line}`;
  }
  if (lines.preview !== "") {
    text += "\n";
    entities.push({
      type: "expandable_blockquote",
      offset: text.length,
      length: lines.preview.length,
    });
    text += lines.preview;
  }
  if (lines.tail !== undefined) {
    text += `\n${lines.tail}`;
  }
  return { text, entities };
}

function shorten(text: string, length: number): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed.length <= length ? trimmed : `${trimmed.slice(0, length - 1)}…`;
}

function shortenPreview(preview: string): string {
  const trimmed = preview.trim();
  return trimmed.length <= PREVIEW_SHOWN ? trimmed : `${trimmed.slice(0, PREVIEW_SHOWN - 1)}…`;
}

function minutes(ms: number): string {
  const value = Math.round(ms / 60000);
  return value >= 1 ? `${value} min` : `${Math.round(ms / 1000)} s`;
}

const ACCESS_TEXT: Record<PersonAttribution["access"], string> = {
  owner: "the owner",
  dm: "DM access",
  group: "group access",
  both: "DM and group access",
  stranger: "no access",
};

export class GrantGate {
  readonly #deps: GrantGateDeps;
  readonly #now: () => number;
  readonly #events: Logger;
  readonly #pending = new Map<number, Pending>();
  #nextId = 1;

  constructor(deps: GrantGateDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#events =
      deps.events ?? new Logger({ level: "info", sinks: [(record) => deps.log(record.body)] });
  }

  /** Prompts waiting for the owner. */
  get pending(): number {
    return this.#pending.size;
  }

  /** A person in words: "Ann (@ann, 1234)", the owner as "you (1234)". */
  personText(userId: number): string {
    if (userId === this.#deps.ownerId) {
      return `you (${userId})`;
    }
    const known = this.#deps.person?.(userId);
    const handle = known?.username === undefined ? "" : `@${known.username}, `;
    if (known?.name !== undefined && known.name !== "") {
      return `${shorten(known.name, 64)} (${handle}${userId})`;
    }
    return known?.username === undefined ? `${userId}` : `@${known.username} (${userId})`;
  }

  /** A subject in words, for prompts and `/grants`. */
  subjectText(subject: GrantSubject): string {
    switch (subject.kind) {
      case "person":
        return this.personText(subject.id);
      case "timer":
        return `timer ${subject.timer}${subject.person === undefined ? "" : `, set for ${this.personText(subject.person)}`}`;
      case "watch":
        return `watch ${subject.watch}${subject.person === undefined ? "" : `, set by ${this.personText(subject.person)}`}`;
    }
  }

  /** Whom work attributed so is for, in words, as a check's verdict names it. */
  attributionText(attribution: WorkAttribution): string {
    return this.#forText(grantForOf(attribution, this.#deps.ownerId));
  }

  /** Whom a call is for, in words, with the person's access where there is one. */
  #forText(grantFor: GrantFor): string {
    switch (grantFor.kind) {
      case "peer-bot":
        return "a peer bot";
      case "none":
        return `nobody named (trigger ${grantFor.trigger})`;
      case "subject": {
        const text = this.subjectText(grantFor.subject);
        const person = grantFor.person;
        return grantFor.subject.kind === "person" &&
          person !== undefined &&
          person.access !== "owner"
          ? `${text}; ${person.creator === true ? "creator, " : ""}${ACCESS_TEXT[person.access]}`
          : text;
      }
    }
  }

  /** The short name an "always" button gives (the person's first name, or what it is). */
  #alwaysName(subject: GrantSubject): string {
    if (subject.kind === "timer") {
      return "this timer";
    }
    if (subject.kind === "watch") {
      return "this watch";
    }
    if (subject.id === this.#deps.ownerId) {
      return "you";
    }
    const known = this.#deps.person?.(subject.id);
    const name =
      known?.name?.trim().split(/\s+/)[0] ??
      (known?.username === undefined ? undefined : `@${known.username}`);
    return shorten(name ?? String(subject.id), BUTTON_NAME);
  }

  /** Checks a call; resolves once decided (a prompt waits for the owner, up to its timeout). */
  async check(call: GrantCall): Promise<PermissionVerdict> {
    const grantFor = grantForOf(call.attribution, this.#deps.ownerId);
    const forText = this.#forText(grantFor);
    const verdict = (
      outcome: PermissionOutcome,
      reason: PermissionReason,
      text: string,
    ): PermissionVerdict => {
      this.#events.info("grants.checked", "a model tool's call was checked", {
        capability: call.capability,
        outcome,
        reason,
        source: call.source.kind,
      });
      return { outcome, reason, text, for: forText };
    };
    if (!isCapability(call.capability)) {
      return verdict(
        "denied",
        "unknown-capability",
        `${call.capability} is not a capability teleclaude knows`,
      );
    }
    if (grantFor.kind === "peer-bot") {
      return verdict("denied", "peer-bot", "a call on behalf of a peer bot is denied");
    }
    const subject = grantFor.kind === "subject" ? grantFor.subject : undefined;
    const stored =
      subject === undefined ? undefined : this.#deps.store.get(subject, call.capability);
    if (stored?.verdict === "deny") {
      return verdict("denied", "denial", `the owner denied ${forText} this always`);
    }
    if (stored?.verdict === "allow") {
      return verdict("allowed", "grant", `the owner allowed ${forText} this always`);
    }
    const entry = configGrantFor(this.#deps.config()?.get(call.capability), {
      for: grantFor,
      ...(call.role !== undefined && { role: call.role }),
      ...(call.sandbox !== undefined && { sandbox: call.sandbox }),
    });
    if (entry !== undefined) {
      return verdict("allowed", "config", "the bot's config allows it (grants)");
    }
    if (this.#deps.ownerId <= 0) {
      return verdict("denied", "no-owner", "the bot has no owner to ask");
    }
    const asked = await this.#ask(call, grantFor, forText, subject);
    this.#events.info("grants.checked", "a model tool's call was checked", {
      capability: call.capability,
      outcome: asked.outcome,
      reason: asked.reason,
      source: call.source.kind,
    });
    return asked;
  }

  #sourceLine(call: GrantCall): string {
    const source = call.source;
    const sandbox =
      call.sandbox === undefined
        ? ""
        : `, sandbox ${call.sandbox}${
            call.sandboxCreator === undefined
              ? " (shared by its creators)"
              : ` of ${this.personText(call.sandboxCreator)}`
          }`;
    const from =
      source.kind === "session"
        ? `${call.sandbox === undefined ? "Session" : "Sandbox session"} ${source.name}${
            call.role === undefined ? "" : ` (role ${call.role})`
          }${source.roles.length === 0 ? "" : `, holds ${source.roles.join(", ")}`}${sandbox}`
        : `App ${shorten(source.title, 64)} (${source.id})`;
    return [from, ...(call.ask.details ?? []).map((detail) => shorten(detail, 80))].join(" · ");
  }

  async #ask(
    call: GrantCall,
    grantFor: GrantFor,
    forText: string,
    subject: GrantSubject | undefined,
  ): Promise<PermissionVerdict> {
    const id = this.#nextId++;
    const nonce = randomBytes(6).toString("base64url");
    const timeoutMs = call.timeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
    const lines = {
      head: `${shorten(call.ask.what, 64)} for ${forText}`,
      line: `${this.#sourceLine(call)}\nCapability: ${call.capability}`,
      preview: call.ask.preview === undefined ? "" : shortenPreview(call.ask.preview),
    };
    const question = compose({
      ...lines,
      tail: `Only your answer counts. Waits ${minutes(timeoutMs)}, then it is denied this time.`,
    });
    const data = (answer: string): string => `gr:${id}:${nonce}:${answer}`;
    const always = subject === undefined ? undefined : this.#alwaysName(subject);
    const keyboard =
      always === undefined
        ? [
            [
              { text: "✅ Allow once", callback_data: data("o") },
              { text: "❌ Deny", callback_data: data("n") },
            ],
          ]
        : [
            [
              { text: "✅ Allow once", callback_data: data("o") },
              { text: `♾ Allow always for ${always}`, callback_data: data("a") },
            ],
            [
              { text: "❌ Deny", callback_data: data("n") },
              { text: `⛔ Deny always for ${always}`, callback_data: data("d") },
            ],
          ];
    let messageId: number | undefined;
    try {
      // Audible: the owner is asked to act.
      [messageId] = await this.#deps.telegram.send(this.#deps.ownerId, question.text, {
        ...(call.threadId !== undefined && { threadId: call.threadId }),
        entities: question.entities,
        replyMarkup: { inline_keyboard: keyboard },
      });
    } catch (error) {
      this.#events.warn("grants.failed", "asking the owner about a call failed", {
        request_id: id,
        capability: call.capability,
        error: (error as Error).message,
      });
      return {
        outcome: "denied",
        reason: "failed",
        text: `could not ask the owner: ${(error as Error).message}`,
        for: forText,
      };
    }
    if (messageId === undefined) {
      return {
        outcome: "denied",
        reason: "failed",
        text: "could not ask the owner: Telegram returned no message",
        for: forText,
      };
    }
    const asked = messageId;
    this.#record(() =>
      this.#deps.recordSent?.({
        ...(call.threadId !== undefined && { threadId: call.threadId }),
        messageIds: [asked],
        text: question.text,
      }),
    );
    this.#events.info("grants.asked", "put a model tool's call to the owner", {
      request_id: id,
      capability: call.capability,
      source: call.source.kind,
      for: grantFor.kind === "subject" ? grantFor.subject.kind : grantFor.kind,
      preview_chars: call.ask.preview?.length ?? 0,
      timeout_ms: timeoutMs,
    });
    const sentId = messageId;
    return new Promise<PermissionVerdict>((resolve) => {
      const timer = setTimeout(() => {
        void this.#decide(id, undefined);
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(id, {
        id,
        nonce,
        messageId: sentId,
        call,
        ...(subject !== undefined && { subject }),
        lines,
        forText,
        askedAt: this.#now(),
        timer,
        settle: resolve,
      });
    });
  }

  /**
   * A press on a prompt's button (`gr:<id>:<nonce>:o|a|n|d`); whether it was
   * one, so other presses go on to the other handlers. Only the owner's
   * press counts, and only on the message that asked.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^gr:(\d{1,15}):([A-Za-z0-9_-]{8}):([oand])$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await this.#deps.telegram.answerCallback(press.id, text);
      } catch (error) {
        this.#deps.log(`answering a grant press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#deps.ownerId) {
      this.#events.info("grants.press_refused", "someone other than the owner pressed", {
        request_id: Number(match[1]),
        from_id: press.from.id,
      });
      await answer("Only the bot's owner can answer this.");
      return true;
    }
    const pending = this.#pending.get(Number(match[1]));
    const onItsMessage =
      press.message === undefined ||
      (press.message.chat.id === this.#deps.ownerId &&
        press.message.message_id === pending?.messageId);
    if (pending === undefined || pending.nonce !== match[2] || !onItsMessage) {
      await answer("This request is no longer pending.");
      if (press.message !== undefined && press.message.message_id !== 0) {
        try {
          await this.#deps.telegram.removeButtons(press.message.chat.id, press.message.message_id);
        } catch (error) {
          this.#deps.log(`removing stale grant buttons failed: ${(error as Error).message}`);
        }
      }
      return true;
    }
    const given = ANSWERS[match[3] as string] as Answer;
    // An "always" needs someone to keep it for; a prompt without one has no such button.
    if ((given === "always" || given === "never") && pending.subject === undefined) {
      await answer("This request can only be allowed or denied once.");
      return true;
    }
    await answer(given === "once" || given === "always" ? "Allowed." : "Denied.");
    await this.#decide(pending.id, given);
    return true;
  }

  /** Decides a pending prompt once (`undefined`: it timed out): stores an "always", answers the call. */
  async #decide(id: number, given: Answer | undefined): Promise<void> {
    const pending = this.#pending.get(id);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    const { call, subject, forText } = pending;
    let verdict: PermissionVerdict;
    let head: string;
    if (given === undefined) {
      verdict = {
        outcome: "timed-out",
        reason: "timeout",
        text: "the owner did not answer in time; it was denied this time, and asking again prompts again",
        for: forText,
      };
      head = "⌛ Timed out: denied this time";
    } else if (given === "once" || given === "no") {
      const allowed = given === "once";
      verdict = {
        outcome: allowed ? "allowed" : "denied",
        reason: allowed ? "allowed-once" : "denied-once",
        text: allowed ? "the owner allowed it this once" : "the owner denied it",
        for: forText,
      };
      head = allowed ? "✅ Allowed once" : "❌ Denied";
    } else {
      const allowed = given === "always";
      const stored: GrantVerdict = allowed ? "allow" : "deny";
      const source: GrantSource =
        call.source.kind === "session"
          ? { kind: "session", name: call.source.name }
          : { kind: "app", name: call.source.id };
      try {
        this.#deps.store.put({
          subject: subject as GrantSubject,
          capability: call.capability,
          verdict: stored,
          givenAt: this.#now(),
          source,
        });
      } catch (error) {
        this.#deps.log(`keeping a grant failed: ${(error as Error).message}`);
      }
      verdict = {
        outcome: allowed ? "allowed" : "denied",
        reason: allowed ? "allowed-always" : "denied-always",
        text: allowed
          ? `the owner allowed ${forText} this always`
          : `the owner denied ${forText} this always`,
        for: forText,
      };
      head = allowed ? "♾ Allowed always" : "⛔ Denied always";
    }
    this.#events.info("grants.resolved", "a prompt about a model tool's call was decided", {
      request_id: id,
      capability: call.capability,
      outcome: verdict.outcome,
      reason: verdict.reason,
      duration_ms: this.#now() - pending.askedAt,
    });
    pending.settle(verdict);
    // The request's lines stay, so the owner knows which it was.
    const shown = compose({
      head,
      line: `${pending.lines.head}\n${pending.lines.line}`,
      preview: pending.lines.preview,
    });
    try {
      await this.#deps.telegram.callApi("editMessageText", {
        chat_id: this.#deps.ownerId,
        message_id: pending.messageId,
        text: shown.text,
        entities: shown.entities,
        reply_markup: { inline_keyboard: [] },
      });
      this.#record(() => this.#deps.recordEdit?.(pending.messageId, shown.text));
    } catch (error) {
      this.#events.warn("grants.failed", "replacing a prompt with its verdict failed", {
        request_id: id,
        error: (error as Error).message,
      });
      try {
        await this.#deps.telegram.removeButtons(this.#deps.ownerId, pending.messageId);
      } catch {
        // Logged above; a press on what is left is refused as no longer pending.
      }
    }
  }

  /** Records in the bot's history; a failure is logged, the prompt goes on. */
  #record(step: () => void): void {
    try {
      step();
    } catch (error) {
      this.#events.warn("grants.record_failed", "recording a prompt in the history failed", {
        error: (error as Error).message,
      });
    }
  }

  /** The switchboard stops: the calls still waiting are denied, nothing stored. */
  stopAll(): void {
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.settle({
        outcome: "denied",
        reason: "stopped",
        text: "the switchboard stopped while the owner was asked",
        for: pending.forText,
      });
    }
    this.#pending.clear();
  }
}
