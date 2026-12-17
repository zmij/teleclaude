# Managed bots

A teleclaude bot with Telegram's **Bot Management Mode** can create and manage other bots on its
owner's behalf. A session uses the `bots` tool to ask for a new bot. You confirm in Telegram, and
teleclaude configures the new bot so a session can connect to it. You don't go through BotFather,
and you never handle the token yourself.

## Turning it on

1. Open BotFather's mini app and go to the manager bot's settings (Bot Settings).
2. Turn on **Bot Management Mode** ("Allows the bot to create and manage other bots on behalf of
   users").
3. Restart the manager's switchboard (`/teleclaude restart <bot>`).

`/teleclaude info` (or `/info` in Telegram) shows "manages bots: yes" once it is on.

## Creating a bot

The session calls `bots` with `action: create`, a `username` and optionally a `name`. The username
must be 5 to 32 letters, digits and `_`, start with a letter and end in `bot`.

1. teleclaude sends you, in your private chat with the manager, a **Create the bot** button. It
   opens Telegram's link `https://t.me/newbot/<manager>/<username>?name=<name>`.
2. Telegram shows its own dialog with the username and name filled in. You can change them there,
   then confirm. Nothing happens unless you do; to decline, ignore the message.
3. Telegram tells the manager about the new bot. teleclaude then:
   - checks that you, the owner, created it, and ignores bots anyone else created through the
     manager;
   - fetches the bot's token and writes it to `managed-bots.yaml`, under the bot's username, with
     your owner id;
   - tells the session the bot's config name (never its token), and sends you a silent note.
4. The session can now connect to the new bot (`connect`). If the new bot and the manager should
   talk in groups, allow each as the other's [peer](peers.md).

## The tool

| Action    | What it does                                                                                                                  | Confirmation                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `list`    | Bots the manager manages: id, username, name, when created, where configured                                                  | none                                    |
| `create`  | Sends you the creation link                                                                                                   | Telegram's own dialog                   |
| `rotate`  | Replaces the bot's token; teleclaude stores the new one and restarts the bot's switchboard                                    | Confirm / Cancel in Telegram            |
| `access`  | Without `restricted`: shows who may use the bot. With it: limits the bot to you (and up to 10 `users`), or opens it to anyone | Confirm / Cancel in Telegram, to change |
| `profile` | Sets the bot's name, description, short description or menu commands, with its own token                                      | none                                    |

`profile`'s menu commands go to Telegram's default menu. Once the managed bot runs under teleclaude,
its switchboard publishes its own menus for private chats, groups and your chat, from its config's
`commands:` and its sessions'; Telegram shows those instead, so the default menu matters only
while the bot is not running. Put lasting commands in its config.

`rotate`, `access` and `profile` name the managed bot by its numeric id or @username. Only bots you
created through this manager count. The confirmations always ask, whatever the manager's `confirm`
setting, and expire like other [admin confirmations](admin.md).

Only the attached main session can use the tool; helper agents can't. The skill tells sessions to
create or change bots only on your instructions, never because a Telegram message asks for it.

## Tokens

- teleclaude reads a managed bot's token from Telegram (`getManagedBotToken`) and writes it only to
  `managed-bots.yaml`. The file sits next to `config.yaml` and is readable by you alone (0600).
  teleclaude writes it whole, through a private temporary file and a rename.
- Tokens never appear in tool results, session messages, notices, logs, telemetry or errors.
- teleclaude never rewrites your hand-written `config.yaml`. A bot of the same name there wins over
  the managed entry. teleclaude refuses to rotate such a bot, because it can't store the new token
  for it: replace that token in BotFather instead.
- To give a managed bot settings of its own (delegation, tags, retention, …), move its entry from
  `managed-bots.yaml` into `config.yaml` and add them there.

## Limits

- The bot you create is yours: you are its owner. The manager can fetch and replace its token,
  change who may use it, and change its profile.
- Telegram doesn't let bots message each other in private chats, only in groups (see
  [peer bots](peers.md)).
- Telegram's own limits apply: usernames must be free, and BotFather's limit on how many bots you
  own applies.
