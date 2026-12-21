# The envoy: a Telegram user login

A bot sees only what the Bot API gives it: the chats it is in, and in [secretary mode](secretary.md)
your private chats from the moment you connected it. The **envoy** logs in to your own Telegram
account over MTProto, the protocol Telegram's own apps use, and so can see what you see, with its
history.

**Nothing uses it yet.** This release has the envoy itself: the login, on the host or
[from the bot](#logging-in-from-the-bot), its state and its links to your bots. The first use,
importing your private chats' history into the secretary record on your word (a backfill), comes
later. The design, and the uses after that, are in
[design/user-login.md](design/user-login.md).

## Telegram's terms

The envoy logs in as you, as any third-party client does. Keeping to Telegram's rules is yours, as
for any client you run; read them before you log in, the
[Telegram API Terms of Service](https://core.telegram.org/api/terms) above all, and the others
listed under [Secretary mode, Telegram's terms](secretary.md#telegrams-terms). An account that
breaks them can be limited or banned.

## Setting it up

1. **Register an app** at [my.telegram.org](https://my.telegram.org) (API development tools): it
   gives an `api_id` and an `api_hash`. They are yours: don't share them.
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

4. **Install the library** the envoy runs on (mtcute, with a native SQLite module) for your Node,
   once and after each upgrade of teleclaude: `teleclaude envoy install`. It goes to
   `~/.local/share/teleclaude/envoy-library`, with npm.
5. **Log in**, in a terminal on the host: `teleclaude envoy login personal`. It asks for the
   api_hash the first time, then shows a QR code: scan it in Telegram on a device logged in to the
   account (Settings, Devices, Link Desktop Device), and type the 2FA password if the account has
   one. With `--phone` it asks for the phone number instead, then the code Telegram sends to your
   other devices. Never send that code in any chat: Telegram invalidates a code sent in a chat.
   Nothing you type is echoed or stored but the api_hash.

Your other devices show the new session; that is the envoy.

## Logging in from the bot

Once the envoy runs and links to the bot (steps 1 to 4 above, and the envoy started, by
`teleclaude envoy status` or a runner of the bot), you can log in from Telegram instead of a
terminal: **`/envoy`** in your private chat with the bot, for the bot's owner only. It shows the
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

## Running

The envoy is a process per OS user, like the [custodian](configuration.md#credential-custody):
the login starts it, and so does a runner whose bots use an account. It links to each bot's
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
