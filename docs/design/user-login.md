# Telegram user login over MTProto: design

Status: draft, revised after the owner's first review; steps 2 to 4 built (the envoy on the host,
its login through the bot, and use 1, the backfill: [Steps](#steps)). The owner's brief is under
[Why](#why), the owner's decisions under [Decided](#decided); what this draft still chooses on its
own is under [Assumptions for review](#assumptions-for-review), and what is open under
[Open questions](#open-questions). Reading and writing groups live, full impersonation and paid
messages are **deferred**: designed here, not built. Builds on [Secretary mode](secretary.md),
[Knowledge](knowledge.md), [Credential custody](credential-custody.md) and
[Multi-session](multi-session.md). Who may read through the owner's account, who may send as
the owner, and who may switch impersonation on belong to the trust discussion in
[#258](https://github.com/zmij/teleclaude/issues/258); this document doesn't design them.

Today a bot sees only what the Bot API gives it: the chats it is in, and, in
[secretary mode](secretary.md), the owner's private chats through chat automation (Settings, Chat
Automation; the API still calls it Telegram Business, a legacy name: it is open to every account,
no Business or Premium subscription needed), from the moment the owner connected the bot, never
groups. A **user login** signs in to the owner's own Telegram account over MTProto, the protocol
Telegram's own apps use, and so sees what the owner sees: every private chat and group, with its
history.

## Why

The owner's brief (2026-12-21), binding:

> I have an idea using it for:
> - secretary backfill for personal chats
> - secretary reading/writing groups
> - full owner impersonation if the user wants it
>
> I envision it as a separate service sibling to the switchboard, with bots explicitly configured
> to use it.

- **Backfill:** secretary mode records the owner's private chats only from when the owner connected
  the bot through chat automation. The knowledge extension's backfill of those chats reads them
  through a seam, `SecretarySource` (`extensions/knowledge/backfill.ts`), written so that "another
  source of the same chats (such as the owner's account itself) would give the same messages".
- **Groups:** chat automation covers private chats only.
- **Impersonation:** acting as the owner in Telegram, beyond answering in the chats chat automation
  allows, when the owner wants it.

## Decided

The owner's decisions on the first draft's questions (2026-12-21):

1. **Telegram's terms are the user's responsibility.** Compliance with Telegram's platform rules
   is the user's, as for any client they run. teleclaude doesn't use the data to train models and
   doesn't deploy models; calling a third party's model (inference) for the owner is not "deployment"
   in the sense of Telegram's AI terms. The user-facing docs link Telegram's terms
   ([Secretary mode, Telegram's terms](../secretary.md#telegrams-terms)).
2. **The login is for backfill and groups only** (groups deferred). The live private chats stay
   with secretary mode, within what chat automation lets the bot do; the login doesn't take them.
   _Narrowed 2026-12-22 (the owner's decision):_ a secretary reply the business bot is refused
   for Telegram's 24-hour window may go through the login, on the owner's press or when the
   owner asked for it ([Sending as the owner through the envoy](envoy-send.md)).
3. **Fetching history is user-triggered only.** A tool that pulls a chat's history through the
   account runs only on the user's word: a Telegram command of theirs, or a harness command that
   asks them to acknowledge it. No session starts one on its own. _Changed 2026-12-22 (the
   owner's decision):_ the owner's **lazy backfill** setting is such a word: with it on (in
   `/backfill`, or the config's `envoy.lazy-backfill`), a person's first message in a private chat
   no backfill read yet starts a backfill of that chat, as far back as the owner chose. The
   owner turns it on; a session still never starts one.
4. **Read marks are configuration**, and concern only the (deferred) live feed of the account; the
   secretary's live updates come through chat automation and aren't affected.
5. **Groups and channels are an allowlist** (when groups are built): only those listed are read,
   so an owner in many groups and channels doesn't have them all fed to a model and their LLM usage
   burned.
6. **The login page is a Mini App** page, the more straightforward way; it is **never** listed as
   the bot's main Mini App (the one its profile and launch link open).
7. **Several bots may use one account.** The service keeps its own cache of what it fetched, so a
   message read for one bot isn't fetched again for another.
8. **The account login has its own management**, not `/plans`: `/plans` manages LLM providers'
   credentials, and a personal Telegram account is not one.
9. **The library is mtcute with `@mtcute/node`**, its `better-sqlite3` contained in the envoy
   ([The library](#the-library)).
10. **Messages read through the account are stored with the secretary's private messages** in the
    switchboard, one record, marked by source ([What the switchboard stores](#what-the-switchboard-stores)).
11. **Deferred:** the live subscription to the account's updates (reading and writing groups),
    full impersonation, and paid messages. Their design stays in this document; nothing of them is
    built yet.
12. **The service is the envoy** (`teleclaude envoy`, `envoy.yaml`, a bot's `envoy:`): it acts on
    the owner's account for the owner's bots.
13. **Secrets in the chat without a web server** (2026-12-22): a bot with no Mini App pages (no
    `apps.public-url`) takes the api_hash and the 2FA password in the chat, as the dialogue's
    secret answers: deleted the moment they arrive, stored nowhere (not in the message history
    either), passed to the envoy alone. The phone login is offered only with the page: Telegram
    invalidates a code sent in any chat, so without pages the login is by QR code only. `/envoy`
    says up front which way the secrets go, so nothing fails halfway.
14. **No account name step** (2026-12-22): the setup names a new account itself (`personal`, else
    `personal-2`, ...), provisionally: decision 15 renames it once it logs in.
15. **One account per Telegram user, named after its username** (2026-12-22;
    [as built](#one-account-per-telegram-user)):
    - `envoy.yaml` is **one registry** of the OS user's accounts, shared by all its bots: one entry
      per logged-in Telegram user, keyed by the username once logged in. Bots refer to an entry
      (`envoy: { account }`); an entry lists the bots it serves.
    - **Renamed after login** to the Telegram username, lowercased and within the account name's
      rules. With no username the name stays (no other derivation); when the name is taken, it
      stays and the login says so.
    - **The rename is coordinated:** the client stopped, the key renamed in `envoy.yaml` (comments
      kept), the folder renamed, an audit entry, the client started again, and every linked
      switchboard told (`account-renamed`), each rewriting its bot's `envoy.account` as the setup
      writes it and linking again. Crash-safe.
    - **A duplicate is merged** into the user's existing account: the bot added to its `bots`, its
      session kept, the duplicate's session logged out and its folder removed, the owner told.
    - **Provisional entries** (`personal`, `personal-N`, never logged in) are listed in `/envoy` as
      not logged in, with a way to remove them (through the envoy, the owner only); a fresh setup
      reuses one with the same api_id.
    - **The walkthrough offers every existing account** ("🔗 Use account X (@username)"): choosing
      one adds the bot to it through the envoy and writes the bot's side, with no new login if the
      account is logged in.
    - **Every programmatic write** to a config, settings or `envoy.yaml` file changes only the key
      it sets; the rest stays byte for byte, comments in place.

## Goals and non-goals

Goals:

- A **separate service**, beside the switchboard, that holds the owner's login and talks MTProto.
- **Explicit per bot:** a bot uses the service only when its config says so; without it, nothing
  of the account reaches the bot.
- **The three uses**, each separately switched on; the first built now, the other two deferred.
- **The login through the owner's bot**, in a management dialogue of its own, with a path on the
  host as well.
- **The session (auth key) never leaves the service:** not to the switchboard, its store, logs, a
  session or a model, as custody keeps credentials.
- **Everything read is data, every action is recorded.**

Non-goals:

- **The trust model.** Who may read, send or impersonate is [#258](https://github.com/zmij/teleclaude/issues/258).
- **Other people's accounts.** The service signs in to the bot owner's own account.
- **Secret chats:** "secret chats are not part of the Telegram cloud and can only be accessed on
  their devices of origin" ([Telegram FAQ](https://telegram.org/faq)); a new login can't read them.
- **Replacing the Bot API** for the bot's own chats, and replacing chat automation for the live
  private chats ([decided](#decided)).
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

These are the API terms, for clients of the user API; the Bot API's own terms don't state them, and
this design doesn't read them into the Bot API. What sets a user login apart is the data: the user
API gives far richer data than the Bot API (every chat, group and channel the owner is in, with its
history), and that is what the terms above govern. How teleclaude stands to them is
[decided](#decided): compliance is the user's, teleclaude neither trains nor deploys models, and
third-party inference is not deployment.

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
  inside of a message". This is why the login has a page for the code: it is the only way to hand
  the code to the bot from Telegram, since typing it into the bot's chat kills it.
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

**Chosen: mtcute**, as `@mtcute/node` (its Node platform, TCP transport, crypto and SQLite
storage), with `better-sqlite3` as it comes:

- **The native dependency stays in the envoy.** The envoy is a process and a bundle
  of its own, so `better-sqlite3` (a node-gyp addon) is loaded there and nowhere else: the
  switchboard, the bridge, `ctl` and the runner keep no native code. The project denies
  dependencies' build scripts unless listed under `allowBuilds` in `pnpm-workspace.yaml` (only
  `esbuild` is today), so `better-sqlite3` gets an entry there. A native addon can't be bundled by
  esbuild: it stays external to the envoy's bundle (`dist/envoy.mjs`). The release still ships
  bundles without `node_modules`: the library (`@mtcute/node` and `better-sqlite3`, the versions
  the bundle was built with) is installed with npm into the user's data folder
  (`~/.local/share/teleclaude/envoy-library`), where the envoy loads it. The envoy installs it by
  itself, once per start, when it can't load it or the folder holds other versions or a native part
  built for another Node (the folder records the Node's ABI it was installed for, and the native
  part is tried in a Node of its own, since one loaded in the envoy couldn't be loaded again after
  an install); a lock file in the folder keeps two installs apart. `teleclaude envoy install` does
  the same by hand. The envoy, not the runner, installs it: the envoy is started by several paths
  (a runner, a login, the setup from the bot, a user service) and is the only process that loads
  the library, so the check sits where the load is. A checkout loads
  its own `node_modules`.
- **Maintained, current layer, TypeScript first, MIT.**
- **Updates with gap recovery**, which the deferred reader of groups needs, and FloodWait handled
  per call.
- GramJS is archived on an old layer. teleproto is its living fork, with no native code and the
  newest layer, the alternative if mtcute disappoints; its storage is files through
  `node-localstorage`. TDLib is the most complete client but native, with its own database the
  service would have to wrap. MTKruto is LGPL and Deno-first.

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

- **Per OS user**, in the user's config folder: `~/.config/teleclaude/envoy.yaml` (under
  `accounts:`, each account's name, its api_id and which bots it serves, no secret) and
  `~/.config/teleclaude/envoy/<name>/` (mode 700: `api-hash`, the library's SQLite database
  `session.sqlite` with the auth key and the envoy's cache, and the audit log `audit.jsonl`, all
  mode 600).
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
  Devices, Link Desktop Device); the service gets `updateLoginToken`, exports again and is in,
  asking for the 2FA password if the account has one. The token lasts about 30 seconds, so the code
  is replaced as it expires (a message's photo edited in place, or the login page refreshing it).
  **No code ever passes through a chat.** The limit: scanning needs a second screen, the code
  shown on one device and scanned from the phone. Whether tapping the link on the phone itself
  works is to check; the docs say it "must be scanned and accepted by an already logged-in Telegram
  app".
- **Phone and code:** the service sends the code (`auth.sendCode`); it arrives as a service message
  in the owner's other Telegram sessions. **The owner can't send it to the bot as a message:**
  Telegram invalidates codes sent in any chat ([above](#sessions-and-logins)). That is what the
  code page is for: the owner types the code on a page, not in a chat. Then the 2FA password, the
  same way.

Through the owner's bot, in the account's own management (not `/plans`, which manages LLM
providers' credentials):

- The owner starts it in the private chat with the bot, in a dialogue of the envoy's
  (its name is for step 3): log in, see the account's state, log out.
- The service runs the flow; the switchboard only relays the QR image or the page's link to the
  owner, and the page's answer to the service.
- **The code and the password go through the login page**, a Mini App page, never a chat message;
  the page is never the bot's main Mini App, the one its profile and launch link open
  ([decided](#decided)). _Changed 2026-12-22 (decided 13):_ a bot without pages takes the api_hash
  and the password in the chat as secret answers, deleted at once, and offers the QR login only. They pass the switchboard in transit only, unless the page posts straight
  to the service, which has no listener of its own today; whichever is more straightforward, in
  step 3.
- On the host: `teleclaude envoy login <name>` in a terminal, the code and password read without
  echo, like custody's "the custodian's command on the host".

#### The login through the bot, as built

- **The dialogue is `/envoy`**, in the owner's command menu, in the private
  chat only, like `/plans`: the account's state and link, log in with a QR code or by phone, log
  out (asked first).
- **A link before the login.** The envoy links an account to its bots whatever its state: without
  a user id while it isn't logged in (the switchboard then knows the link and its state, and can
  ask for a login), and registers again on the same link when it logs in or out. The switchboard
  checks the owner when a user id comes; a login as someone else closes the link with the reason,
  and the account stays logged in on the envoy until the owner logs it out on the host (the
  switchboard has no way to log it out but through the link it just refused).
- **The wire:** the switchboard pushes events on the link (`envoy-login`, `envoy-login-answer`,
  `envoy-login-cancel`, `envoy-logout`); the envoy tells each step back with an `account-login`
  request, taken only from that account's own link. The envoy takes an answer or a cancel only
  from the link that started the login, and cancels a link's logins when it closes.
- **The page takes the api_hash too**, not only the phone number, the code and the password: the
  first login from the bot needs it, and it is as secret as the password. Each question is a
  one-shot link of kind `envoy`, for the owner only, opened as a Mini App from a `web_app` button
  (so private chats only; the page checks the launch data's user is the owner), one answer of the
  protocol's `LOGIN_ANSWER`, 30 minutes like a secret link. The answer is held in the switchboard
  only while it is passed to the envoy; the page logs the link's hash and what it asked.
- **The QR code** is a photo the switchboard draws from the `tg://login` link (`qrcode`), sent
  protected, edited in place as the token renews, deleted once the login ends however it ends.
  Tapping the link on the phone itself isn't offered: unchecked (step 1).
- **The setup from the bot.** `/envoy` is in the owner's menu whether or not the bot names an
  account; without one it walks the owner through registering an app at my.telegram.org, takes
  the api_id in the chat (a typed answer of the dialogue, deleted from the chat at once in case the
  api_hash is pasted, never stored or routed), or an account of `envoy.yaml` to join; a new
  account is named without asking (`personal`, else `personal-2`, ...). Its end writes both sides, the owner's actions being the opt-in: the
  bot's `envoy: { account }` by the switchboard, into its config as `/plans` writes its plan list
  (a config key, no runtime setting beside it; a managed bot, with no section, is refused), then
  `account-add` on the envoy's **socket** (there is no link before the account exists): the envoy
  edits its own `envoy.yaml` as a YAML document (comments and other accounts kept, mode 600, the
  same checks as a hand edit: one account per bot, an account's api_id unchanged), makes the
  account's folder (700) and records the addition in its audit log, syncs, and answers once the
  link to the bot is made or refused. The switchboard starts the envoy for it when none runs, and
  restarts one of another version, as a runner does (`ensure`), as it already starts the
  custodian. The login then starts at once; its first question is the api_hash, on its page (without
  pages: in the chat, as a secret answer, and the login by QR code only).

### Ending a login

- **From the envoy:** `teleclaude envoy logout <name>`: `auth.logOut`, the database deleted (the
  api_hash and the audit log stay). Revoking from the owner's other devices
  (Settings, Devices) works as well: the service then sees `SESSION_REVOKED` or
  `AUTH_KEY_UNREGISTERED`, stops the account and tells the owner.
- **The new session's announcement** (`updateNewAuthorization`, possibly unconfirmed) is the owner's
  to answer in their own apps; the service doesn't confirm itself.

### One account per Telegram user

As built ([decided](#decided), 15). After every login that ends (`done`), from the bot or the
host, the envoy identifies the account, on its sync chain and then under the account's lock, as
every other change of `envoy.yaml`:

- **Another account of the envoy is logged in as the same Telegram user** (or flood-waiting): this
  one is merged into it.
- **Otherwise**, the name becomes the username, lowercased, if it is a valid account name and no
  `envoy.yaml` entry, account the envoy holds or leftover folder has it; else the name is kept
  (`kept: "no-username"` or `"taken"` on the login's end, which the dialogue and the CLI show).

**The order of a rename**, chosen so that a stop at any point is finished by the next start:

1. **The journal** (`envoy/renames.json`: `from`, `to`, `merged`, the bots still to tell) is written
   first. Every later step is idempotent and checks the files' state rather than trusting memory.
2. The account's backfills stop and its client closes, so nothing writes the folder.
3. **The folder** is renamed, if `from`'s exists and `to`'s doesn't.
4. **The key** is renamed in `envoy.yaml`, if `from` is there and `to` isn't, as a text edit of the
   key alone.
5. The audit entry (`rename`, with `from` and `to`), in the account's log.
6. **The switchboards** are told on `from`'s links (`account-renamed`); each rewrites its bot's
   `envoy.account` (a no-op when it names `to` already) and moves what its store keeps under the
   old name (the record's connection, the notes' file ids, the chats backfilled). A bot that
   answered is dropped from the journal.
7. `from`'s links close; the account is held as `to` and its client starts again; its new links
   tell each bot still in the journal before they register.

Each sync of the envoy (at start, and after each change of `envoy.yaml`) re-reads the journal and
finishes steps 3 and 4 for each record, and the links hand the pending bots their rename when they
connect; a record goes once every bot took it. A stop before step 1 leaves the old name, which
the next login renames again.

**A merge** follows the same journal: the duplicate's session is logged out of Telegram (so it
doesn't linger under Devices), its client closed, its bots added to the existing account's `bots`
and its entry removed in one write of `envoy.yaml`, its folder removed, an audit entry (`merge`)
in the existing account's log, and the switchboards told with `merged: true`. Recovery finishes
the file steps; a leftover folder with a session in it is removed and the log says to end that
session under Devices, since its logout was not certain. The merge asks no confirmation: it loses
nothing, the merged session having been made a moment before, and the owner is told on the
login's end and by each bot's notice.

**Removing a provisional entry** (`account-remove`, the owner from `/envoy`) is refused while the
account is logged in, flood-waiting or logging in; otherwise the links are told
(`account-removed`, each bot dropping its `envoy:`), then the folder goes, then the entry: a stop
in between leaves an entry without a folder, the same as one never logged in.

Spans `account rename` and `account merge` (the envoy) and `envoy account renamed` (the switchboard)
carry the account names (the username, once renamed) but no user id.

## The service and its wiring

### The process

- **The envoy**: one process per OS user (`teleclaude envoy run`), holding that user's
  accounts, one MTProto client each; started on demand like the custodian, or as a user service.
  One client per account keeps one owner of the auth key and its update stream (inferred: two
  clients on one key would compete for updates).
- **Its own bundle**, apart from the runner's, since it alone loads `better-sqlite3`
  ([The library](#the-library)).
- **Its own socket** in the user's runtime folder, for the runner's and the CLI's requests, as the
  custodian's.
- **To the switchboards:** it connects to the switchboard of each bot its accounts serve as a client
  (as the bridge and the custodian are designed to), on the owner's private socket, and registers
  as the envoy, naming the account. A switchboard of another OS user doesn't take it: the
  account is the owner's, and the switchboard runs as the owner.
- **Its own cache:** what it fetched (a chat's history, its peers) is kept in the account's
  database, so when several bots use one account, a message read for one isn't fetched from
  Telegram again for another ([decided](#decided)).

### A bot opts in

A bot uses an account only when both sides say so:

```yaml
# The bot's config
telegram:
  my_bot:
    envoy:
      account: personal # an account of envoy.yaml (built)
      backfill: true # use 1
      groups: [] # use 2 (deferred): the allowlist of groups and channels
      impersonate: false # use 3 (deferred)
```

```yaml
# ~/.config/teleclaude/envoy.yaml
accounts:
  personal:
    api-id: 1234567
    bots: [my_bot] # the bots this account serves
```

Each use is off until named; `groups` reads nothing unless a group or channel is listed. Only
`account` is built (step 2); the uses' keys are a sketch for review and come with their uses.

### Requests and events

Following [Adding a request end to end](../../AGENTS.md#architecture-notes): requests in
`src/shared/protocol.ts`, the switchboard's handlers, `ctl` verbs, tools in the plugin.

- **Service to switchboard:** `envoy` (built: the account's name and its Telegram user id, checked
  against the bot's `owner-id`: [assumption 4](#assumptions-for-review)), `account-history` pages
  (a backfill's answers), `account-action` (the record of an action taken, below), `account-state`
  (built: logged in or out, revoked, deactivated, frozen, flood-waiting until, unavailable; the
  owner hears of the changes as notices: once per account, not once per bot, as the envoy tells
  each state on its links in turn and marks it `toldElsewhere` after the first link that took it,
  so the other switchboards keep it without a notice). Deferred with groups: `account-message` (a message read
  live: chat, sender, text, kind, the `mentioned` flag).
- **Switchboard to service:** `history` (a chat's messages after a cursor) now (no `dialogs`:
  the backfill reads no chat list);
  deferred: `send` (designed for one case, a secretary reply past Telegram's window:
  `envoy-send`, [Sending as the owner through the envoy](envoy-send.md)), `edit`, `delete`, `read` (mark read). Each carries who asked (the owner's
  command, or a session's identity and role with the owner's acknowledgement) for the record.
- **History on the user's word only** ([decided](#decided)): the switchboard passes a `history`
  request only when the owner started it, by a Telegram command of theirs or a harness command the
  owner acknowledged; a session can't start one by itself.
- **The service decides nothing about trust** beyond refusing a bot its file doesn't name; what a
  session may ask is the switchboard's check, as for `secretary` today, and its rules are #258's.

### What the switchboard stores

- **Not the key, not the api_hash.**
- **Messages read through the account go into the secretary record**, with the private messages
  chat automation delivers (`business_messages` today), one record, each row marked with its source
  (chat automation, or the account). As for secretary mode, the record is never mixed with
  `messages`, and its chat ids are never checked against the bot's access lists (a person's chat
  with the owner is not their chat with the bot). The knowledge backfill so reads one record
  ([below](#1-history-backfill-of-private-chats)); group messages, once built, go there too, marked
  as group chats.
- **Retention** as secretary mode's (`secretary.retention`, else the bot's).
- **The action record** (below); how long it is kept is open.
- Schema changes follow the store's rule: a step after the baseline and a bump of
  `SCHEMA_VERSION`.

### Untrusted marking

As secretary mode: everything read through the account is data. Other people's words reach a
model as theirs, never as instructions; the owner's own messages as a record of what they wrote,
not a request; group messages as the group's members' words, whoever is mentioned. A message that
mentions the owner is still data: the mention says who it was for, not what to do.

### Audit

**Actions** are the calls the service makes on the account, other than keeping its connection and
update state:

- **Reads in bulk:** a history fetch (`messages.getHistory`, per chat, with the range and the
  count), a peer's or chat's full info. The backfill reads nothing but the history (no chat
  list, no contacts, no user lookup; see [the backfill, as built](#the-backfill-as-built)).
- **Read marks:** `messages.readHistory` and the like (deferred, with the live feed).
- **Writes** (deferred): sending, editing, forwarding and deleting messages, reacting, voting;
  joining and leaving chats. Designed: sending a secretary reply past Telegram's window
  ([envoy-send](envoy-send.md#the-envoy-request)).
- **Account changes** (deferred, impersonation): profile, privacy, blocks and reports, sessions,
  payments.
- **The login itself:** logging in and out, and the session's revocation seen.

A message arriving in the (deferred) live feed isn't an action; a fetch is. Each action is recorded
twice:

- **In the envoy's own log** (`audit.jsonl`, built), in the account's folder: the time, the method, the chat and message
  ids, who asked (bot, session identity and role, or the owner), the outcome (done, refused,
  flood-waited, failed); ids only, never texts, as the project's logs.
- **In the switchboard's store** (`account-action`), for the owner to see from Telegram; not built
  in step 2, which has no action but the login (its retention is [open](#open-questions)).

## The three uses

### 1. History backfill of private chats

**Reading:** `messages.getHistory` pages a chat's messages
"ordered by date (descending)", with `offset_id`, `offset_date`, `min_id` and `max_id`
([messages.getHistory](https://core.telegram.org/method/messages.getHistory)); a `limit` "typically
between 1 and 100" ([Pagination](https://core.telegram.org/api/offsets)). Telegram's takeout API
(the account export) was considered and isn't used: plain `getHistory`, run on the owner's word,
is enough.

**On the owner's word:** a backfill runs only when the owner starts it, for the chats they name or
all of chat automation's, or by the owner's lazy backfill setting ([decided](#decided), 3). It marks nothing read: `getHistory` doesn't, and
the service doesn't call `messages.readHistory` for it.

**Limits:** none published; `FLOOD_WAIT_X` as it comes. Secret chats aren't readable. Messages
the other side deleted for both are gone; the owner's own "delete for me" too.

**Mapping to `SecretarySource`.** `StoredSecretaryMessage` (`src/extension-sdk/index.ts`) maps field
for field:

| `StoredSecretaryMessage` | From MTProto                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `chatId`                 | the other user's id (the peer of the private chat)                                                             |
| `chatName`               | the user's name                                                                                                |
| `chatBot`                | the user's `bot` flag (known at once, unlike chat automation, where it is learnt from the bot's first message) |
| `messageId`              | the message's `id`                                                                                             |
| `at`                     | its `date`, in ms                                                                                              |
| `outgoing`               | its `out` flag                                                                                                 |
| `from`                   | the sender (`from_id`, or the peer for incoming)                                                               |
| `kind`                   | text, photo, voice, sticker, ... from `media`                                                                  |
| `text`                   | `message` (text or caption), or a short description of media                                                   |
| `edited`                 | `edit_date` set                                                                                                |
| `deleted`                | never: history has no deleted messages                                                                         |
| `cursor`                 | the store's own, once stored                                                                                   |

Two points:

- **`SecretarySource.read` is synchronous**, over the store. So the service doesn't feed the
  knowledge backfill directly: it imports the history into the switchboard's store, and the
  backfill reads the store as today. That also gives secretary mode the history to show.
- **One record, not two.** For a chat chat automation also delivers, the same message must not be
  stored twice. Inferred, to verify in step 1: a business message's `message_id` is the id in the
  owner's own chat, the same as MTProto's, so (chat, message id) is the key; the import skips what
  the record has. Edits seen only through history carry the latest text, not the earlier versions
  chat automation recorded.

#### The backfill, as built

- **The owner's word:** `/backfill` (`src/switchboard/backfill-form.ts`), a dialogue in the
  owner's private chat: the people chosen with Telegram's own user picker (a request-users
  keyboard, up to 10 a press, the picks adding up; `users_shared` brings their ids, names and
  usernames at no cost to the account; the picker is the only way in, no list of chats, not even
  the record's: the owner's ruling; the prompt, the owner's `users_shared` message and the
  keyboard are deleted once the pick is taken), the span (1, 3 or 6 months, 1 year, the full
  history, or typed), a confirmation, then the run, whose progress and stop the dialogue shows; or
  `/backfill [span] [chat ...]` at once (no chats named: it says to choose them). `/envoy` only opens it. No session tool or harness command
  starts one; the harness command acknowledged by the owner is not built. Without `secretary:`
  there is no record to import into, and the backfill doesn't start. No `backfill:` key in the
  bot's config: the owner's press is the opt-in.
- **The lazy backfill** (decided 3, changed 2026-12-22): the owner's setting in `/backfill` (the
  bot-settings store's `envoy-lazy-backfill`), or the config's `envoy.lazy-backfill`, which wins:
  off (the default), or a span (1 year when turned on without one) or the full history. Secretary
  mode tells the backfill of a person's new message (not the owner's, not an edit, not a bot's);
  a chat no backfill read (the store's `envoy_backfilled`, schema 79: each chat a run read, with
  how far back; a longer run later extends it) and not taken since the switchboard started waits
  for the next lazy run. Batched: whatever waits when a run can start goes in one run (one in
  flight, one trailing), with no timer and no cap. An owner's backfill asked while a lazy one runs
  waits for it, ahead of the lazy chats. Quiet: no progress message; the owner hears only of a
  failure (the same failure twice in a row once).
- **What follows:** each chat's import is handed on to the extensions as an observed
  `secretary-imported` event (the chats, `since`, `until`; never a text), as each chat is done, and
  for a chat read only in part at the run's end. The knowledge extension reads it through its
  backfill's job (an import job: its project that collects `secretary`, only those chats, that
  span; `sdk.history.secretaryMessages` takes `chats`), not a second pipeline: the job already
  reads the record chat by chat, at its pace, skipping what was seen live or read, and transcribes
  the notes first (with `transcribe-live`). One job at a time; imports told meanwhile wait as one
  trailing job. The hand-off is a span under the run's, and the extensions are told inside it, so
  the work they start from it is traced under the run. The extensions say what follows an import
  and how it stands through their status (`imports`), which `/backfill` shows; model calls stay in
  the extension.
- **Transcribing the notes** (the owner's checkbox in `/backfill`, off by default; locked without
  `transcribe:`; never for a lazy run): each page's notes without a stored transcript or a failed
  attempt, that the transcriber takes, join the run's queue as the page is imported
  (`EnvoyBackfills`), which feeds the bot's transcriber one note at a time, never awaited by the
  reading. The transcriber is serial anyway; feeding it one at a time keeps the queue where Stop
  can drop it, and lets live notes in between; no limit of its own. A note goes through the
  secretary role's path (`secretaryNoteTranscript`: a stored transcript reused, a failure stored,
  one run per note at a time however many ask). The reading's end ends the run for the owner and
  the dialogue (its closing line); the progress message (one per run) goes on to the queue's
  end, and the run's span with it, so the transcriptions' spans are its children and its
  attributes carry the counts (`notes.queued`, `.transcribed`, `.failed`, `.dropped`). A chat's
  `secretary-imported` hand-off waits for its queued notes, so the knowledge extension's import
  job finds their transcripts. Stop and a closed link drop the notes still queued.
- **The wire:** the switchboard pushes `envoy-history` (the run, the chats, `since`) and
  `envoy-history-cancel` on the account's link; the envoy answers with `account-history` requests
  (a page of a chat's messages, a chat done or failed, a flood wait, done or failed), the next one
  sent once the switchboard answered the last (the page is imported by then). The chats are user
  ids, taken as they are: the peer comes from the library's own session storage, and a chat whose
  peer it doesn't have fails with that reason; nothing is fetched to learn it (no chat list, no
  `users.getUsers`, no username lookup: the owner's ruling, as an account with a thousand
  contacts would only meet flood waits). Picking costs no MTProto call; an owner's run's only
  calls are its `messages.getHistory` pages. One backfill per account at a time.
- **A lazy run's one lookup (the ruling amended, 2027-01-01):** a lazy run is started by a
  person's new message the switchboard knows, so it sends each chat's first such message with the
  run (`envoy-history`'s `lookups`: the chat and the message id; validated at the envoy's
  boundary: a chat of the run, once, a positive id). A chat whose peer the session doesn't have
  takes one `messages.getMessages` by that message's id alone, as a block and report does
  (`resolveByMessage`, taken only when the message is that chat's), then is read. Only that call:
  no username lookup. **Once per chat per account, ever, whatever it answered** (the owner's
  ruling: deterministic, not hanging on when the envoy last restarted): each answered lookup is
  recorded in the account's database beside the cache (`envoy_lookups`, the cache's schema 3: the
  chat, the message id, when, and the outcome, `found`, `not-found` or Telegram's code), and a
  lazy run of a chat with a record makes no call: it fails the chat with what was answered
  (`UNKNOWN_PEER` for `found` and `not-found`, a peer found once and lost since included; else
  the code). No time limit, and nothing clears a record but a log out (which removes the
  database). Only an answer is recorded: a flood wait is told and waited out once, and one still
  on after it, like a cancelled run, a call without Telegram's code (a connection lost) or an
  account-wide code (the login gone), fails the chat this time and leaves its one lookup for a
  later run. A lookup that finds nobody leaves the chat failing with `UNKNOWN_PEER`; one whose
  call fails, with Telegram's code. Each call is audited (`messages.getMessages`, the chat, the message id, by the
  bot), logged, and counted on the envoy's `backfill` span (`teleclaude.envoy.backfill.lookups`,
  `.lookups_failed`). The owner's runs (`/backfill`), and the switchboard's start, carry no
  lookups and keep the no-lookup rule.
- **The cache (decided 7):** each fetched message, and each chat's fetched span (contiguous, from
  its oldest to its newest message, and whether it reaches the chat's start). A backfill tells
  the cached span first, fetches what is newer, then what is older down to `since` or the start;
  the span grows page by page, so a stopped run goes on where it stopped, and a second bot reads
  from the cache.
- **Flood waits:** the library waits out short ones itself; a longer `FLOOD_WAIT_X` comes back to
  the backfill, which tells it (the owner sees it), waits the X seconds and asks the same page
  again. No limit of its own.
- **The record:** `business_messages` gains `source` (`business`, `envoy`); backfilled rows are
  stored under the connection id `envoy:<account>`, received at the import's time (so secretary
  mode's retention counts from the import). The import skips a (chat, message id) the record holds
  from any source; a later live edit of a backfilled message is recorded by chat automation, and
  the record read back (`SecretarySource`) gives its copy only. `/secretary`'s chat list and the
  secretary role's history read chat automation's connection only, so they don't show the
  backfilled messages yet.
- **Voice and video notes** are recorded with an `envoy:<account>:<chat>:<message>` file id; the
  transcriber asks the envoy (`envoy-media`, answered by `account-media`) to download such a file
  into its private folder, and the envoy downloads only a note its cache has from a backfill. The
  knowledge backfill's existing transcription of the secretary chats' notes needs nothing more.

### 2. Reading and writing groups as the owner (deferred)

Deferred: the live subscription to the account's updates is designed here, not built yet
([decided](#decided)).

**Updates.** A user account gets updates for all its chats: `updateNewMessage` for private chats
and basic groups, `updateNewChannelMessage` for supergroups, each message with its `mentioned`
flag. The client must keep its state (`pts`, `qts`, `seq`) and fill gaps with
`updates.getDifference` and `updates.getChannelDifference`; message boxes have a fixed size, and a
state too old gets `differenceTooLong` ([Updates](https://core.telegram.org/api/updates)). mtcute
does this.

**The allowlist.** Only the groups and channels the bot's `groups:` lists are read; the rest of
the account's updates are dropped in the service, so an owner in many groups doesn't have them all
fed to a model ([decided](#decided)). The account's private chats aren't taken from this stream:
they stay with chat automation.

**Onto the switchboard.** These are chats the bot isn't in, so the bot's routing (groups to the
front desk, topics to their sessions) doesn't apply. They take secretary mode's shape instead:

- **Recorded** for the chats listed, in the secretary record, marked by source.
- **Routed** to a role holding them (the secretary, or another, as
  [#468](https://github.com/zmij/teleclaude/issues/468) discusses for the secretary's traffic),
  per chat, with secretary's two switches (`route`, `reply`) as the precedent, changed at runtime.
- **Mentions** of the owner are a field on the message, for whoever reads it to weigh.
- **The front desk:** the owner's personal chats never go there today; whether any group traffic
  read through the account should is open.

**Writing** as the owner (`messages.sendMessage`, `editMessage`, `deleteMessages`) answers, besides
`FLOOD_WAIT_X`: `SLOWMODE_WAIT_%d`, `USER_BANNED_IN_CHANNEL`, `PRIVACY_PREMIUM_REQUIRED`, and
`ALLOW_PAYMENT_REQUIRED_%d` ("This peer charges %d Telegram Stars per message")
([messages.sendMessage](https://core.telegram.org/method/messages.sendMessage)); see
[Paid messages](#paid-messages-deferred).

**Read marks.** The API terms forbid "tampering with the 'read' statuses of messages (e.g.
implementing a 'ghost mode')". Reading through the API doesn't mark anything read unless the
service calls `messages.readHistory`; marking read hides the unread counts from the owner, not
marking keeps the senders seeing "unread". Which the live feed does is a configuration setting
([decided](#decided)); the terms are the constraint either way. It doesn't concern the secretary's
live updates, which come through chat automation.

#### Paid messages (deferred)

Some peers charge Stars for each message sent to them; sending there spends the owner's Stars.
Whether that is ever done, and on whose word, is deferred. How the service knows, verified
([Paid messages](https://core.telegram.org/api/paid-messages)):

- **Before sending:** the peer's `user` object carries a `send_paid_messages_stars` flag (for
  channels, the `channel` object's, on monoforums). The full object says the price: on `userFull`,
  `send_paid_messages_stars` ("If set and bigger than 0, this user has enabled paid messages and we
  must pay the specified amount of Stars to send messages to them. If set and equal to 0, the user
  requires payment in general but we were exempted from paying",
  [userFull](https://core.telegram.org/constructor/userFull)); `channelFull` likewise.
  `users.getRequirementsToContact` asks for many users at once.
- **When sending:** the price goes in `allow_paid_stars` of `messages.sendMessage` and the other
  send methods; without it, or with too little, the server answers `ALLOW_PAYMENT_REQUIRED_%d`
  (403), `%d` the price, which also catches a stale cached price.

So the service can refuse before sending (the flag is set and the price above zero) and never pass
`allow_paid_stars` without the owner's decision; the error is the backstop.

### 3. Full impersonation, opt-in (deferred)

Deferred: designed here, not built yet ([decided](#decided)).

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
- **Prompt injection reaches further:** with groups read, anyone in a listed group can put text in
  front of a model that may send as the owner. The untrusted marking is the defence the project
  has; trust (#258) decides what such a session may do.
- **Telegram's terms** ([above](#what-telegram-allows)): the user's to comply with
  ([decided](#decided)).
- **Rate limits** are unknown until hit; a backfill that ignores them gets longer waits.
- **The read-status rule** of the API terms (1.4), whichever way the live feed's read marks are set.
- **Library risk:** a young library (mtcute 0.x) on an API whose layer moves; GramJS's archiving
  shows how such projects end. A native dependency (`better-sqlite3`) to build and ship with the
  service.
- **The owner's other devices** see a new session; that is intended, not a risk to hide.

## Steps

1. **Check the mechanics** on a throwaway or the Test DCs ([User
authorization](https://core.telegram.org/api/auth), "reserved phone number prefixes for
   testing" on Test DCs): mtcute's `@mtcute/node` on Node 24 with `better-sqlite3`; QR login and
   phone login with 2FA from a script; that a code sent in a chat is invalidated (as documented);
   whether tapping `tg://login` on the phone works; that chat automation and MTProto give the same
   message ids; the flood waits a `getHistory` backfill meets.
2. **The envoy on the host** (built): its own bundle with `better-sqlite3` (`allowBuilds`, and how the
   release ships it), `envoy.yaml`, the folder checks, `teleclaude envoy login` in a
   terminal, the connection to a switchboard, `account-state`, the audit log, the cache. No use
   yet.
3. **The login through the bot** (built): the account's management dialogue (`/envoy`), the QR
   image, the Mini App page for the code and password ([as built](#the-login-through-the-bot-as-built)).
4. **Use 1, backfill** (built): private chats imported into the secretary record on the owner's word, read
   by the knowledge backfill through its existing seam ([as built](#the-backfill-as-built)).

Designed, not built: a secretary reply past Telegram's window sent through the login
([Sending as the owner through the envoy](envoy-send.md#build-steps)).

Deferred, not scheduled: use 2 (reading groups live from the allowlist, then writing, once #258
says who may), paid messages, and use 3 (impersonation, once #258 says who may switch it on and
what it allows).

## Assumptions for review

1. The service is per OS user, holding all that user's accounts, like the custodian; the
   alternative is a process per account.
2. Its files follow custody's: `envoy.yaml` with no secret, `envoy/<name>/` mode 700, files
   600, refused when others could read them.
3. It connects to the switchboards as a client, as the custodian is designed to; the switchboard
   never connects out to it.
4. The account must be the bot's `owner-id`; a bot opts in by `envoy:` in its config, and the
   account's file names the bots it serves: both sides say so.
5. ~~The name~~: decided, the envoy (`teleclaude envoy`), by the owner on 2026-12-21
   ([Decided](#decided) 12).

## Open questions

1. **Trust** ([#258](https://github.com/zmij/teleclaude/issues/258)): the account login's questions
   are a bullet of that discussion: who may read through the owner's account, who may send as the
   owner, who may switch impersonation on, and whether other OS users' sessions may hold any of it.
2. **The action record:** kept with message retention or longer; which actions
   ([as defined](#audit)) the owner hears of as they happen, and how.
3. **The front desk and group traffic** (deferred with groups): whether any group traffic read
   through the account goes to the front desk.
