# The envoy: a Telegram user login

A bot sees only what the Bot API gives it: the chats it is in, and in [secretary mode](secretary.md)
your private chats from the moment you connected it. The **envoy** logs in to your own Telegram
account over MTProto, the protocol Telegram's own apps use, and so can see what you see, with its
history.

Its use so far is the [backfill](#backfill): your private chats' history imported into
[secretary mode](secretary.md)'s record, on your word, where the
[knowledge backfill](knowledge.md) reads it. You log it in on the host or
[from the bot](#logging-in-from-the-bot). The design, and the uses after this one, are in
[design/user-login.md](design/user-login.md).

## Telegram's terms

The envoy logs in as you, as any third-party client does. Keeping to Telegram's rules is yours, as
for any client you run; read them before you log in, the
[Telegram API Terms of Service](https://core.telegram.org/api/terms) above all, and the others
listed under [Secretary mode, Telegram's terms](secretary.md#telegrams-terms). An account that
breaks them can be limited or banned.

## Setting it up

First, once and after each upgrade of teleclaude, **install the library** the envoy runs on
(mtcute, with a native SQLite module) for your Node, on the bot's machine:
`teleclaude envoy install`. It goes to `~/.local/share/teleclaude/envoy-library`, with npm.

### From the bot

Send **`/envoy`** in your private chat with the bot (it is in your command menu). While the bot
uses no account, it walks you through the setup, in one message that changes as you go:

1. **Your app's keys.** It says how to register an app at [my.telegram.org](https://my.telegram.org):
   log in there with the account's phone number (the code comes in the Telegram app, from
   Telegram's own account: type it only on that site), open _API development tools_, fill in the
   form (any app title, better without the word "Telegram"; a short name of 5 to 32 letters or
   digits; the URL empty; the platform Desktop or Other) and _Create application_. The page shows
   the **api_id** (a number) and the **api_hash** (32 characters of 0 to 9 and a to f, secret). An
   account has one app: if you made one before, the page shows it. A bare "ERROR" on that form is a
   known glitch: turn a VPN or an ad blocker off, try another browser, or a plain, short title.
2. **The api_id and the account.** Send the api_id when it asks (digits only). Your answer is taken
   by the dialogue, deleted from the chat at once (in case the api_hash is pasted instead) and
   never passed to a session or a model. The account is named `personal` unless you choose
   another name; an account `envoy.yaml` has already (another bot's) is offered as a button, and
   joining it asks no api_id.
3. **Set up and log in**, by a QR code or by phone: the bot names the account in its config
   (`envoy: { account }`, in its section of `config.yaml` or its settings file, as `/plans` writes
   its plans), then asks the envoy, which it starts when none runs, to add the account to
   `envoy.yaml` with this bot (the envoy writes its own file and folder; comments and other
   accounts stay), waits for the account's link to the bot, and starts the
   [login](#logging-in-from-the-bot): the api_hash first, on a page of its own, never in a chat.

Your actions in this dialogue are both sides' opt-in. The api_hash needs the bot's Mini App pages
(`apps: { public-url: ... }`); without them, the setup still writes both sides, and you log in on
the host. A bot whose config names an account the envoy never linked offers **🧭 Set it up here**,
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
  devices.
- **🚪 Log out:** asks first, then logs the account out of Telegram as `teleclaude envoy logout`
  does.

What you type (the api_hash the first time, the phone number, the code, the 2FA password) is never
asked in the chat: each goes on a page of its own, which the dialogue's button opens as a Mini
App, never the bot's main one. The page takes one answer and expires after 30 minutes; it opens
only from its button in your chat with the bot (the bot checks Telegram's launch data is yours).
The answer goes from the page to the switchboard and on to the envoy over your own socket; it
doesn't reach a chat, a session, a model, a log or a trace. The page needs the bot's Mini Apps
(`webhooks:` and `apps: { public-url: ... }`, [Mini Apps](apps.md#setting-it-up)); without them,
`/envoy` logs in with a QR code only when the account has its api_hash and no 2FA password, and
tells you to log in on the host otherwise.

The account logs in as whoever scans the code or owns the phone number. If that is not the bot's
owner, the bot doesn't use it: the dialogue says so, the link closes, and the account stays logged
in on the envoy until you log it out on the host (`teleclaude envoy logout <account>`).

## Backfill

Secretary mode records your private chats from the moment you connect the bot to your account.
A **backfill** brings in what came before: the envoy reads the chats' history through your account
and the bot imports it into the same record. Only you start one, from your private chat with the
bot; no session can.

- **`/envoy`, 📥 Backfill:** the whole history of every chat secretary mode has recorded, after
  you confirm. While it runs, the button stops it.
- **`/envoy backfill [span] [chat ...]`:** a span back, as the config's durations (`3m`, `1y`),
  and chats by user id or by an `@username` the record knows; without chats, the record's chats.
  For example `/envoy backfill 1y @a_friend`.

It needs `secretary:` in the bot's config ([secretary mode](secretary.md)): that is the record it
imports into, kept for secretary mode's `retention`, counted from the import. In the record:

- **One record per message.** A message the record holds already (chat automation recorded it, or
  an earlier backfill did) is left as it is; an edit chat automation sees later wins over the
  backfilled copy.
- **`secretary.exclude` applies**, as to what chat automation records.
- **Marked by source:** the backfilled messages are stored as the account's, not a business
  connection's. The [knowledge backfill](knowledge.md) reads them with the rest of the record;
  `/secretary`'s chat list and the secretary role's history of a chat show chat automation's
  messages only. They're the other side's words, and reach a session as untrusted data, like the
  rest of the record.
- **Voice and video notes** are recorded with their length, and their file is fetched through the
  envoy when one is transcribed (the knowledge backfill transcribes the secretary chats' notes when
  asked): nothing is downloaded until then. The Bot API's 20 MB limit doesn't apply to them.

How it reads:

- **Nothing is marked read**, and nothing is sent.
- **Its cache:** the envoy keeps what it fetched in the account's database, so another bot's
  backfill, or the next one, reads it from there and asks Telegram only for what is newer, and for
  what is older than what it has. A backfill cut short (stopped, the envoy or the bot restarted)
  goes on where it stopped.
- **Flood waits:** Telegram asks a client that reads fast to wait. The envoy waits as long as it
  says, then goes on; the progress message shows the wait.
- **One at a time** per account. A message in your chat shows how far it got: the chats done, the
  messages new in the record and those it had already.
- **The audit log** records each page read: the chat, how many messages and their ids' range,
  never a text.

## Running

The envoy is a process per OS user, like the [custodian](configuration.md#credential-custody):
the login on the host starts it, and so do `/envoy`'s setup and a runner whose bots use an account
(each restarts one of another version). It links to each bot's
switchboard on your own socket, and the bot tells you in Telegram when the account's login changes
(logged in or out, revoked from another device, deactivated, frozen, or the envoy can't reach it).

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
- `audit.jsonl`: what the envoy did on the account (logins, logouts, revocations seen), with ids,
  never texts.

Neither the key, the api_hash, your phone number, a code nor the password reaches a log, a trace,
the switchboard, a session or a model. As with custody, a process running as your OS user can read
the folder.

The settings: [configuration.md, The envoy](configuration.md#the-envoy). Its spans:
[observability.md](observability.md#traces).
