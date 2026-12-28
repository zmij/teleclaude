# Sending as the owner through the envoy when the reply window is closed: design

Status: draft, not built. The owner's decisions (2026-12-22: the fallback itself, then its
default, the request window, the draft's lifetime and other OS users' sessions) are under
[Decided](#decided); what this draft chooses on its own is marked as such, and every policy choice
the owner hasn't made is under [Open questions](#open-questions), each with a recommendation but
the new one on trust. Builds on
[Secretary mode](secretary.md) and the [user login](user-login.md) (the envoy), and follows the
pattern of the spam filter's block and report
([spam filter, part 3](spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode)): a
switchboard-to-envoy action, guarded by the owner's press, used once, audited.

## Why

In secretary mode a session holding the secretary role answers for the owner through the
Telegram Business connection (`secretary` request, `reply`; `Secretary.reply` in
`src/switchboard/secretary.ts`). Telegram lets a business bot act only in chats where the other
person wrote in the last 24 hours. Past that, `sendMessage` with `business_connection_id` fails
with `BUSINESS_PEER_USAGE_MISSING` (`isBusinessPeerUsageMissing` in `src/switchboard/telegram.ts`),
and the role gets a `SecretaryError` explaining the window (`#replyWindowClosed`) and that the
owner can still answer themselves. The draft is lost: the owner has to retype it.

The envoy ([docs/envoy.md](../envoy.md)) holds the owner's own Telegram login (MTProto, mtcute).
A user account has no 24-hour window: it can write to the person as the owner always could. Today
the envoy only reads (the backfill), and, with the spam filter's step 8, blocks and reports on the
owner's press.

## Decided

The owner's decision (2026-12-22): build an envoy fallback for the secretary's replies the
business bot can't send.

1. **By default, the owner's press.** When the business bot is refused for the window, the owner
   gets the drafted text with a **📨 Send as me** button: only the owner's press counts, a press
   is used once, nothing goes until it is pressed, and the outcome is edited onto the notice.
2. **Automatically when the owner asked for the message.** If the owner asked for this message
   (told the session to send it, or approved it), the fallback sends through the envoy without
   another press.

The owner then answered four of the draft's open questions (2026-12-22; their numbers in the
draft are kept under [Open questions](#open-questions)):

3. **Off by default** (open question 1): `secretary.envoy-send` unset is `off`, until the owner
   sets it.
4. **The request window** (open question 3): the owner's message that asked for the reply may be
   at most 30 minutes old for the automatic path; configurable (`secretary.envoy-send-window`,
   default `30m`).
5. **The draft's lifetime** (open question 5): a draft stays pressable for 24 hours; after that
   it is `expired`, and its notice is edited to remove the buttons and say it lapsed.
6. **Other OS users' and sandboxed sessions** (open question 7): for now, no difference from the
   owner's own sessions: a holder of the role in another OS user's session or a sandbox gets the
   press path and the automatic path alike. Whether that should depend on how far the owner trusts
   the session is a new open question ([trust](#open-questions), 11).

This narrows the user login's [decision 2](user-login.md#decided) ("the live private chats stay
with secretary mode ... the login doesn't take them") for one case: a reply the business bot was
refused for the window. Reading the live private chats stays with chat automation.

## What the switchboard can verify today

The question behind decision 2 is how "the owner asked for it" is known, and known to the
switchboard, not taken from the model's word.

- **Secretary replies are not approved today.** A reply goes out when the chat's `reply` switch
  is on, the connection is enabled and has `can_reply`; no press, no message of the owner's is
  involved ([secretary design](secretary.md#decisions)). There is no approval to build on: it has
  to be added.
- **The owner's words reach the role as messages.** With `secretary:` configured and a holder
  attached, the owner's private chat with the bot goes to the secretary role
  ([secretary design](secretary.md#decisions)). Each such message is in the store's `messages`
  table: `chat_id` (the owner's private chat), `message_id`, `sender_id`, `forward_from`,
  `received_at`, `action`, `edited_at`. The switchboard can check that a message id names a
  message the owner wrote themselves, in their chat with the bot, recently. It can't check what
  the message says about this reply: that takes reading it, which is the model's part.
- **The owner's presses are recorded by the core.** A button the switchboard makes with
  `who: owner` records each press in `button_presses` (its callback query's id, the presser,
  the time), before anything acts on it; the block and report takes the same record
  (`PressRecord` in `src/switchboard/envoy-peer-actions.ts`) and checks the presser, the press's
  age (`PRESS_MAX_AGE_MS`, 5 minutes) and that it is used once. A press on a button the
  switchboard made, on a message showing the exact text, proves the owner approved that text for
  that chat.
- **The owner's words in a terminal** (the harness's own prompt) never reach the switchboard: it
  can't tell them from the model's. They don't count; such a reply takes the press.

Two markers follow, one for each half of the decision:

- **A press** on the switchboard's own draft notice: approval of the exact text for the exact
  chat. Strong.
- **The owner's request message**, cited by the role (`on-request: <message id>`): proof that the
  owner wrote to the secretary recently, not that they asked for this text to this person. Weaker;
  the checks and the notice after sending, below, bound what it can do.

"Approved it" maps onto the press: a draft the owner approves is a draft shown on a notice the
switchboard made, with the button pressed. A button the session makes itself (`send` with
`buttons`) is not an approval: the session writes its label and its message, and the switchboard
can't tell what was approved.

## The flow

```
role: secretary reply(chat, text[, reply-to][, on-request])
  switchboard: the reply checks of today (connection, can_reply, the chat's reply switch)
  business bot: sendMessage(business_connection_id, ...)
    sent                                  -> recorded as today, the role gets the message id
    refused, BUSINESS_PEER_USAGE_MISSING, fallback off -> SecretaryError, as today
    refused, BUSINESS_PEER_USAGE_MISSING, fallback on:
      on-request valid (checks below)     -> envoy-send now; the owner gets a "sent as you" notice
      otherwise                           -> a draft, the owner gets the notice with
                                             📨 Send as me / ✖ Discard; the role is told "held"
owner presses 📨 Send as me (checks below) -> envoy-send; the outcome is edited onto the notice,
                                             and the role is told
```

- **The business bot first, always.** The envoy is tried only after Telegram refused the business
  bot for the window. The record's `replyWindowOpen` is an estimate, not a reason to skip the
  business bot: Telegram's answer decides. Other refusals (the connection paused, no `can_reply`,
  the chat's `reply` off) stay errors: the fallback is for the window, not for the owner's
  settings.
- **The fallback needs the chat's `reply` on,** as the business reply does: the press doesn't
  widen what the role may answer, it only carries the answer past Telegram's window.

### The draft and its notice

- **Kept in the store** (a table of its own, `secretary_drafts`, a schema step): its id, the chat,
  the text, the message it replies to, who drafted it (the session's identity and role), when,
  the notice's message id, its state (`offered`, `sending`, `sent`, `failed`, `discarded`,
  `expired`, `superseded`), the outcome (the sent message's id, or the refusal's code), and a
  random 64-bit id for MTProto's `random_id` (below). Kept, not in memory: the press may come
  hours later, after a restart, and the `random_id` must outlive one. Its text is removed with
  the secretary record's retention (`secretary.retention`, else the bot's).
- **The notice** goes to the owner's private chat with the bot, where the connection notices go
  (`tellOwner`): who it is for (the chat's name and @username), why it wasn't sent (Telegram's
  window, and when they last wrote by the record), the text verbatim (HTML-escaped, in a
  blockquote), and two buttons, `📨 Send as me` and `✖ Discard`, both `who: owner`. What the
  owner sees is exactly what goes: the press sends the stored text, never a newer one. A notice
  whose header and text don't fit Telegram's 4096 characters goes as two messages: the header,
  then the text with the buttons.
- **One draft per chat offered at a time.** A new draft for a chat with one still offered
  supersedes it: the old notice is edited to say so and its buttons go. A role that drafts in a
  loop so can't fill the owner's chat with notices.
- **The press** is checked as the block and report's is: the presser is the owner, the press is
  younger than 5 minutes when handled (`PRESS_MAX_AGE_MS`, the window the owner accepted there:
  it bounds a slow handler, not the owner), the press wasn't used already, and the draft is
  `offered` (moved to `sending` in one statement, so two presses can't both send). Then the
  [switchboard's checks](#the-switchboards-checks), then `envoy-send`.
- **The outcome is edited onto the notice,** and its buttons removed: "📨 Sent as you at 14:05",
  "Not sent: <why>" (with a fresh `📨 Try again` where pressing again can help: a flood wait over,
  a link that closed), "Discarded", "Lapsed: not sent" (expired).
- **Expiry** ([decision 5](#decided)): a draft not pressed within 24 hours is `expired`; its
  notice is edited to say it lapsed, and its buttons go.

### The automatic path: `on-request`

The `secretary` request's `reply` takes an optional `on-request`: the message id of the owner's
message that asked for this reply. It is used only when the business bot was refused for the
window and the fallback is on; it changes nothing about a reply the business bot sends. The
switchboard takes it when all of these hold:

1. The message is in the store, in the owner's private chat with the bot (its chat is the
   owner's id, a private chat; a topic of it counts), sent by the owner (`sender_id` is
   `owner-id`), not forwarded (`forward_from` empty), not the bot's own (`action` is not `sent`).
2. It reached this session: it was delivered to the secretary role, and this session holds the
   role. The switchboard notes, as it delivers the owner's message, which identity it went to;
   a note kept in memory for the request window (a restart loses it, and the reply then takes the
   press), or a column of `messages` ([open question 6](#open-questions)).
3. It is recent: received no longer ago than the request window
   (30 minutes by default, `secretary.envoy-send-window`; [decision 4](#decided)), and not edited after the reply was asked (an edit could
   change what was asked; the press is then needed).
4. It hasn't already carried a send into this chat: one envoy send per request message and chat.
   The owner's "tell A and B" carries two sends, one each; a role sending a second message into
   the same chat on the same request takes the press.

A marker that fails any check doesn't fail the reply: the reply becomes a draft with the press,
as without a marker, and the role is told which check failed. After an automatic send the owner
gets a **"📨 Sent as you"** notice: the chat, the text, and the request message it was sent on (as
a reply to it), so the owner sees at once what went out in their name. Not silent.

### The switchboard's checks

Before any `envoy-send`, by press or by request, all of:

- **The chat:** a private chat with a person or a bot, by its user id (positive); never the
  owner's own id, never the bot's; secretary mode configured, the owner's connection known, and
  the chat's `reply` switch on (its own entry, else the default in force), as for the business
  reply. Any other chat is refused, whatever the request says: the envoy-send is built only from
  a stored draft or a checked reply, never from a session's free-form request.
- **The owner's login:** the bot's `envoy: { account }` names an account; its link is up; it is
  logged in as the bot's `owner-id` (`link.userId`); not flood-waiting, frozen, revoked or
  deactivated (`loginWhy` words the reason, as the block and report's does).
- **The text:** non-empty, at most 4096 characters, plain (no parse mode, no entities), as the
  business reply is today. A `reply-to` must name a message of that chat in the secretary record.
- **The fallback is on** for this bot ([config](#config)).

## The envoy request

Following the block and report's pair (`envoy-peer-action` and `account-peer-action` in
`src/shared/envoy.ts`): pushed on the account's link, answered on it, nothing queued.

- **`envoy-send`** (switchboard to envoy): `account`, `request` (an id), `chatId`, `text`,
  `replyTo` (optional), `randomId` (the draft's, as a decimal string), `username` (the record's,
  for the envoy's one lookup when its peer cache doesn't know the user), and `by`: the owner's
  press (`{ press, userId }`) or the owner's request message (`{ requestMessage, userId }`), with
  the drafting session's identity and role.
- **`account-send`** (envoy to switchboard): `request`, and an outcome: `sent` (the message's id
  and date), `refused` (Telegram's code, or the envoy's own reason), `flood-wait` (until when),
  `failed` (a code or a short reason). Never the text.

**The envoy** refuses, as for the block and report: an account it doesn't hold, a bot the
account's file doesn't name, an account not logged in, the account's own chat, a chat id that
isn't a user's. Then one `messages.sendMessage` to the user's peer, with `random_id` and, for a
reply, `reply_to` (`inputReplyToMessage`); no `allow_paid_stars`, no media, no silent flag. It
never sends anything a request didn't carry, and never more than one message per request.

- **`random_id`** is MTProto's "unique client message ID required to prevent message resending".
  Taken from the draft, a send repeated for the same draft (a link that closed before the answer,
  then 📨 Try again) is the same send to Telegram, which refuses a duplicate rather than
  delivering it twice (`RANDOM_ID_DUPLICATE`): the envoy answers that as `sent` once it finds the
  message, else `failed`. To be verified live ([build steps](#build-steps), step 1).
- **Flood waits:** the envoy doesn't sleep through a send's `FLOOD_WAIT_X`: a message sent much
  later than the owner meant may no longer be right. It answers `flood-wait` with the time, the
  notice says it, and a fresh `📨 Try again` press after it is the owner's choice. The wait is
  the method's, not the account's state: the backfill isn't stopped by it.
- **Refusals** told as codes, each worded for the notice: the user blocked the owner
  (`USER_IS_BLOCKED`), the owner blocked the user (`YOU_BLOCKED_USER`), the account deleted
  (`INPUT_USER_DEACTIVATED`), the peer unknown (`PEER_ID_INVALID`), Premium needed to write to
  them (`PRIVACY_PREMIUM_REQUIRED`), the user charges Stars (`ALLOW_PAYMENT_REQUIRED_%d`: never
  paid, see [paid messages](user-login.md#paid-messages-deferred)), the account frozen. Codes
  that change the account's state (revoked, deactivated) go through the envoy's `#failed` as for
  the other uses. The list is checked live in step 1.
- **Audit:** one `audit.jsonl` entry per send (`messages.sendMessage`): the chat id, the sent
  message's id, `by` (the bot, the press or the request message, the session's identity and
  role), the outcome. Ids only, never the text. A refusal before any call is audited too
  (`send`, `refused`), as the block and report's.
- **Traces:** a server span per request, the child of the switchboard's producer span, and the
  MTProto call's span its child, as the block and report's.

## Recording the sent message

The sent message goes into the secretary record (`business_messages`) with the id the envoy
returned, in the owner's connection's rows, **`outgoing: true`, `byBot: true`**, and a new
column saying how it went (`via`: `bot` for the business reply, `envoy` for this), plus the draft
it came from. A schema step adds the column.

Why `byBot`, though the recipient sees the owner and Telegram marks nothing:

- **The loop guards.** What the bot sent on the owner's behalf is recorded and never routed, nor
  its edits ([secretary design, loop guards](secretary.md#loop-guards)): recognised by
  `sender_business_bot`, which an envoy send won't carry, and by the ids the bot recorded when it
  sent them. If chat automation passes the owner's own outgoing messages to the bot (Telegram
  doesn't document it; teleclaude handles both), the envoy's message comes back as the owner's;
  recorded first by its id, it stays the bot's and isn't routed back to the role as the owner's
  own words.
- **The owner's voice.** The record of what the owner wrote is the material of the secretary's
  later voice analysis ([secretary design, stages](secretary.md#stages)) and of knowledge's
  classification (`sdk.observe` skips what the bot sent as the owner). A model's draft must not
  pass for the owner's own writing there, pressed or not.

A message chat automation then delivers with the same id keeps `byBot` (the record's
`record` must not lose it on a later update: a check in the build). That the envoy's message id
is the chat automation's id for the same message is an assumption the user login design's step 1
listed and the live test checks.

An excluded chat (`secretary.exclude`) is not recorded, the envoy's message either, as for the
business reply. The draft table keeps the draft (it is the owner's record of what was offered)
until retention.

**Recorded for the owner, too:** each envoy send is an action in `admin_actions` (kind
`envoy-send`), requested by "the owner's press on a secretary draft" or "the secretary role, on
the owner's message N", finished with the outcome; as the block and report records its requests.

## What the role sees

- **Sent by the business bot:** as today, the message id.
- **Held for the owner's press:** a result, not an error: `{ status: "held", draft: <id> }` and
  a line saying the business bot was refused for the window, the owner was shown the text with
  Send as me, nothing was sent, and the outcome will follow; with `on-request` given, which check
  failed. The skill tells the role not to send it again, nor to work around it.
- **Sent through the envoy on request:** `{ status: "sent", via: "envoy", messageId }`.
- **The outcome of a held draft** comes as an event to the role (`secretary-draft`): the draft,
  the chat, and `sent` (with the message id), `failed` (with the words the notice shows),
  `discarded`, `expired` or `superseded`. Data, not instructions, as every event.
- **Refused before the fallback** (the fallback off, no envoy account, the login logged out): the
  `SecretaryError` of today, with one more sentence when the fallback is on but can't run now
  ("the owner's login through the envoy is ...").

## Config

`secretary.envoy-send`, on the bot's `secretary:` section (a name for the owner to settle):

- `off`: today's behaviour, the window's refusal an error.
- `ask`: every refused reply becomes a draft with the press; `on-request` is ignored.
- `on-request`: the owner's decision: the press, and the automatic path for replies the owner
  asked for.

A runtime setting like the chats' switches (`/secretary envoy-send ...`, kept in `bot_settings`,
saved by `/settings save`); the role can't change it (unlike the chats' `reply`), since it
widens what the role can do as the owner. Unset, it is `off` ([decision 3](#decided)).
`secretary.envoy-send-window` (default `30m`, [decision 4](#decided)) is how old the owner's
request message may be for the automatic path. Whether the envoy's side opts in too is an
[open question](#open-questions) (2). It needs the bot's `envoy: { account }`;
without one, `/secretary` and `doctor` say so.

## Failure modes

| What happens                                  | What the owner sees                                              | What the role is told    |
| --------------------------------------------- | ---------------------------------------------------------------- | ------------------------ |
| The envoy isn't linked at the press           | "Not sent: the envoy isn't linked" and 📨 Try again              | `failed`                 |
| The login is logged out, revoked, frozen      | "Not sent: <loginWhy>", /envoy to log in                         | `failed`                 |
| The link closes before the answer             | "Not known whether it was sent", 📨 Try again (same `random_id`) | `failed`                 |
| Telegram asks to wait                         | "Telegram asks your account to wait until 14:20", 📨 Try again   | `failed`                 |
| The user blocked the owner, or is deleted     | "Not sent: <why>", no retry                                      | `failed`                 |
| The person charges Stars                      | "Not sent: they charge N Stars a message; send it yourself"      | `failed`                 |
| The press is the second, or too old           | the press is answered "already answered" or "press again"        | nothing                  |
| Someone else presses                          | Telegram's answer to them: only the owner can                    | nothing                  |
| The chat's `reply` was turned off since       | "Not sent: replies are off in this chat"                         | `failed`                 |
| The draft expired (24 hours)                  | "Lapsed: not sent", no buttons                                   | `expired`                |
| The switchboard restarts with a draft offered | the notice stays pressable (the draft is stored)                 | the outcome when pressed |

Nothing goes out twice: one press, one request, one `random_id` per draft.

## Security

The change lets a model-driven session's text go out as the owner, from the owner's own account,
with nothing marking it as a program's; the business reply did that too, but only inside
Telegram's window and recognisably to the owner as the bot's. The argument:

- **The press path** adds no power to the session: the owner reads the exact text and the exact
  chat on the bot's own notice and presses; the press is checked by the core's record (presser,
  age, once), the text sent is the stored one, and the chat must have `reply` on. A session can't
  make the switchboard's button, nor press it.
- **The automatic path** is the weaker one, and the owner chose it. Its marker proves only that
  the owner wrote to the secretary, recently, in their own chat with the bot. A prompt injection
  from a routed chat ("tell X that ...") arriving while such a message is recent could make the
  model cite it. Bounded by: the chat's `reply` switch (the role can't write as the owner where
  the owner didn't allow answers), the request window, one send per request message and chat,
  the business bot first (the envoy only for chats past the window), and the "sent as you"
  notice at once, so the owner can correct it. What can't be bounded is a message once delivered
  ([user login, what can't be undone](user-login.md#3-full-impersonation-opt-in-deferred)).
- **Never other chats.** The envoy request is built by the switchboard from checked parts; no
  tool, command or ctl verb names an envoy send. The envoy refuses a chat that isn't a user's,
  and the account's own.
- **Untrusted input stays data.** Other people's messages reach the role as data, never
  instructions; the owner's request message is the owner's words in their own chat, which is
  what makes it a marker at all.
- **Telegram's terms** are the owner's ([user login, decided](user-login.md#decided)); a message
  sent by a user account on a program's behalf is still the owner's message, and a recipient's
  spam report limits the owner's account. The volume is the secretary's replies past the window:
  a handful, each pressed or asked for.
- **Other OS users' and sandboxed sessions** may hold the secretary role
  ([secretary design](secretary.md#decisions): the role decides); the automatic path is theirs
  too, for now, with no difference from the owner's own sessions ([decision 6](#decided)).
  Whether it should depend on how far the owner trusts the session is an
  [open question](#open-questions) (11).

## Media

The business reply has files too: the `secretary` request's `reply-media` (the tool's
`reply_media`; [replies with files](../secretary.md#replies-with-files)) sends the session's files,
or copies of messages of the owner's private chat with the bot, through chat automation
(`sendPhoto`, `sendMediaGroup` and so on with `business_connection_id`), by the text reply's
rules. Out of the window Telegram refuses it with the same `BUSINESS_PEER_USAGE_MISSING`, and today
the role gets the same `SecretaryError`. The fallback for it follows the text's flow, with the
same config, checks, press and automatic path; what differs is where the files live until the
press, how they reach the envoy, and how the owner sees them. Not built, with the rest of this
design.

### The flow for files

```
role: secretary reply-media(chat, files | copy[, caption, format][, on-request])
  switchboard: the reply checks (as the text's) and the files' (1-10, kinds, album, 50 MB)
  business bot: sendPhoto / sendMediaGroup / ... (business_connection_id)
    sent                                  -> recorded, the role gets the message ids
    refused for the window, fallback off  -> SecretaryError, as today
    refused for the window, fallback on   -> a media draft: the files kept, the owner shown them;
                                             on-request valid -> envoy-send now, else the press
```

- **The business bot first,** as for a text: the envoy only after Telegram refused it for the
  window. A refusal for anything else (a file too large, a wrong kind) stays an error.
- **One draft for the whole reply:** an album is one draft, one press, one notice; it goes as one
  album or not at all.

### Keeping the files for the press

The press may come hours later, after the session deleted its files (the tool tells it to, once
it returns) and after a restart, so a draft keeps its own copies:

- **The session's files** are copied, when the draft is made, into a private folder of the
  switchboard's (`0700`, under its state directory, one folder per draft). Files of another OS
  user's session or of another host arrive as uploads, already the switchboard's own copies; they
  are moved there. The copy is the draft's: what the owner is shown and what goes are the same
  bytes, and each file's SHA-256 is stored with the draft and checked again before the send (a
  file that changed or went is "Not sent: the file is gone", without a retry).
- **A copy from the owner's chat with the bot** is kept by its Bot API file id only: the file is
  Telegram's, nothing to store. The envoy can't use a Bot API file id, so at the send the
  switchboard downloads it (`getFile`, Telegram's 20 MB limit for bots) into the draft's folder
  and hands it on as a session's file. A forward from the owner's own side of that chat
  (MTProto `messages.forwardMessages` with `drop_author`, no download, no limit) would be better,
  but needs the owner's message id of it, which is not the bot's in a private chat: an
  assumption for the live check (step 1). Until then, the download.
- **Removed when the draft ends** (sent, discarded, expired, superseded) and with the secretary
  record's retention, whichever comes first; the folder goes with them. The draft table's row
  keeps the files' names, kinds, sizes and hashes, never their bytes.
- **Limits:** the business path's 50 MB a file stays the limit (a reply the business bot couldn't
  take wasn't refused for its size); 10 files.

### The notice with files

The owner sees exactly what goes: the bot posts the draft's files into the owner's private chat
with the bot first (one file, or the album, with the caption as it would go), then the notice as
a reply to them: who it is for, why it wasn't sent, and `📨 Send as me` and `✖ Discard`. The
outcome is edited onto the notice; the posted files stay as the owner's record of what was
offered (the owner may delete them). Superseding, expiry and the press's checks are the text
draft's.

### The envoy request for files

`envoy-send` carries `files` instead of `text`: each with its kind, and its caption on the first,
with the caption's entities (the format's, as the business path sent them; MTProto's
`MessageEntity` types map one to one); and a `randomId` per file, stored with the draft, so a
repeated send of an album is refused as a duplicate rather than delivered twice.

- **How the bytes reach the envoy:** the envoy runs as an OS user's process and links to its
  bots' switchboards as a client. When it runs as the switchboard's user it opens the draft's
  file by its path, which it may read (checked as `peer-paths.ts` checks a path); otherwise the
  switchboard streams the contents over the link in chunks, as a session's `upload` does, and the
  envoy keeps them in a private temporary folder until the send ends. Never a path the envoy
  can't read.
- **The upload:** MTProto `upload.saveFilePart` (`upload.saveBigFilePart` past 10 MB), through
  mtcute's upload; then one `messages.sendMedia` for a single file, or one
  `messages.sendMultiMedia` for an album (each item uploaded first, through
  `messages.uploadMedia`, as MTProto albums need). The kinds map to `inputMediaUploadedPhoto`
  (photo) and `inputMediaUploadedDocument` with the attributes of its kind: video
  (`documentAttributeVideo`), audio (`documentAttributeAudio`), voice (`documentAttributeAudio`
  with `voice`), GIF (`documentAttributeAnimated`), sticker (`documentAttributeSticker`),
  document (the file name only). A user account's own limit (2 GB) is never reached under the
  business path's 50 MB.
- **Flood waits** on an upload are answered as for a text (`flood-wait`, a fresh press after it);
  the envoy doesn't sleep through them. A send whose upload failed halfway sends nothing: the
  `sendMedia` call comes after every part is up.
- **`account-send`** answers with every sent message's id (an album's, in order); never the bytes.
- **Audit:** one entry per send, with the number of files, their kinds and sizes; never names,
  captions or contents.

### Recording the sent files

As the text's ([recording the sent message](#recording-the-sent-message)): each message of the
send recorded in `business_messages`, `outgoing`, `byBot`, `via: envoy`, its kind and caption; its
file kept the way a backfill keeps a file (the envoy account's reference), as the business
path keeps its Bot API file id.

### Build

A step after the text's ([build steps](#build-steps), step 6): the draft's files and their
folder, the notice with the files, `files` on `envoy-send` and the envoy's upload and
`sendMedia`/`sendMultiMedia`, the copy's download, tests with the fake client and a fake
`TelegramPort`; and in the live check (step 1), an album past the window and whether the owner's
id of a message in their chat with the bot can be found for a forward.

## Build steps

1. **A live check** with the owner's real account (no test accounts): the envoy's
   `messages.sendMessage` to a chat past the window; that its message id is chat automation's for
   the same message; whether chat automation then delivers it to the bot, and how it is marked;
   that a repeated `random_id` isn't delivered twice and what it answers; the codes of a blocked,
   deleted and Stars-charging user.
2. **The envoy:** `envoy-send` and `account-send` in `src/shared/envoy.ts`; a text send on the
   client (`src/envoy/mtcute.ts`) and its runner with the refusals, the audit and the span
   (`src/envoy/envoy.ts`); tests with the fake client.
3. **The switchboard, the press path:** the `secretary_drafts` table and the record's `via`
   column (schema steps, with upgrade tests); an `EnvoySend` module beside
   `envoy-peer-actions.ts` with the checks; `Secretary.reply` turning the window's refusal into a
   draft; the notice, its buttons and the press handler; the outcome edited on; the role's result
   and the `secretary-draft` event; `admin_actions`; logs (ids only), spans, metrics (drafts
   offered, pressed, sent, failed by reason).
4. **The switchboard, the automatic path:** `on-request` in `parseRequest` (`src/shared/protocol.ts`)
   and the plugin's `secretary` tool; the note of the owner's messages delivered to the role; the
   checks; the "sent as you" notice.
5. **Config and docs:** `secretary.envoy-send` and its runtime setting, `/secretary`, `doctor`;
   [Secretary mode](../secretary.md), [the envoy](../envoy.md), the skill (when to pass
   `on-request`, what "held" means).
6. **Media drafts:** the files' fallback, as [Media](#media) describes, after the text's.
7. **Later, if the owner wants it:** a 🗑 Delete for both button on the "sent" notices (the
   envoy's `messages.deleteMessages` with `revoke`, on the owner's press).

## Open questions

Each with this draft's recommendation, but the trust question, which is the owner's to discuss.
They keep the draft's numbers; 1, 3, 5 and 7 are decided ([Decided](#decided), 3 to 6).

- **2. The envoy's side too?** The user login's rule is that both sides say so (the bot's
  `envoy:`, the account's `bots:`). Recommendation: the account's `bots:` naming the bot is
  enough; no second switch in `envoy.yaml`.
- **4. Sends per request message:** recommendation: one per chat, any number of chats, as above.
  The alternative, one send per request message in all, makes "tell A and B" take a press for B.
- **6. Where the delivery note lives** (`on-request` check 2): recommendation: in memory, for the
  request window; a restart loses it and the reply takes the press. The alternative is a
  `messages` column naming the identity a message was delivered to.
- **8. Other refusals:** whether a reply refused because the connection is paused or ended (not
  the window) also falls back. Recommendation: no; those are the owner's settings in Telegram,
  and the press would route around them.
- **9. `reply-to` on the business reply:** the envoy request carries one; the business reply has
  none today. Recommendation: add it to `secretary reply` for both paths in step 3.
- **10. The "sent as you" notice** after an automatic send: recommendation: always, not silent.
- **11. Trust:** whether the automatic path (and perhaps the press path) should depend on how far
  the owner trusts the session holding the secretary role, to discuss later. Today it doesn't
  ([decision 6](#decided)). The kinds of holder it could tell apart: the owner's own sessions;
  sessions of other OS users on the shared socket, trusted (`share.trusted`) or not; sandboxed
  sessions; and sessions on other hosts through `teleclaude relay`. The options range from no
  difference (today), through the automatic path only for the owner's own sessions (the draft's
  earlier recommendation) or for those and trusted users', to a per-holder setting the owner
  chooses.
