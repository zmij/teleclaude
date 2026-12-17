/**
 * Telegram input the switchboard does not understand: update types no handler takes, and
 * messages with no content it reads. They are logged at info, once per kind per window,
 * so Bot API additions show up in the log instead of passing silently. Only field names
 * and ids are logged, never values.
 */

/** An update no handler took. */
export interface UnrecognisedUpdate {
  /** The update's type: its one field besides `update_id`. */
  type: string;
  chatId?: number;
}

/** Reads the type and chat of a raw update. */
export function describeUpdate(raw: Readonly<Record<string, unknown>>): UnrecognisedUpdate {
  const type = Object.keys(raw).find((key) => key !== "update_id") ?? "unknown";
  const chatId = chatIdOf(raw[type]);
  return { type, ...(chatId !== undefined && { chatId }) };
}

function chatIdOf(payload: unknown): number | undefined {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  const { chat, message } = payload as { chat?: unknown; message?: unknown };
  const id = (chat as { id?: unknown } | undefined)?.id;
  if (typeof id === "number") {
    return id;
  }
  // A callback query or similar carries its chat on the message.
  return message === undefined ? undefined : chatIdOf(message);
}

/** Content the switchboard reads: text and media. */
const CONTENT = new Set([
  "text",
  "caption",
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "animation",
  "sticker",
  "video_note",
]);

/** Service messages the switchboard acts on, or that other updates already cover. */
const SERVICE = new Set([
  "pinned_message",
  "forum_topic_created",
  "forum_topic_edited",
  "forum_topic_closed",
  "forum_topic_reopened",
  "general_forum_topic_hidden",
  "general_forum_topic_unhidden",
  "boost_added",
  // Answers to request-users buttons: user-requests.ts reads them.
  "users_shared",
  // Joins and leaves come as chat_member updates too.
  "new_chat_members",
  "left_chat_member",
]);

/** Fields about a message rather than its content: never a reason to log. */
const METADATA = new Set([
  "message_id",
  "message_thread_id",
  "direct_messages_topic",
  "from",
  "sender_chat",
  "sender_boost_count",
  "sender_business_bot",
  "sender_tag",
  "date",
  "business_connection_id",
  "chat",
  "forward_origin",
  "is_topic_message",
  "is_automatic_forward",
  "reply_to_message",
  "external_reply",
  "quote",
  "reply_to_story",
  "reply_to_checklist_task_id",
  "reply_to_poll_option_id",
  "via_bot",
  "edit_date",
  "has_protected_content",
  "is_from_offline",
  "is_paid_post",
  "media_group_id",
  "author_signature",
  "paid_star_count",
  "entities",
  "caption_entities",
  "link_preview_options",
  "effect_id",
  "show_caption_above_media",
  "has_media_spoiler",
  "reply_markup",
  "ephemeral_message_id",
  "receiver_user",
]);

/** A message whose content the switchboard does not read. */
export interface UnrecognisedMessage {
  /** The fields that are neither content it reads nor metadata, sorted ("none" if none). */
  kind: string;
  /** All of the message's top-level field names, sorted. */
  fields: string[];
}

/**
 * Whether a message carries nothing the switchboard reads (no text, caption, media or known
 * service field); then its field names. Undefined for a message the switchboard understands.
 */
export function unrecognisedMessage(message: object): UnrecognisedMessage | undefined {
  const fields = Object.keys(message)
    .filter((key) => (message as Record<string, unknown>)[key] !== undefined)
    .sort();
  if (fields.some((field) => CONTENT.has(field) || SERVICE.has(field))) {
    return undefined;
  }
  const unknown = fields.filter((field) => !METADATA.has(field));
  return { kind: unknown.length > 0 ? unknown.join(",") : "none", fields };
}

/** Lets each kind through once per window, counting the ones held back. */
export class OncePerKind {
  readonly #window: number;
  readonly #seen = new Map<string, { until: number; held: number }>();

  /** `windowMs`: how long a kind is held back after it is let through. */
  constructor(windowMs: number) {
    this.#window = windowMs;
  }

  /**
   * Whether to log this kind now: the number held back since it was last let through
   * (0 the first time), or undefined to hold it back.
   */
  admit(kind: string, now: number): number | undefined {
    const seen = this.#seen.get(kind);
    if (seen !== undefined && now < seen.until) {
      seen.held++;
      return undefined;
    }
    if (seen === undefined && this.#seen.size >= MAX_KINDS) {
      this.#forgetExpired(now);
    }
    this.#seen.set(kind, { until: now + this.#window, held: 0 });
    return seen?.held ?? 0;
  }

  #forgetExpired(now: number): void {
    for (const [kind, seen] of this.#seen) {
      if (now >= seen.until) {
        this.#seen.delete(kind);
      }
    }
  }
}

/** Kinds remembered before expired ones are forgotten (field-name sets are few in practice). */
const MAX_KINDS = 256;

/** How long a logged kind is held back. */
export const UNRECOGNISED_WINDOW_MS = 60 * 60 * 1000;
