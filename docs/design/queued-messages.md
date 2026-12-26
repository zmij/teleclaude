# Queued messages

Status: built (marks, Send now and Cancel, in every session kind; [edits](#edits), opt-in). The issue is [#214](https://github.com/zmij/teleclaude/issues/214); the
owner's decisions are in its comments ("Decisions, round 1"). Since then the owner decided that a
runner session's messages go to Claude as soon as they come ([Runner sessions: at
once](#runner-sessions-at-once)). The guide is [Messages](../messages.md#while-the-session-is-busy).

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
- **Runner sessions**: the owner's messages go to claude's stdin at once, mid-turn too
  ([below](#runner-sessions-at-once)). The runner queues one (`src/runner/conversion.ts`) only
  while claude can't take it, and marks it the same way.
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

**A bot's message gets no buttons**, only the mark. A bot can't press them, so only the owner
could, and the owner has `/sessions` and the like for that. Worse, an ephemeral message can't go
to a bot, so the buttons would be a reply to the bot's message in the chat, and a reply addresses
that bot. Two teleclaude [peer bots](../peers.md) whose sessions were both busy answered each
other that way: each one's "Queued" reply was a peer message for the other, held by its busy
session, which posted its own reply to it, and so on, a run of alternating notices (each side's
deleted once delivered, so half the run vanishes from history). The switchboard decides from what
it stored of the message (`sender_bot`, the update's `from.is_bot`, or a peer's id), never from
the session's ref.

Two more guards against such a run, for a peer that still posts them (an older version):

- A peer bot's message carrying a queued message's buttons (`qm:` callback data) is stored with
  reason `peer-queue-notice` and never handed to a session: it is about the other bot's session.
- A button message posted in the chat counts as this bot speaking for the peer loop guard
  (`PeerGuard.spoke`), as every other message it sends there does. It is not recorded as sent
  (it goes on delivery), so before this the guard missed it: the bots' notices answering each
  other were taken for a run of one peer's messages, never an exchange, and `max-chain` never
  held them; only `rate-per-minute` could.

- **Cancel**: the message never reaches the model. Its mark is cleared and the button message is
  deleted; the presser sees "Cancelled".
- **Send now**: the holder interrupts the running turn (the plugin with `$.turn.abort`, the runner
  with the same interrupt as `/stop`), and the message goes next. The plugin releases everything it
  holds when the turn ends, so the messages queued before it go with it, in order; the runner puts
  the message (or its album) first, and the rest follow it into its turn.
- A press after delivery answers "Already delivered"; after a cancel, "Already cancelled".

On delivery or cancel the button message is deleted rather than edited: the mark (👀, or none)
says what happened, and a chat of spent "Queued" notes would be noise.

## What is not marked

Ephemeral messages (they take no reactions) and messages without an id wait the same way, without
a mark or buttons. Messages held for an away session (`held-messages`) are delivered as before.

## Runner sessions: at once

The owner's report: an album of five photos sent to a busy runner session became five "⏳ Queued"
messages with five pairs of buttons. The owner decided that the messages should go to the agent
as soon as they are submitted.

**What claude does with a message mid-turn** (measured with Claude Code 2.1.341, `claude -p
--input-format stream-json --output-format stream-json --verbose`): a user line written to stdin
while a turn runs is queued by claude and taken into the running turn at its next tool boundary,
after the tool's result, as interactive Claude Code does; the turn ends with one `result` for both.
When no tool call is left (the model is writing its answer), it runs as a turn of its own after the
current one: a second `system`/`init` and a second `result`. An `interrupt` keeps it: claude ends
the turn and runs it next. With `--replay-user-messages`, claude echoes each user message
(`"isReplay": true`, the content as written) when it takes it: at a turn's start, or after the
tool result it was taken in at. Local commands (`/cost`) echo nothing.

So the runner:

- writes the owner's own words (not a `/` command for claude, and not its own prompts: the
  restart's or the limit's note to go on, a reload) to claude at once, while a turn of the
  session's runs or is about to start; not into its own muted turns (the connect, a recap), a turn
  being stopped, nor while it waits after an API error or a usage limit, is restarting claude, or
  the session is stopped or switching plans;
- runs claude with `--replay-user-messages` and keeps each message written mid-turn until claude
  echoes it (matched by its text; the turn's own first message is told apart, as it echoes first).
  A turn that ends with some not echoed leaves the session busy: claude runs them next. Should
  claude go first (a crash, a restart), they go to the next claude, ahead of what waits; the state
  file keeps them for the same reason;
- marks nothing it wrote. It still queues, and marks, what it holds while claude can't take it; the
  ones behind the first follow it straight away.

What it costs: a written message can't be taken back, so Cancel and Send now are only for the
messages the runner holds. The model sees a mid-turn message attached after a tool's result; in one
of the measured runs Haiku took it for text inside the tool's output and set it aside. The owner's
messages are framed as theirs (`ownerPrompt`), which a larger model reads better, but it is
claude's presentation, not the runner's.

**Albums.** Telegram sends each file of an album as its own message with the same
`media_group_id`; the switchboard passes it on as the message's `mediaGroup`. The runner marks a
held album once, on its first file: Cancel or Send now there acts on all its files, a release the
switchboard refuses drops them all, and a usage pause's "⏸ Queued" notice comes once.

**Plugin sessions** are unchanged: the plugin still holds what comes during a turn. The same could
be done there by submitting with `$.prompt.submit` at once (the engine's queue takes a prompt in
mid-turn the same way, if it behaves as `-p` does; to be measured), dropping the hold.

## Restarts

The runner keeps a marked message's ids in its state file, so after a restart it still asks the
switchboard before the message goes (a Cancel pressed meanwhile holds). Messages it wrote that
claude had not taken yet are kept too, and go to the next claude. The plugin's queue lives in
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
