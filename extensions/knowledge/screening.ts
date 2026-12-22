/**
 * Screening (docs/design/spam-filter.md#the-screening-hook): the knowledge extension's answer to
 * the switchboard's `screen` hook. A project with `spam:` screens the messages it collects, as
 * they arrive, with the bot's one classifier (spam/); the switchboard stores the verdict as the
 * message's mark, and holds what the answer says to hold. Synchronous and local: no model is
 * asked here.
 */

import type {
  ExtensionCounter,
  ExtensionHistogram,
  ExtensionLog,
  ObservedEvent,
  ScreenAnswer,
  ScreenInput,
  ScreenLabelInput,
  ScreenMark,
  ScreenPath,
  ScreenPlace,
  StoredMessage,
  StoredSecretaryMessage,
} from "../../src/extension-sdk/index.js";
import { SCREEN_PATHS, SCREEN_VERDICTS } from "../../src/extension-sdk/index.js";
import type { ExcludeSubject } from "../../src/shared/exclude.js";
import { DEFAULT_SPAM, type ProjectConfig, type RoutingSpamConfig } from "./config.js";
import type { SpamClassifier, Verdict } from "./spam/classifier.js";
import { type ForwardOrigin, features, type MessageInput } from "./spam/features.js";

type BotMessage = Extract<ObservedEvent, { type: "message" }>;
type SecretaryMessage = Extract<ObservedEvent, { type: "business-message" }>;

/** Where a message was written, as the `#in:` feature and the metrics' `context` name it. */
export type SpamContext = "group" | "private" | "secretary";
const CONTEXTS: readonly SpamContext[] = ["group", "private", "secretary"];

/** Where the screen was asked from (`path`): a project's collection, or a routing path. */
const PATHS = ["knowledge", ...SCREEN_PATHS];

/** The metrics the screener counts (docs/design/spam-filter.md#telemetry). */
export interface ScreenMetrics {
  screened: ExtensionCounter;
  score: ExtensionHistogram;
  duration: ExtensionHistogram;
  skipped: ExtensionCounter;
  held: ExtensionCounter;
  flags: ExtensionCounter;
}

/** The screener's metrics, defined through the extension SDK (`sdk.metrics`). */
export function defineScreenMetrics(metrics: {
  counter: (definition: {
    name: string;
    description: string;
    unit?: string;
    attributes?: Readonly<Record<string, readonly string[]>>;
  }) => ExtensionCounter;
  histogram: (definition: {
    name: string;
    description: string;
    unit?: string;
    attributes?: Readonly<Record<string, readonly string[]>>;
    buckets: readonly number[];
  }) => ExtensionHistogram;
}): ScreenMetrics {
  return {
    screened: metrics.counter({
      name: "teleclaude.knowledge.spam.screened",
      description: "Messages screened, by context, path and verdict",
      unit: "{message}",
      attributes: { context: CONTEXTS, path: PATHS, verdict: SCREEN_VERDICTS },
    }),
    score: metrics.histogram({
      name: "teleclaude.knowledge.spam.score",
      description: "Spam scores of screened messages",
      attributes: { context: CONTEXTS },
      buckets: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99],
    }),
    duration: metrics.histogram({
      name: "teleclaude.knowledge.spam.screen.duration",
      description: "Time spent screening a message",
      unit: "s",
      attributes: { context: CONTEXTS },
      buckets: [0.00001, 0.00005, 0.0001, 0.0005, 0.001, 0.005, 0.01, 0.05],
    }),
    skipped: metrics.counter({
      name: "teleclaude.knowledge.spam.skipped",
      description: "Messages marked spam kept out of extraction",
      unit: "{message}",
      attributes: { context: CONTEXTS },
    }),
    held: metrics.counter({
      name: "teleclaude.knowledge.spam.held",
      description: "Messages held or released before a session or helper, by path and outcome",
      unit: "{message}",
      attributes: {
        context: CONTEXTS,
        path: SCREEN_PATHS,
        outcome: ["held", "dropped", "released"],
      },
    }),
    flags: metrics.counter({
      name: "teleclaude.knowledge.spam.flags",
      description: "Flags sent, and labels given on access requests, by reason and path",
      unit: "{flag}",
      attributes: {
        reason: ["access-request", "unsure", "disagreement", "agreement"],
        path: PATHS,
      },
    }),
  };
}

