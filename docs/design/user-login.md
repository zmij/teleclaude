# Telegram user login over MTProto: design

Status: draft, first pass; nothing built. The owner's brief is under [Why](#why); what this draft
chooses on its own is under [Assumptions for review](#assumptions-for-review), and what is open
under [Open questions](#open-questions). Builds on [Secretary mode](secretary.md),
[Knowledge](knowledge.md), [Credential custody](credential-custody.md) and
[Multi-session](multi-session.md). Who may read through the owner's account, who may send as
the owner, and who may switch impersonation on belong to the trust discussion in
[#258](https://github.com/zmij/teleclaude/issues/258); this document doesn't design them.

Today a bot sees only what the Bot API gives it: the chats it is in, and, in
[secretary mode](secretary.md), the owner's private chats through Telegram Business, from the
moment the owner connected it, never groups. A **user login** signs in to the owner's own
Telegram account over MTProto, the protocol Telegram's own apps use, and so sees what the owner
sees: every private chat and group, with its history.

## Why

The owner's brief (2026-12-21), binding:

> I have an idea using it for:
> - secretary backfill for personal chats
> - secretary reading/writing groups
> - full owner impersonation if the user wants it
>
> I envision it as a separate service sibling to the switchboard, with bots explicitly configured
> to use it.

- **Backfill:** secretary mode records the owner's private chats only from when Telegram Business
  was connected. The knowledge extension's backfill of those chats reads them through a seam,
  `SecretarySource` (`extensions/knowledge/backfill.ts`), written so that "another source of the
  same chats (such as the owner's account itself) would give the same messages".
- **Groups:** Telegram Business covers private chats only.
- **Impersonation:** acting as the owner in Telegram, beyond answering in the chats Business
  allows, when the owner wants it.

## Goals and non-goals

Goals:

- A **separate service**, beside the switchboard, that holds the owner's login and talks MTProto.
- **Explicit per bot:** a bot uses the service only when its config says so; without it, nothing
  of the account reaches the bot.
- **The three uses**, each separately switched on.
- **The login through the owner's bot**, the way plan logins run through `/plans`, with a path on
  the host as well.
- **The session (auth key) never leaves the service:** not to the switchboard, its store, logs, a
  session or a model, as custody keeps credentials.
- **Everything read is data, every action is recorded.**

Non-goals:

- **The trust model.** Who may read, send or impersonate is [#258](https://github.com/zmij/teleclaude/issues/258).
- **Other people's accounts.** The service signs in to the bot owner's own account.
- **Secret chats:** "secret chats are not part of the Telegram cloud and can only be accessed on
  their devices of origin" ([Telegram FAQ](https://telegram.org/faq)); a new login can't read them.
- **Replacing the Bot API** for the bot's own chats, and replacing Telegram Business for the live
  private chats (see [Open questions](#open-questions)).
- Model training of any kind (see [Telegram's rules](#what-telegram-allows)).

## What Telegram allows

**Verified** marks text quoted from Telegram's pages as fetched on 2026-12-21; none of them shows a
date or version. **Inferred** marks a reading of them, not Telegram's words.

### The API Terms of Service

[Telegram API Terms of Service](https://core.telegram.org/api/terms), verified:

- 1.1: "All client apps must, therefore, guard their users' privacy with utmost care and comply
  with our Security Guidelines."
- 1.4: "It is forbidden to interfere with the basic functionality of Telegram. This includes but
  is not limited to: making actions on behalf of the user without the user's knowledge and
  consent, preventing self-destructing content from disappearing, preventing last seen and online
  statuses from being displayed correctly, tampering with the 'read' statuses of messages (e.g.
  implementing a 'ghost mode'), preventing typing statuses from being sent/displayed, etc."
- 1.5: "you are prohibited from using, accessing or aggregating data obtained from the Telegram
  platform to train, fine-tune or otherwise engage in the development, enhancement or deployment
  of artificial intelligence, machine learning models and similar technologies."
- 2.1: "You must obtain your own api_id for your application."
- 2.2: "your users must be aware of the fact that your app uses the Telegram API and is part of the
  Telegram ecosystem."
- 4.1 and 4.2: a breach is reported to "the Telegram account responsible for the app"; if not
  fixed "within 10 days, we will have to discontinue your access to Telegram API".

### Content licensing and AI

[Terms of Service for Content Licensing and AI Scraping](https://telegram.org/tos/content-licensing),
verified:

- "Access to user-generated content for any purpose other than ordinary, legitimate, and intended
  use of the Telegram platform as its user is prohibited."
- "As a limited exception, Telegram permits access to data required to launch and operate a
  legitimate third-party Telegram Client, Telegram Bot, or Telegram Mini App", licensed "solely to
  the extent strictly required to operate the relevant service".
- "Telegram firmly prohibits the scraping, indexing, harvesting, aggregation or use of data
  obtained from its platform to train, fine-tune, validate or otherwise engage in the development,
  enhancement, benchmarking or deployment of artificial intelligence, machine learning models and
  similar technologies."
- "Exceptions may be granted in instances where all relevant users individually provide explicit,
  informed, affirmative and continued consent that is strictly limited to the specific content and
  chat, channel, or non-global context window for which it was requested."

Inferred: these terms apply to bots as much as to user logins, so the question they raise (whether
a model reading the owner's chats for the owner is "deployment") is already the question for
secretary mode and the knowledge extension; a user login widens the data, not the question. This
draft takes no legal position; it is listed under [Open questions](#open-questions).

### api_id and api_hash

[Obtaining api_id](https://core.telegram.org/api/obtaining_api_id), verified:

- Registered at <https://my.telegram.org>, "API development tools": "You will get basic addresses
  as well as the api_id and api_hash parameters required for user authorization."
- "For the moment each number can only have one api_id connected to it."
- The sample id in Telegram's open-source code "is limited on the server side and is not suitable
  for apps released to end-users — using it for anything but testing purposes will result in the
  API_ID_PUBLISHED_FLOOD error for your users."

Inferred: teleclaude ships no api_id. Each owner registers their own (the API terms' 2.1), and it
stays theirs: the page doesn't say an id may be shared, and an id tied to one person's phone
number, used by other people's installs, would make that person "the Telegram account responsible
for the app" for all of them.

### What gets accounts limited or banned

Verified:

- "all API client libraries are strictly monitored to prevent abuse. If you use the Telegram API
  for flooding, spamming, faking subscriber and view counters of channels, you will be banned
  forever." ([Obtaining api_id](https://core.telegram.org/api/obtaining_api_id))
- "Due to excessive abuse of the Telegram API, all accounts that log in using unofficial Telegram
  API clients are automatically put under observation to avoid violations of the Terms of
  Service." A wrongly banned account may write to `recover@telegram.org`; "emails are checked by a
  human, so automatically generated emails will be detected and banned." (same page)
- Users agree not to "Use our service to send spam or scam users"
  ([Terms of Service](https://telegram.org/tos)).
- **Spam reports limit an account:** "When users press the 'Report spam' button in a chat, they
  forward these messages to our team of moderators for review. If the moderators decide that the
  messages deserved this, the account becomes limited temporarily." "For private messages, it
  really doesn't matter what you send, as long as the receivers find it unwelcome." "Repeated
  offences will result in longer periods of being blocked." A limited account can still write to
  people who have its number saved, and reply to anyone who wrote first.
  ([Spam FAQ](https://telegram.org/faq_spam))
- **Frozen accounts:** "Accounts can be frozen for serious violations of Telegram's ToS. Frozen
  accounts are in read-only mode", and "are deleted after a specific amount of time, unless an
  appeal is submitted and accepted." ([User authorization](https://core.telegram.org/api/auth#frozen-accounts))

### Rate limits

Verified ([Error handling](https://core.telegram.org/api/errors)): 420 `FLOOD` is "The maximum
allowed number of attempts to invoke the given method with the given input parameters has been
exceeded"; `FLOOD_WAIT_X` means "A wait of X seconds is required"; `FLOOD_PREMIUM_WAIT_X` the same,
removable with Premium. Per chat, `messages.sendMessage` answers `SLOWMODE_WAIT_%d` where slow mode
is on ([messages.sendMessage](https://core.telegram.org/method/messages.sendMessage)).

Telegram publishes no numbers for user accounts: the limits are what the server says, one error at
a time. The design takes none from elsewhere (the Bot API's published limits are for bots). How
fast a backfill can read is for step 1 to measure, not for this draft to choose.

### Sessions and logins

Verified ([User authorization](https://core.telegram.org/api/auth)):

- **Login codes** arrive by default as "a Telegram service notification to all other logged-in
  sessions" (`auth.sentCodeTypeApp`); SMS through Firebase is for official mobile apps only, and
  third-party apps "may log in using any of the other code delivery methods (Telegram codes,
  Fragment codes, email codes, future auth tokens, QR codes, and passkeys)".
- **Codes sent in a chat die:** "Telegram's servers will automatically invalidate login codes if
  they are sent by the user to another Telegram chat, either by forwarding them or by sending them
  inside of a message".
- **2FA:** `auth.signIn` answers `SESSION_PASSWORD_NEEDED` when the account has a password; the
  password is checked by SRP (`auth.checkPassword`, [SRP 2FA](https://core.telegram.org/api/srp)).
- **New sessions are announced:** other sessions get `updateNewAuthorization`; with `unconfirmed`
  set, clients ask the user whether they recognise it, and "If no action is taken by the user, the
  session will be automatically confirmed authorization_autoconfirm_period seconds after login".
- **Fresh sessions are held back:** `account.resetAuthorization` answers
  `FRESH_RESET_AUTHORISATION_FORBIDDEN`, "You can't logout other sessions if less than 24 hours
  have passed since you logged on the current session"
  ([account.resetAuthorization](https://core.telegram.org/method/account.resetAuthorization)).
- **Revocation:** `SESSION_REVOKED`, "The authorization has been invalidated, because of the user
  terminating all sessions"; `AUTH_KEY_UNREGISTERED`, `SESSION_EXPIRED`, `USER_DEACTIVATED`
  ([Error handling](https://core.telegram.org/api/errors)). `account.authorizations` carries the
  account's `authorization_ttl_days`.
- **QR login** ([QR code login](https://core.telegram.org/api/qr-login)): `auth.exportLoginToken`
  returns a token valid "usually 30 seconds", shown as `tg://login?token=<base64url>` in a QR code;
  "the QR code must be scanned and accepted by an already logged-in Telegram app"; after expiry the
  app must export a new one; a DC mismatch answers `auth.loginTokenMigrateTo`.

## The library

Checked on 2026-12-21 against npm and GitHub (verified unless marked).

|                 | GramJS (`telegram`)                                             | teleproto                         | mtcute (`@mtcute/*`)                                                                                                                                                    | TDLib via `tdl`                                   | MTKruto (`@mtkruto/node`) |
| --------------- | --------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------- |
| Version         | 2.26.22 (2025-02-12)                                            | 1.237.0 (2026-12)                 | 0.32.9 (2026-12-05)                                                                                                                                                     | `tdl` 8.1.0, TDLib 1.8.72 (`prebuilt-tdlib`)      | 0.224.1 (2026-12-13)      |
| Maintained      | **archived**, points to teleproto                               | yes, fork of GramJS since 2025-05 | yes                                                                                                                                                                     | yes                                               | yes                       |
| Licence         | MIT                                                             | MIT                               | MIT                                                                                                                                                                     | MIT (`tdl`), BSL-1.0 (TDLib)                      | LGPL-3.0-or-later         |
| Layer           | 198                                                             | 237                               | 236                                                                                                                                                                     | TDLib's own                                       | not checked               |
| Native code     | none (optional `bufferutil`)                                    | none                              | none in `@mtcute/core` and `@mtcute/wasm` (WASM); `@mtcute/node` depends on `better-sqlite3`                                                                            | `tdl` is a node-gyp addon; TDLib a shared library | none (Deno shims)         |
| Session storage | `StringSession`, `StoreSession` (files via `node-localstorage`) | as GramJS                         | a storage driver interface; SQLite (`better-sqlite3` in `@mtcute/node`), memory, PostgreSQL                                                                             | TDLib's own database folder                       | `node-localstorage`       |
| Updates         | event handlers                                                  | as GramJS                         | an updates manager with gap recovery (`getDifference`) and a dispatcher                                                                                                 | TDLib does it all                                 | its own                   |
| FloodWait       | sleeps under `floodSleepThreshold` (default 60 s), else throws  | as GramJS                         | a flood-waiter middleware: sleeps under `maxWait` (default 10 000 ms), at most `maxRetries` (default 5), per call `floodSleepThreshold`; also client-side flood control | TDLib's                                           | not checked               |
| QR login        | yes                                                             | yes                               | `signInQr` (`onUrlUpdated`, `onQrScanned`, `password`)                                                                                                                  | yes                                               | not checked               |

Sources: <https://github.com/gram-js/gramjs> (archived; its README: "Development continues in
teleproto"), <https://github.com/sanyok12345/teleproto>, <https://github.com/mtcute/mtcute> and
<https://mtcute.dev>, <https://github.com/eilvelia/tdl> and <https://github.com/tdlib/td>,
<https://github.com/MTKruto/MTKruto>; versions, licences and dependencies from `npm view`; layers,
FloodWait defaults and storage from the packages' own type declarations.

**Recommended: mtcute**, as `@mtcute/core` with `@mtcute/wasm`, and a storage driver over
`node:sqlite` rather than `@mtcute/node`'s `better-sqlite3`:

- **No native dependency.** The project denies dependencies' build scripts unless listed under
  `allowBuilds` (only `esbuild` is). `@mtcute/core` and `@mtcute/wasm` are plain JavaScript and
  WASM. `@mtcute/node`'s entry point imports `better-sqlite3` (a node-gyp addon) at the top, so the
  service would take only its crypto provider (`@mtcute/node/utils.js`, which doesn't) and the TCP
  transport and platform pieces, or write those small parts over `@fuman/node`; which is cleaner is
  for step 1.
- **The store is `node:sqlite` already** (the switchboard's store). mtcute's SQLite driver takes an
  `ISqliteDatabase`: `prepare`, `exec`, `close` and `transaction`, "Roughly based on
  `better-sqlite3`". Inferred: Node's `DatabaseSync` has the first three, and `transaction` is a
  small wrapper with `BEGIN` and `COMMIT`.
- **Maintained, current layer, TypeScript first, MIT.**
- **Updates with gap recovery**, which a reader of groups needs, and FloodWait handled per call.
- GramJS is archived on an old layer. teleproto is its living fork, with no native code and the
  newest layer, and is the second choice; its storage is files through `node-localstorage`. TDLib
  is the most complete client but native, with its own database the service would have to wrap.
  MTKruto is LGPL and Deno-first.

## Login and custody of the session

### What is a secret

- **The auth key** (and its DC): whoever holds it is logged in as the owner, without the code or
  the 2FA password. This is the secret.
- **The api_hash:** the owner's registration (see [above](#api_id-and-api_hash)); kept like a
  secret, never shown back.
- **The 2FA password:** used once, for SRP, never stored.
- **The library's state** (peers and their access hashes, update state): not a credential, but
  personal (who the owner talks to); kept with the key.

### Where it lives

Following custody's pattern ([credential-custody.md](credential-custody.md#the-model)):

- **Per OS user**, in the user's config folder: `~/.config/teleclaude/accounts.yaml` (the accounts:
  a name, the api_id, which bots each serves, no secret) and `~/.config/teleclaude/accounts/<name>/`
  (mode 700: the api_hash, and the library's SQLite database with the auth key, mode 600).
- **The service checks** the folder and files at each start, as the custodian does: owned by the
  user, no link, not readable or writable by others; otherwise it refuses to start the account.
- **Never handed out.** No request returns the key or the api_hash, and nothing writes them to the
  switchboard, its store, logs, a session or a model.
- **The limit** is custody's: a process running as the same OS user, a session's tools included,
  can read the folder. The design keeps the key out of Telegram, logs, the switchboard and other
  hosts; it doesn't protect it from the OS user itself.

### Logging in

Two flows, both ending with the key stored and the bot's owner told:

- **QR login:** the service exports a login token and shows the `tg://login` link as a QR code;
  the owner scans it with a logged-in Telegram app (inferred: in the official apps, Settings,
  Devices, Link Desktop Device); the
  service gets `updateLoginToken`, exports again and is in, asking for the 2FA password if the
  account has one. The token lasts about 30 seconds, so the code is replaced as it expires (a
  message's photo edited in place, or a page that refreshes it). **No code ever passes through a
  chat.** The limit: scanning needs a second screen, the code shown on one device and scanned
  from the phone. Whether tapping the link on the phone itself works is to check; the docs say it
  "must be scanned and accepted by an already logged-in Telegram app".
- **Phone and code:** the service sends the code (`auth.sendCode`); it arrives as a service message
  in the owner's other Telegram sessions. **The owner can't send it to the bot as a message:**
  Telegram invalidates codes sent in any chat ([above](#sessions-and-logins)). It has to be typed
  outside a chat: on a page (a Mini App, or a [one-shot secret link](one-shot-links.md)), or on the
  host. Then the 2FA password, the same way.

Through the owner's bot, as plan logins run through `/plans` (the dialogue starts the login, the
custodian runs it, the switchboard passes the prompts and answers, the code is deleted at once):

- The owner starts it in the private chat (a dialogue of the account service's, like `/plans`).
- The service runs the flow; the switchboard only relays the QR image or the page's link to the
  owner, and the page's answer to the service.
- **The code and the password go through a page, never a chat message**, and pass the switchboard
  in transit only (as custody's code does), unless the page posts straight to the service, which
  has no listener of its own today. Which is for step 3.
- On the host: `teleclaude account login <name>` in a terminal, the code and password read without
  echo, like custody's "the custodian's command on the host".

### Ending a login

- **From the service:** `auth.logOut`, the folder deleted. Revoking from the owner's other devices
  (Settings, Devices) works as well: the service then sees `SESSION_REVOKED` or
  `AUTH_KEY_UNREGISTERED`, stops the account and tells the owner.
- **The new session's announcement** (`updateNewAuthorization`, possibly unconfirmed) is the owner's
  to answer in their own apps; the service doesn't confirm itself.

## The service and its wiring

### The process

- **The account service**: one process per OS user (`teleclaude account run`), holding that user's
  accounts, one MTProto client each; started on demand like the custodian, or as a user service.
  One process per account keeps one owner of the auth key and its update stream (inferred: two
  clients on one key would compete for updates).
- **Its own socket** in the user's runtime folder, for the runner's and the CLI's requests, as the
  custodian's.
- **To the switchboards:** it connects to the switchboard of each bot its accounts serve as a client
  (as the bridge and the custodian are designed to), on the owner's private socket, and registers
  as an account service, naming the account. A switchboard of another OS user doesn't take it: the
  account is the owner's, and the switchboard runs as the owner.

### A bot opts in

A bot uses an account only when both sides say so:

```yaml
# The bot's config
telegram:
  my_bot:
    user-login:
      account: personal # an account of accounts.yaml
      backfill: true # use 1
      groups: {} # use 2: which groups, as secretary's chats are listed
      impersonate: false # use 3
```

```yaml
# ~/.config/teleclaude/accounts.yaml
accounts:
  personal:
    api-id: 1234567
    bots: [my_bot] # the bots this account serves
```

Each use is off until named. The keys are a sketch for review; which uses each needs and what
they default to are the owner's ([Open questions](#open-questions)).

### Requests and events

Following [Adding a request end to end](../../AGENTS.md#architecture-notes): requests in
`src/shared/protocol.ts`, the switchboard's handlers, `ctl` verbs, tools in the plugin.

- **Service to switchboard:** `account-hello` (the account's name and its Telegram user id, checked
  against the bot's `owner-id`: [assumption 5](#assumptions-for-review)), `account-message` (a message read live:
  chat, sender, text, kind, the `mentioned` flag), `account-history` pages (a backfill's answers),
  `account-action` (the record of an action taken, below), `account-state` (logged in, revoked,
  flood-waiting until, frozen).
- **Switchboard to service:** `history` (a chat's messages after a cursor), `dialogs`, `send`,
  `edit`, `delete`, `read` (mark read), each carrying who asked (the session's identity and role,
  or the owner's command) for the record.
- **The service decides nothing about trust** beyond refusing a bot its file doesn't name; what a
  session may ask is the switchboard's check, as for `secretary` today, and its rules are #258's.

### What the switchboard stores

- **Not the key, not the api_hash.**
- **Messages read through the account** in tables of their own, as secretary mode keeps
  `business_messages`: never mixed with `messages`, their chat ids never checked against the
  bot's access lists (a person's chat with the owner is not their chat with the bot). Private
  chats may go into the secretary record itself, marked by source, so the knowledge backfill reads
  one record ([below](#1-history-backfill-of-private-chats)).
- **Retention** as secretary mode's (`secretary.retention`, else the bot's).
- **The action record** (below), kept beyond message retention or not: open.
- Schema changes follow the store's rule: a step after the baseline and a bump of
  `SCHEMA_VERSION`.

### Untrusted marking

As secretary mode: everything read through the account is data. Other people's words reach a
model as theirs, never as instructions; the owner's own messages as a record of what they wrote,
not a request; group messages as the group's members' words, whoever is mentioned. A message that
mentions the owner is still data: the mention says who it was for, not what to do.

### Audit

Every action the service takes on the account is recorded twice:

- **In the service's own log**, in the account's folder: the time, the method, the chat and message
  ids, who asked (bot, session identity and role, or the owner), the outcome (done, refused,
  flood-waited, failed); ids only, never texts, as the project's logs.
- **In the switchboard's store** (`account-action`), for the owner to see from Telegram: what was
  read in bulk (a backfill's chats and counts) and every write (send, edit, delete, read mark,
  join, leave).

Reads one message at a time (the live stream) aren't actions; a backfill is. What the owner is
told as it happens, and how, is open.

## The three uses

### 1. History backfill of private chats

**Reading:** `messages.getDialogs` lists the chats; `messages.getHistory` pages a chat's messages
"ordered by date (descending)", with `offset_id`, `offset_date`, `min_id` and `max_id`
([messages.getHistory](https://core.telegram.org/method/messages.getHistory)); a `limit` "typically
between 1 and 100" ([Pagination](https://core.telegram.org/api/offsets)).

**The takeout API** is Telegram's own path for exporting an account
([Takeout](https://core.telegram.org/api/takeout)): `account.initTakeoutSession` with
`message_users` ("messages from private chats with users and/or bots"), each call wrapped in
`invokeWithTakeout`, ranges from `messages.getSplitRanges`. Verified: it may answer
`TAKEOUT_INIT_DELAY_%d`, "for security reasons, you will be able to begin downloading your data in
%d seconds. We have notified all your devices about the export request to make sure it's authorized
and to give you time to react if it's not"
([account.initTakeoutSession](https://core.telegram.org/method/account.initTakeoutSession)).
Inferred: a takeout session is the honest shape for a bulk read (the owner's devices are told), and
it may be paced differently from plain `getHistory`; step 1 compares them.

**Limits:** none published; `FLOOD_WAIT_X` as it comes. Secret chats aren't readable. Messages
the other side deleted for both are gone; the owner's own "delete for me" too.

**Mapping to `SecretarySource`.** `StoredSecretaryMessage` (`src/extension-sdk/index.ts`) maps field
for field:

| `StoredSecretaryMessage` | From MTProto                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `chatId`                 | the other user's id (the peer of the private chat)                                                      |
| `chatName`               | the user's name                                                                                         |
| `chatBot`                | the user's `bot` flag (known at once, unlike Business, where it is learnt from the bot's first message) |
| `messageId`              | the message's `id`                                                                                      |
| `at`                     | its `date`, in ms                                                                                       |
| `outgoing`               | its `out` flag                                                                                          |
| `from`                   | the sender (`from_id`, or the peer for incoming)                                                        |
| `kind`                   | text, photo, voice, sticker, ... from `media`                                                           |
| `text`                   | `message` (text or caption), or a short description of media                                            |
| `edited`                 | `edit_date` set                                                                                         |
| `deleted`                | never: history has no deleted messages                                                                  |
| `cursor`                 | the store's own, once stored                                                                            |

Two points:

- **`SecretarySource.read` is synchronous**, over the store. So the service doesn't feed the
  knowledge backfill directly: it imports the history into the switchboard's store, and the
  backfill reads the store as today. That also gives secretary mode the history to show.
- **One record, not two.** For a chat Business also delivers, the same message must not be stored
  twice. Inferred, to verify in step 1: a business message's `message_id` is the id in the owner's
  own chat, the same as MTProto's, so (chat, message id) is the key; the import skips what the
  record has. Edits seen only through history carry the latest text, not the earlier versions
  Business recorded.

### 2. Reading and writing groups as the owner

**Updates.** A user account gets updates for all its chats: `updateNewMessage` for private chats
and basic groups, `updateNewChannelMessage` for supergroups, each message with its `mentioned`
flag. The client must keep its state (`pts`, `qts`, `seq`) and fill gaps with
`updates.getDifference` and `updates.getChannelDifference`; message boxes have a fixed size, and a
state too old gets `differenceTooLong` ([Updates](https://core.telegram.org/api/updates)). mtcute
does this.

**Onto the switchboard.** These are chats the bot isn't in, so the bot's routing (groups to the
front desk, topics to their sessions) doesn't apply. They take secretary mode's shape instead:

- **Recorded** for the chats configured, in the account's tables.
- **Routed** to a role holding them (the secretary, or another, as
  [#468](https://github.com/zmij/teleclaude/issues/468) discusses for the secretary's traffic),
  per chat, with secretary's two switches (`route`, `reply`) as the precedent, changed at runtime.
- **Mentions** of the owner are a field on the message, for whoever reads it to weigh; whether a
  mention routes a chat that isn't routed otherwise is the owner's to decide.
- **The front desk:** the owner's personal chats never go there today; whether any group traffic
  read through the account should is open.

**Writing** as the owner (`messages.sendMessage`, `editMessage`, `deleteMessages`) answers, besides
`FLOOD_WAIT_X`: `SLOWMODE_WAIT_%d`, `USER_BANNED_IN_CHANNEL`, `PRIVACY_PREMIUM_REQUIRED`, and
`ALLOW_PAYMENT_REQUIRED_%d` ("This peer charges %d Telegram Stars per message"): sending there
spends the owner's Stars, a decision of its own
([messages.sendMessage](https://core.telegram.org/method/messages.sendMessage)).

**Read marks.** The API terms forbid "tampering with the 'read' statuses of messages (e.g.
implementing a 'ghost mode')". Reading through the API doesn't mark anything read unless the
service calls `messages.readHistory`; marking read hides the unread counts from the owner, not
marking keeps the senders seeing "unread". Which the service does is open; the terms are the
constraint either way.

### 3. Full impersonation, opt-in

**What it means technically:** the session can call any method the owner's account can, with the
owner's identity; recipients see the owner. Inferred: nothing in an MTProto message marks it as
sent by a program; the `authorization` record of the session (its app name and api_id) shows only
in the owner's own list of devices. Beyond the two uses above, that is:

- reading every chat, channel and group, and the contacts;
- sending, editing, forwarding and deleting anywhere, joining and leaving, reacting, voting;
- the profile, privacy settings, blocking and reporting;
- sessions and security: listing and ending other sessions (held back for 24 hours on a fresh
  session, verified above), the 2FA password, the login e-mail;
- payments: Stars, gifts, paid messages;
- the account itself: `account.deleteAccount`, "Delete the user's account from the telegram
  servers" ([account.deleteAccount](https://core.telegram.org/method/account.deleteAccount)).

**What can't be undone:**

- a message once delivered: notifications and reads have happened, whatever is deleted later;
- `messages.deleteMessages` with `revoke` ("delete messages for all participants");
- leaving a private group or channel without an invitation back; being removed by its admins;
- Stars spent, gifts sent, paid messages;
- reports and blocks others see the effect of; spam reports from recipients, which limit the
  account ([above](#what-gets-accounts-limited-or-banned));
- ending other sessions, changing the 2FA password, deleting the account;
- a ban or freeze of the account for what was sent.

**The switch** is the owner's, and who besides may flip it, and what a session may do with it on,
are #258's. This draft only marks the line: impersonation is a third, separate opt-in, and the
destructive methods above are the ones the trust discussion has to place.

## Risks

- **The account is the owner's real identity.** A ban or freeze loses the owner's Telegram, not a
  bot. Telegram watches unofficial clients ([above](#what-gets-accounts-limited-or-banned)).
- **Spam reports** by people who didn't expect a message: the limit follows the account.
- **A leaked key** is a full login without code or password, until the owner ends the session from
  another device.
- **Prompt injection reaches further:** with groups read, anyone in any of the owner's groups can
  put text in front of a model that may send as the owner. The untrusted marking is the defence
  the project has; trust (#258) decides what such a session may do.
- **Telegram's AI terms** ([above](#content-licensing-and-ai)), shared with secretary mode.
- **Rate limits** are unknown until hit; a backfill that ignores them gets longer waits.
- **The read-status rule** of the API terms (1.4), whichever way read marks go.
- **Library risk:** a young library (mtcute 0.x) on an API whose layer moves; GramJS's archiving
  shows how such projects end.
- **The owner's other devices** see a new session, and a takeout's notice; that is intended, not a
  risk to hide.

## Steps

1. **Check the mechanics** on a throwaway or the Test DCs ([User
authorization](https://core.telegram.org/api/auth), "reserved phone number prefixes for
   testing" on Test DCs): mtcute on Node 24 with a `node:sqlite` driver and no native dependency;
   QR login and phone login with 2FA from a script; that a code sent in a chat is invalidated (as
   documented); whether tapping `tg://login` on the phone works; that Business and MTProto give the
   same message ids; `getHistory` against takeout, and the flood waits each meets.
2. **The service on the host:** `accounts.yaml`, the folder checks, `teleclaude account login` in a
   terminal, the connection to a switchboard, `account-state`, the audit log. No use yet.
3. **The login through the bot:** the dialogue, the QR image, the page for the code and password.
4. **Use 1, backfill:** private chats imported into the secretary record, read by the knowledge
   backfill through its existing seam.
5. **Use 2, reading groups:** the live stream for configured groups, recorded and routed.
6. **Use 2, writing groups,** once #258 says who may.
7. **Use 3, impersonation,** once #258 says who may switch it on and what it allows.

## Assumptions for review

1. The service is per OS user, holding all that user's accounts, like the custodian; the
   alternative is a process per account.
2. Its files follow custody's: `accounts.yaml` with no secret, `accounts/<name>/` mode 700, files
   600, refused when others could read them.
3. It connects to the switchboards as a client, as the custodian is designed to; the switchboard
   never connects out to it.
4. A bot opts in by `user-login:` in its config, and the account's file names the bots it serves:
   both sides say so.
5. The account must be the bot's `owner-id`.
6. Private chats read through the account go into secretary mode's record, marked by source; groups
   get tables of their own.
7. The library is mtcute (`@mtcute/core`, `@mtcute/wasm`) with a `node:sqlite` storage driver.
8. The name: "account service", `teleclaude account`.

## Open questions

1. **Trust** ([#258](https://github.com/zmij/teleclaude/issues/258)): who may read through the
   owner's account, who may send as the owner, who may switch impersonation on, and whether other
   OS users' sessions may hold any of it.
2. **Telegram's AI terms:** whether the owner's own model reading their own chats for them is
   within "ordinary, legitimate, and intended use", or the "deployment" the terms forbid. It is
   already the question for secretary mode; the owner's reading decides.
3. **Business and MTProto together:** keep Telegram Business for the live private chats and use the
   login only for backfill and groups, or let the login take the live private chats too.
4. **Read marks:** mark what the service reads as read, never, or only what a session answered.
5. **Group defaults:** which groups are recorded and routed when `groups:` names none; whether a
   mention routes an unrouted chat.
6. **The login page:** the code and password through a Mini App, a one-shot link, or both; through
   the switchboard in transit, or straight to the service.
7. **Paid messages:** whether sending to a peer that charges Stars is ever done, and on whose word.
8. **The action record:** kept with message retention or longer; which actions the owner hears of
   as they happen.
9. **More than one bot** on one account: allowed, and if so how their uses combine.
10. **Teleproto as the fallback** if mtcute's Node pieces can't be had without `better-sqlite3`.
