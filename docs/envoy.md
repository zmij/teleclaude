# The envoy: a Telegram user login

A bot sees only what the Bot API gives it: the chats it is in, and in [secretary mode](secretary.md)
your private chats from the moment you connected it. The **envoy** logs in to your own Telegram
account over MTProto, the protocol Telegram's own apps use, and so can see what you see, with its
history.

**Nothing uses it yet.** This release has the envoy itself: the login, its state and its links to
your bots. The first use, importing your private chats' history into the secretary record on your
word (a backfill), comes later. The design, and the uses after that, are in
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
