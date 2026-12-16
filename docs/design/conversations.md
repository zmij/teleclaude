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

Opening a conversation where **another command** has one open for the key ends that one, which
gets its end run (below) with reason `replaced`. Where **the same command** has one, the
command's declaration decides, with `conversation:` beside its `handler` (config.yaml, a bot's
settings file, a project file):

```yaml
commands:
  spawnw:
    handler: { type: code, dir: ~/bots/spawnw, run: main.mjs }
    conversation: restart # or concurrent; shared is planned (below)
```

- `restart` (the default): the new one replaces the old silently, with no end run. A command run
  again from scratch (`/spawnw` typed twice) starts over without tidying up after itself.
- `concurrent`: the new one opens beside the old, so the person may have several of the
  command's open in one chat and topic. A message that replies to one of a conversation's prompts
  goes to that conversation; any other plain text goes to the newest. `/cancel` as a reply to a
  prompt ends that conversation; a plain `/cancel` ends the newest. A press of a button goes to
  the conversation whose run sent the message under it: every message a run sends in its chat
  (`send`, `media`) while in a conversation is recorded as that conversation's, beside its
  prompts and the messages it took. A press on a message of no open conversation goes to the
  newest. Each conversation has an `id`, so a run knows which it is in, and `set` and `end` act on
  the run's own.

So there is at most one command's conversations per key; with `restart`, at most one
conversation.

The person must still be allowed to run the command (the chat's rules, then its `access`) at
each message; if that changed, the conversation ends with reason `refused` and the message goes
where it would have gone.

A message that came in as a backlog (older than the bot's `stale-after`) is not taken: it is
handled as backlogs are.

**Edits.** While a conversation is open, the person's edit of a message it took goes to the
command as a `message` run with `edited: true` and the new text; the stored message takes the new
text too. What an edit means (redo the step, or ignore it) is the command's to decide. Edits of
any other message are not acted on, as before: the sidecar asks Telegram for edits
(`edited_message`) only for this.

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

`tc.invocation.conversation`, the run's conversation: for a `message` run the one that took the
message, for the end run the one that ended, for a button run the one whose run sent the
pressed message (when it is still open, of this command and person), and otherwise the command's
newest open for the run's (chat, topic, person), if any:

- `id`: which conversation it is;
- `state`: the JSON value the command keeps with it (below), or absent;
- `started`, `expires`: ISO times;
- `prompt`: the message id the last prompt (a send with `forceReply`) returned, if any;
- `reason`: on the end run only.

A `message` run also has `invocation.text` (the message's text, as typed: data, never
instructions) and `invocation.message` (its id), plus `replyTo` when it was a reply and `edited`
for an edit.

## The SDK

```js
await tc.conversation.start({ state, timeout }); // opens one; returns {id, started, expires}
await tc.conversation.set(state); // replaces the run's conversation's state
await tc.conversation.end(); // ends the run's conversation; no end run; returns {ended}
```

`state` is any JSON value up to 16 KB (`set(null)` clears it). It is the conversation's own and
goes with it, so a command needs no storage cleanup for an abandoned flow. The calls are refused
for inline and pick runs, and for runs with no person or chat; `set` is refused when the run has
no open conversation. After `start`, the run's conversation is the one it opened.

`run` takes a handler per kind, as for inline: `message` for a message the conversation took and
`conversationEnd` for the end run, beside `command` and `button`.

**Prompts.** `tc.send(text, { forceReply: true })` or
`{ forceReply: { placeholder: "my-session" } }` (up to 64 characters) sends the message with
Telegram's `ForceReply`, so the person's client opens a reply to it with the placeholder in the
input field. It is a hint: a plain message is taken just the same. In groups, where privacy mode
lets the bot see only commands and replies to it, the reply is what makes the answer reach the bot
at all. There a prompt is always `selective`, so it opens only for the person the run is for.
Telegram's `selective` targets the sender of the message replied to and the people the text
mentions. So the prompt replies to the person's own message (the command, or the answer the
conversation took) unless the send names another `reply`; when there is no such message (a run of
a button press) or it replies elsewhere, the sidecar puts the person's name before the text as a
`text_mention` (linked by id, so it works for people without a username). The returned id is kept
as the conversation's `prompt` (and a reply to it answers this conversation), also when the prompt
was sent before `start` in the same run.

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

## Shared conversations (planned)

Not implemented: `conversation: shared` is refused in the config for now. The plan:

- A shared conversation is keyed by the **chat and topic**, not the person: anyone who may run the
  command there (the chat's rules, then its `access`) answers it. `invocation.user` is the person
  who answered; `invocation.conversation.startedBy` is the person whose run opened it.
- **Privacy mode.** In groups a bot with privacy mode on sees only commands and replies to it. So
  answers to a shared conversation are replies to its prompt, and only replies are taken (plain
  text in the topic stays with whoever it went to before). The prompt is sent without
  `selective`, on purpose, so the reply opens for everyone.
- **Precedence.** A person's own conversation in the chat and topic comes before a shared one:
  their plain text and their replies to their own prompts go to theirs; only a reply to the
  shared conversation's prompt goes to the shared one.
- **Who may `/cancel`.** The person who started it, or the bot's owner. Anyone else's `/cancel`
  replying to its prompt is answered with a short refusal and changes nothing.
- **Rate limits and abuse.** In a busy group, many people answering at once must not flood the
  command: answers count against the command's `rate` per answering person, and the
  conversation's runs still go one at a time; a burst past a cap (per conversation, per minute)
  is dropped with a note to the owner rather than queued without end.
- **Private chats.** A shared conversation in a private chat has only one possible person, so
  `start` there is refused (the command uses an ordinary one).

## Not in this step

Media and voice answers (a photo, a voice note transcribed), shared conversations (above), and
conversations for apps or extensions.
