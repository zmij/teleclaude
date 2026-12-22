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
  ScreenPath,
  ScreenPlace,
} from "../../src/extension-sdk/index.js";
import { SCREEN_PATHS, SCREEN_VERDICTS } from "../../src/extension-sdk/index.js";
import type { ExcludeSubject } from "../../src/shared/exclude.js";
import type { ProjectConfig } from "./config.js";
import type { SpamClassifier } from "./spam/classifier.js";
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
      attributes: { context: CONTEXTS, path: SCREEN_PATHS, outcome: ["held", "released"] },
    }),
  };
}

export interface ScreenerDeps {
  ownerId: number;
  /** The project of one of the bot's chats. */
  projectOfChat: (chatId: number) => ProjectConfig | undefined;
  /** The project collecting the owner's secretary chats. */
  secretaryProject: () => ProjectConfig | undefined;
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
    out.sender = {
      ...(message.from.bot === true && { isBot: true }),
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

  constructor(deps: ScreenerDeps) {
    this.#deps = deps;
  }

  /** Whether a chat is screened at all: its project has `spam:` and collects something there. */
  covers(place: ScreenPlace): boolean {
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
   * The answer for a message: its verdict and score, and whether to hold it. An untrained
   * classifier's verdict is no answer (the message stays unscreened, never held).
   */
  screen(input: ScreenInput): ScreenAnswer | undefined {
    const project = this.#project(input);
    const spam = project?.spam;
    if (spam === undefined) {
      return undefined;
    }
    const message = input.message;
    const context = contextOf(message);
    const started = performance.now();
    const screening = this.#deps.span(
      "spam screen",
      { "teleclaude.knowledge.spam.context": context },
      () =>
        this.#deps.classifier().screen(features(messageInput(input, this.#deps.now())), {
          thresholds: spam.thresholds,
          minLabels: spam.minLabels,
        }),
    );
    const seconds = (performance.now() - started) / 1000;
    this.#deps.metrics.duration.record(seconds, { context });
    this.#deps.metrics.score.record(screening.score, { context });
    this.#deps.metrics.screened.add(1, { context, path: "knowledge", verdict: screening.verdict });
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
    if (this.#holds(input, screening.verdict, input.handOver)) {
      answer.hold = true;
      this.#deps.metrics.held.add(1, {
        context,
        path: input.handOver as ScreenPath,
        outcome: "held",
      });
      this.#deps.log.info("knowledge.spam.held", "a message marked spam is held", {
        chat_id: message.chatId,
        message_id: message.messageId,
        path: input.handOver as ScreenPath,
        outcome: "held",
      });
    }
    return answer;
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
