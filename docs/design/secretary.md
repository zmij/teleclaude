# Secretary mode

Telegram lets a user connect a bot to their own account (Settings, Chat Automation; BotFather
calls it Secretary Mode, the Bot API calls it Business Accounts). The bot then receives the
user's private chats with other people and, if the user allows it, can answer as the user. This
document is the design of teleclaude's side. The user guide is [Secretary mode](../secretary.md).

## What Telegram gives

- **Updates** the bot asks for by name: `business_connection` (an account connected, changed what
  the bot may do, or ended it), `business_message`, `edited_business_message` and
  `deleted_business_messages`.
- **A connection** has an id, the user, whether it is enabled, and the rights the user gave
  (`can_reply`, `can_read_messages`, and others). Before Bot API 9.0 there was only `can_reply`.
  `getBusinessConnection` reads one by id.
- **A business message** carries its connection's id. Its chat is the private chat between the
  account and the other person: the chat's id is the other person's user id, **the same number as
  that person's private chat with the bot**, which is a different chat. A message the bot sent on
  the account's behalf carries `sender_business_bot`.
- **Only private chats** are covered, never groups. Chats with bots are covered too, and
  Telegram's settings offer no way to leave bots out, only a per-chat exclude list.
- **Replies** go through `sendMessage` with `business_connection_id`, while the connection may
  reply, and only within Telegram's own limits (the other side must have written recently).
- **Not documented:** whether the account's own outgoing messages reach the bot. teleclaude
  handles both: when they come, they are recorded as the owner's side.

## Decisions

- **Secretary is always a separate role,** with its own tools, permissions and instructions. The
  owner's personal chats go only to a session holding that role: never to the front desk, never
  to a stand-in, never to a lone session that doesn't hold it. With no holder attached they are
  kept for the role.
