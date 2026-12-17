# Telegram's test server

Telegram runs a separate test environment for developers: its own accounts, chats, bots and
@BotFather, sharing nothing with real Telegram. New Bot API features often work there first (for
example widgets, which production may refuse while they roll out). teleclaude can run bots there
next to your production ones.

## Getting a test account and bot

1. Log into a test account in a Telegram app, next to your normal one:
   - **iOS:** tap **Settings** 10 times quickly → **Accounts** → **Login to another account** →
     **Test**.
   - **Telegram Desktop:** in **Settings**, hold **Shift+Alt** (on a Mac **⇧ Shift + ⌥ Option**)
     and right-click **Add Account** → **Test Server**.
   - **Telegram for macOS (the native app):** its debug options.

   It is a new, empty account with its own user id.
2. In that account, open **@BotFather** (the test server's own) and create a bot with `/newbot`.
   Its token works only on the test server.

## Configuring it

Test-server bots go in their own section and are named `test:<name>` everywhere:

```yaml
telegram-test:
  mybot:
    api-key: "<token from the test server's BotFather>"
    # owner-id: leave it out at first (see below)

projects:
  ~/src/experiments: test:mybot
```

- A test bot may share its name with a production bot: `mybot` is the production one, `test:mybot`
  the test one. A plain name always means production.
- Each has its own files: socket, lock, log, store (`test.mybot.sqlite`) and telemetry.
- `/teleclaude status`, `info` and `/teleclaude bots` say which bots are on the test server.

## Finding your id: setup mode

The usual "what's my id" bots don't exist on the test server. Leave `owner-id` out and the bot
starts in **setup mode**: it answers anyone who writes to it privately with _their own_ id (at most
once a minute each) and does nothing else; no messages reach a session, and sessions can't attach.
Write to it from your test account, put the id in as `owner-id`, and restart its switchboard
(`/teleclaude restart test:mybot`). Setup mode works the same for production bots.

Telegram Desktop can also show ids: **Settings → Advanced → Experimental settings → Show peer IDs
in Profile**.

## Caveats

- Test-server data can be wiped at any time.
- Accounts, ids, chats and bots are separate from production; your real contacts aren't there.