/**
 * A collected message the small model may label (docs/design/spam-filter.md#the-models-labels):
 * what training it, marking it and flagging it take. Its features are kept as the classifier's
 * keyed hashes, never as text.
 */
export interface SpamSubject {
  chat: number;
  message: number;
  /** One of the owner's secretary chats (else the bot's own chats). */
  secretary: boolean;
  /** Who sent it, as the classifier keeps labels (`senderOf`). */
  sender: number;
  context: SpamContext;
  /** Its features, hashed by the bot's classifier. */
  hashes: string[];
  /** The sender has access to the bot (in a secretary chat: not known, so false). */
  access: boolean;
  /** The classifier's word when it arrived (`untrained` while it was). */
  verdict: Verdict;
  score: number;
  at: number;
  /** For a flag: who and where, as Telegram showed them (untrusted). */
  name?: string;
  username?: string;
  chatTitle?: string;
  chatUsername?: string;
  threadId?: number;
}

/** How long the screener remembers what it screened, for the extractor's labels: messages. */
const MAX_REMEMBERED = 500;

function subjectKey(secretary: boolean, chat: number, message: number): string {
  return `${secretary ? "s" : "b"}:${chat}:${message}`;
}

/** A stored message of the bot's chats as the hook would have been given it (fewer signals). */
export function storedInput(message: StoredMessage): ScreenInput {
  return {
    kind: "message",
    message: {
      type: "message",
      chatId: message.chatId,
      chatType: message.chatId < 0 ? "supergroup" : "private",
      ...(message.chatUsername !== undefined && { chatUsername: message.chatUsername }),
      ...(message.kind !== undefined && { kind: message.kind }),
      ...(message.threadId !== undefined && { threadId: message.threadId }),
      messageId: message.messageId,
      at: message.at,
      from: message.from,
      text: message.note?.transcript ?? message.text,
      via: message.via === "own" ? "other" : message.via,
      ...(message.forwarded === true && { forwarded: true, forwardOrigin: "user" as const }),
    },
    access: message.from.bot !== true,
    stranger: false,
  };
}

/** A stored message of the owner's secretary chats as the hook would have been given it. */
export function storedSecretaryInput(message: StoredSecretaryMessage): ScreenInput {
  return {
    kind: "message",
    message: {
      type: "business-message",
      chatId: message.chatId,
      ...(message.chatName !== undefined && { chatName: message.chatName }),
      ...(message.chatUsername !== undefined && { chatUsername: message.chatUsername }),
      kind: message.kind,
      messageId: message.messageId,
      at: message.at,
      outgoing: message.outgoing,
      from: message.from,
      text: message.note?.transcript ?? message.text,
    },
    access: false,
    stranger: false,
  };
}

export interface ScreenerDeps {
  ownerId: number;
  /** The project of one of the bot's chats. */
  projectOfChat: (chatId: number) => ProjectConfig | undefined;
  /** The project collecting the owner's secretary chats. */
  secretaryProject: () => ProjectConfig | undefined;
  /** The strangers' screen (`spam.routing`), when the owner turned it on. */
  routing: () => RoutingSpamConfig | undefined;
  /** Whether the owner's `exclude` keeps a message from knowledge (then it isn't screened). */
  excluded: (subject: ExcludeSubject) => boolean;
  /** The bot's classifier (made on first use). */
  classifier: () => SpamClassifier;
  metrics: ScreenMetrics;
  span: <T>(name: string, attributes: Record<string, string | number | boolean>, fn: () => T) => T;
  log: ExtensionLog;
  now: () => number;
}

/**
 * Who sent a message, as the classifier keeps its labels: the chat it was sent on behalf of
 * (a channel's post, an anonymous administrator), else its sender. Telegram's service bots
 * would otherwise make every channel and every anonymous administrator one sender.
 */
export function senderOf(message: BotMessage | SecretaryMessage): number {
  return message.type === "message" && message.senderChat !== undefined
    ? message.senderChat.id
    : message.from.id;
}

function contextOf(message: BotMessage | SecretaryMessage): SpamContext {
  if (message.type === "business-message") {
    return "secretary";
  }
  return message.chatType === "private" ? "private" : "group";
}

