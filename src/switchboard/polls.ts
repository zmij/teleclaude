import {
  POLL_COMMENT_CHARS,
  type PollCloseReason,
  type PollComment,
  type PollOptionState,
  type PollSpec,
  type PollState,
  type PollSummary,
} from "../shared/polls.js";
import type { SenderAccess, SenderRef, SessionEvent } from "../shared/protocol.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import type { PollStore } from "./poll-store.js";
import { senderName, type TgUser } from "./routing.js";
import type { TelegramPort } from "./telegram.js";
import type { PollUpdate, SendPollArgs, TgPoll, TgPollAnswer, TgPollOption } from "./tg-poll.js";

/** A stored message replying to one option of a poll. */
export interface OptionReply {
  persistentId: string;
  messageId: number;
  from: SenderRef;
  at: number;
  text: string;
}

/**
 * Telegram's answers to stopPoll that no retry can change: the chat is gone
 * for the bot (removed, blocked, the group moved to a supergroup under a new
 * id) or the poll message is. Such a poll is closed here with the stored votes.
 */
const UNREACHABLE =
  /bot was kicked|bot is not a member|chat not found|upgraded to a supergroup|migrate_to_chat_id|bot was blocked by the user|user is deactivated|message to stop not found|poll can't be stopped/i;

/** Whether a stopPoll failure means the poll can never be stopped in Telegram. */
export function isUnreachablePollError(error: unknown): boolean {
  return error instanceof Error && UNREACHABLE.test(error.message);
}

/** setTimeout's longest delay; longer waits are chained. */
const MAX_TIMER_MS = 2_147_483_647;

export interface PollManagerDeps {
  telegram: Pick<TelegramPort, "sendPoll" | "stopPoll">;
  store: PollStore;
  /** Whether a user has access to the bot (owner or granted). */
  isAllowed: (userId: number) => boolean;
  /** A user's access to the bot, for what the session is shown. */
  accessOf?: (userId: number) => SenderAccess;
  /** Tells the attached session about a vote or a closed poll. */
  notify: (event: SessionEvent) => void;
  /** Messages replying to options of the poll sent as `messageId` (by persistent id). */
  optionReplies?: (chatId: number, messageId: number) => OptionReply[];
  /** A topic's name, when known, for votes in polls sent to a topic. */
  topicName?: (chatId: number, threadId: number) => string | undefined;
  log: (line: string) => void;
  now?: () => number;
}

/**
 * The switchboard's polls: sends them, records every vote, and closes them when
 * a close condition is met (time, number of voters) or on request. Timers are
 * rebuilt from the store when the switchboard starts.
 */
export class PollManager {
  readonly #deps: PollManagerDeps;
  readonly #timers = new Map<string, NodeJS.Timeout>();
  /** Polls being closed by the switchboard, so Telegram's own close update is not taken for another. */
  readonly #closing = new Set<string>();

