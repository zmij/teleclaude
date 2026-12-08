/**
 * Telegram reactions as teleclaude handles them: the emoji a bot may set
 * (Bot API `ReactionTypeEmoji`), and a plain-text form of any reaction type
 * for storage and display.
 */

/** The emoji a bot may react with (Bot API `ReactionTypeEmoji.emoji`). */
export const REACTION_EMOJI: readonly string[] = [
  "👍",
  "👎",
  "❤",
  "🔥",
  "🥰",
  "👏",
  "😁",
  "🤔",
  "🤯",
  "😱",
  "🤬",
  "😢",
  "🎉",
  "🤩",
  "🤮",
  "💩",
  "🙏",
  "👌",
  "🕊",
  "🤡",
  "🥱",
  "🥴",
  "😍",
  "🐳",
  "❤‍🔥",
  "🌚",
  "🌭",
  "💯",
  "🤣",
  "⚡",
  "🍌",
  "🏆",
  "💔",
  "🤨",
  "😐",
  "🍓",
  "🍾",
  "💋",
  "🖕",
  "😈",
  "😴",
  "😭",
  "🤓",
  "👻",
  "👨‍💻",
  "👀",
  "🎃",
  "🙈",
  "😇",
  "😨",
  "🤝",
  "✍",
  "🤗",
  "🫡",
  "🎅",
  "🎄",
  "☃",
  "💅",
  "🤪",
  "🗿",
  "🆒",
  "💘",
  "🙉",
  "🦄",
  "😘",
  "💊",
  "🙊",
  "😎",
  "👾",
  "🤷‍♂",
  "🤷",
  "🤷‍♀",
  "😡",
];

/** Whether a bot may react with this emoji. */
export function isReactionEmoji(emoji: string): boolean {
  return REACTION_EMOJI.includes(emoji);
}

/** A Telegram `ReactionType`, as far as teleclaude reads it. */
export interface TgReactionType {
  type: string;
  emoji?: string;
  custom_emoji_id?: string;
}

/** One reaction as text: the emoji, `custom:<id>` for custom emoji, or `paid` (a star reaction). */
export function reactionText(reaction: TgReactionType): string {
  if (reaction.type === "emoji" && reaction.emoji !== undefined) {
    return reaction.emoji;
  }
  if (reaction.type === "custom_emoji" && reaction.custom_emoji_id !== undefined) {
    return `custom:${reaction.custom_emoji_id}`;
  }
  return reaction.type;
}

/** A custom emoji id, as Telegram gives it (digits only). */
export const CUSTOM_EMOJI_ID = /^\d{1,32}$/;

const CUSTOM_PREFIX = "custom:";

/** The stored text of a custom emoji reaction. */
export function customReaction(id: string): string {
  return `${CUSTOM_PREFIX}${id}`;
}

/** The custom emoji id of a stored reaction text, if it is one. */
export function customEmojiIdOf(text: string): string | undefined {
  if (!text.startsWith(CUSTOM_PREFIX)) {
    return undefined;
  }
  const id = text.slice(CUSTOM_PREFIX.length);
  return CUSTOM_EMOJI_ID.test(id) ? id : undefined;
}

/** What Telegram says a custom emoji is (from `getCustomEmojiStickers`). */
export interface CustomEmojiInfo {
  id: string;
  /** The plain emoji it stands for. */
  emoji?: string;
  /** Its sticker set. */
  setName?: string;
  format: "static" | "animated" | "video";
}

/**
 * A stored reaction text for display: a custom emoji as its plain emoji and
 * set (`😛 (custom, CreepyEmoji)`) once looked up, else `custom:<id>`; any
 * other reaction as it is.
 */
export function describeReaction(
  text: string,
  lookup: (id: string) => CustomEmojiInfo | undefined,
): string {
  const id = customEmojiIdOf(text);
  const info = id === undefined ? undefined : lookup(id);
  if (info === undefined) {
    return text;
  }
  return `${info.emoji ?? "?"} (custom${info.setName !== undefined ? `, ${info.setName}` : ""})`;
}