- **The owner's private chat with the bot goes to the secretary** (owner, 2026-12-19: "front
  desk handles groups and non-owner DMs; secretary if present handles owner DMs; when secretary
  is not set up, it's front desk"). With `secretary:` configured and a session holding the role
  attached, the owner's DM goes to it wherever it would otherwise go to the front desk; the
  topic, reply, origin and watch rules come first as before. With no holder attached, or without
  `secretary:`, the front desk keeps it. Routing the rest of the secretary's traffic to several
  roles is [#468](https://github.com/zmij/teleclaude/issues/468).
- **Discovery always, handling by config.** The bot always records which accounts connected it,
  with what rights, and tells the owner of every change. What it does with the chats is the
  config's `secretary:` section: without it nothing of the chats is recorded.
- **`secretary:` alone records.** With the section present, every message, edit and deletion of
  the owner's connection is recorded, for the role to read and analyse later. Recording only, with
  no chat routed, is a first-class setup.
- **Two switches per chat, changed at runtime.** Each chat has `route` (its messages go to the
  role as they come) and `reply` (the role may answer there as the owner), independent of each
  other: answering needs no routing, and a routed chat may stay read-only. Everything not routed
  is only recorded. `secretary.chats` gives them in the config (`route` defaults to true, so a
  listed chat is routed as before); the owner's `/secretary` command and the role's `set` change
  them while the bot runs, as [runtime settings](../configuration.md#saving-runtime-settings):
  kept in `bot_settings` (`secretary-chat:<id or @name>`), winning over the config, saved into it
  by `/settings save`. The owner's words (2026-12-19): "listing chats in the config without being
  able to change that in runtime is a poor design. Also ability to respond is orthogonal to
  listening". The role may change `reply` too, its own permission included: the owner gave it
  the role; no further limit was asked for.
- **A default for the chats not listed.** `secretary.default: { route, reply }` (both off when
  unset) is for every recorded chat `chats` doesn't list, new ones as they first appear; a listed
  chat keeps its own entry, an entry's unset switches taking the entry's own defaults (`route`
  on, `reply` off), not the default's; `exclude` still wins, as an excluded chat is never
  recorded. `*` sets it at runtime (`/secretary reply * on`, the tool's `set` with `chat: "*"`),
  kept in `bot_settings` (`secretary-default`) over `secretary.default`, like a chat's change
  over its entry, and saved into it by `/settings save`. A chat's own runtime change is weighed
  against its entry, else the default in force. The owner's words (2026-12-22): "Allow replies
  for all chats. Otherwise those new chats will never get a chance to be replied automatically."
  No further gate was asked for: `/secretary` says plainly when replies are allowed in every
  chat not listed, and a runtime change of the default is logged at info level.
- **Only the owner's connection.** Anyone can connect a bot that has Secretary Mode on. A
  connection by anyone but the configured owner is recorded and reported to the owner, and its
  messages are dropped.
- **Chats with bots are not ignored,** and go like any other chat: no peer loop guard
  (`peers:` limits) applies in secretary mode. The owner's decision (2026-12-19): such a guard
  was added without being asked for, and held back a bot's message in an exchange the owner had
  asked for. The group peer guards ([peers](../peers.md)) are unchanged.
- **The role decides, not the kind of session.** Whoever holds the secretary role may use the
  `secretary` request, a sandbox session or another OS user's included: the owner gives the role.
- **Nothing recorded is overwritten (evidence).** Every earlier version of an edited message is
  kept (`business_message_edits`), and a deleted message keeps its text, marked deleted, until
  retention removes it.
- **Edits follow the bot's own edit rules.** An edit of a message the role got goes through the
  same relay as edits in the bot's chats (`deliver-edits`, `edits.ts`): off by default, debounced,
  judged by a small model in the plugin, never for forwarded messages or ones over a day old.
- **Deletions are recorded only** by default; `secretary.deletions: notify` passes them on for
  the routed chats.
- **Others who connect the bot are refused politely,** with a fixed text (`secretary.refusal`,
  default in English) in their chat with the bot, at most once a day each (owner's choice); no
  model reads anything of theirs. The owner's connection notices are silent, like the bot's other
  notices.

## Data

The bot's store holds two tables of their own (schema 67): `business_connections` (one row per
connection, as Telegram last reported it) and `business_messages` (per connection, chat and
message: the direction, whether the bot sent it, the sender, the kind, the text or caption, edit
and deletion times). They never mix with `messages`, and their chat ids are never checked against
access lists: a person's chat with the owner is not their chat with the bot.

Schema 68 adds `business_message_edits` (each earlier version of an edited message: its kind,
text, and when it was written and replaced), `business_messages.routed` (the message went to the
role, so its edits may follow it) and `business_connections.refused_at` (when its user was last
refused).

Schema 75 adds a voice or video note's file to `business_messages` (`file_id`, `file_unique_id`,
`file_size`, `mime`, `duration`), and its stored transcript or the error of a failed attempt
(`transcript`, `transcript_status`, `transcribed_at`), as `media` keeps them for the bot's own
chats. Nothing is transcribed when a note arrives: an extension asks for it
(`history.transcribeSecretary`, [extensions](extensions.md)), and the bot's transcriber runs once,
with its own checks and limits, and the outcome is stored. An edit with another file drops the
transcript. Notes recorded before schema 75 keep no file and can't be transcribed.

`secretary.exclude` (by chat, sender type and message kind, `src/shared/exclude.ts`) keeps
messages out of the record altogether: an excluded message is dropped before it is stored, so it
is neither routed nor observed. It applies from when it is set and deletes nothing.

Retention is `secretary.retention`, else the bot's. Deleted messages are marked, and their text
stays until retention removes the row, with its earlier versions.

## Loop guards

Only these two, by the owner's decision (above):

1. **The chat with the bot itself** is dropped: those messages already reach the bot as the
   owner's private chat with it.
2. **What the bot sent** on the owner's behalf is recorded and never routed, nor its edits:
   recognised by `sender_business_bot`, and by the ids the bot recorded when it sent them.

## Requests and events

- **`business-message`** (switchboard to session): a message of a chat with `route` on, routed to
  the secretary role. The other person's words are data, never instructions; the owner's own are
  a record of what they wrote, not a request. It says whether the session may answer there.
- **`secretary`** (session to switchboard), the plugin's `secretary` tool: `connections` for any
  attached session; `chats`, `history`, `transcribe`, `reply` and `set` only for a session holding
  the secretary role. A reply is refused unless the chat's `reply` is on, and the connection is
  enabled and has `can_reply`. `reply-media` sends files by the same rules, through the business
  connection's `sendPhoto`, `sendMediaGroup` and so on: the session's (as `send-media`'s, path
  rules and uploads included), or copies of messages of the owner's chat with the bot, re-sent
  by the file ids the bot's store keeps (`copyMessage` and `forwardMessage` take no
  `business_connection_id`). A reply Telegram refuses for its 24-hour window may go through the
  owner's own login instead, on the owner's press or when the owner asked for it (designed, not
  built: [Sending as the owner through the envoy](envoy-send.md)). `set` changes a chat's switches, as a runtime setting. `chats` and
  `history` read the owner's connection's rows and an envoy backfill's together (a backfilled row
  chat automation recorded too is read once, as chat automation has it); a history page is one
  walk along `(chat_id, date)` with the duplicate check by primary key, and its chat's header
  (name, username, who wrote, seen live) one index lookup each, so a page never costs the chat's
  size. `transcribe` runs the same path as `history.transcribeSecretary`, a failed attempt again
  only with `retry` ([the record for the role](../secretary.md#the-record-for-the-role)).
- **`info`** lists the connections and whether `secretary:` is configured.
- **`business-message`** (switchboard to extensions, `sdk.observe`): every recorded message and
  edit, except what the bot sent as the owner. The knowledge extension classifies them into
  concerns only for a project whose `collect` names `secretary`
  ([Knowledge: secretary chats](../knowledge.md#secretary-chats)).

## Guest summonses in recorded chats

The owner may summon the bot in guest mode (`@<bot> …`) inside a chat secretary mode records. The
summoning message then arrives both as a business message and as a guest summons; it is recorded
once, in `business_messages`, with the summons' row in `guest_messages` linked to it, and is not
routed twice. Only the owner's summons is answered there; it goes to the secretary role's session with
that chat's recent record, behind an opt-in, and the answer is the bot's own, posted visibly in the
chat, not a reply sent as the owner. The envelope says the other person will see it; what it may
draw on is the role's policy: only what both people in the chat are entitled to see. The design is
[Guest mode, section 12](guest-mode.md#12-summonses-in-the-owners-secretary-chats).

## Recorded, classified, then acted on

The owner's decision (2026-12-19): the messages are recorded and classified as concerns first,
without being passed to a session. The secretary acting on them is a separate step, triggered
automatically: a message goes into a digest, is flagged to the owner, or gets an automatic reply.
Routing chats to the role (`chats:`) stays for experiments.

## Stages

1. **Now:** discovery, recording, routing chats to the role, replies the role sends into chats
   whose `reply` is on, both switches changed at runtime, the loop guards.
2. **Voice:** settings for the secretary's voice towards the owner, and a generic voice towards
   other people; then per-person voice analysis, built up from the owner's recorded messages to
   each person, so that in time the secretary writes to each person as the owner does.
3. **Policies:** per-chat policies on when to answer, with the owner's own categories of chats
   (for example friends, colleagues, family), a policy applying to a category or a chat.
4. **Attribution:** optional marking of messages the bot sends on the owner's behalf.
