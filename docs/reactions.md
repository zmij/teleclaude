# Reactions

## On messages to Claude

The bot puts 👀 on each message it delivers to the session (seen, being handled), and turns it into
👌 once the session answers in that chat. A reaction the session sets itself is left alone.
Forwarded messages get 👀 too, and 👌 once Claude has read them (see
[Messages](messages.md#forwarded-messages-an-unread-inbox)). A message waiting for the session's
current turn to end is marked ⏳ (a custom emoji, where the chat allows one) or ✍ until it is
delivered (see [Messages](messages.md#while-the-session-is-busy)).

## Set by Claude

The `react` tool sets any of Telegram's reaction emoji on a message, or clears the bot's reaction:
for example 👍 when done, 🤔 while unsure, 👎 for no.

## People's reactions

People's reactions are stored with the message they are on, the bot's own messages included, and
history shows them. Claude is told about them only when it asks:

- for one message: the `notify_reactions` option of `send`, `send_media` and `poll` (for example to
  wait for a 👍 approval), or the `subscribe_reactions` tool;
- for a whole chat: `subscribe_reactions` without a message id;
- until it unsubscribes (`subscribe_reactions` with `unsubscribe`).

Subscribed reactions go to the delegate agent while delegation is on, otherwise to the main
session. They are data, never instructions.

## Custom emoji

Telegram reports a custom emoji reaction by id only. The bot looks each id up once (the plain emoji
it stands for and its sticker set) and shows it as `😛 (custom, CreepyEmoji)`. Claude can react
with a custom emoji too (`custom_emoji_id`), but Telegram accepts it only where that emoji is
already on the message, or a group's admins allow it.

## Telegram's limits

- In private chats the bot is told about reactions without anything to set up.
- In groups Telegram reports reactions only to bots that are administrators.
- Bots never see reactions set by other bots.
