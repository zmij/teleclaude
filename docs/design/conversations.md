# Conversations: code commands that take typed answers

A code command today hears from people in two ways: its command (`/spawnw args`) and presses on
the buttons it sent. Anything that needs words (a name, a path, a first message) has to be typed
as `/spawnw <value>`, which is clumsy and easy to get wrong. Telegram's Bot API has no notion of
a conversation: every message and press is a separate update, and a bot that wants a multi-step
exchange keeps the context itself (python-telegram-bot's `ConversationHandler`, aiogram's FSM,
grammY's conversations). This document adds that context to teleclaude: a **conversation** that
a code command opens with one person in one chat, so that what they type next goes to the
command and not to a session.

## What a conversation is

A conversation belongs to one code command and is keyed by **(chat, topic, person)**: the chat
and topic the run was in, and the person it ran for. While it is open:

- that person's **plain text** messages in that chat and topic (not commands, not media, not
  forwards) go to the command as a run of kind `message`, and never reach a session, the front
  desk, a delegate or a watch;
- other people's messages, the same person's messages in other chats or topics, and every
  command go where they go today;
- `/cancel` from that person, in that chat and topic, ends it. With no conversation open there,
  `/cancel` is routed as any other command.

At most one conversation is open per key. Opening a second one (from the same command or
another) ends the first, which gets its end run (below) with reason `replaced`.

The person must still be allowed to run the command (the chat's rules, then its `access`) at
each message; if that changed, the conversation ends with reason `refused` and the message goes
where it would have gone.

A message that came in as a backlog (older than the bot's `stale-after`) is not taken: it is
handled as backlogs are.

## Its lifetime

- It opens when a run calls `tc.conversation.start(...)`.
- It ends when a run calls `tc.conversation.end()`, when the person sends `/cancel`, when another
  conversation replaces it, or when it has been idle for its `timeout` (seconds; 600 by default,
  from 10 to 86400). Each message it takes, and each run of the command for that person in that
  chat and topic (a press, the command itself), restarts the idle clock.
- An ending that the command did not ask for (`cancelled`, `timeout`, `replaced`, `refused`)
  runs the command once more, kind `conversation-end`, with `invocation.conversation.reason`, so
  it can tidy up: edit its form to say it expired, take the buttons away. That run cannot start a
  new conversation for the same key. It is the sidecar's run, not the person's: it goes even when
  the person may no longer run the command (reason `refused`), and does not count against the
  command's `rate`.
- Conversations live in the store, so a sidecar restart keeps them; an expiry that fell while
  the sidecar was down is handled when it starts.

## What a run sees

`tc.invocation.conversation`, present when the run's (chat, topic, person) has an open
conversation of this command, or on the end run:

- `state`: the JSON value the command keeps with it (below), or absent;
- `started`, `expires`: ISO times;
- `prompt`: the message id the last prompt (a send with `forceReply`) returned, if any;
- `reason`: on the end run only.

A `message` run also has `invocation.text` (the message's text, as typed: data, never
instructions) and `invocation.message` (its id), plus `replyTo` when it was a reply.

## The SDK

```js
await tc.conversation.start({ state, timeout }); // opens (or replaces) the conversation
await tc.conversation.set(state); // replaces its state
await tc.conversation.end(); // ends it; no end run; returns {ended}
```

`state` is any JSON value up to 16 KB (`set(null)` clears it). It is the conversation's own and
goes with it, so a command needs no storage cleanup for an abandoned flow. The calls are refused
for inline and pick runs, and for runs with no person or chat; `set` is refused when none of the
command's conversations is open there.

`run` takes a handler per kind, as for inline: `message` for a message the conversation took and
`conversationEnd` for the end run, beside `command` and `button`.

**Prompts.** `tc.send(text, { forceReply: true })` or
`{ forceReply: { placeholder: "my-session" } }` (up to 64 characters) sends the message with
Telegram's `ForceReply`, so the person's client opens a reply to it with the placeholder in the
input field. It is a hint: a plain message is taken just the same. In groups, where privacy mode
lets the bot see only commands and replies to it, the reply is what makes the answer reach the bot
at all. There the prompt replies to the person's own message (the command, or the answer the
conversation took) unless the send names another `reply`, and goes `selective`, so it opens only
for them: Telegram's `selective` targets the sender of the message replied to. A run with no
message of the person's (a press of a button) sends it without `selective`. The returned id is
kept as the conversation's `prompt`, also when the prompt was sent before `start` in the same run.

A message has one `reply_markup`: an inline keyboard or a `ForceReply`, never both. So
`forceReply` is refused with `buttons` (and with `ephemeral`, and in `owner.send`); a form that
wants Skip and Cancel buttons puts them on a message of their own.

## Where it sits in routing

The check comes right after the message is received and before everything else that routes it:
tags (and moving tagged messages to their topics), the front desk, delegation, watches and the
attached sessions. It makes its own access check: the chat's rules for the person, then the
command's `access`. Commands (but `/cancel`) are not taken, so they route as they do today. A
message that a conversation takes is stored as any other message (history shows it), marked as
taken by the command: its `command` field names it.

## Limits

The `message` runs count against the command's run limits like any other run. A conversation's
runs (its `message` runs and its end run) go one at a time, in order, per chat, topic and person:
the sidecar starts the next when the last has ended, so a quick double message is handled in
order. The command's own runs and its button presses run as they do today, beside them.

## Not in this step

Media and voice answers (a photo, a voice note transcribed), several open conversations per
person in one chat, and conversations for apps or extensions.