/** Whether a project collects a message of the bot's chats (as `observe` decides it). */
export function collectsMessage(project: ProjectConfig, message: BotMessage): boolean {
  return (
    project.collect.has("all") ||
    (message.via === "addressed" && project.collect.has("addressed")) ||
    (message.via === "watch" && project.collect.has("watch"))
  );
}

/** The classifier's input for a message (spam/features.ts). */
export function messageInput(input: ScreenInput, now: number): MessageInput {
  const message = input.message;
  const context = contextOf(message);
  const out: MessageInput = { context, text: message.text };
  if (message.kind !== undefined) {
    out.kind = message.kind;
  }
  if (message.type === "business-message") {
    // The signals everywhere that a business message carries (docs/design/spam-filter.md#signals),
    // then the secretary chat's own from the record. A message read back from the record carries
    // fewer (no entities, no forward origin): those signals are simply absent.
    if (message.entities !== undefined) {
      out.entities = message.entities;
    }
    if (message.forwardOrigin !== undefined) {
      out.forwarded = message.forwardOrigin as ForwardOrigin;
    }
    if (message.viaBot === true) {
      out.viaBot = true;
    }
    const username = message.from.username ?? (message.outgoing ? undefined : message.chatUsername);
    out.sender = {
      ...(message.from.bot === true && { isBot: true }),
      ...(message.from.premium === true && { premium: true }),
      hasUsername: username !== undefined,
      ...(message.from.name !== undefined && { name: message.from.name }),
    };
    if (input.secretary !== undefined) {
      out.secretary = {
        firstContact: input.secretary.firstContact,
        ownerNeverWrote: input.secretary.ownerNeverWrote,
      };
    }
    return out;
  }
  if (message.entities !== undefined) {
    out.entities = message.entities;
  }
  if (message.forwardOrigin !== undefined) {
    out.forwarded = message.forwardOrigin as ForwardOrigin;
  }
  if (message.viaBot === true) {
    out.viaBot = true;
  }
  const name = message.senderChat?.title ?? message.from.name;
  out.sender = {
    ...(message.from.bot === true && { isBot: true }),
    ...(message.from.premium === true && { premium: true }),
    hasUsername:
      (message.senderChat === undefined ? message.from.username : message.senderChat.username) !==
      undefined,
    ...(name !== undefined && { name }),
  };
  if (message.senderChat !== undefined) {
    out.senderChat = { channel: message.senderChat.type === "channel" };
  }
  if (context === "group") {
    out.group = {
      ...(input.standing?.joinedAt !== undefined && {
        joinedAgoMs: Math.max(0, now - input.standing.joinedAt),
      }),
      ...(input.standing?.countInChat !== undefined && {
        countInChat: input.standing.countInChat,
      }),
      ...(message.via === "addressed" && { addressed: true }),
    };
  }
  return out;
}

export class Screener {
  readonly #deps: ScreenerDeps;
  /** What a project's screen saw of each message lately, for the extractor's labels to train on. */
  readonly #recent = new Map<
    string,
    { hashes: string[]; access: boolean; verdict: Verdict; score: number }
  >();

  constructor(deps: ScreenerDeps) {
    this.#deps = deps;
  }

  /**
   * A collected message the extractor may have the model label, when its project screens it
   * (`spam:`): with what the screen saw on arrival (its features with the sender's standing, its
   * verdict), else as the event tells it now.
   */
  subjectOf(message: BotMessage | SecretaryMessage): SpamSubject | undefined {
    const input: ScreenInput = {
      kind: "message",
      message,
      access: message.type === "message" && message.from.bot !== true,
      stranger: false,
    };
    const project = this.#project(input);
    if (project?.spam === undefined) {
      return undefined;
    }
    const secretary = message.type === "business-message";
    const seen = this.#recent.get(subjectKey(secretary, message.chatId, message.messageId));
    const classifier = this.#deps.classifier();
    const now = this.#deps.now();
    const state =
      seen ??
      (() => {
        const list = features(messageInput(input, now));
        const screening = classifier.screen(list, {
          thresholds: project.spam.thresholds,
          minLabels: project.spam.minLabels,
        });
        return {
          hashes: classifier.hashes(list),
          access: input.access,
          verdict: screening.verdict,
          score: screening.score,
        };
      })();
    return this.#subject(message, state);
  }

