# Administering groups and topics

Where the bot is an administrator, a session can manage forum topics and the group itself:
pin messages, delete them, manage invite links and join requests, change the title, description,
photo and member permissions, and ban, restrict, promote or demote members. In the bot's own private
chats (with topics turned on) it can create, rename and delete topics without any rights.

These actions affect real people, and some can't be undone. The session only acts on your
instructions, or where the bot's instructions allow it. Destructive actions wait for your
confirmation in Telegram, unless you configure the bot otherwise (below).

## The tools

| Tool             | Actions                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manage_topics`  | create, edit (rename, icon), close, reopen, delete, unpin all; the General topic: rename, close, reopen, hide, unhide, unpin all; icons; bot_settings                                                  |
| `manage_group`   | pin, unpin, unpin all, delete messages, invite links (create, edit, revoke, new primary), title, description, photo, member permissions; admins, member count, member events; watch or unwatch members |
| `manage_members` | ban, unban, restrict, promote (rights and a custom title), demote, look up a member, approve or decline join requests                                                                                  |

Only the main session has them; a delegate agent escalates such requests.

Before each action the switchboard checks that the chat is one sessions may act in (your private chat,
chats where an allowed user addressed the bot, groups the bot is a member of, or groups you added the
bot to) and that the bot holds
the admin right the action needs. A refusal names the missing right, for example
`the bot lacks the admin right can_delete_messages in "Team"`.

| Right                  | Needed for                                     |
| ---------------------- | ---------------------------------------------- |
| `can_manage_topics`    | creating topics, the General topic             |
| `can_delete_messages`  | deleting a topic (it deletes its messages too) |
| `can_pin_messages`     | pins and unpinning                             |
| `can_invite_users`     | invite links, join requests                    |
| `can_change_info`      | title, description, photo                      |
| `can_restrict_members` | ban, unban, restrict, member permissions       |
| `can_promote_members`  | promote and demote                             |

Editing, closing and reopening a topic the bot created needs no right; deleting the bot's own
messages needs none either (Telegram decides). Telegram deletes only messages under 48 hours old,
up to 100 at a time.

## Confirmations

`confirm` in the config, at the top level or per bot, decides which actions wait for you:

- `destructive` (the default): deleting messages or a topic, ban, restrict, promote or demote,
  member permissions, a new primary invite link (the old one stops working), the chat photo.
- `always`: every action that changes something.
- `never`: none. The bot acts on its own, for setups that run fully autonomously.

When an action needs confirmation, the bot sends you a private message saying exactly what the
session asks for, with ✅ Confirm and ✖ Cancel. Only your press counts. Nothing happens until you
confirm; after 10 minutes the request is dropped. The session is told the outcome either way.
In your private chat with topics, the message goes to the asking session's own topic.

Every action, confirmed or not, is recorded with the session that asked for it and the result.

## Membership

The bot now hears about its own membership: when it is added to a group, promoted, demoted or
removed. The session gets a note, `contacts` lists the group even when nobody has written there,
and you get a private message when someone else adds the bot to a group.

Telegram reports a membership change only once, and keeps it for a day at most. If the bot was added
to a group while its switchboard was not running, the switchboard asks Telegram for the bot's status there
the first time anything arrives from that group (and, at start, for groups it has stored messages
from), then records it. A failed lookup is tried again ten minutes later at the earliest.

Joins and leaves of other members are recorded while the bot is an administrator
(`manage_group member_events` reads them); with `watch_members` they also reach the session.
Join requests (for invite links that need approval) reach the session as data, to approve or
decline when you or the instructions say so. The bot's [guard](guard.md) can answer them itself,
by the applicant's standing, and must when a group makes the bot its guard.