  constructor(deps: PollManagerDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  /** Sends a poll, as a reply to `replyTo` when given. */
  /**
   * Sends a poll and keeps it; `origin` is whom the session that made it
   * works for now (docs/design/model-tools.md#whom-a-call-is-for).
   */
  async create(
    spec: PollSpec,
    chatId: number,
    replyTo?: number,
    origin?: WorkAttribution,
  ): Promise<PollState> {
    const now = this.#now();
    const closesAt = spec.closeAfterMs === undefined ? undefined : now + spec.closeAfterMs;
    const args: SendPollArgs = {
      chat_id: chatId,
      question: spec.question,
      options: spec.options.map((text) => ({ text })),
      is_anonymous: spec.anonymous ?? false,
      type: spec.type ?? "regular",
      ...(spec.threadId !== undefined && { message_thread_id: spec.threadId }),
      ...(spec.multipleAnswers !== undefined && { allows_multiple_answers: spec.multipleAnswers }),
      ...(spec.revoting !== undefined && { allows_revoting: spec.revoting }),
      ...(spec.shuffleOptions !== undefined && { shuffle_options: spec.shuffleOptions }),
      ...(spec.allowAddingOptions !== undefined && {
        allow_adding_options: spec.allowAddingOptions,
      }),
      ...(spec.hideResultsUntilClosed !== undefined && {
        hide_results_until_closes: spec.hideResultsUntilClosed,
      }),
      ...(spec.correctOptions !== undefined && { correct_option_ids: spec.correctOptions }),
      ...(spec.explanation !== undefined && { explanation: spec.explanation }),
      ...(spec.description !== undefined &&
        spec.description !== "" && { description: spec.description }),
      // Telegram closes it on time too, even while the switchboard is not running.
      ...(closesAt !== undefined && { close_date: Math.ceil(closesAt / 1000) }),
      ...(spec.silent !== undefined && { disable_notification: spec.silent }),
      ...(spec.protectContent !== undefined && { protect_content: spec.protectContent }),
      ...(replyTo !== undefined && {
        reply_parameters: { message_id: replyTo, allow_sending_without_reply: true as const },
      }),
    };
    const { messageId, poll, replyFallback } = await this.#deps.telegram.sendPoll(args);
    this.#deps.store.insert({
      id: poll.id,
      chatId,
      threadId: spec.threadId,
      messageId,
      question: poll.question,
      type: poll.type === "quiz" ? "quiz" : "regular",
      anonymous: poll.is_anonymous,
      multipleAnswers: poll.allows_multiple_answers,
      correctOptions: spec.correctOptions,
      options: toOptions(poll.options),
      createdAt: now,
      closesAt,
      minAnswers: spec.minAnswers,
      notifyVotes: spec.notifyVotes ?? false,
      origin,
    });
    if (closesAt !== undefined) {
      this.#schedule(poll.id, closesAt);
    }
    const state = this.results(poll.id);
    return replyFallback === undefined ? state : { ...state, replyFallback };
  }

  /** A poll with who voted for what; throws for a poll the bot does not know. */
  results(id: string): PollState {
    const poll = this.#deps.store.get(id);
    if (poll === undefined) {
      throw new Error(`no poll ${id}`);
    }
    return this.#withComments(this.#withAccess(this.#tallied(poll)));
  }

  /**
   * Telegram sends no counts while a poll is open: a non-anonymous open poll
   * is tallied from the stored votes. Anonymous polls report totals only, and
   * a closed poll has Telegram's final counts.
   */
  #tallied(poll: PollState): PollState {
    if (poll.anonymous || poll.closedAt !== undefined) {
      return poll;
    }
    const counts = new Map<number, number>();
    let voters = 0;
    for (const { optionIds } of poll.voters) {
      if (optionIds.length > 0) {
        voters++;
      }
      for (const index of optionIds) {
        counts.set(index, (counts.get(index) ?? 0) + 1);
      }
    }
    return {
      ...poll,
      totalVoters: voters,
      options: poll.options.map((option) => ({ ...option, votes: counts.get(option.index) ?? 0 })),
    };
  }

  /** A sender with their current access to the bot (unknown senders stay as they are). */
  #tag(sender: SenderRef): SenderRef {
    const accessOf = this.#deps.accessOf;
    return accessOf === undefined || sender.id === 0
      ? sender
      : { ...sender, access: accessOf(sender.id) };
  }

  /** The poll with each voter's (and option adder's) current access to the bot. */
  #withAccess(poll: PollState): PollState {
    return {
      ...poll,
      options: poll.options.map((option) =>
        option.addedBy === undefined ? option : { ...option, addedBy: this.#tag(option.addedBy) },
      ),
      voters: poll.voters.map((voter) => ({ ...voter, voter: this.#tag(voter.voter) })),
    };
  }

  /** Adds the messages replying to each option, cut to a readable length. */
  #withComments(poll: PollState): PollState {
    const replies = this.#deps.optionReplies?.(poll.chatId, poll.messageId) ?? [];
    if (replies.length === 0) {
      return poll;
    }
    return {
      ...poll,
      options: poll.options.map((option) => {
        const comments: PollComment[] = replies
          .filter(
            (reply) =>
              option.persistentId !== undefined && reply.persistentId === option.persistentId,
          )
          .map((reply) => {
            const cut = reply.text.length > POLL_COMMENT_CHARS;
            return {
              messageId: reply.messageId,
              from: this.#tag(reply.from),
              at: reply.at,
              text: cut ? `${reply.text.slice(0, POLL_COMMENT_CHARS)}…` : reply.text,
              ...(cut && { truncated: true as const }),
              allowed: this.#deps.isAllowed(reply.from.id),
            };
          });
        return comments.length === 0 ? option : { ...option, comments };
      }),
    };
  }

  list(openOnly: boolean): PollSummary[] {
    return this.#deps.store.list(openOnly);
  }

  /**
   * Closes a poll (an already closed one is returned as it is) and tells the
   * session its result.
   */
  async close(id: string, reason: PollCloseReason): Promise<PollState> {
    const poll = this.results(id);
    if (poll.closedAt !== undefined) {
      return poll;
    }
    this.#closing.add(id);
    try {
      let unreachable: string | undefined;
      try {
        const final = await this.#deps.telegram.stopPoll(poll.chatId, poll.messageId);
        this.#deps.store.updateOptions(id, toOptions(final.options), final.total_voter_count);
      } catch (error) {
        if (isUnreachablePollError(error)) {
          // The chat (or the poll message) is gone for good: a retry would
          // fail forever, so the stored counts are the result.
          unreachable = (error as Error).message;
          const stored = this.#deps.store.get(id);
          if (stored !== undefined && !stored.anonymous) {
            // Telegram will send no final counts: keep the tally of the stored votes.
            const tallied = this.#tallied(stored);
            this.#deps.store.updateOptions(id, tallied.options, tallied.totalVoters);
          }
          this.#deps.log(
            `poll ${id} closed here: its chat ${poll.chatId} is unreachable (${unreachable})`,
          );
        } else if (!/already (been )?closed/i.test((error as Error).message)) {
          // "Already closed" means Telegram closed it (its own close_date, or
          // while the switchboard was away): the stored counts are the result.
          // Anything else (rate limits, network, server errors) is retried.
          throw error;
        }
      }
      this.#finish(id, reason, unreachable);
    } finally {
      this.#closing.delete(id);
    }
    return this.results(id);
  }

  /** Votes and poll state changes from Telegram. */
  async onUpdate(update: PollUpdate): Promise<void> {
    if (update.kind === "answer") {
      await this.#onAnswer(update.answer);
    } else {
      await this.#onPoll(update.poll);
    }
  }

  /** Rebuilds the timers of open polls; overdue ones close now. */
  restore(): void {
    for (const poll of this.#deps.store.list(true, 1000)) {
      if (poll.closesAt !== undefined) {
        this.#schedule(poll.id, poll.closesAt);
      }
    }
  }

  stopAll(): void {
    for (const timer of this.#timers.values()) {
      clearTimeout(timer);
    }
    this.#timers.clear();
  }

  async #onAnswer(answer: TgPollAnswer): Promise<void> {
    const poll = this.#deps.store.get(answer.poll_id);
    if (poll === undefined || poll.closedAt !== undefined) {
      return;
    }
    const voter: SenderRef =
      answer.user !== undefined
        ? toSender(answer.user)
        : {
            id: answer.voter_chat?.id ?? 0,
            ...(answer.voter_chat?.title !== undefined && { name: answer.voter_chat.title }),
          };
    const allowed = answer.user !== undefined && this.#deps.isAllowed(answer.user.id);
    const access = answer.user !== undefined ? this.#deps.accessOf?.(answer.user.id) : undefined;
    this.#deps.store.recordVote(poll.id, voter, allowed, answer.option_ids, this.#now());
    const voters = this.#deps.store.currentVoters(poll.id);
    if (poll.notifyVotes) {
      const topic =
        poll.threadId === undefined
          ? undefined
          : this.#deps.topicName?.(poll.chatId, poll.threadId);
      this.#deps.notify({
        type: "poll-vote",
        poll: {
          id: poll.id,
          question: poll.question,
          chatId: poll.chatId,
          ...(poll.threadId !== undefined && { threadId: poll.threadId }),
          ...(topic !== undefined && { topic }),
        },
        voter: access === undefined ? voter : { ...voter, access },
        allowed,
        options: answer.option_ids.map(
          (index) => poll.options[index]?.text ?? `option ${index + 1}`,
        ),
        totalVoters: voters,
      });
    }
    if (poll.minAnswers !== undefined && voters >= poll.minAnswers) {
      await this.#closeQuietly(poll.id, "min-answers");
    }
  }

  async #onPoll(update: TgPoll): Promise<void> {
    const poll = this.#deps.store.get(update.id);
    if (poll === undefined) {
      return;
    }
    this.#deps.store.updateOptions(poll.id, toOptions(update.options), update.total_voter_count);
    if (poll.closedAt !== undefined || this.#closing.has(poll.id)) {
      return;
    }
    if (update.is_closed) {
      const onTime = poll.closesAt !== undefined && this.#now() >= poll.closesAt - 5000;
      this.#finish(poll.id, onTime ? "timer" : "telegram");
      return;
    }
    // Anonymous polls report no votes, only totals.
    if (
      poll.anonymous &&
      poll.minAnswers !== undefined &&
      update.total_voter_count >= poll.minAnswers
    ) {
      await this.#closeQuietly(poll.id, "min-answers");
    }
  }

  /** Marks a poll closed and tells the session, once. */
  #finish(id: string, reason: PollCloseReason, unreachable?: string): void {
    const timer = this.#timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#timers.delete(id);
    }
    if (this.#deps.store.close(id, this.#now(), reason)) {
      const attribution = this.#deps.store.originOf(id);
      this.#deps.notify({
        type: "poll-closed",
        poll: this.results(id),
        reason,
        ...(unreachable !== undefined && { unreachable }),
        ...(attribution !== undefined && { attribution }),
      });
    }
  }

  async #closeQuietly(id: string, reason: PollCloseReason): Promise<void> {
    try {
      await this.close(id, reason);
    } catch (error) {
      this.#deps.log(`closing poll ${id} (${reason}) failed: ${(error as Error).message}`);
    }
  }

  #schedule(id: string, closesAt: number): void {
    const previous = this.#timers.get(id);
    if (previous !== undefined) {
      clearTimeout(previous);
    }
    const delay = Math.max(0, closesAt - this.#now());
    const timer = setTimeout(
      () => {
        this.#timers.delete(id);
        if (this.#now() < closesAt) {
          this.#schedule(id, closesAt);
        } else {
          void this.#closeQuietly(id, "timer");
        }
      },
      Math.min(delay, MAX_TIMER_MS),
    );
    timer.unref();
    this.#timers.set(id, timer);
  }
}

function toOptions(options: TgPollOption[]): PollOptionState[] {
  return options.map((option, index) => {
    const user = option.added_by_user;
    const addedBy: SenderRef | undefined =
      user !== undefined
        ? toSender(user)
        : option.added_by_chat !== undefined
          ? {
              id: option.added_by_chat.id,
              ...(option.added_by_chat.title !== undefined && { name: option.added_by_chat.title }),
            }
          : undefined;
    return {
      index,
      text: option.text,
      ...(option.persistent_id !== undefined && { persistentId: option.persistent_id }),
      votes: option.voter_count,
      ...(addedBy !== undefined && { addedBy }),
    };
  });
}

function toSender(user: TgUser): SenderRef {
  const name = senderName(user);
  return {
    id: user.id,
    ...(name !== undefined && { name }),
    ...(user.username !== undefined && { username: user.username }),
  };
}
