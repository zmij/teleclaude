# Secretary mode

You can connect a teleclaude bot to your own Telegram account. The bot then sees your private
chats with other people, records them, and passes the chats you choose to a session holding the
**secretary** role, which can answer there as you if you allow it. The design is in
[docs/design/secretary.md](design/secretary.md).

## Telegram's side

1. In @BotFather, open the bot's settings and turn **Secretary Mode** on.
2. In Telegram, open Settings, **Chat Automation**, and choose the bot. Pick which chats it covers
   (existing chats, contacts, non-contacts, or a list), and whether it may reply.

The bot tells you in your private chat with it when an account connects it, changes what it may
do, or ends the connection. `/info` (or the `info` tool) lists the connections. A connection by
anyone but you is reported and otherwise ignored.

## What teleclaude does

Without a `secretary:` section in the bot's config, nothing else happens: no chat is recorded.

With it, every message of your connection is **recorded**, with edits and deletions, in tables
of their own in the bot's store, for the secretary role to read and analyse. That alone is a
useful setup: record your conversations now, analyse them later.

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
      chats: # optional; without it, everything is only recorded
        - 123456789 # a user id
        - "@a_friend" # a username
        - { chat: "@colleague", reply: true }
```

The role must be one the bot's `roles:` defines. Give it its own instructions: how to read the
chats, and when (if ever) to answer.

## Chats with bots

Your chats with bots are covered too: Telegram's settings can't leave bots out. They are treated
like chats with people, under the [peer bots'](peers.md) loop guards (`peers:` limits, counted per
chat): a bot that writes too fast or too many times in a row has its messages recorded but not
passed on, and you are told once. Your chat with this bot itself is never part of it: those
messages reach the bot the normal way.

## Who sees what

- Only a session holding the secretary role reads the chats and answers there. With none
  attached, the routed messages are kept for the role; they never go to the front desk.
- Sandbox sessions and sessions of other OS users can't use it.
- What the bot sent as you is recorded and never passed back to the session.
- Logs carry ids only, never names or texts.

## The session's side

The `secretary` tool: `connections` (any session); for the secretary role, `chats` (your recorded
chats), `history` (one chat's messages) and `reply` (a text into a chat with `reply: true`).
