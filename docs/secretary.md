# Secretary mode

You can connect a teleclaude bot to your own Telegram account. The bot then sees your private
chats with other people, records them, and passes the chats you choose to a session holding the
**secretary** role, which can answer there as you if you allow it. The design is in
[docs/design/secretary.md](design/secretary.md).

## Telegram's side

1. In @BotFather, open the bot's settings and turn **Secretary Mode** on.
2. In Telegram, open Settings, **Chat Automation**, and choose the bot. Pick which chats it covers
   (existing chats, contacts, non-contacts, or a list), and whether it may reply.

The bot tells you in your private chat with it (silently) when an account connects it, changes
what it may do, or ends the connection. `/info` (or the `info` tool) lists the connections.

A connection by anyone but you is reported to you and otherwise ignored: nothing of its chats is
recorded or read by a model. The person gets a fixed, polite message in their chat with the bot,
at most once a day, whether they just connected it or messages keep coming through their
connection:

> Hello! This bot is a personal assistant for its owner's own account and can't work for other
> accounts. Please disconnect it in Settings > Chat Automation (Telegram Business). Thank you!

`secretary.refusal` replaces the text.

## What teleclaude does

Without a `secretary:` section in the bot's config, nothing else happens: no chat is recorded.

With it, every message of your connection is **recorded**, with edits and deletions, in tables
of their own in the bot's store, for the secretary role to read and analyse. That alone is a
useful setup: record your conversations now, analyse them later.

Nothing recorded is overwritten: an edited message keeps every earlier version, and a deleted
one keeps its text, marked deleted, until retention removes it. That makes the record useful as
evidence if what was said is disputed later.

The chats you list under `chats:` are also **routed**: each message there goes to a session
holding the secretary role as it arrives, your own messages as a record of what you wrote, the
other person's as data. With `reply: true` the role may answer there as you.

```yaml
telegram:
  my_bot:
    roles:
      secretary:
        dispatch: first-available
        instructions-file: agents/secretary.md
    secretary:
      role: secretary # optional; the default
      retention: 3m # optional; default the bot's retention
      deletions: record # optional: record (default) or notify, see below
      # refusal: "…" # optional: the text for others who connect the bot
      chats: # optional; without it, everything is only recorded
        - 123456789 # a user id
        - "@a_friend" # a username
        - { chat: "@colleague", reply: true }
```

The role must be one the bot's `roles:` defines. Give it its own instructions: how to read the
chats, and when (if ever) to answer.

## Edits and deletions

- **Edits** of a message the role got follow the bot's own rules for edited messages
  ([`deliver-edits`](messages.md#edited-messages)): off by default, so they are only recorded.
  With `deliver-edits` on, an edit reaches the role after the debounce, the last edit of a burst
  winning, and only when a small model finds it changes the meaning; the role sees the text it
  got before beside the new one. Edits of forwarded messages, of messages over a day old, and of
  messages that were never routed are only recorded.
- **Deletions** are only recorded by default. With `deletions: notify`, deletions in a chat on
  `chats:` reach the role too, with what the deleted messages said.

## Chats with bots

Your chats with bots are covered too: Telegram's settings can't leave bots out. They are treated
like chats with people, under the [peer bots'](peers.md) loop guards (`peers:` limits, counted per
chat): a bot that writes too fast or too many times in a row has its messages recorded but not
passed on, and you are told once. Your chat with this bot itself is never part of it: those
messages reach the bot the normal way.

A chat is marked as one with a bot once the bot has written there (Telegram marks each sender, not
the chat): the secretary's `chats` list, its history, the messages passed on and the knowledge
extension's concerns say so. Until then (only your own first message to it), it is not known yet.

## Who sees what

- Only a session holding the secretary role reads the chats and answers there. With none
  attached, the routed messages are kept for the role; they never go to the front desk.
- **Your own private chat with the bot** goes to the session holding the secretary role while
  one is attached: it is the session that talks to you. With none attached, or without
  `secretary:`, the front desk gets it, as for any bot. Groups and other people's private chats
  stay with the front desk. A session's own topic, a reply to a session's message, and watches
  still go to their session.
- What the bot sent as you is recorded and never passed back to the session.
- **Knowledge:** with the knowledge extension on, a project whose `collect` names `secretary`
  classifies the recorded chats into concerns, such as commitments, dates and open questions,
  without passing them to any session. Any session attached to the bot (sandboxes excepted) can
  find those concerns with `concern_find`. See
  [Knowledge: secretary chats](knowledge.md#secretary-chats).
- Logs carry ids only, never names or texts.

## The session's side

The `secretary` tool: `connections` (any session); for the secretary role, `chats` (your recorded
chats), `history` (one chat's messages) and `reply` (a text into a chat with `reply: true`).
