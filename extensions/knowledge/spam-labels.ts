/**
 * The model's spam labels and the owner's word on them (docs/design/spam-filter.md#the-models-labels,
 * #when-the-owner-is-asked, #the-flag): what follows the extraction pass's labels. Each label
 * trains the bot's classifier at the model's weight and goes on the message's mark; the owner is
 * asked, with a flag, only where the model is unsure or it and the classifier disagree strongly.
 * A press on a flag is a person's label (the owner's, or a group administrator's within that
 * group), which outweighs and replaces the model's. A backfill's labels train and mark, and its
 * disagreements are only counted and listed. A flag's actions (delete, ban, mute, revoke, and
 * in secretary chats block and report through the envoy) go to the switchboard, which checks
 * them, and only for a person's press; nothing here acts by itself, but for the owner's
 * `actions.sure-spam: auto`: a secretary chat's sender the filter and the model agree is spam
 * reported and blocked through the envoy, and the owner told after
 * (docs/design/spam-filter.md#sure-spam-in-secretary-chats). A session holding the secretary
 * role reports and blocks with the `spam_block_report` tool ({@link SpamLabels.sessionBlock}),
 * which labels and settles the sender's flag as a press does.
 */

import { randomBytes } from "node:crypto";
import type {
  BotChatRights,
  ButtonAnswer,
  ButtonPress,
  Caller,
  ChatMemberInfo,
  EnvoyPeerAction,
  EnvoyPeerOutcome,
  EnvoySessionAction,
  EnvoyStanding,
  ExtensionButton,
  ExtensionCounter,
  ExtensionLog,
  ExtensionStorage,
  MetricDefinition,
  ModerationAction,
  ModerationKind,
  ModerationOutcome,
  ScreenMark,
  ScreenMarkOutcome,
  ScreenTarget,
  SendOptions,
  StoredMessage,
  StoredMessagesQuery,
  StoredSecretaryMessage,
  StoredSecretaryMessagesQuery,
  ToolResult,
} from "../../src/extension-sdk/index.js";
import { missingRight, SCREEN_VERDICTS } from "../../src/extension-sdk/index.js";
import { type ProjectConfig, type SpamConfig, type SureSpamMode, spanWords } from "./config.js";
import type { Registry } from "./core/registry.js";
import type { ModelSpamLabel } from "./extractor.js";
import type { SpamContext, SpamSubject } from "./screening.js";
import type { SpamClassifier } from "./spam/classifier.js";
import type { LabelSource, SpamClass } from "./spam/storage.js";

/** Why the owner is asked (the `reason` of the flags metric). */
export type FlagReason = "unsure" | "disagreement" | "agreement";

/** The metrics of the model's labels (docs/design/spam-filter.md#telemetry). */
export interface LabelMetrics {
  calls: ExtensionCounter;
  labels: ExtensionCounter;
  agreement: ExtensionCounter;
  overrides: ExtensionCounter;
  actions: ExtensionCounter;
}

export function defineLabelMetrics(metrics: {
  counter: (definition: MetricDefinition) => ExtensionCounter;
}): LabelMetrics {
  return {
    calls: metrics.counter({
      name: "teleclaude.knowledge.spam.model.calls",
      description: "Asks that carried spam labels, by mode and outcome",
      unit: "{call}",
      attributes: { mode: ["combined", "separate"], outcome: ["ok", "refused", "failed"] },
    }),
    labels: metrics.counter({
      name: "teleclaude.knowledge.spam.model.labels",
      description: "The small model's spam labels, by label",
      unit: "{label}",
      attributes: { label: ["spam", "ham", "unsure"] },
    }),
    agreement: metrics.counter({
      name: "teleclaude.knowledge.spam.agreement",
      description: "The classifier's verdicts against the model's labels",
      unit: "{label}",
      attributes: { verdict: SCREEN_VERDICTS, label: ["spam", "ham", "unsure"] },
    }),
    overrides: metrics.counter({
      name: "teleclaude.knowledge.spam.overrides",
      description:
        "People's labels that overrode the model's, an administrator's or the classifier's",
      unit: "{label}",
      attributes: {
        by: ["owner", "admin"],
        of: ["model", "admin", "classifier"],
        label: ["spam", "ham"],
      },
    }),
    actions: metrics.counter({
      name: "teleclaude.knowledge.spam.actions",
      description: "A flag's actions pressed for, by action and outcome",
      unit: "{action}",
      attributes: {
        action: ["delete", "ban", "mute", "revoke", "block", "unblock", "undo"],
        outcome: ["asked", "cancelled", "done", "refused", "failed"],
      },
    }),
  };
}

/**
 * Whether the owner is asked about a message the model labelled (decisions 7, 10 and 32): when
 * the model is unsure (its label, or a confidence under `ask-below`), or a trained classifier and
 * the model disagree strongly (the classifier's spam against the model's confident ham, or its
 * clean against confident spam). A sender with access is asked about only when both say spam.
 * Never a message a person labelled already, never a sender the owner trusts.
 */
export function flagReason(
  subject: Pick<SpamSubject, "verdict" | "access">,
  label: Pick<ModelSpamLabel, "label" | "confidence">,
  askBelow: number,
): FlagReason | undefined {
  const sure = label.label !== "unsure" && label.confidence >= askBelow;
  if (subject.access) {
    return subject.verdict === "spam" && label.label === "spam" && sure ? "agreement" : undefined;
  }
  if (!sure) {
    return "unsure";
  }
  if (
    (subject.verdict === "clean" && label.label === "spam") ||
    (subject.verdict === "spam" && label.label === "ham")
  ) {
    return "disagreement";
  }
  return undefined;
}

/** One flagged message, as its flag keeps it: ids and hashes, never its text. */
interface FlaggedMessage {
  id: number;
  at: number;
  hashes: string[];
  verdict: string;
  score: number;
  model: ModelSpamLabel["label"];
  confidence: number;
  reason?: string;
}

