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
