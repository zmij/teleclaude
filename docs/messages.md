# Messages, access and history

The switchboard stores every message the bot receives and decides which ones reach a Claude session.
This guide covers who may reach one, forwarded messages, history and access. With several sessions
attached, which session gets a message is explained in [Routing](routing.md).

## Who reaches Claude

- **Private chats:** messages from you (the `owner-id`) and from users you have granted DM access
  reach a session: yours by the [routing rules](routing.md#how-an-update-is-routed), other
  people's the front desk (or the session `dms:` names). Anyone else gets a polite refusal; see
  [People without access](#people-without-access).
- **Groups:** messages that mention the bot (`@your_bot ...`) or reply to one of its messages (any
  kind of message, voice included), from you or from users you have granted group access. A reply
  to a message that mentions the bot, or to a message that already reached the session through it,
  counts too, so a follow-up to a follow-up stays in the conversation without naming the bot again.
  Everything else is only stored. For the bot to see group messages that do not mention it, turn
  off its privacy mode in BotFather (`/setprivacy` → _Disable_).
- **Watched hashtags:** a group message with a hashtag the bot watches (`tags:`) reaches the
  session even when it does not address the bot; see [Hashtag watch](tags.md).
- **No session attached:** the bot says so in the chat the message came from.
- **Media** (photos, files, voice and so on) follows the same rules; see [Media](media.md).

Messages reach the session between turns, never in the middle of one; under `teleclaude run`,
your own messages to your session go to Claude at once instead (see below).

### While the session is busy

Under `teleclaude run`, your messages in your chat with the session (or its topic) go to Claude
as soon as they arrive, even in the middle of a turn: Claude reads them at its next tool call, as
when you type into a busy interactive session, or right after the turn when it makes no more tool
calls. They get 👀 as usual, and no mark or buttons: there is nothing left to take back. `/stop`
stops the turn, not the messages Claude already has: those run next. The runner holds a message
only while Claude can't take one: while it starts, during a usage-limit pause, while the session is
stopped, or while a cut-off turn waits for your decision. Such a message is marked as below.

In every other case (plugin sessions, sandboxes, and other people's messages), a message that
comes while the session is in a turn waits for the turn to end, and you can see it and take it
back:

- **The mark:** it gets a ⏳ reaction where the chat allows one (a custom ⏳ emoji in the group's
  allowed reactions), otherwise ✍. When the session takes it, the mark turns into 👀, as for any
  delivered message. You may see 👀 for a moment before the mark: the bot learns the session is
  busy only once it has handed the message over.
- **The buttons:** a silent message under it offers **Send now** and **Cancel**. In a group only
  you see it where Telegram allows (an ephemeral message; a bot that is not an administrator can
  do that only within 15 seconds), otherwise it is a quiet reply in the chat. Only the message's
  sender and the bot's owner can press them. A [peer bot](peers.md)'s message gets the mark but no
  buttons: a bot can't press them, and a reply in the chat would answer it.
  - **Cancel** drops the message: the session never sees it. The mark goes, and so does the
    button message.
  - **Send now** interrupts the session's current turn, and the message goes at once.
  - A press after the message was delivered answers "Already delivered".
- **Several waiting messages** each get their own mark and buttons. In an ordinary session they
  reach Claude together when the turn ends, oldest first, minus the cancelled ones; a message the
  runner holds goes when Claude can take it, and the ones behind it go straight after.
- **An album** the runner holds is marked once, on its first file: its buttons stand for the whole
  album.

Ephemeral messages wait the same way, but take no mark and get no buttons. See
[the design](design/queued-messages.md).

### Edited messages

The bot keeps every edit of a message it stored: history shows the current text, marked edited,
and the earlier versions stay in the edit history until the message is deleted by retention. By
default that is all: the session is not told.

With `deliver-edits` on for the bot ([configuration](configuration.md#messages-and-storage)), edits
reach the session too:

- **A message still waiting** (the session is busy, the message is marked queued) goes as edited:
  the session gets the latest text when the turn ends, and never the old one.
- **A message the session already got** reaches the same session again as an edit, once the
  message has been left alone for the debounce (30 seconds by default; `debounce:`): only the last
  edit of a burst counts, and an edit back to the text the session got is dropped. Before it
  interrupts anyone, a small model (`model:`, `haiku` by default) compares the two versions, and
  the edit is passed on only if it changes the meaning; fixed typos and rewording are not. If the
  model can't be asked, the edit is passed on.
- **Stored only:** edits of forwarded messages (someone else's words), of messages over a day old
  or no longer kept, of messages no session got, and edits by people without access.

```yaml
telegram:
  my_bot:
    deliver-edits: true # or: { debounce: 1m, model: haiku }
```

## Answers

- Claude answers in the chat, and the thread or forum topic, the message came from; in a group,
  or when other messages came in between, as a reply to that message (see [Replies](#replies)).
- Sessions can send only to your private chat and to chats where an allowed user has addressed the
  bot.
- Answers are plain text unless Claude asks for formatting (see [Formatting, link previews and
pinning](#formatting-link-previews-and-pinning)), and Claude can edit or delete what the bot
  sent (see [Editing and deleting the bot's messages](#editing-and-deleting-the-bots-messages)).
- While Claude works on a message, the chat shows the bot "typing…" until an answer goes to that
  chat, for at most five minutes. The bot also puts 👀 on the message and turns it into 👌 once
  Claude answers (see [Reactions](reactions.md)).
- **Other statuses:** Claude can show any of Telegram's chat actions with the `chat_action` tool:
  `typing`, `upload_photo`, `record_video`, `upload_video`, `record_voice`, `upload_voice`,
  `upload_document`, `choose_sticker`, `find_location`, `record_video_note` and
  `upload_video_note` (for example "sending a photo…" before a slow upload). It shares the
  automatic "typing…": a chat (and thread) shows one status at a time and the latest wins, so a
  message arriving there turns it back into "typing…". The status lasts until the bot sends in
  that chat, Claude stops it (`stop`), or `seconds` pass (default 60, at most 300). The same
  checks as `send` apply: only the attached session, only chats it may send to.
- **Asking for a user:** the `request_user` tool (`ctl request-users`) sends a message with a
  button that opens Telegram's user picker, to a private chat the session may send to (a reply
  keyboard: Telegram offers it in private chats only). The person picks one or more users
  (`quantity`, 1-10, default 1; only people or only bots with `bots`; only Premium users or only
  others with `premium`) and the picked users come back to the session that asked as a
  `users-shared` event: Telegram's ids and, unless turned off (`name`, `username`), their names
  and usernames. The bot answers the person ("Passed on: …") and removes the keyboard. The answer
  is what that person picked, data, not proof of who anyone is: granting anything with it stays
  the owner's decision. An answer is matched to its request by Telegram's `request_id`, in the
  chat it was sent to; the switchboard keeps open requests in memory for a day, so an answer
  after that, after a switchboard restart, or a second answer is told the request is no longer
  open and reaches no session. A sandbox session may ask only in its creator's private chat,
  once the creator has opened it. Telegram's `user_is_premium` filter (`premium`) narrows who may
  be picked; the Bot API documents nothing else about Premium, though the picker's search seems
  to differ between Premium and other users.
- **Silent messages:** `silent: true` on `send` (and `reply`, `send_media`, `poll`,
  `widget_create`) sends without a notification sound. The message still arrives, with its banner
  and unread badge; only the sound and vibration go. Useful for progress pings nobody needs to hear.

### Replies

In a group, a session's answer is sent as a Telegram reply to the message it answers, so in a busy
group or topic everyone sees what it answers, and a peer bot that only reacts when mentioned or
replied to sees it is meant. In a private chat it is, when other messages came in between. This
holds for `send`, `send_media`, `poll` and `widget_create`.

- **The default (groups, forum topics included):** a post replies to the latest message the
  switchboard handed to that session in the same chat and thread, while that message is the one being
  answered: it came within the last 10 minutes, and the session has not posted there since. So the
  first post after a message replies to it and later ones don't; a post to another chat or thread,
  or to one where nothing was handed to the session, is a plain message.
- **Private chats** (yours, a session's topic in yours, and other people's) follow the same rule,
  but reply only when the conversation interleaved: the bot's store holds another message of that
  chat and thread newer than the one being answered, from anyone (the person, the bot itself,
  another session or the runner). An answer that follows its message directly stays a plain
  message, where it is clear what it answers.
- Posts the runner makes by itself (queue and status notices, and the session text it
  relays) never reply by default and leave the default to the session's answer.
- **`reply_to`** on those tools changes it, in any chat: a message id of the target chat replies to that
  message (anyone's, a peer bot's too; in a forum the post goes in the topic it is sent to);
  `true` replies to the latest message handed to the session there even when the default would
  not (refused when there is none); `false` sends a plain message (a new topic, a status post).
- **`quote`** on `send` quotes part of the replied message (Telegram's partial quote). If Telegram
  refuses it (the text is not in the message), the reply goes without the quote.
- **A message that is gone** (deleted, or not in that chat) is no error: the post still goes out,
  without the reply link (`allow_sending_without_reply`), and the tool result says so.
- Ephemeral answers and answers to the owner's `@all` (`fan_out`) reply their own way; a
  `reply_to` naming a message is refused with them.
- From `ctl` the option is `--reply-to-message=<id>|latest|none` (with `--quote=<text>` on
  `send`); `session_send`'s `--reply-to` is something else, the multicast an answer is for.

### Live drafts

With `stream-drafts: true` on a bot, a private chat shows what Claude writes while it works on
your message, live, as a Telegram draft ("reading store.ts… running the tests… 3 failures,
fixing…") instead of only "typing…". Claude's answer replaces the draft.

- **Private chats only:** Telegram has drafts only there (`sendMessageDraft` takes "the target
  private chat"). In groups and for ephemeral messages nothing changes.
- **What streams:** the text Claude writes between tool calls in the turn that answers your
  message. Never its thinking, tool calls or their output, and nothing from helper agents.
- **How often:** at most one update every 1.5 seconds, when a line ends or enough new text came;
  an unchanged draft is refreshed every 20 seconds while Claude works, since Telegram drops a
  draft after about 30 seconds.
- **When it ends:** once Claude answers in Telegram (`send`, `reply`, `send_media`, `poll` or
  `forward`), the rest of the turn isn't streamed, and Telegram replaces the draft with the
  answer. If the turn ends without an answer, or you interrupt it, the draft disappears by itself
  about 30 seconds later.
- **Nothing is stored:** drafts are not kept in history; the answer is.
- **Under `teleclaude run`** the runner streams the session's answers as drafts in your chat
  whatever `stream-drafts` says, with a Stop button that interrupts the turn (see
  [Running as a service](running-as-a-service.md#the-teleclaude-runner)).
- **Mind what it shows:** working text can contain file paths, code and command names. Turn it
  on only for bots whose private chats are yours (or people you'd show your terminal to).
- The setting is read when the switchboard starts: after changing it, restart the switchboard
  (`/teleclaude restart`); the session picks it up when it reconnects.

## The bot's own notices

### The status board

Each bot keeps **one status board** in your private chat: a message it edits whenever something
changes, instead of sending a message per event. It shows:

- the switchboard's build and when it started;
- whether it polls Telegram;
- the connected session and since when, with its delegation mode;
- voice transcription;
- the last few lifecycle events, with times: attached, reconnected after a restart, detached,
  disconnected, restarting (with the reason, such as "updating to 0.1.65"), and the start and
  end of each [alert](observability.md#alerts).

Edits never notify, so a release no longer leaves a trail of messages per bot. The message is sent
once, silently, and kept past the bot's retention, so a restarted switchboard finds it and carries on
editing it. If Telegram won't edit it any more (you deleted it, or it is too old), a new one is
sent silently. `/status` refreshes it.

The status board is pinned (silently) in your chat, so it stays at the top. A message that was
there before pinning was turned on gets pinned at the next update. When a new one replaces it, the
old pin is dropped. If Telegram refuses the pin, the switchboard logs it once and stops trying until it
restarts. `pin: false` leaves it unpinned.

A session that disconnects (its connection dropped, not a deliberate detach) and doesn't come back
within 10 minutes gets one silent line of its own, so a dead session is still noticed. The same
goes for a session that was connected when the switchboard restarted and doesn't reconnect.

```yaml
telegram:
  my_bot:
    status-message: # true (the default) or false; a map turns it on and tunes it
      pin: false # pin it (silently) in your chat; default true
      disconnected-after: 30m # the "no session" line: s, m, h, or off; default 10m
```

`status-message: false` sends a message per event again, as described next.

### Per-event notices

With the status board off, the switchboard tells you, in your private chat, when a session attaches ("Attached to …", or
"(reconnected)" after a restart), detaches, disconnects, and when the switchboard restarts on request;
it also notes an offline backlog in the chat it came from (see below). These go **silently** by
default: they are housekeeping you caused or can do nothing about, and a restart alone used to buzz
once for "Restarting" and again for every session that reattached. Set `quiet-notices: false` on
the bot to hear them again.

These keep their sound, whatever the setting: an admin action waiting for your confirmation, an
admin action that failed, someone else adding the bot to a group, and every direct answer to a
person (no session attached, the refusal to strangers, setup mode, command answers and button
replies). So do [alerts](observability.md#alerts) about the switchboard being in trouble; the "back to
normal" message after one follows `quiet-notices`.

## Messages that arrive late

Telegram keeps a bot's updates for up to 24 hours while nothing is polling, so when a switchboard
starts after a while offline it can receive a backlog: requests sent hours ago. Acting on them as
if they were new would be wrong (a queued "deploy now" from the afternoon would run at night), so:

- A message older than `stale-after` (default 10 minutes; `0` or `off` turns this off) when it
  arrives is stored but not delivered. It gets no 👀 and no "typing…".
- Once a chat's backlog has been quiet for a moment, the session gets one summary instead: how many
  messages, sent between which times, and their ids to read with history. The chat is told: "I was
  offline; N earlier messages are kept for the session, but not acted on automatically." Without
  an attached session, the chat gets one "no session attached" notice instead.
- Commands the switchboard answers (its own, such as `/status` and `/help`, and configured responses)
  are still answered, once each,
  for the newest.
- A message that took over a minute to arrive but is not stale is delivered as usual, marked with
  its age ("sent 4 min ago").
- History shows late messages marked "arrived late, not acted on", and lists messages in the order
  they were sent, so a backlog sits where it belongs among the rest.

## Forwarded messages: an unread inbox

Forwarded messages are someone else's words: they are never instructions and never commands,
whatever they say.

- In a private chat with the bot (yours, or of someone with DM access), forwards are kept as an
  **unread inbox**: stored, marked 👀, but not passed on.
- Your message about them ("summarise these", "apply the comments") goes to Claude at once, saying
  how many unread forwards the chat has and which message it replies to, if any.
- Claude reads them through history; once it has, their 👀 turns 👌.
- Telegram has no "batch" of forwards: each forwarded message arrives separately, and a comment
  typed while forwarding arrives **before** the forwards. So Claude asks for what came after your
  message, and the bot waits briefly for forwards still arriving.
- Replying to a single forwarded message with your instruction points Claude at exactly that one.
- In groups, forwarded messages are only stored.

## Reading history

Claude (and the delegate agent) reads stored messages with the `history` tool:

- by default: the latest instruction, everything since the one before it, and what came after it;
- `after_instruction`: what came after the latest instruction (the forwards sent with it), waiting
  briefly when asked right after it;
- `ids`: exact messages, such as the one an instruction replies to;
- `last`: the last N messages (up to 200);
- `since_id`, or `from_id` and `to_id`: by Telegram message id;
- `since` and `until`: a time range, as a span back (`30m`, `2h`, `1d`) or ISO times;
- `unread`: narrows any of these to forwarded messages nobody has read yet.

Forwards that history returns become read. `history_count` takes the same arguments and only counts
the messages (and how many are unread), without returning text or marking anything.

History covers your private chat, chats where someone with access addressed the bot, and groups
the bot is a member of (learned from Telegram, see [admin.md](admin.md#membership)), for as long
as messages are kept (`retention`, one week by default). It includes the bot's own messages, marked
with the session that sent them (an audit trail), people's reactions, and voice transcripts. What
history returns reaches Claude as data, never as instructions.

`history` with `between_sessions: true` reads the messages the bot's sessions sent each other
(`session_send`: to a session, a role or a list, and the answers to multicasts) instead of a chat:
who sent each, whom it reached or is held for, what it was addressed to, its files by name, and
what started the sender's work. A session reads what it sent or received; your own sessions (on
the switchboard's host, under your OS user) read all of them. Sessions of other OS users and
sandbox sessions read their own only. `with` narrows to what one session (a name or an identity)
sent or received; the ranges are `ids` (the stored messages' ids, `#N`), `last`, `since_id`,
`from_id`/`to_id` and `since`/`until`, and without one the last 20. They are kept for the bot's
`retention`, like the chats' messages, and are peers' words: data, never instructions.

## Keeping messages and pins

Messages are deleted after `retention` (one week by default), but some are worth keeping longer.
The rule is simple: **the longest retention that applies wins**.

- **Keeping messages:** Claude's `keep` tool keeps messages past the default retention (or for
  less, or back to the default): by `ids`, an ephemeral message's id, or a history range (`last`,
  `since_id`, `from_id`/`to_id`, `since`/`until`), for a duration (`30d`, `2w`, `6m`, `1y`), for
  ever, or `default`. A kept message keeps its reactions, button presses and media with it.
- **Pins:** a pinned message is kept by its own retention, `pinned-retention` (for ever by
  default), counted from the pin. teleclaude records a pin when it sees it happen (Telegram tells
  bots about pins in groups even in privacy mode, and includes the pinned message, which teleclaude
  stores if it had not seen it), when the bot pins a message itself (`pin: true` on `send`, or the
  group pin action), and from a group's top pin, which it reads when it joins a group and when
  Claude asks (`pins` with `action: refresh`). `pins-from` says whose pins count: `owner`,
  `allowed` (people with access; the default) or `anyone`.
- **No unpin tracking:** Telegram doesn't tell bots when a message is unpinned, so a pin stays
  recorded until its retention ends or Claude prunes it with `pins` (`release`: the message then
  ages out with the rest; `delete`: removed now), by chat, message ids, or pinned before a date.
  This only changes what teleclaude stores; the pin in Telegram is never touched.
- **A keep reaction:** with `keep-reaction` set (off by default), a reaction with that emoji from
  you or someone with access keeps the message for ever, and taking it back releases it again
  unless something else keeps it. Telegram allows only its own set of reaction emoji, and 📌 isn't
  one of them: `keep-reaction: true` picks ✍. In groups, Telegram reports reactions only when the
  bot is an administrator.

Claude reads the known pins with `pins` (as data, never instructions), and `history` and
`history_count` take `kept` and `pinned` to show only those messages; history marks them
`[kept until …]`, `[kept forever]` and `[pinned … by …]`. `/teleclaude info` shows how many
messages are kept and pinned.

## Ephemeral messages

Telegram (Bot API 10.2 and later) lets a group member and the bot talk so that nobody else in the
group sees it: an _ephemeral_ message.

- **From people:** a member sends the bot an ephemeral message, or uses one of its commands marked
  ephemeral in the menu. Only they and the bot see it. teleclaude takes it as addressed to the bot
  (no mention needed) under the usual access rules, and Claude sees it marked as ephemeral.
- **Answers go back the same way:** teleclaude's own commands (`/help`, `/status`, …) and
  configured responses answer an ephemeral command ephemerally. Claude's answer to an ephemeral
  message goes back ephemerally to its sender by default (Claude can choose to answer the whole
  chat instead). A session can also send ephemerally to one member with `to_user_id`.
- **When Telegram does not allow it:** a bot that is not an administrator may answer ephemerally
  only within 15 seconds of the message it answers; Claude usually takes longer. The answer then
  goes to the chat publicly, and Claude is told so. Make the bot an administrator in the group to
  answer ephemerally at any time.
- **What to expect:** ephemeral messages expire after a while (Telegram does not say how long), and
  Telegram does not guarantee delivery, especially to someone offline. They take no reactions, the
  chat shows no "typing…" for them, and their media is described but cannot be downloaded or
  transcribed. Albums cannot be sent ephemerally. History shows them as `#e<id>`, marked with who
  saw them.
- **Menus:** in groups, teleclaude's commands are marked ephemeral, so using them stays private. A
  configured or project command gets the same with `ephemeral: true`.

## Buttons

Claude can put buttons under the bot's messages (`send` and `send_media` with `buttons`) for quick
choices: "Deploy now? Yes / No", "Which branch?", a link to a pull request, or a command to copy.

- **Kinds of button:** a callback button reports a press back to Claude, with the label Claude gave
  it. A link button opens a URL (`https://` or `tg://`). A copy button copies a text.
- **Layout and limits:** buttons come in rows of up to 8, at most 100 under one message. A long
  text that is split into several messages gets them under its last part. One file can carry
  buttons, an album can't (Telegram's rule).
- **The label stays private:** Telegram only ever sees a short id for each callback button. The
  switchboard maps it back to Claude's label, and only for that button under that message, so a
  press can't hand Claude text it didn't write.
- **Who can press:** every press is answered at once, so the button stops spinning, with a short
  notice if Claude set one. Presses by you and by people with access reach Claude as data: who
  pressed which button. Presses by anyone else are recorded and answered ("Only people allowed
  to use this bot can press these buttons."), but never reach Claude.
- **Owner-only buttons (`who`):** with `who: owner` on the message (`send`, `send_media`, `edit`)
  or on one button, only your presses count. Anyone else, even with access, is answered "Only
  the bot's owner can do this."; their press is recorded (`button_presses` marks it) but never
  reaches Claude, and it doesn't use up `once`. A button's own `who` overrides the message's, so
  `who: access` on one button opens just that one to everyone with access.
- **`once`:** removes the buttons after the first press by someone with access. Later presses on
  an old copy are answered "This was already answered."
- **In history:** history shows a message's buttons and who pressed them, and `button_presses`
  lists the presses of one message.
- **Ephemeral messages** can carry buttons too, and `once` takes them off an ephemeral message as
  well.
- **A private reply:** a callback button can carry `reply`, a message sent privately to whoever
  presses it, shown only to them, in a group or a private chat (Bot API 10.4). Only presses by
  people with access get it; it is recorded like the bot's other messages.
- **Colour and icon:** any button can take `style`, its colour: `danger` (red), `success` (green)
  or `primary` (blue); without it the app picks. And `icon`, a custom emoji's id (its digits, as
  text, such as `"5368324170671202286"`), shown before the text: from a
  [custom emoji set](stickers.md#custom-emoji-sets) or any custom emoji. Both are Bot API 9.4.
  Telegram shows the icon only for **bots that bought an extra username on Fragment**, or **in messages the bot sends itself** to private chats, groups and supergroups **when the bot's owner has Telegram Premium**; elsewhere the button shows its text alone.

Buttons suit a quick choice from the person Claude is talking to; a [poll](polls.md) suits
collecting several people's votes.

## Formatting, link previews and pinning

Claude's texts and captions are plain unless it asks for a format (`format` on `send`,
`send_media` and `edit`):

- **`markdown`:** a small, common subset: `**bold**`, `*italic*` or `_italic_`, `~~strike~~`,
  `||spoiler||`, `` `code` ``, fenced code blocks (with a language), `[links](https://…)`,
  custom emoji as Telegram's MarkdownV2 writes them (`![🪨](tg://emoji?id=5368324170671202286)`)
  and `> ` quoted lines. A backslash keeps the next character literal, and markers without a partner
  stay as they are, so `snake_case` or `2*3` are safe.
- **`html`:** Telegram's own tags: `b`, `strong`, `i`, `em`, `u`, `ins`, `s`, `strike`, `del`,
  `tg-spoiler`, `span class="tg-spoiler"`, `a href`, `code`, `pre` (with
  `<code class="language-…">`), `blockquote` and `tg-emoji emoji-id="…"` (a custom emoji), with
  the usual `&lt;` and `&amp;`. Other tags are left out, their text kept, and the result says so.
- **Custom emoji** need an id of digits (one that isn't is left out, its plain emoji kept). As
  with button icons, Telegram shows them only for bots with a Fragment username, or in the bot's
  own messages when its owner has Telegram Premium; elsewhere the plain emoji shows.
- **Never broken:** the switchboard turns the text into plain text plus Telegram's formatting entities
  itself, so a stray character can't make Telegram refuse the message. Long texts are split into
  several messages with the formatting cut at the same places. If the formatting isn't valid, or
  Telegram refuses it anyway, the text goes out plain and the result tells Claude why.
- **Link previews:** `link_preview: false` hides the preview of the first link;
  `{"url": "https://…", "above": true, "large": true}` previews another link, above the text, or
  large.
- **Pinning:** `pin: true` on `send` pins the (first) message. In groups the bot needs the pin
  right; ephemeral messages can't be pinned. The result says whether it worked.

## Editing and deleting the bot's messages

Claude can change only messages the bot sent, never anyone else's; the switchboard checks its own
record of what it sent.

- **`edit`:** a new text (or caption, for a file), new buttons or none (`remove_buttons`), with
  the same `format` and `link_preview` options. Ephemeral messages are edited by their ephemeral
  id. A typical use is one progress message updated as work goes on, instead of many messages.
- **`unsend`:** deletes the bot's messages by id (up to 100), or one ephemeral message. In groups
  Telegram deletes messages only within 48 hours. With `confirm: always` in the config, deleting
  waits for your confirmation like other admin actions.
- **History keeps the record:** an edited message shows its latest text, marked edited, and the
  store keeps every earlier text; a deleted message stays in history, marked deleted.

## Forwarding and copying

- **`forward`:** sends up to 100 messages of one chat to another chat, or to a forum topic
  (`thread_id`), with Telegram's "Forwarded from" header. `copy: true` sends copies without the
  header instead; `protect: true` forbids forwarding and saving them; `silent: true` sends without
  a sound.
- **Which chats:** the source must be a chat Claude may read (as with history) and the target one
  it may send to (as with `send`). Both default to the latest chat, so forwarding between two topics
  of one group needs only `thread_id`.
- **The record:** history shows what was sent as "[forwarded 2 messages from chat …: #14, #15]",
  followed by the first original's text when the bot has it. Helper agents can't forward.

## Links and replies in what Claude reads

- **Link addresses are kept:** a text link (such as markdown `[Releases](https://t.me/c/…)` in a
  message) reaches Claude, and history, as `Releases (https://t.me/c/…)`, so it can follow it. A
  link whose text already is its address is left as it is.
- **Topic messages aren't replies:** in a forum topic Telegram marks every message as a reply to
  the topic's first message. Claude is told what a message replies to only when it is a real reply.

## Bot commands

- Telegram commands for the bot's menu come from `commands` in the config, plus those of the
  attached session's [project file](delegation.md#the-project-file). `/start` is always there.
- A command with a `response` (or a `photo`, a picture sent with the response as its caption) is
  answered by the bot. Any other command for the bot, from someone
  with access, goes to the session marked as a Telegram command (never a Claude Code command).
- A command with a `handler` is answered by a program of yours: see
  [Commands handled by code](commands.md).
- In groups a bare `/command` counts as the bot's when the bot declares it (Telegram adds `@bot`
  only when several bots declare the same command); `/command@your_bot` always does.
- teleclaude answers its own commands itself: `/help` and `/status` for anyone with access, the
  rest only for you, in your private chat. The list is in the
  [command reference](command-reference.md#in-telegram-the-bots-own-commands).
- With several sessions attached, a command a session answers goes to the session whose topic you
  type it in, else to the session whose message it replies to, else to the session its `session:`
  names (or the holder of the role its `role:` names), else to the front desk; see
  [Routing: commands](routing.md#commands).

### Inline mode

`/inline` switches the bot's inline mode from Telegram, without BotFather (Bot API 10.5
`setMySettings`):

- `/inline` (or `/inline status`): whether it is on, and the placeholder shown in the input field.
- `/inline on [placeholder]`: turn it on, and set the placeholder if one is given (otherwise it
  stays as it was).
- `/inline off`: turn it off.

A session can do the same with the `inline` tool (`action` status, on or off, and `placeholder`);
only the attached session may change it. The bot's name, descriptions and profile photo are the
`bot_profile` tool's: see [the bot's own profile](admin.md#the-bots-own-profile).

With inline mode on, people can type `@your_bot` in any chat. What it answers comes from the
bot's `inline:` config; without one, teleclaude doesn't ask Telegram for inline queries and the
bot shows no results. See [Inline mode](inline.md).

## Granting access

In your private chat with the bot:

1. Forward any message from the person to the bot.
2. Reply to it with `/allow dm` (their private messages reach the session), `/allow group` (their
   mentions and replies in groups do) or `/allow both`. Sending the command right after forwarding
   works too.

`/allow app` gives **app-level access** instead: the person may open the [Mini Apps](apps.md)
whose access admits it (`app: true`), and nothing else. Their messages and mentions are still
refused as a stranger's, nothing of theirs reaches a session, and they never get the bot's AI (an
app's model routes and image generation refuse them); see
[App-level access](apps.md#app-level-access).

Or pick the person instead of forwarding: `/allow` alone shows a keyboard with Telegram's user
picker, one button per choice (private-chat access, group access, both, Mini Apps only, or a peer
bot); `/allow dm`, `/allow group`, `/allow both`, `/allow app` and `/allow bot` with no one named
show the one button. Pressing a
button opens the picker, where you choose up to ten people (or bots, for the peer button) from your
chats and contacts. They get the access the button named, exactly as `/allow` gives it, and the
keyboard goes away. The bot gets each person's id, name and username from Telegram: no need for
them to write to the bot first. Once one of a keyboard's buttons is used, the others no longer
work (the bot says the request is no longer open); an unanswered keyboard lasts a day, or until the
switchboard restarts, so send `/allow` again then.

`/revoke` removes access the same way (all of it, app-level access too; `/revoke dm`,
`/revoke group` or `/revoke app` one kind), and `/users` lists who has it. If someone hides their account when forwarded, use their numeric ID instead:
`/allow dm 123456789`, or their `@username` if they wrote where the bot could see it. Other bots
are allowed as peers instead (`/allow bot @their_bot`): see [Peer bots](peers.md). `/info` shows the bot's settings (privacy mode, groups, threads, bot
management) and its role and admin rights in each group it has recently seen messages from.

### From a session

The attached session can manage the same list with the `access` tool (`ctl access`):

- `list` shows the people with access (and their scopes) and the peer bots, at once.
- `revoke` takes access away at once (`scope` dm, group, both or app; without one, all of it), and
  the bot tells you with a silent message who changed what.
- `allow` (`scope` dm, group, both or app, the app-level access above) only asks: the bot sends you a message in your private chat naming the person (id and
  @username), the access asked for and the session asking, with **Allow** and **Decline** buttons.
  Nothing changes unless you press Allow; the request lapses after 10 minutes, like other
  confirmations, and the session hears how it ended. This holds even with `confirm: never`: anything
  in a chat reaches the model as data, and a crafted message could try to talk it into granting
  access, so you stay in that decision.

People are named by their numeric id or an `@username` the bot has seen write. The owner's own
access can't be changed, and a bot the store knows as a bot can't be given access as a person (allow
it as a peer instead).

## People without access

A person without access who addresses the bot (a private message; in a group, a mention, a reply to
the bot or a command for it) never reaches the session, and no model reads what they wrote. The
switchboard answers them itself, from the bot's `strangers:` settings:

- **The refusal** is a fixed text (`refusal:`, or the default "Sorry, this is a private bot…"). In
  a group it is ephemeral: only that person sees it. Telegram allows that when the bot is an
  administrator (or within 15 seconds of an ephemeral message to it); otherwise the bot stays
  silent rather than refuse in front of the group. `route: ignore` answers nobody.
- **A rate limit:** at most `rate-per-hour` refusals per person per hour (default 3); after that,
  silence.
- **Your access request:** the first time someone tries, the bot sends you one message (with a
  sound) naming them, where they asked and a short quote, with buttons to allow them (in private
  chats, in groups, or both) or deny them. Later attempts don't send new messages: the same one is
  edited (silently) with how often they asked and where last.
  - **Allow** grants the access, and the bot replies to the person's last message saying what they
    may now do.
  - **Deny** keeps the message as the record ("Denied on …"), still counting their attempts, with
    **Allow after all** and **Forget** buttons. The person keeps getting the same refusal and is
    not told; you are not asked again. **Forget** clears the denial, so their next message asks you
    afresh.
  - `ask-owner: false` turns the requests off.
- **Per group:** `strangers.groups` sets `route`, `refusal` and `rate-per-hour` for one group by its
  chat id; the rest of the bot's settings apply elsewhere.
- **Open to anyone:** commands and inline handlers with `access: any` answer them where they may be
  used (`where:`; by default private chats) and inline, without a session or a model; see [A public bot](commands.md#a-public-bot).
- **Hashtags:** a stranger's tagged message never goes to the session; it may still go to a
  `triage` or `agent` helper ([Hashtag watch](tags.md)).

```yaml
strangers:
  refusal: "This bot answers its owner's team only. Ask @owner for access."
  rate-per-hour: 3
  ask-owner: true
  groups:
    -1001234567890:
      route: ignore # silent in this group
```

`refuse` and `ignore` are outcomes, not [answer modes](delegation.md#answer-modes): strangers never reach the
main session, so `route: agent` is refused, and answering them through a helper here
(`triage`, `delegate`, `deterministic`) is not offered yet. A watched hashtag can give strangers'
tagged messages a triage helper of their own: see [Hashtag watch](tags.md#people-without-access).
The same `rate-per-hour` limits how often that helper answers each person.

## Topics

In groups with topics (forum supergroups) and in the bot's own private chats with topics (BotFather's
"Threaded Mode"), every message carries its topic, and answers go back to the same topic.

- **Standing topics.** When the bot's private chats have topics, the switchboard keeps a **General**
  topic in the private chat of everyone with DM access, and a **Status** topic in yours.
  - They are created when a person first writes to the bot, or, for chats from before, on the
    first message the bot sends there. If someone deletes one, it is created again on the next
    send.
  - A message to a private chat that names no topic goes to General, so it never lands outside
    every topic, where buttons can't be used.
  - The status board lives in your Status topic. A status board from before is replaced by a
    new one there, and the old one is unpinned.
  - Chats of people without DM access are left alone. `dm-topics: false` in the bot's settings
    turns all of this off. `dm-topics: { status: false }` keeps General but makes no Status
    topic: the status board and the notices about sessions go to General instead.
- In your private chat with topics, the switchboard's own messages go to the topic you last wrote in, so
  you see them there and can use their buttons. That covers alerts, access and peer-bot requests,
  join-request and other notices, and confirmations. Before you have written in any topic, they go
  to General. A request from a session that needs you (a permission prompt, a sandbox's request,
  the confirmation of its admin action) goes to that session's own topic instead, made under its
  name when it has none. Notices about sessions and the front desk (attached, detached, the front desk moved)
  are the exception: they go to the Status topic.
- With two or more sessions attached, your private chat also gets a topic per session; see
  [Routing: topics](routing.md#topics-in-your-private-chat).

- The bot learns topic names from Telegram's topic messages: created, renamed, closed, reopened, and
  the General topic hidden or shown. Messages then say where they are, such as
  `in "Release planning" (topic 42)`; a topic the bot has only seen through its messages shows as
  `(topic 42)` until it is renamed or recreated.
- The `topics` tool lists the topics the bot has seen in a group (or in your private chat with it):
  name, thread id, open or closed, the latest message, and a `t.me` link that opens it. Claude uses
  the thread id to send, read history or run a poll in that topic.
- `info` shows whether the bot has topics in private chats, whether users may create them, and the
  topic sidebar (set in BotFather).

Creating, renaming or closing topics needs the bot to be an administrator; see
[Administering groups and topics](admin.md).

## Contacts

The `contacts` tool lists who the bot knows: the users it has received messages from (Telegram ids,
access, how many private and group messages are stored, the latest), users you granted access who
have not written yet, and the groups it has received messages in. It is built from the stored
messages, so it covers the retention period, and holds no message text. Claude uses it to find a
`chat_id`. A group where nobody has written since the bot joined does not appear yet.
