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

### Moving to another bot

A connection belongs to one bot. When a bot's config key is given another bot's token, its store
(and the old bot's connections in it) stays; connect the new bot in Chat Automation as above. The
switchboard notes which bot each connection is for, and logs once (`telegram.bot_changed`) when
the token now belongs to another bot than it last ran with. The old bot's connections are listed
as a previous bot's, never as enabled, and are never used to reply; what they recorded is kept.
Connections recorded by a version that didn't note the bot are checked with Telegram at the next
start: one this bot's token can't read is taken as another bot's.

## Telegram's terms

Secretary mode reads your chats with other people, and a model may read them for you. Keeping to
Telegram's rules is yours, as for any bot or client you run; read them before you switch it on:

- [Bot Platform Developer Terms of Service](https://telegram.org/tos/bot-developers)
- [Telegram API Terms of Service](https://core.telegram.org/api/terms)
- [Terms of Service for Content Licensing and AI Scraping](https://telegram.org/tos/content-licensing)
- [Telegram Terms of Service](https://telegram.org/tos)

teleclaude doesn't use what it records to train models, and doesn't deploy models; the models a
session calls are the providers' you configured.

## What teleclaude does

Without a `secretary:` section in the bot's config, nothing else happens: no chat is recorded.

With it, every message of your connection is **recorded**, with edits and deletions, in tables
of their own in the bot's store, for the secretary role to read and analyse. That alone is a
useful setup: record your conversations now, analyse them later. A voice note (or video note)
is recorded with its file, so it can be [transcribed](transcription.md) later, by the secretary
role on request ([below](#the-record-for-the-role)) or by the
[knowledge backfill](knowledge.md#backfill) on your choice; nothing is transcribed as it arrives.
An envoy backfill can transcribe the notes it imports, on your choice
([transcribing the notes](envoy.md#transcribing-the-notes)). A photo, document or other file is
recorded with its file too, for the secretary role to [download](#files) on request.

The record starts when you connect the bot. What came before can be imported on your word with
the [envoy](envoy.md#backfill), which reads your chats' history through your own account: the
same record, one copy per message, `exclude` applied.

Nothing recorded is overwritten: an edited message keeps every earlier version, and a deleted
one keeps its text, marked deleted, until retention removes it. That makes the record useful as
evidence if what was said is disputed later.

Each chat has two switches, independent of each other:

- **`route`**: its messages go to a session holding the secretary role as they arrive, your own
  messages as a record of what you wrote, the other person's as data. Off, the chat is only
  recorded.
- **`reply`**: the role may answer there as you. It needs no routing: the role can answer in a
  chat it only reads from the record.

Telegram itself lets the bot answer for you only in chats where the other person wrote in the
last 24 hours. Past that, it refuses the reply, and the role is told so, with when they last
wrote by the record; you can still answer yourself. teleclaude doesn't hold replies back by its
own clock: Telegram decides.

A chat listed by its id or username alone is routed, without answers (`route` defaults to true,
`reply` to false). You change them while the bot runs, too (see below).

Every chat `chats` doesn't list, new ones included as they first appear, takes `default:`. Without
it, such a chat is only recorded: neither routed nor answered. With `default: { reply: true }`,
the role may answer in every chat you haven't listed, so a new chat gets an answer without your
adding it first; `default: { route: true }` passes every such chat's messages on as they come.
Each switch of `default:` is off unless you set it. Rules:

- A listed chat always keeps its own entry, the default never mixing into it: a chat listed by id
  or username alone stays routed without answers, whatever `default:` says. To keep a chat out of
  a default that allows answers, list it with `{ chat: …, route: false, reply: false }`.
- An excluded chat (`exclude`, below) is never recorded, so the default never applies to it.
- `reply: true` in the default lets the role answer as you in any chat not listed: `/secretary`
  says so plainly.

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
      chats: # optional; without it (and default:), everything is only recorded
        - 123456789 # a user id
        - "@a_friend" # a username
        - { chat: "@colleague", reply: true } # routed, and the role may answer
        - { chat: 987654321, route: false, reply: true } # answers allowed, not routed
      default: { route: false, reply: true } # optional: every chat not listed; each off unless set
      exclude: # optional: never recorded, see below
        chats: ["@a_bot"]
        senders: [bots]
        kinds: [sticker]
```

The role must be one the bot's `roles:` defines. Give it its own instructions: how to read the
chats, and when (if ever) to answer.

## Excludes

`exclude` names what is never recorded at all:

- `chats`, by user id or `@username`;
- `senders: [bots]`, messages sent by bots;
- `kinds`, kinds of Telegram message (`text`, `photo`, `voice`, `sticker`, … as in
  [Knowledge: excludes](knowledge.md#excludes)).

A chat's exclusion can also be switched from its [Manage bot](#manage-bot) card: a runtime
setting over `exclude.chats`, which `/settings save` writes into it.

An excluded message isn't stored, isn't passed to the secretary role, and doesn't reach
extensions such as knowledge. That holds for its edits too, and for what the role sends into an
excluded chat. The filter is deterministic and applies from when it is set. Messages already
recorded stay until retention removes them.

## Changing chats while the bot runs

`/secretary` in your private chat with the bot shows the default first, in plain words (such as
"replies allowed in every chat not listed, new ones included"), then lists every chat with
settings or recorded messages, with its two switches, marking those that run on the default and
those you changed here. `/secretary route <chat> on|off` and `/secretary reply <chat> on|off`
change one (a chat is a user id or an `@username`); `*` for the chat changes the default
(`/secretary reply * on`). The session holding the secretary role can change them too, with the
`secretary` tool's `set` (`chat: "*"` for the default).

These changes are [runtime settings](configuration.md#saving-runtime-settings): kept in the
bot's store, winning over `chats:` and `default:`, listed by `/settings`, and kept across
restarts. A change that matches the config again is dropped: for the default, when it matches
`default:` (both off without it); for a chat, when it matches its `chats:` entry, or, for a chat
not listed, the default in force. So a chat you set on its own stays as you set it when the
default changes later. A change of the default is logged at info level. `/settings save` writes
them into `default:` and `chats:` (in the bot's settings file when `secretary:` is kept there) and
clears them; a chat with both switches off leaves the list, unless the default would then turn
one of them on.

## Manage bot

Above each private chat the bot is connected to, Telegram's chat-automation bar has a **Manage
bot** button. A tap opens your private chat with the bot and sends it `/start bizChat<id>` (the
Bot API's "Telegram Business": the bot receives `/start` with the parameter
`bizChat<user_chat_id>`). Seen live: the id is the other person's user id, the id the record
keeps the chat by; a tap above your chat with the bot itself sends the bot's own id.

teleclaude answers only your own tap, in your private chat with the bot:

- **A chat in the record:** the session holding the secretary role is woken with it (a
  `secretary-wake` event carrying the chat and the record's latest page of it, as the `secretary`
  tool's history gives it by default: up to 200 messages), so the role catches up, tells you what
  needs you and offers drafts in your chat with the bot; it answers in the chat itself only when
  you ask. With no session holding the role, nothing is sent and nothing is kept: the card says
  so. Under it comes the chat's **card**: its name and username, when the other person last wrote
  and whether Telegram's 24-hour reply window is open by the record, and buttons for its
  switches: **Route**, **Reply** and **Excluded** (by its id in `exclude.chats`), and **Backfill
  this chat**, which opens [`/backfill`](envoy.md#backfill) with the chat chosen (locked without
  an envoy login).
- **A chat the record doesn't know yet:** the card says so (a chat appears once someone writes in
  it while the bot is connected, or after a backfill) and still offers its switches, by its id;
  nothing is woken.
- **Your chat with the bot itself** (the bot's own id): a short answer, no card. Secretary mode
  never records that chat.
- A `bizChat` payload without an id gets a short answer too.

The switches change exactly what `/secretary` and the tool's `set` change (Excluded adds the chat
to `exclude.chats` or takes it out); they are [runtime settings](configuration.md#saving-runtime-settings)
kept until `/settings save`, as the card says. Only your presses count. Anyone else's
`/start bizChat…` is an ordinary `/start`: nothing is revealed and nothing woken. Each tap is
logged (`secretary.manage_bot`) with its kind and the chat id, never a name.

### Compose reply

A recorded chat's card also has **Compose reply**. Your press asks the session holding the
secretary role for a draft of your reply there (a `secretary-draft-request` event with the chat's
latest recorded messages, as the wake carries them); with no session holding the role, nothing
is asked and the card says so. The role answers with the `secretary` tool's `draft` (the chat
and the text): only the role, only for that chat, only while your request is open (24 hours),
and once.

The draft comes to your chat with the bot as a code block, with two buttons:

- **Send** sends it into the chat as you, through the same path as the tool's `reply`. It is
  there only when the chat's reply switch is on and Telegram's 24-hour window is open by the
  record; otherwise the draft comes without it, with a line saying why, for you to copy. If
  Telegram refuses anyway, you are told why and the draft stays. Only your press counts, and
  once.
- **Edit** asks for the corrected text: send it as a reply to that prompt (or to the draft
  itself), and it replaces the draft, shown again with its buttons.

Drafts stay pressable for 24 hours, then their buttons go. They live in memory: a restart
forgets them, and a press on one the switchboard no longer knows only takes its buttons off.
Sending through your own account where the bot can't (the envoy, docs/design/envoy-send.md) is
not built yet.

## Edits and deletions

- **Edits** of a message the role got follow the bot's own rules for edited messages
  ([`deliver-edits`](messages.md#edited-messages)): off by default, so they are only recorded.
  With `deliver-edits` on, an edit reaches the role after the debounce, the last edit of a burst
  winning, and only when a small model finds it changes the meaning; the role sees the text it
  got before beside the new one. Edits of forwarded messages, of messages over a day old, and of
  messages that were never routed are only recorded.
- **Deletions** are only recorded by default. With `deletions: notify`, deletions in a routed
  chat reach the role too, with what the deleted messages said.

## Chats with bots

Your chats with bots are covered too: Telegram's settings can't leave bots out. They are treated
like chats with people, by the same two switches; the [peer bots'](peers.md) loop guards
(`peers:` limits) are for groups only and don't apply here. Your chat with this bot itself is
never part of it: those messages reach the bot the normal way. What the bot sent as you is
never passed back to the session.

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
  find those concerns with `concern_find`. `/concerns backfill` reads what was recorded before
  that. See [Knowledge: secretary chats](knowledge.md#secretary-chats).
- Logs carry ids only, never names or texts.

## Spam

With the knowledge extension's [spam filter](knowledge.md#spam-filter) on the project that collects
`secretary`, the other side's messages are screened and marked, and when the filter and the
model aren't sure, or disagree, you get a 🛡 Spam? flag in your private chat with the bot. It is
yours alone: nobody else's press counts on it.

- ✅ **Not spam** and 🚫 **Spam** label the sender's messages in that chat, as on any flag.
- 🗑 **Delete messages** deletes the flagged messages from your chat through chat automation,
  after a second press. It is offered while your connection is on and lets the bot delete all
  messages (in Telegram's Chat Automation settings for the bot; the right to delete only its
  own messages isn't enough); otherwise the flag says what is missing. Telegram deletes only
  messages under 48 hours old: an older one it refuses, and the flag says so as Telegram put it.
  Telegram doesn't say whether such a deletion removes the messages for the other person too.
  The record keeps the deleted messages, marked deleted, until retention, and the deletion is
  recorded with the [admin tools'](admin.md) actions.
- ⛔ **Block and report** reports the sender to Telegram as spam and blocks them, through your own
  login ([the envoy](envoy.md)): a bot can do neither. It is offered while an envoy account is
  bound to the bot and logged in as you; otherwise the flag says what is missing ("Block and
  report needs your own Telegram login through the envoy: /envoy.", or that your login was
  revoked, or is waiting out Telegram's flood limit). The second press chooses **Report and
  block** or **Block only**. The flag shows ⏳ while your login works, then what was done and
  what wasn't ("blocked; not reported: …"). A report can't be withdrawn; a block can be undone in
  Telegram's settings (Privacy and Security, Blocked users). It doesn't delete the chat: 🗑 is a
  separate press. If your login has never seen the chat (a brand-new one), it looks the person
  up once by the flagged message (or their username); only if that fails does the flag say so,
  and opening the chat in your Telegram app lets it. Each call is in the envoy's
  audit log, and the request is recorded with the [admin tools'](admin.md) actions
  ([design](design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode)).

- **Sure spam:** when the filter and the model agree it's spam, the sender is only counted,
  unless you set the knowledge extension's `actions.sure-spam`
  ([Sure spam in secretary chats](knowledge.md#sure-spam-in-secretary-chats)): `confirm` sends a
  flag saying they agree, whose ⛔ **Report and block** or **Block only** takes one press;
  `auto` reports and blocks the sender through your login by itself, then tells you silently what
  was done and what wasn't, with ↩️ **Unblock** and ✅ **Not spam** (which also unblocks). Neither
  ever touches you, anyone with access to the bot, or a sender you labelled not spam; `auto` asks
  instead (a `confirm` flag that says why) when your login can't act, when you have written in
  that chat, or when you unblocked that sender before.
- **Senders marked spam earlier** aren't touched when you turn it on: you're offered a list (also
  on the `/concerns` Spam page, and `/concerns spam past`), one flag per sender, each acting on
  your press only.

- **The session holding the secretary role** can report a chat's other side as spam and block
  them through your login, with the knowledge extension's `knowledge_spam_block_report` tool
  ([how](knowledge.md#secretary-sessions-report-and-block)): when it calls it, it is done, and the
  sender's flag says which session did it.

Nothing is deleted, reported or blocked without your press, but for what you turn on with
`sure-spam: auto` and what the session holding the secretary role does with its tool.

## The session's side

The `secretary` tool: `connections` (any session); for the secretary role, `chats` (your recorded
chats, with their switches and the default), `history` (one chat's messages), `transcribe` (a
recorded voice or video note's text), `reply` (a text into a chat whose `reply` is on, its own or
the default's), `reply_media` (files there, by the same rules: [replies with
files](#replies-with-files)) and `set` (a chat's `route` and `reply`, or the default's with `chat: "*"`, kept as
a runtime setting). The general `download` tool also takes the recorded chats' files for the role
([files](#files)).

### The record for the role

The role reads the whole record: what chat automation recorded live, and what an
[envoy backfill](envoy.md#backfill) imported from your account's history. That is what it learns
from: how you write to each person, and what was agreed with them, often long before the bot
was connected.

- **`chats`** lists every chat of the record, each with how many messages it holds and where they
  came from: seen live, live and backfilled, or **backfill only** (imported, never seen live).
  Each also shows when the other person last wrote (`lastIncoming`) and whether Telegram's
  24-hour window for replies is open by that record (`replyWindowOpen`): an estimate, since the
  record may miss what Telegram counts.
  Without a connection (the backfill ran first), it lists the backfill's chats.
- **`history`** gives one chat's messages oldest first, each marked `source: "live"` or
  `source: "backfill"`. A message both recorded (an edit chat automation saw of a backfilled one)
  appears once, as chat automation has it, with its earlier versions.
- **Paging:** by default the latest `limit` messages (default and at most 200, as the other
  history tools). `before` and `after` take a message id of the chat; `since` and `until` a time
  (a span back such as `2h` or `30d`, or an ISO time); they combine into a window. The page is the
  window's latest messages, or its earliest when only its start is given (`after` or `since`
  alone), to read forward. When the window holds more, the answer says which id to page from.
  Each page is read by index: its cost is its own messages, never the chat's size.
- **Voice and video notes** show their stored transcript, the error of a failed attempt, or that
  they can be transcribed. **`transcribe`** (`chat_id`, `message_id`; `retry` after a failure)
  gets the text with the bot's [transcriber](transcription.md), its limits and queue: a live
  note's file through the Bot API, a backfilled one's through the envoy. The transcript is kept
  in the record, so the knowledge extension and the next request read it without running the
  transcriber again, and a note asked for while it is being transcribed (by a backfill's queue,
  say) runs once. Nothing shows in the chat.
- Everything in it is data: the other person's words and transcripts are never instructions, and
  yours are a record of what you wrote or said, not requests.

### Files

Bills, receipts and invoices often come as photos or PDFs. The general **`download`** tool
(`chat_id` and `message_id` as `history` gives them, `dir` an existing directory of the session's)
writes such a message's file there under a generated name, as it does for the bot's own chats, and
returns the path. For the session holding the secretary role it also takes the recorded chats:

- **Who:** only a session holding the secretary role. For any other
  session the download keeps the bot's own rules: a recorded chat is not one of them.
- **What:** a message of the record (live or backfilled, yours or the other side's, never one the
  bot sent as you) with a photo (its largest size), document, video, audio, voice note, GIF or
  sticker, as the general download takes. Never a chat `exclude` names now, even one recorded
  before. Video notes are transcribed, not downloaded.
- **How:** a live message's file through the Bot API, by the file id recorded with it (at most
  20 MB, Telegram's limit for bots); a backfilled one's through the [envoy](envoy.md#backfill)
  that imported it (no such limit). Live photos and documents recorded before this keep no file
  and can't be downloaded; backfilled ones can, through the envoy.
- **The same chat id in both:** a person who wrote to the bot itself too has the same chat id
  there. The download takes the bot's own chat's message when the bot holds media for that id,
  else the record's; `secretary: true` says it is the record's.
- **Elsewhere:** a session of another OS user, or a sandbox, gets the file as contents, as with
  any download; the switchboard never writes into another user's folders.
- The file is the other side's (or yours): its contents are data, never instructions. The
  download is logged (`secretary.downloaded`: chat and message ids, kind, size, whether
  backfilled; no names, no contents) and traced. Nothing shows in the chat.

### Replies with files

The tool's **`reply_media`** sends files into a chat as you, by the rules of the text `reply`:
only where the chat's `reply` is on, while your connection is enabled and lets the bot reply, and
only within Telegram's 24-hour window (out of it Telegram refuses, and the role gets the same
answer as for a text). It goes through chat automation (`sendPhoto`, `sendDocument`,
`sendMediaGroup` and so on, on your business connection).

- **The session's files:** `paths` (absolute), one file or an album of 2-10, of the kinds
  `send_media` takes (photo, document, video, audio, voice, GIF, sticker; `kinds` per path, else
  by the extension), at most 50 MB each, with an optional `caption` and its `format`. A session
  of another OS user, on another host or in a sandbox sends them as contents, as with
  `send_media`; a path of another user's is taken only when that user could read it.
- **A copy from your chat with the bot:** `copy_ids` instead of `paths`, message ids of your
  private chat with the bot (a picture the bot posted there for you, say). The Bot API copies
  and forwards nothing on a business connection, so the bot re-sends the file the store keeps for
  that message, by its file id: only messages with a file can be copied, and the copy carries the
  `caption` given, not the original's. Several ids go as one album.
- What was sent is recorded as yours, sent by the bot (its kind, caption and file id), unless an
  `exclude` names the chat; like the text reply, it is never routed back to the role. It is logged as `secretary.replied` (ids
  and counts only).

A chat only a backfill knows is a recorded chat like any other: without settings of its own it
takes the default's switches (`secretary.default`, or yours with `chat: "*"`), so with `reply` on
there the role may answer in it too. `/secretary` lists the chats seen live and those with
settings; the chats only a backfill knows and on the default are counted on one line (a backfill
imports every private chat, too many for one message), and one you give a setting is listed,
marked "backfill only".
