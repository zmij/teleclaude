# Queued messages

Status: built (marks, Send now and Cancel, in every session kind; [edits](#edits), opt-in). The issue is [#214](https://github.com/zmij/teleclaude/issues/214); the
owner's decisions are in its comments ("Decisions, round 1"). The guide is
[Messages](../messages.md#while-the-session-is-busy).

## Why

A session takes Telegram messages between turns. One sent while it works waits, and its sender
used to see 👀 only once it was delivered, with no way to take it back.

## Who queues

The queue stays where it was: with whoever hands the message to the model, since only it knows
when its turn ends.

- **Plugin sessions** (interactive, and the plugin side of runner and sandbox sessions): the plugin
  submitted each message with `$.prompt.submit`, and the engine queued it until the turn ended,
  past any taking back. Now the plugin holds a message for the main session itself while the main
  loop is in a turn (`turn.start` to `turn.complete`), and submits what it holds when the turn
  ends: one message as before, several in one prompt, oldest first ("came while you were busy").
  Messages for helpers (triage, delegates) are not held; only what goes to the main session is.
- **Runner sessions**: the runner already queues the owner's DMs (`src/runner/conversion.ts`),
  writing one to claude's stdin per turn. A message that has to wait there is marked the same way.
- **Sandbox sessions**: a creator's DM is their sandbox's terminal and reaches the session's
  plugin, so the plugin's queue covers it; the sandbox policy lets the session mark its own
  messages (`queue`), and only those.

## The protocol

One request, `queue`, from the session (its plugin through `ctl queue`, or its runner over its
link), naming messages by chat and message id (and thread and sender):

- `hold`: the session holds these. The switchboard marks each and posts its buttons.
- `release`: the session is about to give these to the model. The answer lists the ones that may
  go: a cancelled one is left out. Each released one gets 👀 and its button message goes.

A press reaches the holder as a `queue-action` event (`cancel` or `send-now`), on its runner's
link when the runner holds it, else on its bridge.

The release is the one place the two sides meet, so a press and a delivery never both win: the
switchboard serializes them. A press that came first leaves the message out of the release; a
press after it is answered "Already delivered". The `queue-action` event only tidies the holder's
queue early. Should the switchboard not answer a release (it is down), the holder lets its
messages through: holding a message back is worse than a missed mark. A message the switchboard
does not know (it restarted) is let through too, unmarked.

The switchboard takes a `hold` only for messages it handed to that session (it remembers the
latest 2000 messages' receivers), so a session can't mark or cancel other messages.

## The mark

A ⏳ reaction where the chat allows one, else ✍. ⏳ is not among Telegram's standard reactions, so
it has to be a custom emoji the chat allows: one in the chat's `available_reactions` (from
`getChat`) whose sticker stands for ⏳ or ⌛. A chat with no list (private chats; groups that allow
every standard reaction) gets ✍; a group whose list has neither gets no mark, only the buttons.

The switchboard remembers each chat's mark for 6 hours, then reads the chat again. When Telegram
refuses the mark anyway (`REACTION_INVALID`), it steps down (custom ⏳, then ✍, then none) and
remembers that, so a chat's refusal is met once, not on every message.

The switchboard still puts 👀 on a message when it hands it over, so a queued message shows 👀
for a moment before the mark replaces it: the switchboard learns that the session is busy only
when the session holds the message. On delivery, 👀 replaces the mark, as before.

## The buttons

A silent message, "⏳ Queued: the session is busy and reads this when its turn ends.", with
**Send now** and **Cancel**. In a private chat it replies to the queued message. In a group it is
ephemeral to the sender where Telegram allows it (a bot that isn't an administrator may only do so
within 15 seconds of the message), otherwise a silent reply in the chat.

Only the message's sender and the owner may press; anyone else is told so.

- **Cancel**: the message never reaches the model. Its mark is cleared and the button message is
  deleted; the presser sees "Cancelled".
- **Send now**: the holder interrupts the running turn (the plugin with `$.turn.abort`, the runner
  with the same interrupt as `/stop`), and the message goes next. The plugin releases everything it
  holds when the turn ends, so the messages queued before it go with it, in order; the runner puts
  the message first and goes on with the rest one turn at a time.
- A press after delivery answers "Already delivered"; after a cancel, "Already cancelled".

On delivery or cancel the button message is deleted rather than edited: the mark (👀, or none)
says what happened, and a chat of spent "Queued" notes would be noise.

## What is not marked

Ephemeral messages (they take no reactions) and messages without an id wait the same way, without
a mark or buttons. Messages held for an away session (`held-messages`) are delivered as before.

## Restarts

The runner keeps a marked message's ids in its state file, so after a restart it still asks the
switchboard before the message goes (a Cancel pressed meanwhile holds). The plugin's queue lives in
the session; if the session ends, what it held is lost, as the engine's queue was. The switchboard
keeps its marks in memory: after a switchboard restart, presses on older buttons answer "no longer
queued" and releases let everything through.

## Edits

The switchboard has always taken `edited_message` updates, but used them only for dialogues
(an edited answer reruns its step). Now every edit of a kept message is stored as well
(`MessageStore.recordReceivedEdit`: the message's text and `edited_at`, and a `message_edits` row
with `by` = `user:<id>`, as for the bot's own edits), so history shows the current text. That
needs no schema step: both columns and the table exist.

Passing edits on is opt-in, per bot: `deliver-edits` (false by default; `true`, or a map with
`debounce`, default 30 s, and `model`, default `haiku`). `EditRelay` (`src/switchboard/edits.ts`)
decides, in this order:

1. Off: stored only.
2. A forwarded message: stored only (someone else's words).
3. A message over a day old, or one the store no longer has (past retention): stored only.
4. An editor without access (the owner always has it): stored only.
5. A queued message (`QueueMarks.holderOf`): its holder gets a `message-edit` event with
   `queued: true` at once, and swaps the text of the entry it holds (the plugin's held message,
   the runner's queue entry). No debounce and no judging: nothing was delivered yet, so the
   session only ever sees the latest text.
6. A message handed to a session (`#handedTo`, the same bounded map the queue uses): the edit
   waits for the debounce, a quiet period that restarts on each edit, so the last edit of a burst
   wins. If the text ends where it started, nothing is sent. Otherwise that session gets a
   `message-edit` event with the message as it is now, the text it had (`previous`), and the
   model.
7. Any other: stored only.

The judging is the session's plugin's, as triage is (`$.model.complete`, metered as triage): the
switchboard runs no model. It compares the two versions, both given as data, and answers whether
the edit changes the meaning. A "no" ends there (a toast in the terminal); a "yes", or no answer
at all, gives the edit to the model through the main session's usual path (held while it is in a
turn, unmarked: an edit has no buttons), with a note that it is an edit of a message it already
got. A runner session's edits reach its plugin the same way, so the runner itself handles only
edits of what it queues.

The relay keeps its pending edits in memory (at most 500 messages' latest versions); a switchboard
restart drops them, as it drops the marks.