  /** A stored message read back (a backfill, a label from `/concerns spam`) as a subject. */
  storedSubject(
    message: StoredMessage | StoredSecretaryMessage,
    secretary: boolean,
  ): SpamSubject | undefined {
    if (!secretary && (message as StoredMessage).via === "own") {
      return undefined; // the bot's own: never screened
    }
    const input = secretary
      ? storedSecretaryInput(message as StoredSecretaryMessage)
      : storedInput(message as StoredMessage);
    const project = this.#project(input);
    if (project?.spam === undefined) {
      return undefined;
    }
    const classifier = this.#deps.classifier();
    const list = features(messageInput(input, this.#deps.now()));
    const screening = classifier.screen(list, {
      thresholds: project.spam.thresholds,
      minLabels: project.spam.minLabels,
    });
    return this.#subject(input.message, {
      hashes: classifier.hashes(list),
      access: input.access,
      verdict: message.screen?.verdict ?? screening.verdict,
      score: message.screen?.score ?? screening.score,
    });
  }

  #subject(
    message: BotMessage | SecretaryMessage,
    state: { hashes: string[]; access: boolean; verdict: Verdict; score: number },
  ): SpamSubject {
    const subject: SpamSubject = {
      chat: message.chatId,
      message: message.messageId,
      secretary: message.type === "business-message",
      sender: senderOf(message),
      context: contextOf(message),
      hashes: state.hashes,
      access: state.access,
      verdict: state.verdict,
      score: state.score,
      at: message.at,
    };
    const name =
      message.type === "message"
        ? (message.senderChat?.title ?? message.from.name)
        : message.from.name;
    if (name !== undefined) {
      subject.name = name;
    }
    if (message.type === "message") {
      const username = message.senderChat?.username ?? message.from.username;
      if (username !== undefined) subject.username = username;
      if (message.chatTitle !== undefined) subject.chatTitle = message.chatTitle;
      if (message.threadId !== undefined) subject.threadId = message.threadId;
    } else if (message.chatUsername !== undefined) {
      subject.username = message.chatUsername;
    }
    if (message.chatUsername !== undefined) {
      subject.chatUsername = message.chatUsername;
    }
    return subject;
  }

  #remember(
    input: ScreenInput,
    state: { hashes: string[]; access: boolean; verdict: Verdict; score: number },
  ): void {
    const message = input.message;
    const key = subjectKey(message.type === "business-message", message.chatId, message.messageId);
    this.#recent.delete(key);
    this.#recent.set(key, state);
    while (this.#recent.size > MAX_REMEMBERED) {
      const oldest = this.#recent.keys().next().value;
      if (oldest === undefined) break;
      this.#recent.delete(oldest);
    }
  }

  /**
   * Whether a chat is screened at all: its project has `spam:` and collects something there, or
   * the strangers' screen is on (any chat may hand a stranger's message to a model).
   */
  covers(place: ScreenPlace): boolean {
    if (this.#deps.routing() !== undefined) {
      return true;
    }
    if (place.path === "secretary") {
      return this.#deps.secretaryProject()?.spam !== undefined;
    }
    const project = this.#deps.projectOfChat(place.chatId);
    return (
      project?.spam !== undefined &&
      (project.collect.has("all") ||
        project.collect.has("addressed") ||
        project.collect.has("watch"))
    );
  }

  /**
   * The project whose `spam:` screens this message, when one does: what it collects, from
   * anyone but the owner, never a stranger's (step 4's opt-in screens those), never the linked
   * channel's automatic forwards, never what `exclude` keeps out.
   */
  #project(input: ScreenInput): ProjectConfig | undefined {
    const message = input.message;
    if (message.from.id === this.#deps.ownerId) {
      return undefined;
    }
    if (message.type === "business-message") {
      const project = this.#deps.secretaryProject();
      if (project?.spam === undefined || message.outgoing) {
        return undefined;
      }
      const excluded = this.#deps.excluded({
        chatId: message.chatId,
        chatUsername: message.chatUsername,
        fromBot: message.from.bot === true,
        kind: message.kind,
      });
      return excluded ? undefined : project;
    }
    const project = this.#deps.projectOfChat(message.chatId);
    if (
      project?.spam === undefined ||
      input.stranger ||
      message.automaticForward === true ||
      !collectsMessage(project, message)
    ) {
      return undefined;
    }
    const excluded = this.#deps.excluded({
      chatId: message.chatId,
      chatUsername: message.chatUsername,
      fromBot: message.from.bot === true,
      kind: message.kind,
    });
    return excluded ? undefined : project;
  }

  /**
   * Who the strangers' screen judges (docs/design/spam-filter.md#strangers-messages-before-they-reach-a-model):
   * only a message on its way to a model (decision 2), never the owner's, never a bot's
   * (decision 31), never what `exclude` keeps out; a stranger's (`stranger`: held, dropped or
   * marked as the owner chose), or one from a person with access on a watch path (`with-access`:
   * marked, never held, decision 33). In a secretary chat, a sender the owner labelled ham is no
   * stranger.
   */
  #routing(
    input: ScreenInput,
  ): { config: RoutingSpamConfig; who: "stranger" | "with-access" } | undefined {
    const config = this.#deps.routing();
    const message = input.message;
    if (
      config === undefined ||
      input.handOver === undefined ||
      message.from.id === this.#deps.ownerId ||
      message.from.bot === true ||
      (message.type === "business-message" && message.outgoing)
    ) {
      return undefined;
    }
    const excluded = this.#deps.excluded({
      chatId: message.chatId,
      chatUsername: message.chatUsername,
      fromBot: false,
      kind: message.kind,
    });
    if (excluded) {
      return undefined;
    }
    if (input.stranger) {
      if (
        message.type === "business-message" &&
        this.#deps.classifier().ownerLabelled(message.chatId, senderOf(message), "ham")
      ) {
        return undefined;
      }
      return { config, who: "stranger" };
    }
    if (
      input.access &&
      message.type === "message" &&
      (input.handOver === "tags" || input.handOver === "topic-watches")
    ) {
      return { config, who: "with-access" };
    }
    return undefined;
  }

  /**
   * The answer for a message: its verdict and score, and whether to hold (or drop) it. A
   * project's `spam:` screens what it collects; the strangers' screen what goes to a model
   * outside knowledge. An untrained classifier's verdict is no answer (the message stays
   * unscreened, never held).
   */
  screen(input: ScreenInput): ScreenAnswer | undefined {
    const project = this.#project(input);
    if (project?.spam !== undefined) {
      return this.#screen(input, project.spam, "knowledge", (verdict) =>
        this.#holds(input, verdict, input.handOver) ? "hold" : undefined,
      );
    }
    const routing = this.#routing(input);
    if (routing === undefined) {
      return undefined;
    }
    return this.#screen(input, DEFAULT_SPAM, input.handOver as ScreenPath, (verdict) =>
      routing.who === "stranger" &&
      verdict === "spam" &&
      routing.config.spam !== "mark" &&
      this.holdingStarted()
        ? routing.config.spam
        : undefined,
    );
  }

  #screen(
    input: ScreenInput,
    spam: { thresholds: { spam: number; clean: number }; minLabels: number },
    path: "knowledge" | ScreenPath,
    action: (verdict: string) => "hold" | "drop" | undefined,
  ): ScreenAnswer | undefined {
    const message = input.message;
    const context = contextOf(message);
    const started = performance.now();
    const featureList = features(messageInput(input, this.#deps.now()));
    const screening = this.#deps.span(
      "spam screen",
      { "teleclaude.knowledge.spam.context": context },
      () =>
        this.#deps.classifier().screen(featureList, {
          thresholds: spam.thresholds,
          minLabels: spam.minLabels,
        }),
    );
    if (path === "knowledge") {
      this.#remember(input, {
        hashes: this.#deps.classifier().hashes(featureList),
        access: input.access,
        verdict: screening.verdict,
        score: screening.score,
      });
    }
    const seconds = (performance.now() - started) / 1000;
    this.#deps.metrics.duration.record(seconds, { context });
    this.#deps.metrics.score.record(screening.score, { context });
    this.#deps.metrics.screened.add(1, { context, path, verdict: screening.verdict });
    this.#deps.log.debug("knowledge.spam.screened", "a message was screened", {
      chat_id: message.chatId,
      message_id: message.messageId,
      verdict: screening.verdict,
      score: Math.round(screening.score * 1000) / 1000,
    });
    if (screening.verdict === "untrained") {
      return undefined;
    }
    const answer: ScreenAnswer = { verdict: screening.verdict, score: screening.score };
    const taken = action(screening.verdict);
    if (taken !== undefined) {
      answer[taken] = true;
      const outcome = taken === "hold" ? "held" : "dropped";
      this.#deps.metrics.held.add(1, {
        context,
        path: input.handOver as ScreenPath,
        outcome,
      });
      this.#deps.log.info("knowledge.spam.held", `a message marked spam is ${outcome}`, {
        chat_id: message.chatId,
        message_id: message.messageId,
        path: input.handOver as ScreenPath,
        outcome,
      });
    }
    return answer;
  }

  /**
   * The owner's label of a stored message, given through the core (the access request's
   * 🚫 Spam, docs/design/spam-filter.md#labels-on-these-paths): learned, and the message's new
   * mark answered (its verdict and score as they were, else as the classifier scores it now).
   */
  label(label: ScreenLabelInput): ScreenMark {
    const message = label.input.message;
    const featureList = features(messageInput(label.input, this.#deps.now()));
    const classifier = this.#deps.classifier();
    const outcome = classifier.label({
      chat: message.chatId,
      message: message.messageId,
      sender: senderOf(message),
      source: "owner",
      label: label.label,
      features: featureList,
      by: label.by,
      at: this.#deps.now(),
    });
    this.#deps.metrics.flags.add(1, { reason: "access-request", path: "addressed" });
    this.#deps.log.info("knowledge.spam.labelled", "the owner labelled a message", {
      chat_id: message.chatId,
      message_id: message.messageId,
      source: "owner",
      label: label.label,
      outcome: outcome.outcome,
    });
    const base: ScreenMark =
      label.mark ??
      (() => {
        const screening = classifier.screen(featureList, DEFAULT_SPAM);
        return { verdict: screening.verdict, score: screening.score };
      })();
    return {
      verdict: base.verdict,
      score: base.score,
      ...(base.model !== undefined && { model: base.model }),
      label: label.label,
    };
  }

  /**
   * Whether spam is held (decisions 6, 8 and 32): only on its way to a model, never from people
   * with access, and only once holding has started.
   */
  #holds(input: ScreenInput, verdict: string, handOver: ScreenPath | undefined): boolean {
    return verdict === "spam" && handOver !== undefined && !input.access && this.holdingStarted();
  }

  /**
   * Holding starts once the owner has labelled spam (`hold: owner-confirmed`, decision 6): a
   * classifier trained by the model's labels alone holds nothing.
   */
  holdingStarted(): boolean {
    return this.#deps.classifier().stats().labels.owner.spam > 0;
  }

  /** The status's line (docs/design/spam-filter.md#for-sessions); none when no project screens. */
  statusLine(projects: Iterable<ProjectConfig>): string | undefined {
    const screening = [...projects].filter((project) => project.spam !== undefined);
    if (screening.length === 0) {
      return undefined;
    }
    const classifier = this.#deps.classifier();
    const { totals } = classifier.stats();
    const trained = screening.map((project) => {
      const spam = project.spam as NonNullable<ProjectConfig["spam"]>;
      const ready = classifier.trained({ thresholds: spam.thresholds, minLabels: spam.minLabels });
      return `${project.name} ${ready ? "trained" : `untrained (verdicts count from ${spam.minLabels} weighted labels of each class)`}`;
    });
    const weighted = (n: number) => Math.round(n * 100) / 100;
    return (
      `spam filter: ${trained.join(", ")}; labels ${weighted(totals.spam)} spam, ` +
      `${weighted(totals.ham)} ham (weighted); holding ${this.holdingStarted() ? "on" : "not started (no owner label of spam yet)"}`
    );
  }

  /** A message marked spam kept out of extraction (live or by a backfill). */
  skipped(context: SpamContext, chatId: number, messageId: number): void {
    this.#deps.metrics.skipped.add(1, { context });
    this.#deps.log.debug("knowledge.spam.skipped", "a message marked spam is not extracted", {
      chat_id: chatId,
      message_id: messageId,
    });
  }
}
