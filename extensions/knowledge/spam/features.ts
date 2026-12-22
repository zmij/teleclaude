/**
 * A message's features (docs/design/spam-filter.md#signals): its tokens and
 * its signals, written as pseudo-tokens so the same counts learn how much each
 * signal tells. The core computes no Telegram fact itself: the caller gives
 * what the update carries and the store keeps, and a signal it can't tell is
 * left out rather than guessed.
 */

import {
  DEFAULT_TOKEN_OPTIONS,
  nameTokens,
  type TextEntity,
  type TokenOptions,
  tokenise,
} from "./tokens.js";

/** Where the message was written: the `#in:` feature. Other kinds of input add their own. */
export type ScreenContext = "group" | "private" | "secretary" | (string & {});

/** Where a forwarded message came from (`forward_origin`'s type). */
export type ForwardOrigin = "user" | "hidden_user" | "chat" | "channel";

/** One message, as the screener is told about it. */
export interface MessageInput {
  context: ScreenContext;
  /** The text or the caption. */
  text?: string;
  /** Telegram's entities of the text; absent when not known (links are then found in the text). */
  entities?: readonly TextEntity[];
  /** The message's kind (photo, document, voice, …), as `src/shared/exclude.ts` names it. */
  kind?: string;
  /** `forward_origin`'s type, when forwarded. */
  forwarded?: ForwardOrigin;
  /** Sent through an inline bot (`via_bot`). */
  viaBot?: boolean;
  sender?: {
    isBot?: boolean;
    premium?: boolean;
    /** Whether the sender has a username; absent when not known. */
    hasUsername?: boolean;
    /** The display name, tokenised as `name:` features. */
    name?: string;
  };
  /** Sent on behalf of a chat (`sender_chat`), and whether that chat is a channel. */
  senderChat?: { channel: boolean };
  /** In groups, where the store knows it. */
  group?: {
    /** Time since the sender joined, in ms, where the store recorded the join. */
    joinedAgoMs?: number;
    /** How many messages the store holds from the sender in this chat, this one included. */
    countInChat?: number;
    replyToBot?: boolean;
    addressed?: boolean;
  };
  /** In secretary chats. */
  secretary?: {
    /** The record holds nothing earlier of this chat, in either direction. */
    firstContact?: boolean;
    ownerNeverWrote?: boolean;
    /** From the envoy's peer settings, only where the owner allows it (decision 15). */
    contact?: boolean;
    registeredRecently?: boolean;
  };
}

export interface FeatureOptions extends TokenOptions {}

export const DEFAULT_FEATURE_OPTIONS: Readonly<FeatureOptions> = DEFAULT_TOKEN_OPTIONS;

/** Entity types that give a signal of their own, and its name. */
const ENTITY_SIGNALS: Readonly<Record<string, string>> = {
  mention: "#mention",
  text_mention: "#text-mention",
  email: "#email",
  phone_number: "#phone",
  bank_card_number: "#card",
  ton_address: "#ton",
  cashtag: "#cashtag",
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Words in a text at or under which it is `#short`, and at or over which it is `#long`. */
export const SHORT_WORDS = 3;
export const LONG_WORDS = 80;
/** A text is `#caps` with at least this many letters, this share of them capitals. */
export const CAPS_MIN_LETTERS = 8;
export const CAPS_SHARE = 0.6;

function linkCount(n: number): string {
  return n >= 3 ? "3+" : String(n);
}

function joinedBucket(ms: number): string {
  if (ms < MINUTE) return "minute";
  if (ms < HOUR) return "hour";
  if (ms < DAY) return "day";
  if (ms < WEEK) return "week";
  return "older";
}

function countBucket(n: number): string {
  if (n <= 1) return "1";
  if (n <= 5) return "2-5";
  if (n <= 20) return "6-20";
  return "more";
}

function shareBucket(share: number): string {
  if (share <= 0.25) return "25";
  if (share <= 0.5) return "50";
  if (share <= 0.75) return "75";
  return "100";
}

/**
 * The message's features, each once, sorted: a message's evidence is which
 * features it has, not how often (as Graham's and Robinson's filters count).
 */
export function features(
  input: MessageInput,
  options: FeatureOptions = DEFAULT_FEATURE_OPTIONS,
): string[] {
  const out = new Set<string>();
  out.add(`#in:${input.context}`);

  const text = input.text ?? "";
  const tokenised = tokenise(text, input.entities, options);
  for (const token of tokenised.tokens) {
    out.add(token);
  }

  if (tokenised.domains.length > 0) {
    out.add("#link");
    out.add(`#links:${linkCount(tokenised.domains.length)}`);
    for (const domain of tokenised.domains) {
      out.add(`#link:${domain}`);
    }
  }
  for (const entity of input.entities ?? []) {
    const signal = ENTITY_SIGNALS[entity.type];
    if (signal !== undefined) {
      out.add(signal);
    }
  }
  if (tokenised.customEmoji > 0) {
    out.add(`#custom-emoji:${shareBucket(tokenised.customEmojiShare)}`);
  }
  if (tokenised.mixedScript) {
    out.add("#mixed-script");
  }
  if (text.trim() !== "") {
    if (tokenised.words <= SHORT_WORDS) out.add("#short");
    if (tokenised.words >= LONG_WORDS) out.add("#long");
  }
  if (
    tokenised.letters >= CAPS_MIN_LETTERS &&
    tokenised.capitals / tokenised.letters >= CAPS_SHARE
  ) {
    out.add("#caps");
  }

  if (input.forwarded !== undefined) {
    out.add("#forwarded");
    if (input.forwarded === "channel") out.add("#forwarded:channel");
    if (input.forwarded === "hidden_user") out.add("#forwarded:hidden");
  }
  if (input.viaBot === true) out.add("#via-bot");
  if (input.kind !== undefined) out.add(`#kind:${input.kind}`);

  const sender = input.sender;
  if (sender !== undefined) {
    if (sender.isBot === true) out.add("#sender-bot");
    if (sender.premium === true) out.add("#premium");
    if (sender.hasUsername === false) out.add("#no-username");
    if (sender.name !== undefined) {
      for (const word of nameTokens(sender.name)) {
        out.add(`name:${word}`);
      }
    }
  }
  if (input.senderChat !== undefined) {
    out.add("#sender-chat");
    if (input.senderChat.channel) out.add("#sender-chat:channel");
  }

  const group = input.group;
  if (group !== undefined) {
    if (group.joinedAgoMs !== undefined) out.add(`#joined:${joinedBucket(group.joinedAgoMs)}`);
    if (group.countInChat !== undefined) {
      if (group.countInChat <= 1) out.add("#first-in-chat");
      out.add(`#count-in-chat:${countBucket(group.countInChat)}`);
    }
    if (group.replyToBot === true) out.add("#reply-to-bot");
    if (group.addressed === true) out.add("#addressed");
  }

  const secretary = input.secretary;
  if (secretary !== undefined) {
    if (secretary.firstContact === true) out.add("#first-contact");
    if (secretary.ownerNeverWrote === true) out.add("#owner-never-wrote");
    if (secretary.contact === false) out.add("#contact:no");
    if (secretary.registeredRecently === true) out.add("#registered:recent");
  }

  return [...out].sort();
}
