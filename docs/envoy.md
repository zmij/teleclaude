# The envoy: a Telegram user login

A bot sees only what the Bot API gives it: the chats it is in, and in [secretary mode](secretary.md)
your private chats from the moment you connected it. The **envoy** logs in to your own Telegram
account over MTProto, the protocol Telegram's own apps use, and so can see what you see, with its
history.

Its uses so far are the [backfill](#backfill): your private chats' history imported into
[secretary mode](secretary.md)'s record, on your word or [lazily](#lazy-backfill), where the
[knowledge extension](knowledge.md#secretary-chats) reads it; and
[blocking and reporting](#blocking-and-reporting) a spammer from a spam flag. You log it in on the host or
[from the bot](#logging-in-from-the-bot). The design, and the uses after this one, are in
[design/user-login.md](design/user-login.md).

## Telegram's terms

The envoy logs in as you, as any third-party client does. Keeping to Telegram's rules is yours, as
for any client you run; read them before you log in, the
[Telegram API Terms of Service](https://core.telegram.org/api/terms) above all, and the others
listed under [Secretary mode, Telegram's terms](secretary.md#telegrams-terms). An account that
breaks them can be limited or banned.

## Setting it up

The envoy runs on a library (mtcute, with a native SQLite module) that it **installs by itself**
for your Node, with npm, into `~/.local/share/teleclaude/envoy-library`: when it starts and can't
load it, or finds there other versions than its own or a build for another Node (after an upgrade
of teleclaude or of Node). npm must be on the machine (it comes with Node). It tries once each time
it starts, and writes how it went in its log; if that install fails, the account is unavailable
and `teleclaude envoy status` says why (npm's output is in the envoy's log).
`teleclaude envoy install` installs it by hand, with npm's output on your terminal; the envoy
picks it up at its next use of the account.

### From the bot

Send **`/envoy`** in your private chat with the bot (it is in your command menu). While the bot
uses no account, it walks you through the setup, in one message that changes as you go:

1. **Your app's api_id.** It says how to register an app at [my.telegram.org](https://my.telegram.org):
   log in there with the account's phone number (the code comes in the Telegram app, from
   Telegram's own account: type it only on that site), open _API development tools_, fill in the
   form (any app title, better without the word "Telegram"; a short name of 5 to 32 letters or
   digits; the URL empty; the platform Desktop or Other) and _Create application_. The page shows
   the **api_id** (a number) and the **api_hash** (32 characters of 0 to 9 and a to f, secret). An
   account has one app: if you made one before, the page shows it. A bare "ERROR" on that form is a
   known glitch: turn a VPN or an ad blocker off, try another browser, or a plain, short title.
   Send the api_id when it asks (digits only). Your answer is taken by the dialogue, deleted from
   the chat at once (in case the api_hash is pasted instead) and never passed to a session or a
   model. Or use an account `envoy.yaml` has already (another bot's): each is offered as
   **🔗 Use account _name_ (@username)**, and using one asks no api_id; one that is logged in needs
   no new login either (see [accounts and bots](#accounts-and-bots)). An api_id that an account not
   logged in has already reuses that account rather than adding another, and one that a logged-in
   account has offers that account instead.
2. **Set up and log in**, by a QR code or by phone: the bot names the account in its config
   (`envoy: { account }`, in its section of `config.yaml` or its settings file, as `/plans` writes
   its plans), then asks the envoy, which it starts when none runs, to add the account to
   `envoy.yaml` with this bot (the envoy writes its own file and folder; comments and other
   accounts stay), waits for the account's link to the bot, and starts the
   [login](#logging-in-from-the-bot): the api_hash first, on a page of its own, never in a chat.

A new account is named without asking, for now: `personal`, or `personal-2` (and so on) when
`envoy.yaml` has a `personal` already. Once it logs in, the envoy renames it after your Telegram
username; see [the account's name](#the-accounts-name).

Your actions in this dialogue are both sides' opt-in. Its first message says how the login's
secrets will go, as [Logging in from the bot](#logging-in-from-the-bot) describes: on pages of
their own when the bot has Mini App pages (`apps: { public-url: ... }`), else in the chat as
answers deleted at once, with a QR login only. A bot whose config names an account the envoy never linked offers **🧭 Set it up here**,
which runs the same steps for that account (and so starts the envoy).

### By hand

1. **Register an app** at [my.telegram.org](https://my.telegram.org) (API development tools), as
   above: it gives an `api_id` and an `api_hash`. They are yours: don't share them.
2. **Name the account** in `~/.config/teleclaude/envoy.yaml`, with the bots it serves:

   ```yaml
   accounts:
     personal:
       api-id: 1234567
       bots: [mybot]
   ```

3. **Let the bot use it**, in its config (the account must be the bot's `owner-id`):

   ```yaml
   bots:
     mybot:
       envoy:
         account: personal
   ```

4. **Log in**, in a terminal on the host: `teleclaude envoy login personal`. It asks for the
   api_hash the first time, then shows a QR code: scan it in Telegram on a device logged in to the
   account (Settings, Devices, Link Desktop Device), and type the 2FA password if the account has
   one. With `--phone` it asks for the phone number instead, then the code Telegram sends to your
   other devices. Never send that code in any chat: Telegram invalidates a code sent in a chat.
   Nothing you type is echoed or stored but the api_hash. Or log in [from the bot](#logging-in-from-the-bot).

Your other devices show the new session; that is the envoy.

### Accounts and bots

`envoy.yaml` is one registry of your Telegram accounts, shared by all the bots of your OS user:
**one entry per Telegram user** that logged in, whichever bot (or terminal) it logged in from. A bot
refers to an entry by its name (`envoy: { account }`), and the entry lists the bots it serves
(`bots`); several bots can use one account, and a bot uses one account at most. So an account
logged in once serves another bot without a second login: in that bot's `/envoy`, choose
**🔗 Use account _name_**, and the envoy adds the bot to the entry and links to it, and the bot
names the account in its config.

An entry that never logged in (a setup left midway) is provisional: `/envoy` lists it as not logged
in, with **🗑 Remove**, which asks the envoy to drop the entry and its folder (for the bot's owner
only; a logged-in account is logged out first, with 🚪 Log out). A bot whose config named it names
none from then on.

### The account's name

The account's name is its key under `accounts:` in `envoy.yaml`, the name of its folder
(`~/.config/teleclaude/envoy/<account>/`) and what each bot's `envoy: { account }` names. Once an
account logs in (from the bot or on the host), the envoy names it after the Telegram user:

- **Renamed after the username**, lowercased (`@Anna_K` becomes `anna_k`). The envoy stops the
  account's client, renames the key in `envoy.yaml` (its comments and the rest of the file stay as
  they are) and the folder, notes it in the account's [audit log](#what-it-keeps), starts the client
  again and tells every bot the account serves, each of which rewrites `envoy.account` in its own
  config (only that line changes) and links again. `/envoy` shows the new name. A rename that
  stopped midway (the envoy stopped, a bot not running) is finished when the envoy starts, and a bot
  hears of it on its next link.
- **Kept as it is** when the user has no username (no other name is made up), or when the
  username's name is taken already (by another entry or a folder); the login says so.
- **Merged** when the user is logged in already under another account: one Telegram user, one
  account. The new account's bots are added to the existing account, whose session stays; the new
  session is logged out of Telegram and its folder removed, and each bot is told, rewriting
  `envoy.account` as for a rename. It loses nothing (the merged session was made a moment before),
  so it asks nothing; the login's end says so.

A name you gave by hand is renamed the same way at the next login. To rename by hand (a user
without a username, say), stop the envoy (`teleclaude envoy stop`), then change all three to the new
name: the key in `envoy.yaml`, the folder (its login and api_hash move with it), and `envoy.account`
in the config of every bot listed under the account's `bots`. The envoy starts again with the next
login or `/envoy`.

## Logging in from the bot

Once the envoy runs and links to the bot (set up [from the bot](#from-the-bot), or by hand and
the envoy started, by `teleclaude envoy status` or a runner of the bot), you can log in from
Telegram instead of a terminal: **`/envoy`** in your private chat with the bot, for the bot's
owner only. It shows the
account's state and its link, and offers:

- **📷 Log in with a QR code:** the bot sends the QR code as a photo, protected from forwarding, and
  replaces it as Telegram renews the token (about every 30 seconds). Scan it from a device logged in
  to the account (Settings, Devices, Link Desktop Device). The photo is deleted once the login ends,
  however it ends.
- **📱 Log in by phone:** asks for the phone number, then the code Telegram sends to your other
  devices. Offered only when the bot has Mini App pages (below): Telegram invalidates a login code
  sent in any chat.
- **🚪 Log out:** asks first, then logs the account out of Telegram as `teleclaude envoy logout`
  does.

What you type (the api_hash the first time, the phone number, the code, the 2FA password) goes
one of two ways, and `/envoy`'s first message says which:

- **On a page**, when the bot has Mini App pages (`webhooks:` and `apps: { public-url: ... }`,
  [Mini Apps](apps.md#setting-it-up)): each question goes on a page of its own, which the
  dialogue's button opens as a Mini App, never the bot's main one. The page takes one answer and
  expires after 30 minutes; it opens only from its button in your chat with the bot (the bot
  checks Telegram's launch data is yours). The answer goes from the page to the switchboard and on
  to the envoy over your own socket; it doesn't reach a chat, a session, a model, a log or a trace.
- **In the chat**, when the bot has no pages: the api_hash and the 2FA password are answers to the
  dialogue's prompt, taken as secret answers: the bot deletes your message the moment it arrives
  (it sits in the chat that moment until then), stores nothing of it (not even in the bot's
  message history), and passes it to the envoy alone, never to a session, a model, a log or a
  trace. An api_hash is checked first (32 characters, 0 to 9 and a to f); a refusal never repeats
  what you sent. The login is by **QR code only** this way: Telegram invalidates a login code sent
  in any chat, so the phone login isn't offered. To log in by phone without pages, log in on the
  host (`teleclaude envoy login --phone <account>`).

The account logs in as whoever scans the code or owns the phone number. If that is not the bot's
owner, the bot doesn't use it: the dialogue says so, the link closes, and the account stays logged
in on the envoy until you log it out on the host (`teleclaude envoy logout <account>`).

## Backfill

Secretary mode records your private chats from the moment you connect the bot to your account.
A **backfill** brings in what came before: the envoy reads the chats' history through your account
and the bot imports it into the same record. Only you start one, from your private chat with the
bot, or turn on the [lazy backfill](#lazy-backfill); no session can.

- **`/backfill`:** a dialogue in your private chat (also from `/envoy`'s 📥 Backfill… button; in
  your menu once the bot has an envoy account and `secretary:`):
  - **👥 People:** whose private chats to read. **👥 Choose people** sends Telegram's own user
    picker (a reply-keyboard button under the message box): pick up to 10 people at a time, and
    press it again for more; the picks add up, and a press on one (✖️) drops them. Telegram gives
    the bot their ids, names and usernames, so picking costs your account nothing; 📥 says how far
    a backfill read a chat already. Someone Telegram shares with no name shows as their id,
    "(unknown)". The names are shown only there, in your private chat: never in a log, a span or a
    session. Once a pick is taken into the dialogue, the picker's prompt, your shared-users message
    and the keyboard go; the same when the dialogue closes with a picker open. The picker is the
    only way to choose: the dialogue lists no chats, not even the record's.

    Choosing never reads your chat list or your contacts, and looks nobody up: with a thousand
    contacts that would only earn flood waits. The envoy asks Telegram for nothing but the
    history.
  - **🗓 How far back:** 1 month, 3 months, 6 months, 1 year (the default), the full history, or
    another span typed as the config's durations (`2w`, `45d`, `2m`).
  - **⬜ 🎙 Transcribe notes:** a checkbox (✅ when ticked), off by default: the voice and video
    notes the backfill imports are transcribed beside the reading
    ([below](#transcribing-the-notes)). Locked (🔒, with the reason) when the bot has no
    transcriber (no `transcribe:`).
  - **⚡ Lazy backfill:** its setting ([below](#lazy-backfill)).
  - **➡️ Review and start:** what it will do (the chats, the span, whether the notes are
    transcribed, how it reads, and what [follows the import](#what-follows-an-import)), then
    **📥 Start**. While it runs, the dialogue keeps **⏹ Stop the backfill** alone (and a
    `/backfill` sent meanwhile shows the run the same way); once the reading ends, however it ends,
    the message keeps its last line without buttons. Notes still being transcribed then go on in
    the progress message, and the dialogue opened again shows them, with **⏹ Stop transcribing**,
    which drops the notes still waiting.
- **`/backfill [span] [chat ...]`:** at once, without the dialogue: a span back, as the config's
  durations (`3m`, `1y`), and chats by user id or by an `@username` the record knows; without
  chats, it says to choose the people. For example `/backfill 1y @a_friend`.

Without `secretary:`, `/backfill` says so; without an envoy account, it points to `/envoy`.

It needs `secretary:` in the bot's config ([secretary mode](secretary.md)): that is the record it
imports into, kept for secretary mode's `retention`, counted from the import. In the record:

- **One record per message.** A message the record holds already (chat automation recorded it, or
  an earlier backfill did) is left as it is; an edit chat automation sees later wins over the
  backfilled copy.
- **`secretary.exclude` applies**, as to what chat automation records.
- **Marked by source:** the backfilled messages are stored as the account's, not a business
  connection's. The [knowledge backfill](knowledge.md) reads them with the rest of the record, and
  so does the secretary role: its `chats` list includes the chats only the backfill knows (marked
  so), and its history of a chat gives both sources together, each message marked `live` or
  `backfill` ([the record for the role](secretary.md#the-record-for-the-role)). `/secretary`
  counts the backfill-only chats on one line. They're the other side's words, and reach a session
  as untrusted data, like the rest of the record.
- **Voice and video notes** are recorded with their length, and their file is fetched through the
  envoy when one is transcribed (the backfill's own [transcription](#transcribing-the-notes), the
  secretary role's `transcribe`, or the knowledge backfill when asked): nothing is downloaded until
  then. The Bot API's 20 MB limit doesn't apply to them.
- **Photos, documents and other files** (videos, audio, GIFs, stickers) are recorded by their kind
  only; the secretary role's [`download`](secretary.md#files) fetches one's file through the envoy
  when it asks for it, nothing before. The envoy downloads only a message its backfill fetched (its
  cache has it), notes each download in the account's audit log (`upload.getFile`), and tells the
  file's type and name back, for the generated file name's extension. An envoy from before this
  downloads notes only, and refuses the rest.

How it reads:

- **In pages:** the envoy reads a chat's history a page of up to 100 messages at a time (one
  `messages.getHistory`), and hands each page to the bot, which imports it into the record and
  acknowledges it before the envoy asks for the next. A backfill stopped between pages has lost
  nothing: what was acknowledged is in the record, and the rest comes from the cache next time.
- **Nothing is marked read**, and nothing is sent.
- **Its cache:** the envoy keeps what it fetched in the account's database, so another bot's
  backfill, or the next one, reads it from there and asks Telegram only for what is newer, and for
  what is older than what it has. A backfill cut short (stopped, the envoy or the bot restarted)
  goes on where it stopped.
- **Flood waits:** Telegram asks a client that reads fast to wait. The envoy waits as long as it
  says (the library sleeps through waits up to 10 s itself; a longer one the envoy waits out),
  then asks for the same page again; the progress message shows the wait ("Telegram asked to
  wait 28 s"), and **⏹ Stop the backfill** ends it.
- **Who it can read:** the envoy takes each person's id as it is and asks for the history with
  the peer the library's own session storage has for them (from the account's earlier contact
  with them). A person it has none for fails that chat, with the reason in the progress message
  ("the account's session doesn't know chat … yet"); your backfill fetches nothing to learn them
  (a [lazy](#lazy-backfill) one, and a block and report, do make one lookup:
  [below](#blocking-and-reporting)). Open the chat in your Telegram app, or have them write, and
  run the backfill again.
- **A chat it couldn't read** is named when the backfill ends, with its reason: your run's closing
  line, and a lazy run's message to you, list each by its id (a link that opens the chat) and why
  (Telegram's error code, or the envoy's own words). The bot's log and the envoy's name it too,
  the envoy's by a short reason (`UNKNOWN_PEER`: the session has no peer for the person, or
  Telegram's code).
- **One at a time** per account. A message in your chat shows how far it got: the chats done, the
  messages new in the record and those it had already. A backfill you start while a
  [lazy](#lazy-backfill) one runs starts after it, ahead of the chats waiting for the next lazy one.
- **Remembered:** each chat a backfill read is recorded with how far back it read it (a longer
  backfill later extends that), so a lazy backfill never reads a chat again.
- **The audit log** records each page read: the chat, how many messages and their ids' range,
  never a text.

### Transcribing the notes

With **🎙 Transcribe notes** ticked, the backfill transcribes the voice and video notes it imports,
beside the reading:

- **As each page is imported**, its notes join the run's queue: those the record keeps no
  transcript for (nor a failed attempt), and that the bot's transcriber takes (its kinds, video
  notes only with `transcribe.video-notes`, and its `max-duration`).
- **The reading never waits for them.** The queue gives the bot's transcriber one note at a time
  (it runs one at a time anyway, with its own limits and timeout); a voice note that comes in live
  meanwhile gets its turn between them. Each note's file comes through the envoy.
- **Each note once:** the transcript is kept in the record, as the secretary role's `transcribe`
  keeps it, and a note already transcribed is never run again, whoever asks for it next (the
  secretary role, the [knowledge extension](#what-follows-an-import)); a note asked for again
  while it is being transcribed runs once.
- **A failure** is kept in the record as the role's request keeps it, counted, and the rest go on.
- **Progress:** the progress message, and the dialogue while it follows the run, show the notes
  queued, transcribed, failed and dropped beside the reading's progress.
- **The end:** the backfill is done when the reading is (the dialogue's closing line says the notes
  are still being transcribed, if they are); the progress message goes on showing the
  transcription until the last note is done. A new backfill can start meanwhile, with a message
  of its own.
- **Stop** (⏹ Stop the backfill) ends the reading and drops the notes still waiting; the one being
  transcribed finishes. The same when the envoy's link closes. After the reading ended,
  **⏹ Stop transcribing** in `/backfill` drops them.
- A [lazy backfill](#lazy-backfill) transcribes nothing; `/backfill [span] [chat ...]` neither.

### Lazy backfill

With the **lazy backfill** on, the first message a person writes in one of your private chats
that no backfill read yet (as secretary mode records it) has that chat backfilled too, as far
back as you chose: once per chat.

- **Off** until you turn it on, in `/backfill`'s ⚡ Lazy backfill: off, or on with a span (1 year
  when you just turn it on; 1, 3 or 6 months, or the full history). The bot's config can set it
  instead, and then wins: `envoy: { lazy-backfill: 1y }` (`off`, `full`, or a span;
  [configuration](configuration.md#envoy)).
- **Who counts:** a person's new message, not yours, not an edit, not a bot's.
- **Batched:** the chats that come up while a backfill runs wait, and the next run takes every one
  waiting at once: one run in flight, one waiting, with no timer.
- **Quiet:** no progress message; `/backfill` shows a lazy run and the chats waiting. You hear of
  it only when one fails (the same failure again in a row isn't repeated). A chat it took is not
  tried again until the bot restarts, even when its run failed: back it up by hand then.
- **A person your account hasn't met:** where the account's session has no peer for them, the
  envoy looks them up once, by the message that started the run (`messages.getMessages` by its
  id, as a block and report does; no username lookup), then reads the chat. Once per chat, ever:
  the envoy records what the lookup answered in the account's database, so a restart changes
  nothing, and a chat looked up before is never looked up again, whatever came of it: a later
  lazy run fails it as unknown (`UNKNOWN_PEER`) or with the code Telegram answered, without a
  call. A lookup Telegram didn't answer (a flood wait still on after the envoy waited it out
  once, a lost connection, a cancelled run) isn't recorded: the chat keeps its one lookup for the
  next run. Logging the account out forgets the records with the rest of its database. The audit
  log records each call (the chat and the message id). Your own backfills look nobody up.

### What follows an import

When the [knowledge extension](knowledge.md#secretary-chats) collects your secretary chats (a
project with `collect: [secretary]`), what a backfill imported (yours or a lazy one) is read for
concerns next, through the knowledge backfill's own job, at its pace: each chat as it is done, and
a chat read only in part when the backfill ends. When the backfill
[transcribes the notes](#transcribing-the-notes), a chat is handed on only once its notes are
transcribed (or failed, or dropped), so the extension reads it with their transcripts and runs
none of them again. Otherwise, with its `transcribe-live`, the voice notes are transcribed first,
their files fetched through the envoy. This spends model usage, metered as the
extension's side work; `/backfill`'s confirmation says so, and the dialogue shows how that work
stands. Without such a project, nothing follows.

## Blocking and reporting

A spam flag on a [secretary chat](secretary.md#spam) offers ⛔ Block and report when the knowledge
extension's `actions.block-and-report` is `ask` (its default) and the bot's account is logged in
as you. Your second press (the first, on a sure-spam flag), Report and block or Block only, has
the envoy:

1. **Report** the person as spam: it asks Telegram what the chat offers
   (`messages.getPeerSettings`) and uses `messages.reportSpam` where Telegram offers a spam
   report for the chat (a new chat from a stranger), else `account.reportPeer` with the spam
   reason. A report that fails doesn't stop the block.
2. **Block** them (`contacts.block`).

It never deletes the chat. A flag's request takes your own press on it, within five minutes,
once, and only for a private chat with a person whose messages the flag is about. Besides your
press, only two things ask for a report and a block: your `sure-spam: auto` (below), and the
session holding the secretary role
([the session's side](knowledge.md#secretary-sessions-report-and-block)); no other session, tool
or command can.

The one exception is yours to turn on: with `actions.sure-spam: auto`
([Sure spam in secretary chats](knowledge.md#sure-spam-in-secretary-chats)), a secretary chat's
sender the filter and the model agree is spam is reported and blocked without a press, and you
are told after, with ↩️ Unblock. The switchboard takes such a request only for a report and a
block (never deleting the chat or unblocking), never for you, the bot or anyone with access to
it, and checks the chat, the messages and your login as for a press. In the audit log its press
is `auto-<request>`, by you; in the admin tools' record it is marked automatic. With
`sure-spam: confirm` the flag's ⛔ takes one press instead of two.

The session holding the [secretary role](secretary.md) reports and blocks a secretary chat's
other side with the knowledge extension's `knowledge_spam_block_report` tool, when it calls it:
a report and a block only, of someone who wrote in that chat (secretary mode's record), never you
or the bot, and your login as for a press. In the audit log its press is `session-<request>`, by
you; in the admin tools' record it names the session.

- **The person's peer** comes from the session's storage, as for the backfill. Where your login
  has never met them, the envoy makes one targeted lookup of that person: the flagged message by
  its id (`messages.getMessages`; a private chat's message ids are your account's own, the same
  ones chat automation gives the bot), taken only if it is a message of that chat; else, where
  secretary mode's record has their username, `contacts.resolveUsername`, taken only if it is
  still the same person. Only when neither finds them does the step fail, and the flag says your
  account hasn't met the chat and couldn't look it up; opening the chat in your Telegram app lets
  it. Never a chat list or a sweep of users.
- **Flood waits** are waited out once; a second one fails the step. A login that is gone (revoked,
  say) stops the rest, and the bot tells you as for any revocation.
- **Recorded:** each call is a line in `audit.jsonl` (the method, the chat, the outcome or
  Telegram's error code, the press it came from); the request is recorded with the
  [admin tools'](admin.md) actions too.
- **Undoing:** a block can be undone from the flag (↩️ Unblock, or ✅ Not spam, through your
  login) or in Telegram (Settings, Privacy and Security, Blocked users); a report can't be
  withdrawn.

## Running

The envoy is a process per OS user, like the [custodian](configuration.md#credential-custody):
the login on the host starts it, and so do `/envoy`'s setup and a runner whose bots use an account
(each restarts one of another version). It links to each bot's
switchboard on your own socket, and the bot tells you in Telegram when the account's login changes
(logged in or out, revoked from another device, deactivated, frozen, or the envoy can't reach it);
when several bots use the account, one of them tells you, not each.

- `teleclaude envoy status`: whether it runs, each account's state and its links to the bots.
- `teleclaude envoy stop`: stops it.
- `teleclaude envoy logout personal`: logs the account out of Telegram and deletes its session and
  cache; the api_hash and the audit log stay. Ending the session from Telegram (Settings, Devices)
  does the same from your side: the envoy sees it, and tells you.

## What it keeps

In `~/.config/teleclaude/envoy/<account>/`, mode 700, files mode 600; the envoy refuses an account
whose files others could read or swap:

- `api-hash`: your app's api_hash.
- `session.sqlite`: the login's key, and the envoy's cache of what it fetched. Whoever has this
  file is logged in as you: never copy it elsewhere.
- `audit.jsonl`: what the envoy did on the account (logins, logouts, revocations seen, backfill
  pages, blocks and reports), with ids,
  never texts.

Neither the key, the api_hash, your phone number, a code nor the password reaches a log, a trace,
the switchboard, a session or a model. As with custody, a process running as your OS user can read
the folder.

The settings: [configuration.md, The envoy](configuration.md#the-envoy). Its spans:
[observability.md](observability.md#traces).