/** A time as the flag shows it: `2026-12-23 14:05 UTC`. */
function utcTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A flag (docs/design/spam-filter.md#the-flag): one per sender and chat. */
interface StoredFlag {
  id: string;
  project: string;
  secretary: boolean;
  chat: number;
  sender: number;
  context: SpamContext;
  /** Where it was sent, and its message there. */
  to: { chat: number; topic?: number };
  flagMessage?: number;
  name?: string;
  username?: string;
  chatTitle?: string;
  chatUsername?: string;
  reason: FlagReason;
  messages: FlaggedMessage[];
  /** Messages flagged in all (`messages` keeps the latest). */
  count: number;
  /** The first flagged message's words, cut short, while the flag is open. */
  excerpt?: string;
  state: "open" | "spam" | "ham";
  /** Who answered it last: the owner, or an administrator. */
  by?: "owner" | "admin";
  at: number;
  /** The chat's type as Telegram gave it when the flag was sent (`group`, `supergroup`). */
  chatType?: string;
  /** The actions offered: the bot held the right when the flag was sent (checked again at the press). */
  offered?: FlagAction[];
  /** Why an action the config turns on isn't offered, one line each. */
  lacking?: string[];
  /** An action waiting for its second press. */
  confirm?: FlagAction;
  /** Actions done, with the audit record's id (a ban's or a mute's, for its Undo). */
  done?: Partial<Record<FlagAction, number>>;
  /** What a person's label said, once there is one. */
  outcome?: string;
  /** What the actions did, one line each. */
  notes?: string[];
  /**
   * Spam the filter and the model agree on, in a secretary chat (`actions.sure-spam`):
   * `confirm`, ⛔ reports and blocks on one press; `auto`, the bot reported and blocked by
   * itself (or is doing it) and this is the notice.
   */
  sure?: "confirm" | "auto";
  /** Raised for a sender labelled spam before (the past senders' list), not by a new message. */
  past?: true;
}

/**
 * A flag's actions: the switchboard's (`sdk.moderation`), and in a secretary chat ⛔ Block and
 * report, through the owner's own login (`sdk.envoy`).
 */
type FlagAction = ModerationKind | "block";

/** The buttons' letters for the actions (`s:<flag>:a|y|u:<letter>`; `y:o`: block only). */
const ACTION_LETTER: Record<FlagAction, string> = {
  delete: "d",
  ban: "b",
  mute: "m",
  revoke: "r",
  block: "k",
};
const LETTER_ACTION: Record<string, FlagAction> = {
  d: "delete",
  b: "ban",
  m: "mute",
  r: "revoke",
  k: "block",
  o: "block",
};
const ACTION_BUTTON: Record<FlagAction, string> = {
  delete: "🗑 Delete messages",
  ban: "⛔ Ban",
  mute: "🔇 Mute",
  revoke: "🔒 Revoke access",
  block: "⛔ Block and report",
};
const ACTION_NAME: Record<FlagAction, string> = {
  delete: "Delete",
  ban: "Ban",
  mute: "Mute",
  revoke: "Revoke access",
  block: "Block and report",
};

/** Why the owner's login can't block or report now, in words (the account's state). */
function loginWhy(state: string | undefined, until?: number): string {
  switch (state) {
    case "logged-out":
    case undefined:
      return "your account isn't logged in through the envoy: /envoy to log in";
    case "revoked":
      return "your account's login was revoked: /envoy to log in again";
    case "deactivated":
      return "your Telegram account is deleted";
    case "frozen":
      return "Telegram froze your account (read-only)";
    case "flood-wait":
      return `Telegram asked your account to wait${until === undefined ? "" : ` until ${new Date(until).toISOString().slice(11, 16)} UTC`}`;
    case "unavailable":
      return "the envoy can't run your account now (teleclaude envoy status says why)";
    default:
      return `your account is ${state}`;
  }
}

/**
 * Why ⛔ Block and report isn't offered, from the owner's login as the bot uses it; none when it
 * can be (docs/design/spam-filter.md#without-the-envoy).
 */
function blockLacking(standing: EnvoyStanding, now: number): string | undefined {
  if (standing.account === undefined) {
    return "Block and report needs your own Telegram login through the envoy: /envoy.";
  }
  const waitOver =
    standing.state === "flood-wait" && standing.until !== undefined && standing.until <= now;
  if (standing.state !== undefined && standing.state !== "logged-in" && !waitOver) {
    return `Block and report: ${loginWhy(standing.state, standing.until)}.`;
  }
  if (!standing.linked) {
    return "Block and report needs the envoy running, linked to the bot and logged in (teleclaude envoy status).";
  }
  return undefined;
}

/** Why a block and report's step didn't go, in words for the flag. */
function stepWhy(result: { code?: string; error?: string } | undefined): string {
  if (result === undefined) {
    return "it wasn't tried";
  }
  if (result.code === "UNKNOWN_PEER") {
    return "your account hasn't met this chat and couldn't look it up; opening the chat in your Telegram app lets it";
  }
  return result.error ?? result.code ?? "it failed";
}

/** A `spam_block_report` call's input, checked; or why it isn't one. */
function parseSessionBlock(
  input: unknown,
): { chat: number; messageIds: number[]; actions: EnvoySessionAction["actions"] } | string {
  if (input === null || typeof input !== "object") {
    return "spam_block_report takes an object: chat_id, and optionally message_ids, report, block.";
  }
  const r = input as Record<string, unknown>;
  const chat = r.chat_id;
  if (typeof chat !== "number" || !Number.isSafeInteger(chat) || chat <= 0) {
    return "chat_id must be the secretary chat's id: its other side's user id (a positive number).";
  }
  const ids = r.message_ids ?? [];
  if (
    !Array.isArray(ids) ||
    ids.length > 100 ||
    !ids.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
  ) {
    return "message_ids must be up to 100 message ids of that chat.";
  }
  for (const key of ["report", "block"] as const) {
    if (r[key] !== undefined && typeof r[key] !== "boolean") {
      return `${key} must be true or false.`;
    }
  }
  const actions: EnvoySessionAction["actions"] = [
    ...(r.report !== false ? (["report-spam"] as const) : []),
    ...(r.block !== false ? (["block"] as const) : []),
  ];
  if (actions.length === 0) {
    return "report and block are both false: nothing to do.";
  }
  return { chat, messageIds: [...new Set(ids as number[])], actions };
}

/** Why an action can't be offered, in a line (the design's "Delete needs the bot to be ..."). */
function lackingLine(kind: FlagAction, missing: string): string {
  const name = ACTION_NAME[kind];
  switch (missing) {
    case "administrator":
      return `${name} needs the bot to be an administrator there.`;
    case "can_delete_messages":
      return `${name} needs the bot to be an administrator with the right to delete messages.`;
    case "can_restrict_members":
      return `${name} needs the bot to be an administrator with the right to ban users.`;
    case "supergroup":
      return `${name} works in supergroups only.`;
    case "business-connection":
      return `${name} needs the bot connected to your account as chat automation (Telegram Business), and not paused.`;
    case "can_delete_all_messages":
      return `${name} needs your chat automation connection to let the bot delete all messages (Telegram's Business settings: the bot's rights).`;
    default:
      return `${name} needs ${missing}.`;
  }
}

/** What the Spam page counts, per project (docs/design/spam-filter.md#in-the-knowledge-dialogue). */
interface SpamStats {
  model: Record<"spam" | "ham" | "unsure", number>;
  /** Trained verdicts against model labels: agreed (spam/spam, clean/ham) or not. */
  agreed: number;
  disagreed: number;
  /** Owner labels on messages the model labelled: the model was right, or not. */
  ownerAgreed: number;
  ownerDisagreed: number;
  /** Per group: administrators' labels the owner later agreed with, or not. */
  admins: Record<string, { agreed: number; disagreed: number }>;
  flags: number;
  /** Messages the classifier and the model both called spam: counted, nobody asked. */
  agreedSpam: number;
  /** A backfill's labels the owner would have been asked about. */
  backfillDisagreements: number;
}

/** A backfill's disagreement, listed on the Spam page for the owner to label if they choose. */
interface Disagreement {
  chat: number;
  secretary: boolean;
  sender: number;
  message: number;
  model: ModelSpamLabel["label"];
  confidence: number;
  verdict: string;
  at: number;
}

/** A flag's messages kept for its press: the latest, as many as one deleteMessages call takes. */
const MAX_FLAG_MESSAGES = 100;
/** A backfill's disagreements listed on the Spam page: the latest. */
const MAX_DISAGREEMENTS = 20;
/** The excerpt of a sender's words a flag quotes (the design's "first 200 characters"). */
const EXCERPT = 200;
/** How many stored messages a `/concerns spam label` reads in one page. */
const PAGE = 1000;

const FLAG_PREFIX = "spam-flag:";
const FLAG_OF_PREFIX = "spam-flag-of:";
const STATS_PREFIX = "spam-stats:";
const DISAGREEMENTS_PREFIX = "spam-disagreements:";
const RESET_KEY = "spam-reset";
/** A secretary chat's other side blocked through a flag: the flag's id (`spam-blocked:<chat>`). */
const BLOCKED_PREFIX = "spam-blocked:";
/** A secretary chat's other side the owner unblocked: never blocked automatically again. */
const UNBLOCKED_PREFIX = "spam-unblocked:";
/** How many senders labelled spam before one run of the past senders' list flags. */
const MAX_PAST = 20;

function emptyStats(): SpamStats {
  return {
    model: { spam: 0, ham: 0, unsure: 0 },
    agreed: 0,
    disagreed: 0,
    ownerAgreed: 0,
    ownerDisagreed: 0,
    admins: {},
    flags: 0,
    agreedSpam: 0,
    backfillDisagreements: 0,
  };
}

function flagOfKey(secretary: boolean, chat: number, sender: number): string {
  return `${FLAG_OF_PREFIX}${secretary ? "s" : "b"}:${chat}:${sender}`;
}

/** A model label in words, as a flag shows it. */
function labelWords(label: ModelSpamLabel["label"]): string {
  return label === "ham" ? "not spam" : label;
}

function round(n: number, digits = 2): string {
  return (Math.round(n * 10 ** digits) / 10 ** digits).toString();
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "n/a" : `${Math.round((part / whole) * 100)}%`;
}

function cut(text: string, length: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= length ? flat : `${flat.slice(0, length - 1).trimEnd()}…`;
}

export interface SpamLabelsDeps {
  ownerId: number;
  classifier: () => SpamClassifier;
  /** A screening project by name. */
  project: (name: string) => ProjectConfig | undefined;
  /** The projects that screen (`spam:`), in the config's order. */
  screening: () => ProjectConfig[];
  /** The project of one of the bot's chats; the one collecting secretary chats. */
  projectOfChat: (chatId: number) => ProjectConfig | undefined;
  secretaryProject: () => ProjectConfig | undefined;
  /** A stored message read back as a subject (the screener's `storedSubject`). */
  storedSubject: (
    message: StoredMessage | StoredSecretaryMessage,
    secretary: boolean,
  ) => SpamSubject | undefined;
  /** Whether holding has started (the screener's). */
  holdingStarted: () => boolean;
  /** Stores a later mark, releasing a held message it no longer says is spam (`sdk.screen.mark`). */
  mark: (target: ScreenTarget, mark: ScreenMark) => ScreenMarkOutcome;
  /** A presser's standing in a group, asked of Telegram now (`sdk.telegram.member`). */
  member: (chatId: number, userId: number) => Promise<ChatMemberInfo>;
  /**
   * The bot's rights in a chat, asked of Telegram now; with `secretary`, the owner's chat
   * automation connection's (`sdk.moderation.rights`).
   */
  rights: (chatId: number, options?: { secretary?: boolean }) => Promise<BotChatRights>;
  /** A flag's action for the press being handled, checked by the switchboard (`sdk.moderation.act`). */
  act: (press: ButtonPress, action: ModerationAction) => Promise<ModerationOutcome>;
  /**
   * The owner's login through the envoy (`sdk.envoy`): its standing, and a secretary flag's
   * block and report for the press being handled.
   */
  envoy?: {
    status: () => Promise<EnvoyStanding>;
    peerAction: (press: ButtonPress, action: EnvoyPeerAction) => Promise<EnvoyPeerOutcome>;
    /** A report and block without a press, for `sure-spam: auto` (`sdk.envoy.autoBlock`). */
    autoBlock?: (action: EnvoyPeerAction) => Promise<EnvoyPeerOutcome>;
    /** A secretary session's report and block, for its tool call (`sdk.envoy.sessionAction`). */
    sessionAction?: (caller: Caller, action: EnvoySessionAction) => Promise<EnvoyPeerOutcome>;
  };
  /** Whether a person has access to the bot now (`sdk.bot.hasAccess`); none: taken as yes. */
  hasAccess?: (userId: number) => boolean;
  send: (chatId: number, text: string, options?: SendOptions) => Promise<number[]>;
  edit: (
    chatId: number,
    messageId: number,
    text: string,
    options?: Pick<SendOptions, "format" | "buttons">,
  ) => Promise<void>;
  button: (text: string, data: string) => ExtensionButton;
  /** A text the extension is about to send: not a conversation's to read. */
  own: (text: string) => void;
  storage: ExtensionStorage;
  history: (query: StoredMessagesQuery) => StoredMessage[];
  secretary?: (query: StoredSecretaryMessagesQuery) => StoredSecretaryMessage[];
  /** For retracting concerns drawn only from messages the owner labels spam (decision 16). */
  registry: Registry;
  metrics: LabelMetrics;
  /** The screener's flags counter (reason, path). */
  flags: ExtensionCounter;
  span: <T>(name: string, attributes: Record<string, string | number | boolean>, fn: () => T) => T;
  log: ExtensionLog;
  now: () => number;
}

/** One message of a batch the model labelled. */
export interface LabelledMessage {
  subject: SpamSubject;
  label: ModelSpamLabel;
  /** Its text as the model saw it, for a flag's excerpt (never kept past the flag's answer). */
  text: string;
}

export class SpamLabels {
  readonly #deps: SpamLabelsDeps;
  /**
   * Flags whose block and report (or unblock) waits for the envoy's answer (in memory: after a
   * restart the answer can't come, and the button is offered again), and what it does.
   */
  readonly #peerPending = new Map<string, "report" | "block" | "unblock">();
  /** Automatic blocks, one after another: the envoy's flood limits are waited out in turn. */
  #autoChain: Promise<void> = Promise.resolve();

  constructor(deps: SpamLabelsDeps) {
    this.#deps = deps;
  }

  // ---- The model's labels ---------------------------------------------------

  /** An ask that carried spam labels: how it went. */
  called(outcome: "ok" | "refused" | "failed", refused = 0): void {
    this.#deps.metrics.calls.add(1, { mode: "combined", outcome });
    if (refused > 0) {
      this.#deps.log.info("knowledge.spam.refused", "spam label entries were refused", {
        refused,
      });
    }
  }

  /**
   * The extraction pass's labels (docs/design/spam-filter.md#training): each trains the
   * classifier at the project's `model-weight` (`unsure` trains nothing) and goes on its message's
   * mark; live, the owner is asked where the design says; from a backfill, a disagreement is only
   * counted and listed.
   */
  async labelled(
    project: ProjectConfig,
    labelled: readonly LabelledMessage[],
    history: boolean,
  ): Promise<void> {
    const spam = project.spam;
    if (spam === undefined || labelled.length === 0) {
      return;
    }
    const stats = this.#stats(project.name);
    const classifier = this.#deps.classifier();
    const flags = new Map<
      string,
      { reason: FlagReason; items: LabelledMessage[]; sure: boolean }
    >();
    for (const item of labelled) {
      const { subject, label } = item;
      stats.model[label.label] += 1;
      this.#deps.metrics.labels.add(1, { label: label.label });
      this.#deps.metrics.agreement.add(1, { verdict: subject.verdict, label: label.label });
      if (subject.verdict === "spam" || subject.verdict === "clean") {
        const agrees =
          label.label === (subject.verdict === "spam" ? "spam" : "ham") || label.label === "unsure";
        if (label.label !== "unsure") {
          if (agrees) stats.agreed += 1;
          else stats.disagreed += 1;
        }
      }
      if (subject.verdict === "spam" && label.label === "spam") {
        stats.agreedSpam += 1;
      }
      let outcome: string = "unsure";
      if (label.label !== "unsure") {
        outcome = classifier.label({
          chat: subject.chat,
          message: subject.message,
          sender: subject.sender,
          source: "model",
          label: label.label,
          features: subject.hashes,
          hashed: true,
          weight: spam.modelWeight,
          at: this.#deps.now(),
        }).outcome;
      }
      const person = classifier.labelOf(subject.chat, subject.message);
      const personLabel = person !== undefined && person.source !== "model" ? person : undefined;
      this.#deps.mark(
        {
          chatId: subject.chat,
          messageId: subject.message,
          ...(subject.secretary && { secretary: true }),
        },
        {
          verdict: subject.verdict,
          score: subject.score,
          model: label.label,
          ...(personLabel !== undefined && { label: personLabel.label }),
        },
      );
      this.#deps.log.info("knowledge.spam.labelled", "the model labelled a message", {
        chat_id: subject.chat,
        message_id: subject.message,
        source: "model",
        label: label.label,
        confidence: round(label.confidence),
        outcome,
      });
      if (personLabel !== undefined) {
        continue; // a person's word stands: nobody is asked again
      }
      let reason = flagReason(subject, label, spam.askBelow);
      // Spam both agree on, in a secretary chat: asked about (or acted on) only on the owner's
      // `sure-spam`; a backfill's past is listed on request, never acted on.
      const sure = reason === undefined && !history && this.#sureCase(spam, subject, label);
      if (sure) {
        reason = "agreement";
      }
      if (reason === undefined) {
        continue;
      }
      if (reason === "disagreement") {
        this.#deps.log.info("knowledge.spam.disagreed", "the model and the classifier disagree", {
          chat_id: subject.chat,
          message_id: subject.message,
          verdict: subject.verdict,
          label: label.label,
        });
      }
      if (
        spam.trustLabelledSenders &&
        classifier.ownerLabelled(subject.chat, subject.sender, "ham")
      ) {
        continue; // the owner said this sender's messages here aren't spam (decision 10)
      }
      if (history) {
        // A backfill's disagreements are counted and listed, never flagged one by one.
        stats.backfillDisagreements += 1;
        this.#disagreement(project.name, subject, label);
        continue;
      }
      const key = flagOfKey(subject.secretary, subject.chat, subject.sender);
      const entry = flags.get(key) ?? { reason, items: [], sure };
      entry.items.push(item);
      flags.set(key, entry);
    }
    this.#saveStats(project.name, stats);
    for (const { reason, items, sure } of flags.values()) {
      await this.#flag(project, reason, items, sure ? spam.actions.sureSpam : undefined);
    }
  }

  /**
   * Whether a label is sure spam the owner's `sure-spam` acts on: a secretary chat's other side,
   * the filter's spam and the model's confident spam, and someone {@link #mayAct} allows.
   */
  #sureCase(
    spam: SpamConfig,
    subject: SpamSubject,
    label: Pick<ModelSpamLabel, "label" | "confidence">,
  ): boolean {
    return (
      spam.actions.sureSpam !== "off" &&
      spam.actions.blockAndReport === "ask" &&
      subject.secretary &&
      !subject.access &&
      subject.sender === subject.chat &&
      subject.verdict === "spam" &&
      label.label === "spam" &&
      label.confidence >= spam.askBelow &&
      this.#mayAct(subject.chat)
    );
  }

  /**
   * Whether a secretary chat's other side may be offered a one-press block, or blocked
   * automatically, at all: never the owner, never someone with access to the bot (or whose
   * access can't be told), never a sender the owner labelled not spam there, never one blocked
   * through a flag already.
   */
  #mayAct(chat: number): boolean {
    return (
      chat > 0 &&
      chat !== this.#deps.ownerId &&
      this.#deps.hasAccess?.(chat) === false &&
      !this.#deps.classifier().ownerLabelled(chat, chat, "ham") &&
      this.#deps.storage.get(`${BLOCKED_PREFIX}${chat}`) === undefined
    );
  }

  /**
   * Why an automatic block isn't done for a sure flag, in words; none when it may be: the
   * envoy's button is offered (the login is up), the owner never unblocked this sender, and
   * never wrote in the chat (someone they talk with is asked about, never blocked unasked).
   */
  #autoWhyNot(flag: StoredFlag): string | undefined {
    if (this.#deps.envoy?.autoBlock === undefined) {
      return "this bot can't block through your login by itself";
    }
    if (!(flag.offered ?? []).includes("block")) {
      return "your login can't do it now (below)";
    }
    if (this.#deps.storage.get(`${UNBLOCKED_PREFIX}${flag.chat}`) !== undefined) {
      return "you unblocked them before";
    }
    if (this.#ownerWrote(flag.chat)) {
      return "you have written in this chat";
    }
    return undefined;
  }

  /** Whether the owner ever wrote in a secretary chat, as its record keeps it (unknown: yes). */
  #ownerWrote(chat: number): boolean {
    const read = this.#deps.secretary;
    if (read === undefined) {
      return true;
    }
    let after: StoredSecretaryMessage["cursor"] | undefined;
    for (;;) {
      const page = read({ chats: [chat], ...(after !== undefined && { after }), limit: PAGE });
      if (page.some((message) => message.outgoing)) {
        return true;
      }
      if (page.length < PAGE) {
        return false;
      }
      after = page.at(-1)?.cursor;
    }
  }

  #disagreement(project: string, subject: SpamSubject, label: ModelSpamLabel): void {
    const key = `${DISAGREEMENTS_PREFIX}${project}`;
    const list = (this.#deps.storage.get(key) as Disagreement[] | undefined) ?? [];
    list.push({
      chat: subject.chat,
      secretary: subject.secretary,
      sender: subject.sender,
      message: subject.message,
      model: label.label,
      confidence: label.confidence,
      verdict: subject.verdict,
      at: subject.at,
    });
    this.#deps.storage.set(key, list.slice(-MAX_DISAGREEMENTS));
  }

  // ---- Flags ------------------------------------------------------------------

  /**
   * Flags a sender's messages in a chat: a new flag, sent silently to the owner's private chat or
   * the group's configured administrators' chat, or the open one edited to count them.
   */
  async #flag(
    project: ProjectConfig,
    reason: FlagReason,
    items: LabelledMessage[],
    sure?: SureSpamMode,
  ): Promise<void> {
    const first = items[0] as LabelledMessage;
    const subject = first.subject;
    const indexKey = flagOfKey(subject.secretary, subject.chat, subject.sender);
    const openId = this.#deps.storage.get(indexKey) as string | undefined;
    const open = openId === undefined ? undefined : this.#load(openId);
    const flagged = items.map(
      ({ subject: s, label }): FlaggedMessage => ({
        id: s.message,
        at: s.at,
        hashes: s.hashes,
        verdict: s.verdict,
        score: s.score,
        model: label.label,
        confidence: label.confidence,
        ...(label.reason !== undefined && { reason: label.reason }),
      }),
    );
    for (const item of items) {
      this.#deps.flags.add(1, { reason, path: "knowledge" });
      this.#deps.log.info("knowledge.spam.flagged", "the owner is asked about a message", {
        chat_id: item.subject.chat,
        message_id: item.subject.message,
        reason,
      });
    }
    if (open !== undefined && open.state === "open" && open.flagMessage !== undefined) {
      const known = new Set(open.messages.map((message) => message.id));
      const added = flagged.filter((message) => !known.has(message.id));
      open.messages = [...open.messages, ...added].slice(-MAX_FLAG_MESSAGES);
      open.count += added.length;
      if (sure !== undefined && sure !== "off" && open.sure === undefined && open.secretary) {
        // Asked about already: it becomes one press, never an automatic block.
        open.sure = "confirm";
        open.reason = "agreement";
      }
      this.#save(open);
      const text = this.#render(open);
      this.#deps.own(text);
      try {
        await this.#deps.edit(open.to.chat, open.flagMessage, text, {
          buttons: this.#buttons(open),
        });
      } catch (error) {
        this.#deps.log.warn("knowledge.spam.flag_failed", "a flag could not be edited", {
          flag: open.id,
          error: (error as Error).message,
        });
      }
      return;
    }
    const place =
      !subject.secretary && subject.context === "group"
        ? project.spam?.flags.groups.get(subject.chat)
        : undefined;
    const flag: StoredFlag = {
      id: randomBytes(6).toString("base64url"),
      project: project.name,
      secretary: subject.secretary,
      chat: subject.chat,
      sender: subject.sender,
      context: subject.context,
      to:
        place === undefined
          ? { chat: this.#deps.ownerId }
          : { chat: place.chat, ...(place.topic !== undefined && { topic: place.topic }) },
      reason,
      messages: flagged.slice(-MAX_FLAG_MESSAGES),
      count: flagged.length,
      excerpt: cut(first.text, EXCERPT),
      state: "open",
      at: this.#deps.now(),
      ...(subject.name !== undefined && { name: subject.name }),
      ...(subject.username !== undefined && { username: subject.username }),
      ...(subject.chatTitle !== undefined && { chatTitle: subject.chatTitle }),
      ...(subject.chatUsername !== undefined && { chatUsername: subject.chatUsername }),
      ...(await this.#offers(project, subject)),
    };
    let auto = false;
    if (sure !== undefined && sure !== "off") {
      flag.sure = "confirm";
      if (sure === "auto") {
        const why = this.#autoWhyNot(flag);
        if (why === undefined) {
          auto = true;
          flag.sure = "auto";
          this.#peerPending.set(flag.id, "report");
        } else {
          // Never silently nothing: the owner is asked instead, and told why.
          flag.notes = [`Not reported or blocked automatically: ${why}.`];
          this.#deps.log.info(
            "knowledge.spam.auto_skipped",
            "sure spam was not blocked automatically",
            { chat_id: subject.chat, reason: why },
          );
        }
      }
    }
    if (!(await this.#sendFlag(project.name, flag))) {
      this.#peerPending.delete(flag.id);
      return; // nothing is done unasked that the owner couldn't be told of
    }
    if (auto) {
      this.#autoBlock(flag);
    }
  }

  /** Sends a new flag, silently, and keeps it as its sender's in that chat; false if it failed. */
  async #sendFlag(project: string, flag: StoredFlag): Promise<boolean> {
    const text = this.#render(flag);
    this.#deps.own(text);
    try {
      const [messageId] = await this.#deps.send(flag.to.chat, text, {
        silent: true,
        ...(flag.to.topic !== undefined && { threadId: flag.to.topic }),
        buttons: this.#buttons(flag),
      });
      if (messageId !== undefined) {
        flag.flagMessage = messageId;
      }
      this.#save(flag);
      this.#deps.storage.set(flagOfKey(flag.secretary, flag.chat, flag.sender), flag.id);
      const stats = this.#stats(project);
      stats.flags += 1;
      this.#saveStats(project, stats);
      return true;
    } catch (error) {
      this.#deps.log.warn("knowledge.spam.flag_failed", "a flag could not be sent", {
        chat_id: flag.chat,
        error: (error as Error).message,
      });
      return false;
    }
  }

  /**
   * `sure-spam: auto`: reports and blocks a sure flag's sender through the envoy, after the
   * automatic blocks before it (one at a time: the envoy waits out its flood limits in turn),
   * and edits the notice to what was done and what wasn't.
   */
  #autoBlock(flag: StoredFlag): void {
    const autoBlock = this.#deps.envoy?.autoBlock;
    if (autoBlock === undefined) {
      return;
    }
    const { id, chat } = flag;
    const messageIds = flag.messages.map((message) => message.id);
    this.#autoChain = this.#autoChain.then(async () => {
      let outcome: EnvoyPeerOutcome;
      try {
        outcome = await this.#deps.span(
          "spam action",
          { "teleclaude.knowledge.spam.action": "block", "teleclaude.knowledge.spam.auto": true },
          () => autoBlock({ chatId: chat, messageIds, actions: ["report-spam", "block"] }),
        );
      } catch (error) {
        outcome = { status: "failed", summary: (error as Error).message };
      }
      try {
        await this.#blocked(id, undefined, "report", outcome);
      } catch (error) {
        this.#deps.log.warn(
          "knowledge.spam.block_failed",
          "an automatic block's outcome was lost",
          { chat_id: chat, error: (error as Error).message },
        );
      }
    });
  }

  /** Lets the automatic blocks under way finish (tests, and a clean stop). */
  settled(): Promise<void> {
    return this.#autoChain;
  }

  /** Where a flag's messages are, in words. */
  #where(flag: Pick<StoredFlag, "secretary" | "context" | "chatTitle" | "chatUsername">): string {
    if (flag.secretary) {
      return "your private chat (secretary mode)";
    }
    if (flag.context === "private") {
      return "a private chat with the bot";
    }
    return (
      flag.chatTitle ?? (flag.chatUsername === undefined ? "a group" : `@${flag.chatUsername}`)
    );
  }

  #who(flag: Pick<StoredFlag, "name" | "username" | "sender">): string {
    const name = flag.name ?? `user ${flag.sender}`;
    return flag.username === undefined ? name : `${name} (@${flag.username})`;
  }

  /** A flag's text while it is open (docs/design/spam-filter.md#the-flag). */
  #flagText(flag: StoredFlag): string {
    const latest = flag.messages.at(-1) as FlaggedMessage;
    const verdict =
      latest.verdict === "untrained"
        ? "not trained yet"
        : `${round(latest.score)} (${latest.verdict})`;
    const model =
      `${labelWords(latest.model)} (${round(latest.confidence)}` +
      `${latest.reason === undefined ? "" : `, ${latest.reason}`})`;
    const why =
      flag.reason === "unsure"
        ? "The model is unsure."
        : flag.reason === "disagreement"
          ? "The model and the filter disagree."
          : flag.secretary
            ? "The filter and the model agree it's spam."
            : "Someone with access: the model and the filter both say spam.";
    const count = `${flag.count} message${flag.count === 1 ? "" : "s"}`;
    const where = `in ${this.#where(flag)} from ${this.#who(flag)}`;
    const head = flag.past
      ? `🛡 Spam, not blocked yet: ${where}, ${count} marked spam earlier.`
      : flag.sure === "auto"
        ? `🛡 Spam, handled by itself (sure-spam: auto): ${where}, ${count}.`
        : flag.sure === "confirm"
          ? `🛡 Spam: ${where}, ${count}.`
          : `🛡 Spam? In ${this.#where(flag)} from ${this.#who(flag)}, ${count}.`;
    const views = flag.past
      ? `The filter: ${verdict}. The model: ${labelWords(latest.model)}.`
      : `The filter: ${verdict}. The model: ${model}. ${why}`;
    const ask =
      flag.sure === "confirm" && this.#open(flag).includes("block")
        ? [
            "⛔ Report them to Telegram and block them through your own login? One press does it: the report can't be withdrawn; a block can be undone (↩️ Unblock).",
          ]
        : [];
    return [
      head,
      views,
      ...ask,
      ...(flag.excerpt === undefined || flag.excerpt === ""
        ? []
        : [`«${flag.excerpt}» (their words)`]),
    ].join("\n");
  }

  /**
   * The actions a new flag offers (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats):
   * those the config turns on and the bot can do, asked of Telegram now; a line for each the bot
   * lacks the right for. In a group: Delete, Ban (deleting the flagged messages with it), Mute
   * (supergroups, only if turned on); in the bot's private chat: Delete, and Revoke access for
   * someone with access; in a secretary chat (Part 3), Delete through chat automation, with the
   * connection's right to delete all messages, and ⛔ Block and report through the owner's own
   * login (the envoy), while an envoy account bound to the bot is logged in, a line saying why
   * not otherwise (docs/design/spam-filter.md#without-the-envoy).
   */
  async #offers(
    project: ProjectConfig,
    subject: SpamSubject,
  ): Promise<Pick<StoredFlag, "offered" | "lacking" | "chatType">> {
    const actions = project.spam?.actions;
    if (actions === undefined) {
      return {};
    }
    const moderation = await this.#moderationOffers(actions, subject);
    if (!subject.secretary || actions.blockAndReport !== "ask") {
      return moderation;
    }
    let lacking: string | undefined;
    try {
      lacking =
        this.#deps.envoy === undefined
          ? "Block and report needs your own Telegram login through the envoy: /envoy."
          : blockLacking(await this.#deps.envoy.status(), this.#deps.now());
    } catch (error) {
      this.#deps.log.warn("knowledge.spam.envoy_failed", "the envoy's standing could not be read", {
        chat_id: subject.chat,
        error: (error as Error).message,
      });
      lacking = "Block and report: your login's state could not be read.";
    }
    return lacking === undefined
      ? { ...moderation, offered: [...(moderation.offered ?? []), "block"] }
      : { ...moderation, lacking: [...(moderation.lacking ?? []), lacking] };
  }

  /** The switchboard's actions a new flag offers (`sdk.moderation`), by the bot's rights. */
  async #moderationOffers(
    actions: NonNullable<ProjectConfig["spam"]>["actions"],
    subject: SpamSubject,
  ): Promise<Pick<StoredFlag, "offered" | "lacking" | "chatType">> {
    const wanted: ModerationKind[] = subject.secretary
      ? actions.delete === "ask"
        ? ["delete"]
        : []
      : subject.context === "group"
        ? (["delete", "ban", "mute"] as const).filter(
            // A chat posting (a channel) can be banned, not muted.
            (kind) => actions[kind] === "ask" && !(kind === "mute" && subject.sender < 0),
          )
        : subject.context === "private"
          ? (["delete", "revoke"] as const).filter(
              (kind) => actions[kind] === "ask" && (kind !== "revoke" || subject.access),
            )
          : [];
    if (wanted.length === 0) {
      return {};
    }
    let rights: BotChatRights;
    try {
      rights = await this.#deps.rights(
        subject.chat,
        subject.secretary ? { secretary: true } : undefined,
      );
    } catch (error) {
      this.#deps.log.warn("knowledge.spam.rights_failed", "the bot's rights could not be read", {
        chat_id: subject.chat,
        error: (error as Error).message,
      });
      return { lacking: ["No actions: the bot's rights there could not be read."] };
    }
    const offered: ModerationKind[] = [];
    const lacking: string[] = [];
    for (const kind of wanted) {
      const missing = missingRight(kind, rights, rights.type);
      if (missing === undefined) {
        offered.push(kind);
      } else {
        lacking.push(lackingLine(kind, missing));
      }
    }
    return {
      chatType: rights.type,
      ...(offered.length > 0 && { offered }),
      ...(lacking.length > 0 && { lacking }),
    };
  }

  /**
   * The actions a flag still offers: not done, nor made moot by one done; not a block and report
   * waiting for the envoy's answer.
   */
  #open(flag: StoredFlag): FlagAction[] {
    const done = flag.done ?? {};
    return (flag.offered ?? []).filter(
      (kind) =>
        done[kind] === undefined &&
        !(kind === "mute" && done.ban !== undefined) &&
        !(kind === "block" && this.#peerPending.has(flag.id)),
    );
  }

  /** A flag's text: what it asks, or what came of it, the actions' outcomes, and a question. */
  #render(flag: StoredFlag): string {
    const lines = [
      flag.state === "open" || flag.outcome === undefined ? this.#flagText(flag) : flag.outcome,
      ...(flag.notes ?? []),
    ];
    if (flag.state !== "ham" && flag.lacking !== undefined && flag.lacking.length > 0) {
      lines.push(...flag.lacking);
    }
    const pending = this.#peerPending.get(flag.id);
    if (pending !== undefined) {
      lines.push(
        pending === "report"
          ? "⏳ Reporting and blocking through your login…"
          : pending === "block"
            ? "⏳ Blocking through your login…"
            : "⏳ Unblocking through your login…",
      );
    }
    if (flag.confirm !== undefined) {
      lines.push(this.#question(flag, flag.confirm));
    }
    return lines.join("\n");
  }

  /** The second press's question: what will happen, and what can't be undone. */
  #question(flag: StoredFlag, kind: FlagAction): string {
    const who = this.#who(flag);
    const where = this.#where(flag);
    const count = `${flag.messages.length} flagged message${flag.messages.length === 1 ? "" : "s"}`;
    switch (kind) {
      case "delete":
        return flag.secretary
          ? `🗑 Delete the ${count} of ${who} in ${where}, through chat automation? A deletion can't be undone, and Telegram deletes only messages under 48 hours old; whether they go for ${who} too is Telegram's to decide.`
          : `🗑 Delete the ${count} of ${who} in ${where}? A deletion can't be undone (Telegram deletes only messages under 48 hours old).`;
      case "ban":
        return `⛔ Ban ${who} from ${where} and delete the ${count}? They can't come back until unbanned (Undo); the deletion can't be undone.`;
      case "mute": {
        const muteFor = this.#muteFor(flag);
        return muteFor === undefined
          ? `🔇 Mute ${who} in ${where}? They can't write there until it is undone (Undo).`
          : `🔇 Mute ${who} in ${where} for ${spanWords(muteFor)}? They can't write there until it runs out, or is undone sooner (Undo).`;
      }
      case "revoke":
        return `🔒 Take ${who}'s access to the bot away, as /revoke does? Their messages stop reaching sessions; /allow gives it back.`;
      case "block":
        return `⛔ Report ${who} to Telegram as spam and block them, through your own login? The report can't be withdrawn; a block can be undone in Telegram's settings. The chat itself stays (🗑 deletes messages separately).`;
    }
  }

  /**
   * A flag's buttons: ✅ Not spam and 🚫 Spam while open; after 🚫 Spam, ✅ Not spam to undo.
   * Below, a row of the actions it offers (not after Not spam), and ↩️ Undo for a ban or a mute
   * done; while an action waits for its second press, only Yes and Cancel.
   */
  #buttons(flag: StoredFlag): ExtensionButton[][] {
    if (flag.confirm === "block") {
      return [
        [
          this.#deps.button("⛔ Report and block", `s:${flag.id}:y:k`),
          this.#deps.button("Block only", `s:${flag.id}:y:o`),
        ],
        [this.#deps.button("✖ Cancel", `s:${flag.id}:n`)],
      ];
    }
    if (flag.confirm !== undefined) {
      const letter = ACTION_LETTER[flag.confirm];
      return [
        [
          this.#deps.button(`✅ Yes: ${ACTION_NAME[flag.confirm]}`, `s:${flag.id}:y:${letter}`),
          this.#deps.button("✖ Cancel", `s:${flag.id}:n`),
        ],
      ];
    }
    const rows: ExtensionButton[][] = [];
    let actions = flag.state === "ham" ? [] : this.#open(flag);
    // A sure flag's ⛔ is one press, the question being the flag itself.
    const oneTap = flag.sure !== undefined && actions.includes("block");
    if (oneTap) {
      rows.push([
        this.#deps.button("⛔ Report and block", `s:${flag.id}:y:k`),
        this.#deps.button("Block only", `s:${flag.id}:y:o`),
      ]);
      actions = actions.filter((kind) => kind !== "block");
    }
    const notSpam = this.#deps.button("✅ Not spam", `s:${flag.id}:h`);
    // An automatic block under way: its outcome comes first, then Not spam and Unblock.
    const autoPending = flag.sure === "auto" && this.#peerPending.has(flag.id);
    if (
      !autoPending &&
      (flag.state === "spam" || (flag.state === "open" && (oneTap || flag.sure === "auto")))
    ) {
      rows.push([notSpam]);
    } else if (!autoPending && flag.state === "open") {
      rows.push([notSpam, this.#deps.button("🚫 Spam", `s:${flag.id}:s`)]);
    }
    if (actions.length > 0) {
      rows.push(
        actions.map((kind) =>
          this.#deps.button(ACTION_BUTTON[kind], `s:${flag.id}:a:${ACTION_LETTER[kind]}`),
        ),
      );
    }
    const undo = (["ban", "mute", "block"] as const).filter(
      (kind) =>
        flag.done?.[kind] !== undefined && !(kind === "block" && this.#peerPending.has(flag.id)),
    );
    if (undo.length > 0) {
      rows.push(
        undo.map((kind) =>
          this.#deps.button(
            kind === "block" ? "↩️ Unblock" : `↩️ Undo ${kind}`,
            `s:${flag.id}:u:${ACTION_LETTER[kind]}`,
          ),
        ),
      );
    }
    return rows;
  }

  #load(id: string): StoredFlag | undefined {
    return this.#deps.storage.get(`${FLAG_PREFIX}${id}`) as StoredFlag | undefined;
  }

  #save(flag: StoredFlag): void {
    this.#deps.storage.set(`${FLAG_PREFIX}${flag.id}`, flag);
  }

  /** Flags waiting for a person's word. */
  #openFlags(project?: string): number {
    return this.#deps.storage
      .keys(FLAG_PREFIX)
      .map((key) => this.#deps.storage.get(key) as StoredFlag | undefined)
      .filter(
        (flag) => flag?.state === "open" && (project === undefined || flag.project === project),
      ).length;
  }

  // ---- Presses ----------------------------------------------------------------

  /**
   * A press on a flag (`s:<flag>:h|s` a label; `s:<flag>:a|y|u:<action>` an action asked for,
   * confirmed or undone; `s:<flag>:n` a cancel), on a reset's confirmation (`s:reset:<token>`),
   * or on the offer of the senders marked spam earlier (`s:past`).
   */
  async onPress(press: ButtonPress): Promise<ButtonAnswer | undefined> {
    const reset = /^s:reset:([A-Za-z0-9_-]{1,16})$/.exec(press.data);
    if (reset !== null) {
      return this.#resetPress(press, reset[1] as string);
    }
    if (press.data === "s:past") {
      if (press.user.id !== this.#deps.ownerId) {
        return { toast: "Only the bot's owner can do this." };
      }
      return { toast: "Done.", edit: { text: await this.flagPast() } };
    }
    const match = /^s:([A-Za-z0-9_-]{1,16}):(h|s|n|[ayu]:[dbmrk]|y:o)$/.exec(press.data);
    if (match === null) {
      return undefined;
    }
    const flag = this.#load(match[1] as string);
    if (
      flag === undefined ||
      (flag.flagMessage !== undefined &&
        (press.chatId !== flag.to.chat || press.messageId !== flag.flagMessage))
    ) {
      return { toast: "This flag is no longer open.", edit: {} };
    }
    const what = match[2] as string;
    if (what === "h" || what === "s") {
      return this.#labelPress(flag, press, what === "h" ? "ham" : "spam");
    }
    if (what === "n") {
      return this.#cancelPress(flag, press);
    }
    const kind = LETTER_ACTION[what.slice(2)] as FlagAction;
    switch (what[0]) {
      case "a":
        return this.#askPress(flag, press, kind);
      case "y":
        return kind === "block"
          ? this.#blockPress(flag, press, what === "y:k")
          : this.#confirmPress(flag, press, kind);
      default:
        return kind === "block"
          ? this.#unblockPress(flag, press)
          : this.#undoPress(flag, press, kind);
    }
  }

  /**
   * Who pressed, and whether they may: the owner; on a group's flag, that group's administrators
   * (asked of Telegram now), for a label any of them, for an action those holding its right.
   * An answer to give instead when they may not.
   */
  async #presser(
    flag: StoredFlag,
    press: ButtonPress,
    kind?: FlagAction,
  ): Promise<{ source: LabelSource } | { refused: ButtonAnswer }> {
    if (press.user.id === this.#deps.ownerId) {
      return { source: "owner" };
    }
    const doing = kind === undefined ? "label this" : "do this";
    if (flag.secretary || flag.context !== "group" || kind === "revoke" || kind === "block") {
      return { refused: { toast: `Only the bot's owner can ${doing}.` } };
    }
    let member: ChatMemberInfo;
    try {
      member = await this.#deps.member(flag.chat, press.user.id);
    } catch (error) {
      this.#deps.log.warn("knowledge.spam.member_failed", "a presser's standing is unknown", {
        chat_id: flag.chat,
        error: (error as Error).message,
      });
      return {
        refused: { toast: `Telegram couldn't confirm you administer ${this.#where(flag)}.` },
      };
    }
    if (member.status !== "creator" && member.status !== "administrator") {
      return {
        refused: {
          toast: `Only the bot's owner or an administrator of ${this.#where(flag)} can ${doing}.`,
        },
      };
    }
    if (kind !== undefined) {
      const missing = missingRight(kind, member, flag.chatType ?? "supergroup");
      if (missing !== undefined) {
        this.#counted(flag, kind, "refused", press, missing);
        return {
          refused: { toast: `You need the right ${missing} in ${this.#where(flag)} for this.` },
        };
      }
    }
    return { source: "admin" };
  }

  /** A label press: the person's label, learned, and the flag edited to say so. */
  async #labelPress(flag: StoredFlag, press: ButtonPress, label: SpamClass): Promise<ButtonAnswer> {
    const who = await this.#presser(flag, press);
    if ("refused" in who) {
      return who.refused;
    }
    const { source } = who;
    if (flag.state === label && (source === "admin" || flag.by === "owner")) {
      return { toast: `Already labelled ${label === "ham" ? "not spam" : "spam"}.` };
    }
    if (flag.sure === "auto" && this.#peerPending.has(flag.id)) {
      return { toast: "Wait for the block under way, then press again." };
    }
    if (!this.#label(flag, label, source, press.user.id)) {
      return { toast: "The owner's label stands." };
    }
    this.#save(flag);
    // Not spam on a sender blocked through a flag unblocks them too (the report stays).
    const unblocking =
      label === "ham" && flag.done?.block !== undefined && !this.#peerPending.has(flag.id);
    if (unblocking) {
      this.#unblock(flag, press);
    }
    return {
      toast:
        label === "ham"
          ? unblocking
            ? "Labelled not spam; unblocking…"
            : "Labelled not spam."
          : "Labelled spam.",
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  /**
   * Labels a flag's messages for a person, and says so on the flag; false when an owner's label
   * stood against an administrator's.
   */
  #label(flag: StoredFlag, label: SpamClass, source: LabelSource, by: number): boolean {
    const project = this.#deps.project(flag.project);
    const result = this.#deps.span(
      "spam press",
      { "teleclaude.knowledge.spam.label": label, "teleclaude.knowledge.spam.by": source },
      () => this.#labelFlag(flag, label, source, by, project?.spam),
    );
    if (result.labelled === 0 && result.kept > 0) {
      return false;
    }
    flag.state = label;
    flag.by = source === "admin" ? "admin" : "owner";
    delete flag.excerpt;
    const count = `${flag.count} message${flag.count === 1 ? "" : "s"}`;
    const byWhom = source === "admin" ? " (an administrator's label)" : "";
    const released =
      result.released > 0 ? ` ${result.released} held message(s) were handed over.` : "";
    flag.outcome =
      label === "ham"
        ? `✅ Not spam${byWhom}: ${this.#who(flag)} in ${this.#where(flag)}, ${count}. The filter learned from them.${released}`
        : `🚫 Spam${byWhom}: ${this.#who(flag)} in ${this.#where(flag)}, ${count}. Labelled; the filter learned from them.` +
          (result.retracted > 0
            ? ` ${result.retracted} concern(s) drawn from them were ended.`
            : "");
    return true;
  }

  /** An action's first press: the flag asks whether to (destructive actions take two presses). */
  async #askPress(flag: StoredFlag, press: ButtonPress, kind: FlagAction): Promise<ButtonAnswer> {
    if (!this.#open(flag).includes(kind) || flag.state === "ham") {
      return {
        toast: "This action isn't offered on this flag now.",
        edit: { buttons: this.#buttons(flag) },
      };
    }
    const who = await this.#presser(flag, press, kind);
    if ("refused" in who) {
      return who.refused;
    }
    flag.confirm = kind;
    this.#save(flag);
    this.#counted(flag, kind, "asked", press);
    return {
      toast: kind === "block" ? "Report and block, or block only?" : "Press Yes to go ahead.",
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  async #cancelPress(flag: StoredFlag, press: ButtonPress): Promise<ButtonAnswer> {
    const kind = flag.confirm;
    if (kind === undefined) {
      return { toast: "This was already answered.", edit: { buttons: this.#buttons(flag) } };
    }
    const who = await this.#presser(flag, press, kind);
    if ("refused" in who) {
      return who.refused;
    }
    delete flag.confirm;
    this.#save(flag);
    this.#counted(flag, kind, "cancelled", press);
    return {
      toast: "Cancelled.",
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  /**
   * An action's second press: the switchboard checks the presser and the bot's right again and
   * does it; the flag says what was done and what couldn't be, and the messages are labelled spam
   * as 🚫 would label them.
   */
  async #confirmPress(
    flag: StoredFlag,
    press: ButtonPress,
    kind: ModerationKind,
  ): Promise<ButtonAnswer> {
    if (flag.confirm !== kind) {
      return { toast: "This was already answered.", edit: { buttons: this.#buttons(flag) } };
    }
    const who = await this.#presser(flag, press, kind);
    if ("refused" in who) {
      return who.refused;
    }
    const muteFor = kind === "mute" ? this.#muteFor(flag) : undefined;
    const outcome = await this.#act(flag, press, kind, {
      kind,
      chatId: flag.chat,
      senderId: flag.sender,
      messageIds: flag.messages.map((message) => message.id),
      ...(flag.secretary && { secretary: true }),
      ...(muteFor !== undefined && { durationMs: muteFor }),
    });
    if (outcome.status === "refused" && outcome.missing?.who !== "bot") {
      // The presser may not after all (the switchboard asked Telegram again): nothing changes.
      return { toast: outcome.summary };
    }
    delete flag.confirm;
    const name = ACTION_NAME[kind];
    const notes = flag.notes ?? [];
    if (outcome.status === "refused") {
      // The bot lost the right since the flag was sent: the button goes, and the flag says why.
      flag.offered = (flag.offered ?? []).filter((offered) => offered !== kind);
      flag.lacking = [
        ...(flag.lacking ?? []),
        lackingLine(kind, outcome.missing?.right ?? "administrator"),
      ];
      notes.push(`⚠️ ${name} was not done: ${outcome.summary}.`);
    } else if (outcome.status === "failed") {
      notes.push(`⚠️ ${name} failed: ${outcome.summary}.`);
    } else {
      const done = flag.done ?? {};
      done[kind] = outcome.actionId ?? 0;
      if (kind === "ban" && outcome.deleted !== undefined) {
        done.delete = done.delete ?? 0;
      }
      flag.done = done;
      notes.push(this.#doneLine(flag, kind, outcome, who.source, muteFor));
      if (flag.state !== "spam") {
        this.#label(flag, "spam", who.source, press.user.id);
      }
    }
    flag.notes = notes;
    this.#save(flag);
    return {
      toast:
        outcome.status === "done" ? `${name}: done.` : `${name}: ${outcome.summary}`.slice(0, 190),
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  /**
   * ⛔ Block and report's second press (docs/design/spam-filter.md#the-button): Report and block,
   * or Block only. The owner's alone; the switchboard checks the press again and passes it to the
   * envoy, whose answer may take a while (a flood wait), so the flag first says it is under way,
   * and the outcome edits it once it comes: reported and blocked, or what failed and why. Done,
   * the messages are labelled spam as the owner's, as 🚫 would.
   */
  async #blockPress(flag: StoredFlag, press: ButtonPress, report: boolean): Promise<ButtonAnswer> {
    // A sure flag's ⛔ needs no question: the flag asks it, and one press answers.
    const oneTap =
      flag.sure !== undefined && flag.state !== "ham" && this.#open(flag).includes("block");
    if ((flag.confirm !== "block" && !oneTap) || this.#peerPending.has(flag.id)) {
      return { toast: "This was already answered.", edit: { buttons: this.#buttons(flag) } };
    }
    const who = await this.#presser(flag, press, "block");
    if ("refused" in who) {
      return who.refused;
    }
    const envoy = this.#deps.envoy;
    if (envoy === undefined) {
      return { toast: "Blocking and reporting need the envoy, which this bot can't reach." };
    }
    delete flag.confirm;
    const kind = report ? "report" : "block";
    this.#peerPending.set(flag.id, kind);
    this.#save(flag);
    // The flag says it is under way before the request goes, so the outcome's edit comes after.
    await this.#editFlag(press.chatId, press.messageId, flag);
    this.#envoyRequest(flag, press, report ? ["report-spam", "block"] : ["block"], (outcome) =>
      this.#blocked(flag.id, press.user.id, kind, outcome),
    );
    return {
      toast: report ? "Reporting and blocking through your login…" : "Blocking through your login…",
    };
  }

  /**
   * Asks the envoy for a press being handled (now: the switchboard takes the press only then),
   * and hands its outcome on once it comes; a failure to hand it on is logged.
   */
  #envoyRequest(
    flag: StoredFlag,
    press: ButtonPress,
    actions: EnvoyPeerAction["actions"],
    then: (outcome: EnvoyPeerOutcome) => Promise<void>,
  ): void {
    const envoy = this.#deps.envoy;
    let pending: Promise<EnvoyPeerOutcome>;
    try {
      if (envoy === undefined) {
        throw new Error("blocking and reporting need the envoy, which this bot can't reach");
      }
      pending = this.#deps.span(
        "spam action",
        { "teleclaude.knowledge.spam.action": actions.includes("unblock") ? "unblock" : "block" },
        () =>
          envoy.peerAction(press, {
            chatId: flag.chat,
            messageIds: flag.messages.map((message) => message.id),
            actions,
          }),
      );
    } catch (error) {
      pending = Promise.reject(error);
    }
    void pending
      .catch(
        (error: unknown): EnvoyPeerOutcome => ({
          status: "failed",
          summary: (error as Error).message,
        }),
      )
      .then(then)
      .catch((error: unknown) =>
        this.#deps.log.warn(
          "knowledge.spam.block_failed",
          "a block and report's outcome was lost",
          {
            chat_id: flag.chat,
            error: (error as Error).message,
          },
        ),
      );
  }

  /**
   * A block and report's outcome, on its flag: the owner's press (`by`), or the bot's own for
   * `sure-spam: auto` (none). Blocked, the sender is remembered as blocked through a flag; on the
   * owner's press the messages are labelled spam as theirs. An automatic block that didn't block
   * leaves the flag asking, with one press.
   */
  async #blocked(
    id: string,
    by: number | undefined,
    kind: "report" | "block",
    outcome: EnvoyPeerOutcome,
  ): Promise<void> {
    this.#peerPending.delete(id);
    const flag = this.#load(id);
    if (flag === undefined) {
      return;
    }
    const report = kind === "report";
    const who = this.#who(flag);
    const notes = flag.notes ?? [];
    let counted: string = outcome.status;
    let didBlock = false;
    if (outcome.status === "refused" && outcome.login !== undefined) {
      // The owner's login can't act now: the button goes, and the flag says why.
      flag.offered = (flag.offered ?? []).filter((each) => each !== "block");
      flag.lacking = [...(flag.lacking ?? []), `Block and report: ${outcome.summary}.`];
      notes.push(`⚠️ Block and report was not done: ${outcome.summary}.`);
    } else if (outcome.status === "refused") {
      notes.push(`⚠️ Block and report was not done: ${outcome.summary}.`);
    } else if (outcome.status === "failed") {
      notes.push(`⚠️ Block and report failed: ${outcome.summary}.`);
    } else {
      const results = outcome.results ?? [];
      const reported = results.find((result) => result.action === "report-spam");
      const blocked = results.find((result) => result.action === "block");
      const didReport = reported?.outcome === "done";
      didBlock = blocked?.outcome === "done";
      if (didBlock) {
        const done = flag.done ?? {};
        done.block = outcome.actionId ?? 0;
        flag.done = done;
        this.#deps.storage.set(`${BLOCKED_PREFIX}${flag.chat}`, flag.id);
        this.#deps.storage.delete(`${UNBLOCKED_PREFIX}${flag.chat}`);
      }
      if (didBlock && (didReport || !report)) {
        notes.push(didReport ? `⛔ Reported as spam and blocked: ${who}.` : `⛔ Blocked: ${who}.`);
      } else if (didBlock) {
        notes.push(`⛔ Blocked: ${who}; not reported: ${stepWhy(reported)}.`);
      } else if (didReport) {
        notes.push(`🚩 Reported as spam: ${who}; not blocked: ${stepWhy(blocked)}.`);
      } else {
        notes.push(`⚠️ Block and report failed: ${stepWhy(blocked ?? reported)}.`);
      }
      counted = didBlock || didReport ? "done" : "failed";
      if ((didBlock || didReport) && flag.state !== "spam") {
        if (by === undefined) {
          // The bot's own act: the model's labels stand, no label of the owner's is made up.
          flag.state = "spam";
        } else {
          this.#label(flag, "spam", "owner", by);
        }
      }
    }
    if (by === undefined && !didBlock) {
      // Not blocked by itself: the notice becomes the question, one press.
      flag.sure = "confirm";
    }
    flag.notes = notes;
    this.#save(flag);
    this.#counted(flag, "block", counted, by);
    if (flag.flagMessage !== undefined) {
      await this.#editFlag(flag.to.chat, flag.flagMessage, flag);
    }
  }

  /** ↩️ Unblock: undoes a block done through the flag (a report can't be withdrawn). One press. */
  async #unblockPress(flag: StoredFlag, press: ButtonPress): Promise<ButtonAnswer> {
    if (flag.done?.block === undefined || this.#peerPending.has(flag.id)) {
      return { toast: "There is nothing to undo.", edit: { buttons: this.#buttons(flag) } };
    }
    const who = await this.#presser(flag, press, "block");
    if ("refused" in who) {
      return who.refused;
    }
    this.#unblock(flag, press);
    return {
      toast: "Unblocking through your login…",
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  /** Starts an unblock for the owner's press being handled; its outcome edits the flag. */
  #unblock(flag: StoredFlag, press: ButtonPress): void {
    this.#peerPending.set(flag.id, "unblock");
    this.#envoyRequest(flag, press, ["unblock"], (outcome) =>
      this.#unblocked(flag.id, press.user.id, outcome),
    );
  }

  /** An unblock's outcome, on its flag: the bot never blocks that sender by itself again. */
  async #unblocked(id: string, by: number, outcome: EnvoyPeerOutcome): Promise<void> {
    this.#peerPending.delete(id);
    const flag = this.#load(id);
    if (flag === undefined) {
      return;
    }
    const notes = flag.notes ?? [];
    const result = outcome.results?.find((each) => each.action === "unblock");
    let counted: string = outcome.status;
    if (outcome.status === "done" && result?.outcome === "done") {
      const done = flag.done ?? {};
      delete done.block;
      flag.done = done;
      this.#deps.storage.delete(`${BLOCKED_PREFIX}${flag.chat}`);
      this.#deps.storage.set(`${UNBLOCKED_PREFIX}${flag.chat}`, this.#deps.now());
      notes.push(`↩️ Unblocked: ${this.#who(flag)}. A report, if one was made, can't be withdrawn.`);
    } else {
      counted = outcome.status === "done" ? "failed" : outcome.status;
      notes.push(
        `⚠️ Unblocking failed: ${outcome.status === "done" ? stepWhy(result) : outcome.summary}.`,
      );
    }
    flag.notes = notes;
    this.#save(flag);
    this.#counted(flag, "unblock", counted, by);
    if (flag.flagMessage !== undefined) {
      await this.#editFlag(flag.to.chat, flag.flagMessage, flag);
    }
  }

  /** Edits a flag's message to its text and buttons now; a failure is logged. */
  async #editFlag(chatId: number, messageId: number, flag: StoredFlag): Promise<void> {
    const text = this.#render(flag);
    this.#deps.own(text);
    try {
      await this.#deps.edit(chatId, messageId, text, { buttons: this.#buttons(flag) });
    } catch (error) {
      this.#deps.log.warn("knowledge.spam.flag_failed", "a flag could not be edited", {
        chat_id: flag.chat,
        error: (error as Error).message,
      });
    }
  }

  /** The project's `mute-for` (ms) for a flag's mute, as the config says now; none: until undone. */
  #muteFor(flag: StoredFlag): number | undefined {
    return this.#deps.project(flag.project)?.spam?.actions.muteForMs;
  }

  /** Undoes a ban or a mute the flag did: one press. */
  async #undoPress(
    flag: StoredFlag,
    press: ButtonPress,
    kind: ModerationKind,
  ): Promise<ButtonAnswer> {
    const actionId = flag.done?.[kind];
    if ((kind !== "ban" && kind !== "mute") || actionId === undefined) {
      return { toast: "There is nothing to undo.", edit: { buttons: this.#buttons(flag) } };
    }
    const who = await this.#presser(flag, press, kind);
    if ("refused" in who) {
      return who.refused;
    }
    const outcome = await this.#act(flag, press, "undo", { kind: "undo", actionId });
    if (outcome.status === "refused" && outcome.missing?.who !== "bot") {
      return { toast: outcome.summary };
    }
    const notes = flag.notes ?? [];
    if (outcome.status === "done") {
      const done = flag.done ?? {};
      delete done[kind];
      flag.done = done;
      notes.push(
        `↩️ ${kind === "ban" ? "Ban" : "Mute"} undone${who.source === "admin" ? " by an administrator" : ""}: ${this.#who(flag)} may ${kind === "ban" ? "join" : "write in"} ${this.#where(flag)} again.`,
      );
    } else {
      notes.push(`⚠️ Undoing the ${kind} failed: ${outcome.summary}.`);
    }
    flag.notes = notes;
    this.#save(flag);
    return {
      toast: outcome.status === "done" ? "Undone." : outcome.summary.slice(0, 190),
      edit: { text: this.#render(flag), buttons: this.#buttons(flag) },
    };
  }

  /** What an action did, in a line for the flag. */
  #doneLine(
    flag: StoredFlag,
    kind: ModerationKind,
    outcome: ModerationOutcome,
    source: LabelSource,
    muteFor?: number,
  ): string {
    const by = source === "admin" ? " (by an administrator)" : "";
    const deleted =
      outcome.deleted === undefined
        ? ""
        : flag.secretary
          ? ` ${outcome.deleted} message(s) deleted through chat automation.` +
            (outcome.old === undefined || outcome.old === 0
              ? ""
              : ` ${outcome.old} of them were over 48 hours old, which Telegram doesn't delete: they may still be there.`)
          : ` ${outcome.deleted} message(s) deleted (Telegram skips any over 48 hours old).`;
    const skipped =
      outcome.skipped === undefined || outcome.skipped === 0
        ? ""
        : flag.secretary
          ? ` ${outcome.skipped} weren't theirs in secretary mode's record, or were gone already, and were left.`
          : ` ${outcome.skipped} weren't theirs in the bot's record, and were left.`;
    const note = outcome.note === undefined ? "" : ` Note: ${outcome.note}.`;
    switch (kind) {
      case "delete":
        return `🗑 Deleted${by}:${deleted}${skipped}`;
      case "ban":
        return `⛔ Banned${by}: ${this.#who(flag)} from ${this.#where(flag)}.${deleted}${skipped}${note}`;
      case "mute":
        return outcome.until === undefined
          ? `🔇 Muted${by}: ${this.#who(flag)} in ${this.#where(flag)}, until undone.`
          : `🔇 Muted${by}${muteFor === undefined ? "" : ` for ${spanWords(muteFor)}`}: ${this.#who(flag)} in ${this.#where(flag)}, until ${utcTime(outcome.until)} or undone sooner.`;
      case "revoke":
        return `🔒 ${outcome.summary.replace(/^./, (c) => c.toUpperCase())}.`;
    }
  }

  /** Asks the switchboard for an action, and counts and logs how it went. */
  async #act(
    flag: StoredFlag,
    press: ButtonPress,
    kind: ModerationKind | "undo",
    action: ModerationAction,
  ): Promise<ModerationOutcome> {
    let outcome: ModerationOutcome;
    try {
      outcome = await this.#deps.span(
        "spam action",
        { "teleclaude.knowledge.spam.action": kind },
        () => this.#deps.act(press, action),
      );
    } catch (error) {
      outcome = { status: "failed", summary: (error as Error).message };
    }
    this.#counted(flag, kind, outcome.status, press, outcome.missing?.right);
    return outcome;
  }

  #counted(
    flag: StoredFlag,
    action: FlagAction | "unblock" | "undo",
    outcome: string,
    /** The presser (a press, or their id); none: the bot's own act (`sure-spam: auto`). */
    by: ButtonPress | number | undefined,
    missing?: string,
  ): void {
    const userId = typeof by === "object" ? by.user.id : by;
    this.#deps.metrics.actions.add(1, { action, outcome });
    this.#deps.log.info("knowledge.spam.action", "a flag's action was pressed", {
      chat_id: flag.chat,
      action,
      outcome,
      by: userId === undefined ? "auto" : userId === this.#deps.ownerId ? "owner" : "admin",
      ...(userId !== undefined && { user_id: userId }),
      ...(missing !== undefined && { missing }),
    });
  }

  /** A person's label of a flag's messages: learned, marked, and what followed. */
  #labelFlag(
    flag: StoredFlag,
    label: SpamClass,
    source: LabelSource,
    by: number,
    spam: SpamConfig | undefined,
  ): { labelled: number; kept: number; released: number; retracted: number } {
    const classifier = this.#deps.classifier();
    const stats = this.#stats(flag.project);
    let labelled = 0;
    let kept = 0;
    let released = 0;
    for (const message of flag.messages) {
      const outcome = classifier.label({
        chat: flag.chat,
        message: message.id,
        sender: flag.sender,
        source,
        label,
        features: message.hashes,
        hashed: true,
        by,
        at: this.#deps.now(),
        ...(source === "admin" && spam !== undefined && { weight: spam.adminWeight }),
      });
      if (outcome.outcome === "kept" || outcome.outcome === "bounded") {
        kept += 1;
        continue;
      }
      labelled += 1;
      this.#override(flag, stats, source, label, outcome.previous, message);
      if (outcome.withdrawn.length > 0) {
        this.#deps.log.info(
          "knowledge.spam.withdrawn",
          "the model's labels of the sender there were taken out",
          { chat_id: flag.chat, withdrawn: outcome.withdrawn.length },
        );
      }
      const mark = this.#deps.mark(
        {
          chatId: flag.chat,
          messageId: message.id,
          ...(flag.secretary && { secretary: true }),
        },
        {
          verdict: message.verdict as ScreenMark["verdict"],
          score: message.score,
          model: message.model,
          label,
        },
      );
      if (mark.released === true) {
        released += 1;
      }
      this.#deps.log.info("knowledge.spam.labelled", "a person labelled a message", {
        chat_id: flag.chat,
        message_id: message.id,
        source,
        label,
        outcome: outcome.outcome,
      });
    }
    this.#saveStats(flag.project, stats);
    const retracted =
      source === "owner" && label === "spam"
        ? this.#retract(
            flag.secretary,
            flag.chat,
            flag.messages.map((message) => message.id),
          )
        : 0;
    return { labelled, kept, released, retracted };
  }

  /** Counts a person's label against what it overrode (the model's, an administrator's, the classifier's). */
  #override(
    flag: Pick<StoredFlag, "chat">,
    stats: SpamStats,
    source: LabelSource,
    label: SpamClass,
    previous: { source: LabelSource; label: SpamClass } | undefined,
    message?: Pick<FlaggedMessage, "model" | "verdict">,
  ): void {
    const by = source === "admin" ? "admin" : "owner";
    const model =
      message?.model !== undefined && message.model !== "unsure"
        ? message.model
        : previous?.source === "model"
          ? previous.label
          : undefined;
    if (source === "owner" && model !== undefined) {
      if (model === label) stats.ownerAgreed += 1;
      else stats.ownerDisagreed += 1;
    }
    if (source === "owner" && previous?.source === "admin") {
      const group = String(flag.chat);
      const entry = stats.admins[group] ?? { agreed: 0, disagreed: 0 };
      if (previous.label === label) entry.agreed += 1;
      else entry.disagreed += 1;
      stats.admins[group] = entry;
    }
    let of: "model" | "admin" | "classifier" | undefined;
    if (previous !== undefined && previous.label !== label && previous.source !== "owner") {
      of = previous.source === "admin" ? "admin" : "model";
    } else if (model !== undefined && model !== label) {
      of = "model";
    } else if (
      (message?.verdict === "spam" && label === "ham") ||
      (message?.verdict === "clean" && label === "spam")
    ) {
      of = "classifier";
    }
    if (of !== undefined) {
      this.#deps.metrics.overrides.add(1, { by, of, label });
    }
  }

  /**
   * Ends the live concerns drawn only from messages the owner labelled spam (decision 16); one
   * drawn from others too is kept. How many ended.
   */
  #retract(secretary: boolean, chat: number, messages: readonly number[]): number {
    const classifier = this.#deps.classifier();
    const registry = this.#deps.registry;
    const ownerSpam = (id: string): boolean => {
      const parsed = /^(?:secretary:)?(-?\d+):(\d+)$/.exec(id);
      if (parsed === null) {
        return false;
      }
      const label = classifier.labelOf(Number(parsed[1]), Number(parsed[2]));
      return label?.source === "owner" && label.label === "spam";
    };
    let ended = 0;
    const seen = new Set<number>();
    for (const message of messages) {
      const id = `${secretary ? "secretary:" : ""}${chat}:${message}`;
      for (const concern of registry.liveFrom(id)) {
        if (seen.has(concern.id)) {
          continue;
        }
        seen.add(concern.id);
        if (
          concern.messages.length > 0 &&
          concern.messages.every(ownerSpam) &&
          registry.end(concern.id, "the messages it came from were labelled spam", this.#deps.now())
        ) {
          ended += 1;
        }
      }
    }
    if (ended > 0) {
      this.#deps.log.info("knowledge.spam.retracted", "concerns drawn from spam were ended", {
        chat_id: chat,
        ended,
      });
    }
    return ended;
  }

  // ---- Senders marked spam earlier ---------------------------------------------

  /**
   * The secretary chats' senders marked spam earlier and not blocked through a flag
   * (docs/knowledge.md#spam-filter, the past senders): a message of theirs the owner labelled
   * spam, or the filter and the model both called spam (and nobody labelled not spam), among
   * those {@link #mayAct} allows, and none whose flag offers ⛔ already or waits for the envoy.
   * Their messages by chat, the latest last; or why there is no list.
   */
  #pastSenders(): Map<number, StoredSecretaryMessage[]> | string {
    const project = this.#deps.secretaryProject();
    if (project?.spam === undefined) {
      return "No project screens the secretary chats.";
    }
    if (project.spam.actions.blockAndReport !== "ask") {
      return "Block and report is off (actions.block-and-report).";
    }
    const read = this.#deps.secretary;
    if (read === undefined) {
      return "The bot keeps no record of your private chats (secretary mode).";
    }
    const found = new Map<number, StoredSecretaryMessage[]>();
    let after: StoredSecretaryMessage["cursor"] | undefined;
    for (;;) {
      const page = read({ ...(after !== undefined && { after }), limit: PAGE });
      for (const message of page) {
        const mark = message.screen;
        if (
          message.outgoing ||
          message.from.id !== message.chatId ||
          mark === undefined ||
          mark.label === "ham" ||
          !(mark.label === "spam" || (mark.verdict === "spam" && mark.model === "spam"))
        ) {
          continue;
        }
        const list = found.get(message.chatId) ?? [];
        list.push(message);
        found.set(message.chatId, list);
      }
      if (page.length < PAGE) break;
      after = page.at(-1)?.cursor;
    }
    for (const chat of [...found.keys()]) {
      const flagId = this.#deps.storage.get(flagOfKey(true, chat, chat)) as string | undefined;
      const flag = flagId === undefined ? undefined : this.#load(flagId);
      const covered =
        flag !== undefined &&
        (this.#peerPending.has(flag.id) ||
          flag.done?.block !== undefined ||
          (flag.state !== "ham" && this.#open(flag).includes("block")));
      if (covered || !this.#mayAct(chat)) {
        found.delete(chat);
      }
    }
    return found;
  }

  /** How many senders the past senders' list would flag now (0 when there is no list). */
  pastCount(): number {
    const senders = this.#pastSenders();
    return typeof senders === "string" ? 0 : senders.size;
  }

  /**
   * Flags the secretary chats' senders marked spam earlier and not blocked, one sure flag each
   * (one press: ⛔ Report and block, Block only, ✅ Not spam), the latest first, at most
   * {@link MAX_PAST} a run. Never automatic, whatever `sure-spam` says: the past is the owner's
   * to press. What was done, in words.
   */
  async flagPast(): Promise<string> {
    const senders = this.#pastSenders();
    if (typeof senders === "string") {
      return senders;
    }
    if (senders.size === 0) {
      return "No sender in your secretary chats marked spam earlier is waiting to be blocked.";
    }
    let lacking: string | undefined;
    try {
      lacking =
        this.#deps.envoy === undefined
          ? "Block and report needs your own Telegram login through the envoy: /envoy."
          : blockLacking(await this.#deps.envoy.status(), this.#deps.now());
    } catch (error) {
      lacking = `Block and report: your login's state could not be read (${(error as Error).message}).`;
    }
    if (lacking !== undefined) {
      return `${senders.size} sender(s) marked spam earlier aren't blocked, but nothing was sent: ${lacking}`;
    }
    const project = this.#deps.secretaryProject() as ProjectConfig;
    const latestFirst = [...senders.values()].sort(
      (a, b) => (b.at(-1)?.at ?? 0) - (a.at(-1)?.at ?? 0),
    );
    let sent = 0;
    for (const messages of latestFirst.slice(0, MAX_PAST)) {
      const subjects = messages
        .slice(-MAX_FLAG_MESSAGES)
        .map((message) => ({ message, subject: this.#deps.storedSubject(message, true) }))
        .filter(
          (each): each is { message: StoredSecretaryMessage; subject: SpamSubject } =>
            each.subject !== undefined,
        );
      const last = subjects.at(-1);
      if (last === undefined) {
        continue;
      }
      const subject = last.subject;
      const flag: StoredFlag = {
        id: randomBytes(6).toString("base64url"),
        project: project.name,
        secretary: true,
        chat: subject.chat,
        sender: subject.sender,
        context: subject.context,
        to: { chat: this.#deps.ownerId },
        reason: "agreement",
        messages: subjects.map(
          ({ message, subject: s }): FlaggedMessage => ({
            id: s.message,
            at: s.at,
            hashes: s.hashes,
            verdict: s.verdict,
            score: s.score,
            model: message.screen?.model ?? "spam",
            confidence: 1,
          }),
        ),
        count: subjects.length,
        excerpt: cut(last.message.note?.transcript ?? last.message.text, EXCERPT),
        state: "open",
        at: this.#deps.now(),
        sure: "confirm",
        past: true,
        ...(subject.name !== undefined && { name: subject.name }),
        ...(subject.username !== undefined && { username: subject.username }),
        ...(subject.chatUsername !== undefined && { chatUsername: subject.chatUsername }),
        ...(await this.#offers(project, subject)),
      };
      if (await this.#sendFlag(project.name, flag)) {
        sent += 1;
      }
    }
    const more = senders.size - Math.min(senders.size, MAX_PAST);
    this.#deps.log.info("knowledge.spam.past_flagged", "senders marked spam earlier were flagged", {
      flagged: sent,
      more,
    });
    return (
      `Sent ${sent} flag(s) for senders in your secretary chats marked spam earlier and not blocked: ` +
      "each reports and blocks on one press." +
      (more > 0 ? ` ${more} more: run it again once you've answered these.` : "")
    );
  }

  /**
   * `sure-spam` turned on (from `off`): when senders marked spam earlier aren't blocked, the
   * owner is told, silently, with a button that lists them. Nothing is done to them unpressed.
   */
  async sureSpamTurnedOn(): Promise<void> {
    const count = this.pastCount();
    if (count === 0) {
      return;
    }
    const text =
      `🛡 sure-spam is on. ${count} sender(s) in your secretary chats were marked spam before and aren't blocked; ` +
      "nothing is done to them by itself. Flag them to report and block them, one press each?";
    this.#deps.own(text);
    try {
      await this.#deps.send(this.#deps.ownerId, text, {
        silent: true,
        buttons: [[this.#deps.button("⛔ Flag them", "s:past")]],
      });
    } catch (error) {
      this.#deps.log.warn(
        "knowledge.spam.flag_failed",
        "the past senders' note could not be sent",
        {
          error: (error as Error).message,
        },
      );
    }
  }

  // ---- /concerns spam ---------------------------------------------------------

  /**
   * `/concerns spam`: the Spam page of each screening project (or one named); `label <chat>
   * <sender> spam|ham` labels a sender's stored messages in a chat (in a secretary chat, the other
   * side's: `secretary:<chat>`); `forget <chat>` takes a chat's labels out; `past` flags the
   * secretary chats' senders marked spam earlier and not blocked ({@link flagPast}); `reset` drops the
   * classifier and its labels, after a confirmation. The owner's only (the command is).
   */
  async command(
    words: readonly string[],
    reply: (text: string, buttons?: ExtensionButton[][]) => Promise<void>,
  ): Promise<void> {
    const verb = words[0]?.toLowerCase();
    if (verb === "past" && words.length === 1) {
      await reply(await this.flagPast());
      return;
    }
    if (verb === "label") {
      await reply(this.#labelCommand(words.slice(1)));
      return;
    }
    if (verb === "forget") {
      const chat = Number(words[1]);
      if (words.length !== 2 || !Number.isSafeInteger(chat) || chat === 0) {
        await reply("Usage: /concerns spam forget <chat id>");
        return;
      }
      const forgotten = this.#deps.classifier().forgetChat(chat);
      this.#deps.log.info("knowledge.spam.forgotten", "the owner had a chat's labels forgotten", {
        chat_id: chat,
        labels: forgotten,
      });
      await reply(`The spam filter forgot ${forgotten} label(s) of chat ${chat}.`);
      return;
    }
    if (verb === "reset") {
      const token = randomBytes(6).toString("base64url");
      this.#deps.storage.set(RESET_KEY, { token, at: this.#deps.now() });
      await reply(
        "Reset the spam filter? Its classifier and every label (the model's, administrators' and yours) go, and it starts untrained. This can't be undone.",
        [
          [
            this.#deps.button("Reset the spam filter", `s:reset:${token}`),
            this.#deps.button("Cancel", "s:reset:cancel"),
          ],
        ],
      );
      return;
    }
    const named = verb === undefined ? undefined : this.#deps.project(words[0] as string);
    if (verb !== undefined && named === undefined) {
      await reply(
        "Usage: /concerns spam [project], /concerns spam label <chat> <sender> spam|ham, /concerns spam forget <chat>, /concerns spam past, /concerns spam reset",
      );
      return;
    }
    const projects = named === undefined ? this.#deps.screening() : [named];
    if (projects.length === 0) {
      await reply("No project screens for spam (a project's spam: key turns it on).");
      return;
    }
    await reply(projects.map((project) => this.page(project.name) ?? "").join("\n\n"));
  }

  async #resetPress(press: ButtonPress, token: string): Promise<ButtonAnswer> {
    if (press.user.id !== this.#deps.ownerId) {
      return { toast: "Only the bot's owner can do this." };
    }
    const pending = this.#deps.storage.get(RESET_KEY) as { token: string } | undefined;
    if (token === "cancel") {
      this.#deps.storage.delete(RESET_KEY);
      return { toast: "Cancelled.", edit: { text: "The spam filter was not reset." } };
    }
    if (pending?.token !== token) {
      return { toast: "This was already answered.", edit: {} };
    }
    this.#deps.storage.delete(RESET_KEY);
    this.#deps.classifier().reset();
    for (const key of [
      ...this.#deps.storage.keys(STATS_PREFIX),
      ...this.#deps.storage.keys(DISAGREEMENTS_PREFIX),
    ]) {
      this.#deps.storage.delete(key);
    }
    this.#deps.log.info("knowledge.spam.reset", "the owner reset the spam filter", {});
    return {
      toast: "Reset.",
      edit: { text: "The spam filter was reset: no counts, no labels; it starts untrained." },
    };
  }

  #labelCommand(args: readonly string[]): string {
    const usage =
      "Usage: /concerns spam label <chat> <sender> spam|ham (secretary:<chat> for a secretary chat)";
    if (args.length !== 3) {
      return usage;
    }
    const [chatArg, senderArg, labelArg] = args as [string, string, string];
    const secretary = chatArg.toLowerCase().startsWith("secretary:");
    const chat = Number(secretary ? chatArg.slice("secretary:".length) : chatArg);
    const sender = Number(senderArg);
    const label = labelArg.toLowerCase();
    if (
      !Number.isSafeInteger(chat) ||
      chat === 0 ||
      !Number.isSafeInteger(sender) ||
      (label !== "spam" && label !== "ham")
    ) {
      return usage;
    }
    const subjects: SpamSubject[] = [];
    if (secretary) {
      const read = this.#deps.secretary;
      if (read === undefined || this.#deps.secretaryProject()?.spam === undefined) {
        return "No project screens the secretary chats.";
      }
      let after: StoredSecretaryMessage["cursor"] | undefined;
      for (;;) {
        const page = read({ chats: [chat], ...(after !== undefined && { after }), limit: PAGE });
        for (const message of page) {
          if (!message.outgoing && message.from.id === sender) {
            const subject = this.#deps.storedSubject(message, true);
            if (subject !== undefined) subjects.push(subject);
          }
        }
        if (page.length < PAGE) break;
        after = page.at(-1)?.cursor;
      }
    } else {
      if (this.#deps.projectOfChat(chat)?.spam === undefined) {
        return `No project screens chat ${chat}.`;
      }
      let after: StoredMessage["cursor"] | undefined;
      for (;;) {
        const page = this.#deps.history({
          chats: [chat],
          ...(after !== undefined && { after }),
          limit: PAGE,
        });
        for (const message of page) {
          if (message.via !== "own" && message.from.id === sender) {
            const subject = this.#deps.storedSubject(message, false);
            if (subject !== undefined) subjects.push(subject);
          }
        }
        if (page.length < PAGE) break;
        after = page.at(-1)?.cursor;
      }
    }
    if (subjects.length === 0) {
      return `No stored messages of ${sender} in ${secretary ? "secretary chat " : "chat "}${chat} to label.`;
    }
    const { released, retracted } = this.#ownerLabels(
      secretary,
      chat,
      subjects,
      label as SpamClass,
    );
    return (
      `Labelled ${subjects.length} message(s) of ${sender} in ${secretary ? "secretary chat " : "chat "}${chat} ${label === "ham" ? "not spam" : "spam"}.` +
      (released > 0 ? ` ${released} held message(s) were handed over.` : "") +
      (retracted > 0 ? ` ${retracted} concern(s) drawn from them were ended.` : "")
    );
  }

  /**
   * The owner's label of stored messages (their subjects): learned, marked, and the concerns
   * drawn only from them ended for spam. How many held messages were handed over, and concerns
   * ended.
   */
  #ownerLabels(
    secretary: boolean,
    chat: number,
    subjects: readonly SpamSubject[],
    label: SpamClass,
  ): { released: number; retracted: number } {
    const project = secretary ? this.#deps.secretaryProject() : this.#deps.projectOfChat(chat);
    const classifier = this.#deps.classifier();
    const stats = project === undefined ? emptyStats() : this.#stats(project.name);
    let released = 0;
    for (const subject of subjects) {
      const outcome = classifier.label({
        chat: subject.chat,
        message: subject.message,
        sender: subject.sender,
        source: "owner",
        label,
        features: subject.hashes,
        hashed: true,
        by: this.#deps.ownerId,
        at: this.#deps.now(),
      });
      this.#override({ chat }, stats, "owner", label, outcome.previous, {
        model: "unsure",
        verdict: subject.verdict,
      });
      const mark = this.#deps.mark(
        {
          chatId: subject.chat,
          messageId: subject.message,
          ...(secretary && { secretary: true }),
        },
        { verdict: subject.verdict, score: subject.score, label },
      );
      if (mark.released === true) released += 1;
    }
    if (project !== undefined) {
      this.#saveStats(project.name, stats);
    }
    const retracted =
      label === "spam"
        ? this.#retract(
            secretary,
            chat,
            subjects.map((subject) => subject.message),
          )
        : 0;
    this.#deps.log.info("knowledge.spam.labelled", "the owner labelled a sender's messages", {
      chat_id: chat,
      source: "owner",
      label,
      messages: subjects.length,
    });
    return { released, retracted };
  }

  // ---- A secretary session's report and block -----------------------------------

  /**
   * The `spam_block_report` tool, for a session holding the secretary role: reports a secretary
   * chat's other side to Telegram as spam and blocks them through the owner's login (the
   * envoy), as asked (`report`, `block`, both by default). What came of it settles the sender's
   * flag as the owner's press would (its messages labelled spam as the owner's, ⛔ done, Unblock
   * offered); the messages named (`message_ids`) are labelled spam too, as the owner's.
   */
  async sessionBlock(input: unknown, caller: Caller): Promise<ToolResult> {
    const parsed = parseSessionBlock(input);
    if (typeof parsed === "string") {
      return { text: parsed, error: true };
    }
    const { chat, messageIds, actions } = parsed;
    const sessionAction = this.#deps.envoy?.sessionAction;
    if (sessionAction === undefined) {
      return {
        text: "Reporting and blocking need the envoy, which this bot can't reach.",
        error: true,
      };
    }
    const blockedBefore = this.#deps.storage.get(`${BLOCKED_PREFIX}${chat}`) !== undefined;
    let outcome: EnvoyPeerOutcome;
    try {
      outcome = await this.#deps.span(
        "spam action",
        { "teleclaude.knowledge.spam.action": "block", "teleclaude.knowledge.spam.by": "session" },
        () =>
          sessionAction(caller, {
            chatId: chat,
            actions,
            ...(messageIds.length > 0 && { messageIds }),
          }),
      );
    } catch (error) {
      outcome = { status: "failed", summary: (error as Error).message };
    }
    const session = caller.name ?? caller.identity;
    const flagId = this.#deps.storage.get(flagOfKey(true, chat, chat)) as string | undefined;
    const flag = flagId === undefined ? undefined : this.#load(flagId);
    const results = outcome.status === "done" ? (outcome.results ?? []) : [];
    const reported = results.find((result) => result.action === "report-spam");
    const blocked = results.find((result) => result.action === "block");
    const didReport = reported?.outcome === "done";
    const didBlock = blocked?.outcome === "done";
    const lines: string[] = [];
    if (outcome.status !== "done") {
      lines.push(
        `Nothing was done (${outcome.status}): ${outcome.summary}.`,
        ...(outcome.login === undefined ? [] : [`The owner's login: ${outcome.login}.`]),
      );
    } else {
      if (actions.includes("report-spam")) {
        lines.push(
          didReport
            ? `Reported to Telegram as spam (${reported?.method ?? "done"}).`
            : `Not reported: ${stepWhy(reported)}.`,
        );
      }
      if (actions.includes("block")) {
        lines.push(didBlock ? "Blocked." : `Not blocked: ${stepWhy(blocked)}.`);
      }
    }
    if (blockedBefore) {
      lines.push(
        actions.includes("block")
          ? "They were already blocked through the bot before this call (blocking again changes nothing)."
          : "They are already blocked through the bot.",
      );
    }
    if (didBlock) {
      this.#deps.storage.set(`${BLOCKED_PREFIX}${chat}`, flag?.id ?? `session:${caller.identity}`);
      this.#deps.storage.delete(`${UNBLOCKED_PREFIX}${chat}`);
    }
    if (didBlock || didReport) {
      const labelled = this.#sessionLabels(flag, chat, messageIds);
      if (labelled > 0) {
        lines.push(`Labelled ${labelled} message(s) spam, as the owner's label.`);
      }
      if (flag !== undefined) {
        await this.#settleFlag(flag, session, didReport, didBlock, outcome.actionId);
        lines.push("The sender's flag says so now.");
      }
    }
    this.#deps.metrics.actions.add(1, {
      action: "block",
      outcome:
        didBlock || didReport ? "done" : outcome.status === "done" ? "failed" : outcome.status,
    });
    this.#deps.log.info("knowledge.spam.session_block", "a secretary session reported or blocked", {
      chat_id: chat,
      session: caller.identity,
      actions: actions.join(","),
      outcome: outcome.status,
      reported: didReport,
      blocked: didBlock,
    });
    return {
      text: lines.join(" "),
      ...(outcome.status !== "done" && { error: true }),
      data: {
        status: outcome.status,
        reported: didReport,
        blocked: didBlock,
        already_blocked: blockedBefore,
        ...(outcome.login !== undefined && { login: outcome.login }),
        ...(outcome.actionId !== undefined && { action_id: outcome.actionId }),
      },
    };
  }

  /**
   * Labels spam, as the owner's, the sender's flag's messages (when it isn't labelled spam yet)
   * and the messages named that are the other side's in the record. How many were labelled.
   */
  #sessionLabels(flag: StoredFlag | undefined, chat: number, messageIds: number[]): number {
    let labelled = 0;
    const flagged = new Set(flag?.messages.map((message) => message.id) ?? []);
    if (
      flag !== undefined &&
      flag.state !== "spam" &&
      this.#label(flag, "spam", "owner", this.#deps.ownerId)
    ) {
      labelled += flag.messages.length;
      this.#save(flag);
    }
    const wanted = new Set(messageIds.filter((id) => !flagged.has(id)));
    const read = this.#deps.secretary;
    if (wanted.size === 0 || read === undefined) {
      return labelled;
    }
    const subjects: SpamSubject[] = [];
    let after: StoredSecretaryMessage["cursor"] | undefined;
    for (;;) {
      const page = read({ chats: [chat], ...(after !== undefined && { after }), limit: PAGE });
      for (const message of page) {
        if (wanted.has(message.messageId) && !message.outgoing && message.from.id === chat) {
          const subject = this.#deps.storedSubject(message, true);
          if (subject !== undefined) subjects.push(subject);
        }
      }
      if (page.length < PAGE) break;
      after = page.at(-1)?.cursor;
    }
    if (subjects.length > 0) {
      this.#ownerLabels(true, chat, subjects, "spam");
    }
    return labelled + subjects.length;
  }

  /** A secretary session's report and block, on the sender's flag: as the owner's press would. */
  async #settleFlag(
    flag: StoredFlag,
    session: string,
    didReport: boolean,
    didBlock: boolean,
    actionId: number | undefined,
  ): Promise<void> {
    const current = this.#load(flag.id) ?? flag;
    const who = this.#who(current);
    if (didBlock) {
      const done = current.done ?? {};
      done.block = actionId ?? 0;
      current.done = done;
    }
    if (current.confirm === "block") {
      delete current.confirm;
    }
    const notes = current.notes ?? [];
    notes.push(
      didBlock && didReport
        ? `⛔ Reported as spam and blocked by session ${session}: ${who}.`
        : didBlock
          ? `⛔ Blocked by session ${session}: ${who}.`
          : `🚩 Reported as spam by session ${session}: ${who}.`,
    );
    current.notes = notes;
    this.#save(current);
    if (current.flagMessage !== undefined) {
      await this.#editFlag(current.to.chat, current.flagMessage, current);
    }
  }

  // ---- The Spam page and the status -------------------------------------------

  /**
   * A screening project's Spam page (docs/design/spam-filter.md#in-the-knowledge-dialogue), as
   * plain text: none when the project doesn't screen. Counts and ids only, never anyone's words.
   */
  page(projectName: string): string | undefined {
    const project = this.#deps.project(projectName);
    const spam = project?.spam;
    if (spam === undefined) {
      return undefined;
    }
    const classifier = this.#deps.classifier();
    const { totals, labels } = classifier.stats();
    const trained = classifier.trained({ thresholds: spam.thresholds, minLabels: spam.minLabels });
    const stats = this.#stats(projectName);
    const modelTotal = stats.model.spam + stats.model.ham + stats.model.unsure;
    const lines = [
      `🛡 Spam filter · project ${projectName}`,
      `Screening: on (spam at ${spam.thresholds.spam}, clean at ${spam.thresholds.clean}; the owner is asked below a model confidence of ${spam.askBelow})`,
      `Classifier (bot-wide): ${trained ? "trained" : `untrained (verdicts count from ${spam.minLabels} weighted labels of each class)`}; weighted labels ${round(totals.spam)} spam, ${round(totals.ham)} ham`,
      `Labels: the model ${labels.model.spam} spam, ${labels.model.ham} ham; administrators ${labels.admin.spam} spam, ${labels.admin.ham} ham; yours ${labels.owner.spam} spam, ${labels.owner.ham} ham (model ${spam.modelWeight}, administrators ${spam.adminWeight}, yours 1)`,
      `Holding: ${this.#deps.holdingStarted() ? "on" : "not started (no spam label of yours yet)"}`,
      `The model labelled ${modelTotal}: ${stats.model.spam} spam, ${stats.model.ham} ham, ${stats.model.unsure} unsure`,
      `Agreement of the model and the classifier: ${percent(stats.agreed, stats.agreed + stats.disagreed)} of ${stats.agreed + stats.disagreed} trained verdicts`,
      `The model's accuracy against your labels: ${percent(stats.ownerAgreed, stats.ownerAgreed + stats.ownerDisagreed)} of ${stats.ownerAgreed + stats.ownerDisagreed}`,
    ];
    for (const [group, counts] of Object.entries(stats.admins)) {
      lines.push(
        `Administrators of ${group} against your labels: ${percent(counts.agreed, counts.agreed + counts.disagreed)} of ${counts.agreed + counts.disagreed}`,
      );
    }
    lines.push(
      `Flags: ${this.#openFlags(projectName)} waiting, ${stats.flags} sent; spam both agreed on (nobody asked): ${stats.agreedSpam}`,
    );
    if (stats.backfillDisagreements > 0) {
      const list =
        (this.#deps.storage.get(`${DISAGREEMENTS_PREFIX}${projectName}`) as
          | Disagreement[]
          | undefined) ?? [];
      lines.push(
        `A backfill's disagreements: ${stats.backfillDisagreements} (the latest below; label one with /concerns spam label <chat> <sender> spam|ham)`,
        ...list.map(
          (entry) =>
            `• ${entry.secretary ? "secretary:" : ""}${entry.chat} sender ${entry.sender} message ${entry.message}: the model ${labelWords(entry.model)} (${round(entry.confidence)}), the filter ${entry.verdict}`,
        ),
      );
    }
    return lines.join("\n");
  }

  /** The status's line about the labels; none when no project screens. */
  statusLine(): string | undefined {
    const projects = this.#deps.screening();
    if (projects.length === 0) {
      return undefined;
    }
    let model = 0;
    let agreed = 0;
    let compared = 0;
    let backfill = 0;
    for (const project of projects) {
      const stats = this.#stats(project.name);
      model += stats.model.spam + stats.model.ham + stats.model.unsure;
      agreed += stats.agreed;
      compared += stats.agreed + stats.disagreed;
      backfill += stats.backfillDisagreements;
    }
    return (
      `spam labels: ${model} by the model, agreeing with the classifier on ${percent(agreed, compared)}; ` +
      `${this.#openFlags()} flag(s) waiting` +
      (backfill > 0 ? `; ${backfill} backfill disagreement(s) listed in /concerns spam` : "")
    );
  }

  #stats(project: string): SpamStats {
    const stored = this.#deps.storage.get(`${STATS_PREFIX}${project}`) as
      | Partial<SpamStats>
      | undefined;
    return { ...emptyStats(), ...(stored ?? {}) };
  }

  #saveStats(project: string, stats: SpamStats): void {
    this.#deps.storage.set(`${STATS_PREFIX}${project}`, stats);
  }
}
