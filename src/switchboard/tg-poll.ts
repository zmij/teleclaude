import type { TgUser } from "./routing.js";

/**
 * The subset of the Bot API's poll types the switchboard reads; grammY's types
 * are structurally compatible.
 */
export interface TgPollOption {
  persistent_id?: string | undefined;
  text: string;
  voter_count: number;
  added_by_user?: TgUser | undefined;
  added_by_chat?: { id: number; title?: string | undefined } | undefined;
}

export interface TgPoll {
  id: string;
  question: string;
  options: TgPollOption[];
  total_voter_count: number;
  is_closed: boolean;
  is_anonymous: boolean;
  type: string;
  allows_multiple_answers: boolean;
  correct_option_ids?: number[] | undefined;
}

export interface TgPollAnswer {
  poll_id: string;
  user?: TgUser | undefined;
  voter_chat?: { id: number; title?: string | undefined } | undefined;
  option_ids: number[];
  option_persistent_ids?: string[] | undefined;
}

/** A poll-related update: a vote (non-anonymous polls), or the poll's new state. */
export type PollUpdate = { kind: "answer"; answer: TgPollAnswer } | { kind: "poll"; poll: TgPoll };

/** `sendPoll` arguments as the Bot API names them (the subset teleclaude sets). */
export interface SendPollArgs {
  chat_id: number;
  message_thread_id?: number;
  question: string;
  options: { text: string }[];
  is_anonymous: boolean;
  type: "regular" | "quiz";
  allows_multiple_answers?: boolean;
  allows_revoting?: boolean;
  shuffle_options?: boolean;
  allow_adding_options?: boolean;
  hide_results_until_closes?: boolean;
  correct_option_ids?: number[];
  explanation?: string;
  description?: string;
  close_date?: number;
  disable_notification?: boolean;
  protect_content?: boolean;
  /** The message the poll replies to; it goes without the reply when that is gone. */
  reply_parameters?: { message_id: number; allow_sending_without_reply: true };
}
