# Mini Apps

A session can build small web apps and have the bot serve them: the agent writes a few files,
publishes them in one tool call, and the person opens the app in a browser (or Telegram's in-app
browser). After the first visit a reload shows each new version, so prototyping is a loop of
"publish, reload, ask for the next change". Beside these **scratch apps**, **permanent apps** are
declared in the config and served from folders.

So far ([#153](https://github.com/zmij/teleclaude/issues/153), parts
[#154](https://github.com/zmij/teleclaude/issues/154),
[#155](https://github.com/zmij/teleclaude/issues/155),
[#156](https://github.com/zmij/teleclaude/issues/156) and
[#157](https://github.com/zmij/teleclaude/issues/157)): static files, `static-json` routes,
**server code** that answers the app's own routes and keeps [its data](#your-apps-data) in a
database of its own, **model routes** that triage, a helper agent or the session answers, and
**live events** pushed to open pages. Apps also open **inside
Telegram** as Mini Apps ([#160](https://github.com/zmij/teleclaude/issues/160)): from a private
chat, from `app` buttons in any message and the chat's menu button, and in groups through a direct
link; and an app can run **sandboxed**, out of the other apps' reach. The design is in
[design/apps-sdk.md](design/apps-sdk.md).

- [Quick start: from a folder to a button in a group](#quick-start-from-a-folder-to-a-button-in-a-group)
- [Setting it up](#setting-it-up)
- [Publishing](#publishing)
- [Opening an app: entry links](#opening-an-app-entry-links)
- [Opening an app inside Telegram](#opening-an-app-inside-telegram)
  - [App buttons and the menu button](#app-buttons-and-the-menu-button)
- [Log In with Telegram](#log-in-with-telegram)
- [Direct links: apps in groups](#direct-links-apps-in-groups)
  - [An app's own direct link](#an-apps-own-direct-link)
- [Sandboxed apps](#sandboxed-apps)
- [Who may open an app](#who-may-open-an-app)
- [The manifest](#the-manifest)
- [Your app's data](#your-apps-data)
- [Routes](#routes)
- [Model routes](#model-routes)
- [Live events](#live-events)
- [Rooms](#rooms)
  - [Direct connections](#direct-connections)
- [Bot commands that open an app](#bot-commands-that-open-an-app)
- [Permanent apps](#permanent-apps)
- [Lifetime](#lifetime)
- [The client library](#the-client-library)
- [Security](#security)

## Quick start: from a folder to a button in a group

What it takes, end to end, for an app everyone in a group opens inside Telegram. Agents follow
the longer recipe in the skill, [skills/telegram/mini-apps.md](../skills/telegram/mini-apps.md);
two tested apps, `hello` and `dice`, are in
[teleclaude-examples](https://github.com/zmij/teleclaude-examples/tree/master/apps).

1. **Once, for the bot** (the owner):
   1. `apps: { public-url: https://example.com/tlc }`, behind a tunnel, as in
      [Setting it up](#setting-it-up).
   2. In @BotFather, enable the bot's **main Mini App** with the URL
      `https://example.com/tlc/_tc/launch`.
   3. Add `direct-link: main-app` under `apps:` ([Direct links](#direct-links-apps-in-groups)),
      and restart the switchboard.

   Nothing else needs BotFather: every app goes through this one main Mini App. (Only an
   [app's own direct link](#an-apps-own-direct-link), which is optional, is made there too.)
2. **The app** (the session writes it): a folder with `index.html`, which loads
   `https://telegram.org/js/telegram-web-app.js`, then `app.js` as a module (no inline scripts).
   `app.js` imports `connect` from `/tlc/_tc/sdk/teleclaude.js`
   ([the client library](#the-client-library)). Add an `app.json` for the title, the files and
   [routes](#routes).
3. **Publish:** `app_publish` with the folder, an `id`, and `access: {"chats": [<group id>]}`
   for the group's members ([who may open an app](#who-may-open-an-app)).
4. **The button:** `send` to the group with `buttons: [[{"text": "Open", "app": "<id>"}]]`. Every
   member who taps it gets the app inside Telegram, checked against its access as they open it.
   In a private chat the same button opens it directly ([app buttons](#app-buttons-and-the-menu-button)).
5. **Iterate:** keep the app open, edit the files, and publish again with the same `id` **and
   `access`**. A publish without `access` makes the app owner-only, unless `app.json` sets it.
   Pages that `connect({ reload: "auto" })` reload into the new version by themselves.

## Setting it up

Apps are served by the [webhook listener](watch.md#webhooks) of one bot, behind a tunnel that
gives it a public HTTPS address. Add `apps:` next to that bot's `webhooks:`:

```yaml
telegram:
  my_bot:
    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
    apps:
      public-url: https://example.com/tlc # what the tunnel serves base-path as
```

`public-url` must be HTTPS (session cookies are `Secure`). With the setup above an app mounted at
`/proto/cats/` is at `https://example.com/tlc/proto/cats/`. `apps:` may also be in the bot's
settings file; `webhooks:` stays in `config.yaml`. Restart the switchboard after changing either.

Optional limits: `max-apps` (scratch apps at once, default 30), `max-app-bytes` (the files of one
version, default 20MiB) and `unused-after` (see [Lifetime](#lifetime)). (`storage-bytes` is no
longer used: [apps keep their own data](#your-apps-data); a config that still has it loads, with a
warning.) `direct-link` turns on
[direct links](#direct-links-apps-in-groups), which open apps from groups.

## Publishing

`app_publish` takes the absolute path of a folder and copies its files into a new version, served
at the app's **mount**:

- the same `id` again replaces the app (create or replace in one call); an unchanged folder is a
  no-op that says so. A republish keeps the app's `access`, `expires`, `title` and `isolation`
  unless the call or `app.json` gives new ones (the call wins over `app.json`, which wins over the
  previous version; `isolation` comes from `app.json` only, as `app_publish` takes none), as it
  keeps the mount; the result says when access, expiry or sandbox isolation was kept. A discarded
  app starts afresh;
- `mount` is any path you choose, such as `/proto/cats/` (lower case, starting and ending with `/`,
  up to 6 segments); without one the app gets `/apps/<id>/`. Mounts can't nest (`/proto/` and
  `/proto/cats/` can't both exist), and `/webhooks/`, `/health` and `/_tc/` are teleclaude's.
  Publishing at a mount another scratch app holds needs `replace: true`, which discards that app;
  a permanent app's mount can't be taken. Moving an app ends its app sessions and links;
- the files are a **snapshot**: changing or deleting files in the folder afterwards changes nothing
  until the next publish. Every file is served with `Cache-Control: no-store`, so a reload always
  shows the current version.

Without a manifest every allowed file is published: `.html .js .mjs .css .json .svg .png .jpg .jpeg
.gif .webp .ico .woff2 .txt .map`. Dotfiles, dot folders, `node_modules`, symlinks and other
extensions are left out (the result lists them); `app.json` itself is never served. Names may use
letters, digits, `.`, `_` and `-`. At most 500 files.

`apps` lists the apps (mounts, URLs, versions, access, last use, when an unused one goes);
`app_discard` discards a scratch app: its URL answers 410, its links and app sessions end, and its
command goes.

## Opening an app: entry links

An app's URL alone opens nothing but a short page saying to ask for a link (and, where the bot has
it set up, offering to [log in with Telegram](#log-in-with-telegram)). People get in through an
**entry link** the bot sends them:

- the session asks with `app_link` (`user_id` defaults to the owner); the switchboard sends a button to
  the person's private chat, or ephemerally in a group when `chat_id` names one. The link **never
  reaches the session**, a tool result or the logs;
- a link works **once**, for **10 minutes**, for that person and that app only;
- opening it signs that browser in to that app, an **app session** (a browser's sign-in, not a
  Claude session): a session cookie scoped to the app's path,
  `HttpOnly; Secure; SameSite=Strict`, valid 24 hours since last use and at most 7 days. Restarts
  don't sign people out.

So the loop is: publish, `app_link` once, then publish again and reload as often as you like.
A person gets at most 5 links an hour (the owner 30).

## Opening an app inside Telegram

In a private chat the link message has two buttons: **Open** with the app's title opens the app as a
Telegram Mini App, in Telegram itself, and **Open in browser** is the entry link above. A link
with a `param` has only the entry link, since a Mini App button can't carry one of ours. In a
group the link stays an entry link (Telegram allows Mini App buttons only in private chats), unless
the bot has a [direct link](#direct-links-apps-in-groups).

The Mini App button points at the app's own URL. Opened there without a session, the page signs
in with Telegram's launch data (`initData`, which Telegram signs with the bot's token):

- it posts it to `<mount>_tc/auth`, which checks the signature as Telegram specifies, refuses data
  older than an hour (or more than 5 minutes ahead), and binds a link launch's `start_param`
  (`<id>` or `<id>__<param>`, the param starting with a
  [link token](#links-that-know-their-chat) when the bot posted the link) to that app;
- access is decided as for an entry link, for the Telegram user in the data, and the session is
  the same kind: 24 hours since last use, at most 7 days. Its cookie is
  `HttpOnly; Secure; SameSite=None; Partitioned`, because Telegram Web opens Mini Apps in a frame;
  writes still need `X-Teleclaude: 1` from the app's own origin;
- then the page reloads into the app, keeping the launch data for the app's own
  `telegram-web-app.js`. The button keeps working: each launch signs in again.

The client library does the same when the page itself is served without a session (`connect()`
posts `Telegram.WebApp.initData` before asking `whoami`), and `whoami` says `telegram: true` for
a session from a launch. Sign-ins are limited to 20 a minute per address per app. No BotFather
step is needed for this; nothing is sent to Telegram but the button.

### App buttons and the menu button

Any message the bot sends can carry a button that opens an app: an `app` button in `buttons`
(`send`, `send_media` and `edit`, and code commands), next to callback, link and copy buttons:

```json
[[{ "text": "Open the board", "app": "board" }]]
```

- In a private chat it is a Mini App button: the app opens inside Telegram and signs in from the
  launch data, as above.
- In a group, where Telegram allows no Mini App buttons, it is the app's
  [direct link](#direct-links-apps-in-groups) when the bot has one: a `t.me` button anyone there
  may tap, which opens the app inside Telegram, each person checked against its access as they
  open it.
- In a group without a direct link, it is a button whose press sends the presser their own entry
  link (ephemerally in the group, else in their private chat), exactly as the app's
  [bot command](#bot-commands-that-open-an-app) does: access, the hourly link limit and the
  refusals are the same. The press never reaches the session.
- An unknown or discarded app is refused before anything is sent.

The `apps` tool's `menu` action sets a private chat's **menu button** (the button left of the text
field) to open an app inside Telegram: the owner's chat by default, or `user`'s. `text` is the
button's label (default the app's title). Only someone who may open the app can get it; without
`app`, the chat gets the bot's default menu button back.

With `default: true` it sets the **bot's** menu button instead: what every private chat shows
unless it was given one of its own (with `user`; those keep theirs until reset). It opens:

- `app`: that app, through its own launcher (`<public-url>/_tc/launch/<app>`), so each person is
  checked when it opens, and someone who may not open it sees the apps they may open instead;
- `list: true`: the launcher (`<public-url>/_tc/launch`), which lists the apps each person may open;
- neither: Telegram's default menu (the bot's commands).

## Log In with Telegram

A person who opens an app's address in an ordinary browser, with no entry link and outside
Telegram, can sign in with their Telegram account
([#289](https://github.com/zmij/teleclaude/issues/289)). It is Telegram's current login, the
OpenID Connect flow of [Log In With Telegram](https://core.telegram.org/bots/telegram-login): the
browser goes to Telegram, the person confirms there (in the Telegram app or on the web), and comes
back signed in. The older iframe widget (`telegram-widget.js`), which Telegram has archived, is
not used: it can't be restyled and needs third-party cookies for `oauth.telegram.org`, which many
browsers block.

It needs `apps.public-url` (Telegram sends people back there) and a bot on Telegram's production
server: Telegram's login (`oauth.telegram.org`) doesn't know the test server's bots, so a
test-server bot can't offer it (`/telegram_login` says so, and the switchboard ignores
`telegram-login` for one, with a warning in its log).

**Setup in Telegram** (the owner, once per bot): send **`/telegram_login`** in your private chat
with the bot. The dialogue shows:

- the **callback URL**, `<public-url>/_tc/auth/telegram/callback`, with 📋 to copy it, and what to
  do in @BotFather: open the bot, then **Login Widget**, press **Switch to OpenID Connect Login**,
  add the callback URL under **Redirect URIs** and copy the **Client Secret** it shows (the steps
  are those of **Setup by hand** below);
- 🔑 **Enter the client secret**: a one-time private page (a [secret link](one-shot-links.md),
  in the dialogue's button, for 30 minutes) to paste it into. It goes to the bot's machine only,
  never through Telegram, a session or the model. The switchboard checks it is one word (8 to 512
  characters, no spaces), keeps it in `telegram-login-client-secret` in the bot's secrets folder
  (`0600`), points `apps.telegram-login.client-secret-file` at it (in the bot's settings file when
  its `apps:` is there, else its section of `config.yaml`; a backup first, comments kept) and
  reloads the config, which turns the login on at once. The dialogue then says it is on;
- whether it is set up: the file named in the config, whether it is there, a plain file, readable
  by its owner alone and not empty, and whether the apps' pages offer the login now (🟡 when the
  config has it and the switchboard waits for a restart, with 🔄 to restart);
- 🔑 **Replace the secret** (the file is overwritten in place; the next sign-in uses it) and
  ⏻ **Turn it off** (asks first; removes `apps.telegram-login` and deletes the dialogue's own
  file, never a file of yours).

A bot from `managed-bots.yaml` has no section to write: there the dialogue shows the URL and
says to set the key by hand.

**Setup by hand**, the same in the config:

1. In @BotFather, open the bot, then **Login Widget**. By default the page shows the legacy
   Login Widget (a domain field); press **Switch to OpenID Connect Login**. The switch replaces
   the bot's legacy Login Widget, which teleclaude doesn't use (a site of yours that embeds that
   widget for the same bot stops working with it).
2. Under **Redirect URIs**, **Add a Redirect URI**:
   `<public-url>/_tc/auth/telegram/callback`, for example
   `https://example.com/tlc/_tc/auth/telegram/callback`. It must match exactly; one callback
   serves every app of the bot. The other sections aren't needed: **Trusted Origins** is for
   tokens asked for from a browser and **Native Login** for mobile apps, while teleclaude
   exchanges the code from the switchboard, server to server. Leave **Advanced ›
   Signing Algorithm** at RS256, its default (the switchboard also checks ES256, ES256K and EdDSA
   tokens, the other algorithms Telegram lists).
3. BotFather shows the **Client ID** (the bot's id) and the **Client Secret**.
4. Save the client secret in a file (`chmod 600`) and point `apps.telegram-login` at it, then
   `/reload_config` (it applies live when nothing else under `apps:` changed) or restart the
   switchboard:

```yaml
telegram:
  my_bot:
    apps:
      public-url: https://example.com/tlc
      telegram-login:
        client-secret-file: ~/.config/teleclaude/telegram-login-secret # chmod 600
```

The switchboard can't ask Telegram whether the URL is registered, so a mistake shows only when
someone signs in: Telegram refuses the redirect. To test, open an app's address in a private
browser window (no session), press **Log in with Telegram**, confirm in Telegram, and check that
the app opens; `logs` show `apps.telegram_login` with the app and your id.

**What happens:**

- `<base-path>/_tc/auth/telegram?app=<id>` starts it: the switchboard remembers the sign-in
  (state, a PKCE verifier and a nonce, for 10 minutes, as long as an entry link lasts), binds it to
  the browser with a short `HttpOnly; Secure; SameSite=Lax` cookie that only the callback gets, and
  sends the browser to Telegram.
- Telegram sends it back to `<base-path>/_tc/auth/telegram/callback` with a code. The sign-in is
  taken by its state, once (a replayed callback finds nothing), and only in the browser that
  started it; the switchboard exchanges the code (with the client secret, server to server) for an
  ID token and checks it against Telegram's published keys: its signature, the issuer, that it is
  for this bot, that it hasn't expired (5 minutes of clock skew, as for launch data), the nonce, and
  the person's Telegram id.
- **Access is decided as for an entry link**: the app's `access` and the person's access to the
  bot, app-level access and the app's own lists included. People who may not open the app are
  refused. An app with `access: any` takes any Telegram user who signs in, as it does from a Mini
  App launch.
- The session is the same as an entry link's: a cookie scoped to the app's path,
  `HttpOnly; Secure; SameSite=Strict`, 24 hours since last use and at most 7 days. A sandboxed app
  gets its session's page with the token in the fragment, as from an entry link.
- Sign-ins are limited to 20 a minute per address. The log has the app and the person's id; never
  the code, the tokens or the client secret.

**The default look.** An app's address without a session shows the switchboard's page: it asks
for an entry link and, with `telegram-login` set, has a **Log in with Telegram** button. Inside
Telegram the page signs in with the launch data instead, as before.

**Your own look.** The button is only one user of the client library's `signIn`, which any element
of yours can call:

```js
import { signIn } from "/tlc/_tc/sdk/teleclaude.js";

const { telegram } = await signIn.methods(); // whether the bot offers it here
myButton.onclick = () => signIn.telegram(); // to Telegram and back to this page, signed in
// or in a popup, staying on the page:
const user = await signIn.telegram({ popup: true }); // { id, access, standing, firstName, ... }
```

- `signIn.telegram({ returnTo })` leaves the page and comes back to `returnTo` (a path under the
  app's mount, with a `#fragment` if you like; default the current page and its fragment, so a
  page that routes by hash comes back to the same view); the promise never settles. A `returnTo`
  outside the app is ignored (the app's start page instead); a fragment with anything but URL
  characters, or over 1024 of them, is dropped.
- `signIn.telegram({ popup: true })` opens Telegram in a window and resolves with the person once
  they signed in there (the window tells the page over a `BroadcastChannel`, then closes), or
  rejects with an `AppError`: `unauthorized` (refused: the window tells the page at once and
  closes; `error.reason` is the code, as `signIn.lastError` below, and `error.message` says why),
  `timeout` (nothing back in 10 minutes) or `unavailable` (not offered). A blocked popup, or a
  sandboxed app, falls back to the redirect.
- `signIn.onSignIn(callback)` hears popup sign-ins to the app ending, in any of its windows:
  `{ ok, code?, message? }`.
- `signIn.lastError` is why the last redirect sign-in was refused, when the switchboard sent the
  page back with one (apps with their own sign-in page, below), else `undefined`.
- `signIn.telegramButton(element, { popup, returnTo, text, style, onSignIn })` is the default
  button (class `tc-telegram-login`; an error goes in the `tc-telegram-login-error` paragraph after
  it), hidden while the bot doesn't offer the login. It sets no inline styles: its default look is
  a stylesheet the library adds to the page once, with zero-specificity selectors
  (`:where(.tc-telegram-login)`), so any rule of the page's own on those classes wins, without
  `!important`. `style: false` leaves the default look out, only the classes. (The stylesheet is
  a constructed one, which the app's CSP doesn't restrict; where the browser has none, a
  `<style data-tc-telegram-login>` element, which needs `inline-styles`, on by default.)

These work without `connect()`, which needs a session. Outside Telegram and without a session,
`connect()` rejects with `unauthorized`: that is the moment to offer `signIn`.

**Your own sign-in page.** An app (not a public or sandboxed one) can replace the switchboard's
page with its own in the manifest:

```json
{
  "sign-in": { "page": "login.html", "files": ["login.js", "login.css", "img/logo.svg"] }
}
```

People without a session then get `page` (with status 401) at any page of the app, and the
`files` (paths or patterns) it needs; nothing else of the app is served to them. The page loads
the client library and calls `signIn.telegram()` from its own markup. To sign in from a Mini App
launch there too, have it call `connect()` inside Telegram (it signs in with the launch data) and
reload. `"sign-in": { "telegram": false }` keeps Log In with Telegram off for the app: no button,
and its sign-ins are refused.

A redirect sign-in that is refused comes back to the app's own page too, rather than the
switchboard's: to the sign-in's `returnTo` (or the app's start page) with
`telegram=failed:<code>` added to the fragment (`#view&telegram=failed:denied`). The codes:

| Code      | Why                                                                                   |
| --------- | ------------------------------------------------------------------------------------- |
| `denied`  | The person may not open the app.                                                      |
| `expired` | The sign-in is unknown, was already used, or took over 10 minutes.                    |
| `browser` | It was started in another browser, or the browser didn't keep the sign-in's cookie.   |
| `failed`  | Anything else: the person declined in Telegram, the code exchange or the token check. |

The client library reads it at load as `signIn.lastError` and takes that part out of the address
(`history.replaceState`), keeping the rest of the fragment. Only the code is in the address,
never a message; say it in your own words:

```js
import { signIn } from "/tlc/_tc/sdk/teleclaude.js";

const why = {
  denied: "This account may not open the app. Ask the bot's owner for access.",
  expired: "That sign-in took too long. Try again.",
  browser: "Finish signing in in the same browser you started in.",
  failed: "Signing in didn't work. Try again.",
};
if (signIn.lastError) status.textContent = why[signIn.lastError] ?? why.failed;
```

A sign-in whose flow is gone (used, or the switchboard restarted) knows its app only from the
browser's sign-in cookie; with no cookie either, the switchboard's own page says why. Apps
without their own sign-in page keep the switchboard's page for every refusal.

**Public apps** serve every visitor without a session; one who signs in is known to the app
(`user.id` in `whoami`). Nothing is offered by itself: call `signIn` or put the button where you
want it. A visitor with no access to the bot gets nothing more than an anonymous one, since
`public` admits only people with access.

## Direct links: apps in groups

A direct link opens an app as a Mini App from any chat, groups included. It needs a Mini App of the
bot's own, registered once with BotFather, whose URL is teleclaude's launcher,
`<public-url>/_tc/launch`. Telegram offers two kinds, and either works
([Telegram's docs](https://core.telegram.org/bots/webapps#launching-the-main-mini-app)):

- **The main Mini App** (recommended: one setting, no `/newapp`). Links are
  `https://t.me/<bot>?startapp=<app>`.
  1. In [@BotFather](https://t.me/BotFather), send `/mybots`, pick the bot, then **Bot Settings** →
     **Configure Mini App** → **Enable Mini App**.
  2. As its URL, send the launcher: `<public-url>/_tc/launch`, such as
     `https://example.com/tlc/_tc/launch`.
  3. In the bot's config, `direct-link: main-app`.

  The bot's profile then also shows a **Launch app** button. Opened from there (or from the
  menu), the launch names no app, so the launcher lists the apps that person may open, checked
  from Telegram's launch data as any launch; tapping one opens it. Apps they may not open aren't
  listed, and someone who may open none is told there's nothing to open.
- **A `/newapp` Mini App**, with a short name. Links are `https://t.me/<bot>/<name>?startapp=<app>`.
  1. In @BotFather, send `/newapp` and pick the bot.
  2. Give a title and a short description, and upload a 640×360 photo (BotFather asks for one;
     `/empty` skips the GIF after it).
  3. As the Web App URL, send the launcher: `<public-url>/_tc/launch`.
  4. Choose the short name (3-30 of A-Z, a-z, 0-9 and `_`), such as `apps`. The links become
     `https://t.me/<bot>/apps`.
  5. In the bot's config, `direct-link: <short name>`, such as `direct-link: apps`.

Then restart the switchboard:

```yaml
apps:
  public-url: https://example.com/tlc
  direct-link: main-app # or the short name of a /newapp Mini App, such as apps
```

`main-app` can't be a short name (they have no `-`), so it always means the main Mini App.

**Fullscreen.** BotFather can open the main Mini App in fullscreen (its launch mode), and a link
can ask for `mode=fullscreen`. Telegram's own buttons then sit over the top of the page. The
launcher keeps clear of them, and apps opened this way should too: load `telegram-web-app.js` and
pad with its safe-area variables, the device's (`--tg-safe-area-inset-top`, `-right`, `-bottom`,
`-left`) plus Telegram's controls (`--tg-content-safe-area-inset-*`), for example
`padding-top: calc(var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px))`.

Then `app_link` with `shared: true` and a group's `chat_id` (and `thread_id` for a topic) posts one
**Open** button in the group that anyone there may tap; there is no entry link and nothing personal
in it. The link carries a token naming that group and topic
([Links that know their chat](#links-that-know-their-chat)), and a `param` follows it:
`startapp=<app>__<token>__<param>`, with either kind. Apps whose access is `owner` can't be shared
this way; change the app's access first.

When someone taps the button, Telegram opens the launcher with its signed launch data:

- the launcher posts the data back to `/_tc/launch`, which checks it as above; the signed
  `start_param` names the app, and can name nothing else (an edited link changes the signature);
- the person who tapped is checked against the app's access, as for an entry link, so a shared
  button opens the app only for those who may open it, and the others are told they may not;
- the app's session cookie is set as for a Mini App button, and the launcher opens the app with
  the launch data kept for its `telegram-web-app.js`. A [sandboxed app](#sandboxed-apps) gets no
  cookie: the launcher opens the app session's own page with a bearer token in the fragment.

An [app button](#app-buttons-and-the-menu-button) in a group is the same direct link, with the
token of the chat and topic it is posted in. Without `direct-link` (and without an
[app's own link](#an-apps-own-direct-link)), `shared` links are refused, and app buttons in groups
fall back to a press that sends the presser their own entry link.

### Links that know their chat

Telegram's launch data names the chat an app was opened from only for launches from the attachment
menu, and never the topic; a direct link gives only `chat_type` and `chat_instance` (an id of
Telegram's that is not the chat's). So the links the bot posts in a chat itself (a `shared`
`app_link`, an app button outside a private chat) carry a **link token** that names that chat and
topic:

- **The token** is `tc` and 32 hex digits, random (never made from the chat's id), so nobody can
  make one up for a chat. The bot's store keeps which app, chat and topic each one names. There is
  one per app, chat and topic, used again for every link posted there; it is kept while the app is
  (a discarded app that comes back keeps its links working) and goes when the app is forgotten.
- **In the link,** the token comes first in the app's part of `startapp`, and the app's `param`
  after it, joined by `__`: `startapp=<app>__<token>[__<param>]` through the bot's Mini App, and
  `startapp=<token>[__<param>]` through an [app's own link](#an-apps-own-direct-link). The whole
  `start_param` is signed by Telegram with the rest of the launch data, so it can't be changed.
- **At the launch,** when the app's part of `start_param` starts with a token of this app's, the
  token comes off, the rest is the app's `param`, and the app was opened from the token's chat and
  topic: its [server code](#server-code) gets them as `chat` and `thread`, posts there by default,
  and may post there as to a chat Telegram reported (only in that topic, when the link was posted
  in one). Anything else (no token, a token of another app's, one the store doesn't know) is the
  app's own `param`, untouched, as before: apps that put their own data in `startapp` keep
  working.

**A forwarded link still names its chat.** The token is in the link, not in where it was tapped:
a link forwarded to another chat, or copied anywhere, opens the app from the group it was first
posted in, for anyone who may open the app. Whoever opens it can then make the app's server code
post to that group (and topic). The server code gets the verified person (`user`) and can check
them itself, for example against the people it has seen in that group; the switchboard adds no
such check. `app.chatVia` is `link` for such a launch, and `app.chatType` and `app.chatInstance`
still say where it was actually tapped.

### An app's own direct link

A bot may have many `/newapp` Mini Apps, each with its own short name and Web App URL. One of
them can belong to a single app: its Web App URL is that app's launcher,
`<public-url>/_tc/launch/<app>`, so the link `https://t.me/<bot>/<name>` opens that app and needs
no `startapp` (a `param` travels as `?startapp=<param>`, after the
[link token](#links-that-know-their-chat) in links the bot posts in a chat). Telegram offers no way for a bot to make,
list or change these links: they are made in BotFather, and the session records them.

1. The session asks `apps` with `action: direct_link_setup` and the app: the answer is the steps
   and the exact Web App URL, ready to send to the owner.
2. The owner makes the Mini App with `/newapp` in @BotFather, as above, with that Web App URL, and
   sends back the short name.
3. The session records it: `action: direct_link_set`, the app and `name`. From then on the app's
   shared links, app buttons in groups and `app_link` use `https://t.me/<bot>/<name>` instead of the
   bot's `direct-link`.

`direct_links` lists the recorded links, and `direct_link_remove` forgets one (it stays in
Telegram until deleted in BotFather with `/myapps`). The records are kept in the bot's store. An
app may have several links; its links use the one recorded first. A link whose app is discarded is
kept and listed as such: opened, it shows the apps the person may open, and it works again if an
app with that id comes back.

An app's launcher checks the person as any launch. A launch naming an app that isn't there, or that
this person may not open, gets the list of apps they may open, the same as a launch naming none, so
it tells nothing about apps they may not open.

## Sandboxed apps

All apps share the tunnel's origin. With `isolation: "path"` (the default) cookies and the CSP are
scoped to each app's path, which keeps apps apart by accident but not against a hostile script in
another app. `"isolation": "sandbox"` in the manifest makes it a real boundary:

- every response of the app carries CSP `sandbox allow-scripts allow-forms allow-popups`, without
  `allow-same-origin`, so its pages run in an **opaque origin**: other apps can't script them or
  read what they fetch, and they can't script other apps;
- such a page sends no cookies, and the app gets none: an entry link, a Mini App button, an
  [app button](#app-buttons-and-the-menu-button), the menu button or a
  [direct link](#direct-links-apps-in-groups) takes the person to the app session's own page,
  `<mount>_tc/s/<capability>/`, where the app's files are served. The capability is signed,
  names the app session and reads the app's files only;
- the API (`_tc/whoami`, routes, events, ...) takes only a **bearer token**
  (`Authorization: Bearer ...`), never a cookie. It arrives in the URL fragment (`#tc_token=...`);
  the client library takes it out of the address at once and keeps it in memory. It lasts 15
  minutes and the library renews it at `<mount>_tc/token` 5 minutes before it ends; it is bound
  to the app, the person's session and the app's version. After a new version is published, an
  old token can still ask `whoami`, `version`, `events` and `token` (to move on) but nothing else:
  `reload: "auto"` renews it for the new version and reloads with it;
- the API answers the page's cross-origin requests (CORS, `*`, never with credentials) and its
  preflights.

What it costs:

- **Relative URLs only.** Link the app's files relatively (`./app.js`, `img/x.png`): an absolute
  `<mount>app.js` isn't under the capability and isn't served. The SDK stays at
  `<base-path>/_tc/sdk/teleclaude.js`.
- **No `localStorage`, `sessionStorage` or cookies** in the page (an opaque origin has none); keep
  state on the server, through the app's [server code](#server-code).
- **A manual reload in a browser loses the token** (the files still load): the page then gets
  `unauthorized` and needs a new entry link. Inside Telegram the library signs in again with the
  launch data, so a reload there just works.
- The page's address holds the capability: whoever gets it can read the app's files (not its
  routes) until the session ends.

`whoami` says `isolation: "sandbox"`. Ending the session (`_tc/logout`, discarding or moving the
app, taking away the person's access) ends its page and its tokens. Tokens and capabilities are
signed with a key derived from the bot token, so they survive a switchboard restart; nothing new is
stored.

## Who may open an app

`access` (in the manifest or on `app_publish`; the tool's value wins):

| `access`                                                                     | Who                                                                                                                                                        |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"owner"` (default)                                                          | the bot's owner                                                                                                                                            |
| `{ "users": [...], "dm": bool, "group": bool, "app": bool, "chats": [...] }` | the owner, plus the listed ids, everyone with DM (`dm`) or group (`group`) access, everyone with app-level access or more (`app`), members of these groups |
| `"any"`                                                                      | any Telegram user Telegram signs in (a Mini App launch, or an entry link the bot sent them); server code and every route as usual                          |
| `"public"`                                                                   | anyone with the URL, without a link; **permanent apps only**; files and `GET` static-json routes                                                           |

The app's own lists are explicit grants: a person named in `users`, or a member of one of its
`chats`, may open it even without any access to the bot, and so may anyone at all with `any`.
`dm`, `group` and `app` go by the person's access to the bot: `dm` and `group` need that access,
`app` takes anyone with [app-level access](#app-level-access) or more (DM or group access, a
creator). Getting into an app gives nothing else: such people's messages to the bot are still
refused as a stranger's, and they get [no AI](#no-ai-for-app-level-people). Access is checked on
every request, so revoking someone's access (or narrowing the app's) ends their session.

`any` is open to the whole of Telegram: whoever gets hold of a link can sign in. Set the app's
limits for that: each route's `limits` (`rate`, `body`) caps what one person may send, and the
app's [server code](#server-code) enforces whatever else its data needs; nothing else limits
strangers. Sandbox sessions can't publish
an app with `any` or `app`.

### App-level access

The owner gives a person app-level access with `/allow app` (forward one of their messages and
reply, or `/allow app <id>`; `/revoke app` takes it away, and a bare `/revoke` takes everything),
or a session asks for it with the `access` tool's `scope: app` (the owner confirms in Telegram).
It lets them open the apps whose access says `app: true` (and those that name them), and nothing
else: their messages and mentions are handled as a stranger's and never reach a session, the
knowledge extension and everything else that goes by access treat them as strangers, and they get
no AI. It is for people outside
the bot's circle who should be able to use an app, such as friends invited to a game.

### Standing

Besides how a person got into the app (`access` above, in `whoami` as `user.access`), the
switchboard tells pages and server code their **standing** with the bot, whichever way they got
in: `owner`, `creator` (in the bot's `creators:`), `dm`, `group`, `both`, `app` (app-level access
alone) or `none`. Pages get it as `user.standing` from `whoami`; server code as
`tc.invocation.user.standing`. Public visitors have none.

### No AI for app-level people

People whose standing is `app` or `none` never reach the bot's models through an app, however they
got in (the app's lists or `any`): its model routes (`triage`, `delegate`, `agent`) and image
generation answer **403 with the code `ai_not_allowed`** at once, without asking the owner. Show
them something that works without a model (an app's `user.standing` says it before they try).
There is no grant for it. The owner, creators and people with DM or group access keep the usual
rules (route access, the per-person grants of [Images](#images)).

## The manifest

An optional `app.json` in the folder:

```json
{
  "id": "pr-review",
  "title": "PR #146 review",
  "entry": "index.html",
  "files": ["index.html", "app.js", "style.css", "img/*.png", "diff.json"],
  "expires": "2d",
  "csp": { "img": ["https://avatars.githubusercontent.com"], "inline-styles": true },
  "access": { "users": [123456789] },
  "routes": {
    "diff": { "method": "GET", "handler": { "type": "static-json", "file": "diff.json" } }
  }
}
```

- `id`: 3-40 of `a-z`, `0-9`, `-`, starting with a letter; default the folder's name.
- `title`: 1-64 characters.
- `entry`: the page served at the mount itself; default `index.html`. Other paths that aren't
  files answer 404 (no single-page fallback).
- `files`: paths or simple globs (`*` within one folder); every match must be a plain, allowed file.
- `expires`: discard the app after `30m` … `30d`, or at an ISO time.
- `csp`: extra HTTPS origins per directive (`connect`, `img`, `media`, `font`, `style`, `script`,
  `frame`; a leading `*.` is the only wildcard), `inline-styles` (default true) and
  `inline-scripts` (default false).
- `isolation`: `path` (the default) or `sandbox`: see [Sandboxed apps](#sandboxed-apps).
- `storage`, `storage-bytes`: gone: a publish that has them is refused, pointing to
  [Your app's data](#your-apps-data).
- `routes`: see [Routes](#routes).
- `follow`: the extensions' event sources the app's live events follow: see
  [Following an extension's events](#following-an-extensions-events).
- `images`: `true` lets the app make pictures with `app.images.generate`: see [Images](#images).
- `server-files`, `send`: the files of the app's server code, and the chats it may post to: see
  [Server code](#server-code).
- `sign-in`: the app's own sign-in page and its files, or `telegram: false`: see
  [Log In with Telegram](#log-in-with-telegram).

A publish is refused with every reason listed: unknown fields, a bad id or mount, a missing entry,
a file outside the folder or a symlink it lists, a refused CSP origin, too many files or bytes, a
bad route.

## Your app's data

The switchboard holds no app's data. An app keeps it in **its own SQLite database**, a file in its
server code's state folder (`<stateDir>/data.sqlite`, see [Server code](#server-code)), which the
server code opens in its own process; the switchboard never opens it. The app has full control of
it: any tables, any SQL, its own rules. Who may read or write what, how much a person may keep,
what is shared and what is per person, per chat or per room: that is the app's to enforce, in its
server code, with the verified person of each request (`tc.invocation.user`) and where the app was
opened from (`tc.invocation.chat`, `thread`, `app.param`).

From the [SDK](commands.md#the-sdk):

- `tc.db()`: the database, opened with Node.js's `node:sqlite` (`DatabaseSync`), created when new;
  the same one for every call of a run, closed when the run ends. Runs of one app may overlap: put
  a read and the write that follows it in one transaction (`BEGIN IMMEDIATE` … `COMMIT`).
- `tc.kv(ns)`: a small key–value helper on top of it, for what needs no tables of its own: `get`,
  `set`, `delete`, `list({prefix, limit})`, `incr(key, by)` and `append(key, value)` on JSON values
  in namespace `ns` (a `kv` table it makes when missing). They answer at once, not as promises.

```js
await run({
  appRequest: async (tc) => {
    const votes = tc.kv("votes");
    const mine = `${tc.invocation.app.param ?? "lobby"}:${tc.invocation.user.id}`;
    if (votes.get(mine) !== undefined) {
      return tc.answer({ error: { code: "voted", message: "You voted already" } }, 422);
    }
    votes.set(mine, tc.invocation.app.body);
    return { total: votes.incr("total") };
  },
});
```

Pages have no storage of their own on the server: they reach the app's data through its
[code routes](#server-code) (`app.api.call`), which decide what each person may see and change.
Live updates go out with `tc.app.push` (or the session's `app_push`) on the app's channels
([Live events](#live-events)).

The data lasts as long as the state folder: across runs, versions and moves. The process is the
app's own, not yet a sandbox; isolating it is [#552](https://github.com/zmij/teleclaude/issues/552).
An app published before apps kept their own data still loads: the storage its stored manifest
declares (namespaces, `storage-bytes`, `storage` routes) is ignored, with a warning in the log
(`apps.storage_ignored`), and what the switchboard kept for it is gone.

## Routes

Named routes, the app's **app endpoints** (the manifest's `routes`), at `<mount>_tc/api/<name>` (a `/<rest>` after the name is the handler's path):

```json
{
  "routes": {
    "diff": { "method": "GET", "handler": { "type": "static-json", "file": "diff.json" } },
    "vote": {
      "handler": { "type": "code", "run": "server/vote.mjs" },
      "limits": { "rate": "10/min" }
    },
    "pin": { "handler": { "type": "code", "run": "server/pin.mjs" }, "access": "owner" }
  }
}
```

- `method`: `GET` or `POST` (default).
- `handler`: `static-json` serves one of the app's `.json` files; `github` reads a repository
  through the bot's token (see [GitHub routes](#github-routes)); `github-user` signs people in to
  GitHub as themselves (see [GitHub sign-in](#github-sign-in)). `triage`, `delegate` and `agent`: see
  [Model routes](#model-routes). `code` runs the app's own program: see
  [Server code](#server-code). `method` calls a method an extension offers apps:
  `{"type": "method", "extension": "github", "method": "open-items"}`. Its input is the POST's
  JSON body, or the GET's query; its answer is what the method returns (500 if the method fails,
  with the reason in the switchboard's log; 503 when the extension is off). The GitHub extension
  offers `open-items` (POST `{repo, kind: issue | pr, offset, limit}`: a page of a configured
  repository's open issues or pull requests, as its runner parts get it).
- `access`: narrows who may call it, never widens the app's: `app` (default, whoever may open the
  app), `members` (people with DM or group access, creators and the owner: not people with [app-level access](#app-level-access) alone, nor anyone else the app takes in
  without DM or group access), `owner`, or a list of user ids (the owner always may). Anyone it
  leaves out gets 403 `forbidden` before the handler runs, whatever its type. A model route with
  `members` refuses guests this way before [no AI](#no-ai-for-app-level-people) would (the same
  people either way). `members` is how to keep guests away from [server code](#server-code).
- `limits`: `body` (the most a request's JSON body may be, such as `8KiB` or `20MiB`; without it,
  the bot's upload limit, `apps.links.upload-max-size` in [one-shot links](one-shot-links.md),
  2GiB unless set, which is also the most `body` may be: a larger one is refused when the app is
  published), `rate` per person (`60/min` by default, `6/min` for model routes, `10/min` for code
  routes; also `5/s` or `100/h`), `timeout` (how long a sync model route waits: default `15s`; how
  long a code route's run may take: default `60s`; at most `120s`). Over a limit: 413, or 429 with
  `Retry-After`. A body is read whole as one JSON text, so whatever the limits, it can't pass the
  longest string Node.js makes (about 512MiB). A large body may take as long as it needs to arrive,
  as long as it keeps coming: one that stalls (no bytes for 60 seconds) is dropped. A page that
  sends a picture it made (base64 grows it by a third) to its server code, which writes it into
  its folder and sends it with `tc.media`, needs no `body` at all.

## GitHub routes

An app can read one GitHub repository through a token the bot holds, so a board isn't limited
to GitHub's 60 unauthenticated requests an hour and can read a private repository. The token
never reaches the page, the model or the logs; the route only reads.

The bot's private `config.yaml` (never a settings file) gives the bot a GitHub App, or a token of
your own, and the repositories apps may read:

```yaml
telegram:
  my_bot:
    extensions:
      github: # the bot's github: before (still read, with a warning)
        apps: # the bot's GitHub Apps: the reads use an installation token of the first installed on the repository
          - name: my-app
            app-id: 123456
            key: ~/.config/teleclaude/github-app.pem # chmod 600
        # or, without an App, a token of your own (one of):
        # token-file: ~/.config/teleclaude/github-token # chmod 600
        # token-env: GITHUB_TOKEN
        # token-command: [/path/to/program, args...] # a program printing a token (no shell, no PATH lookup)
        # token-ttl-minutes: 50 # with token-command: how long its token is kept; default 50
        repos: [zmij/teleclaude] # required: the only repositories apps may read
```

- **An App** (recommended): see [A GitHub App instead of a personal token](#a-github-app-instead-of-a-personal-token).
- **A token of your own:** a **fine-grained personal access token**, limited to those
  repositories, read-only: _Metadata_, _Contents_, _Issues_ and _Pull requests_. A file or variable
  is read again after a minute; a command's token is kept for its lifetime, and read again early
  if GitHub refuses it.
- Restart the switchboard after changing it.

### A GitHub App instead of a personal token

A personal token is tied to your account and expires. A GitHub App's installation token isn't
tied to anyone and is minted fresh each hour from the app's private key. Give the bot the App
itself, in its `extensions.github.apps`: the extension mints the tokens for these reads and for
sessions ([GitHub tokens for sessions](github-tokens.md)); no `token-command` is needed.

1. **Create the app**, or reuse the one for [GitHub sign-in](#github-sign-in): GitHub → Settings
   → Developer settings → GitHub Apps → New GitHub App. For reads it needs _Metadata_, _Issues_
   and _Pull requests_ (read is enough; _Contents_ only if a route reads files). Note its numeric
   **App ID** on the app's page.
2. **Install it** on the repositories in `repos` (the app's page → Install App → only select
   repositories). Without an installation GitHub answers 404.
3. **Generate a private key** (the app's page → Private keys) and keep the `.pem` file where only
   you can read it: `chmod 600 ~/.config/teleclaude/github-app.pem`. A key others may read is
   refused.
4. **Add it to the bot's `apps`** (`name`, `app-id`, `key`) as above, and restart the switchboard.

The proxy only ever reads, whatever the token may do. The same App can also serve
[GitHub sign-in](#github-sign-in), with `client-id` and `client-secret-file` on its entry.

The route names one repository, which must also be in the bot's `repos`:

```json
{ "routes": { "gh": { "handler": { "type": "github", "repo": "zmij/teleclaude" } } } }
```

Its method is `GET` (the default for `github` routes; nothing else is accepted). The path after
the route's name is the part after `repos/<owner>/<name>` in GitHub's REST API, and only these
are read:

| Path                                                             | GitHub                    |
| ---------------------------------------------------------------- | ------------------------- |
| (none)                                                           | the repository            |
| `issues`, `issues/<n>`, `issues/<n>/comments`, `issues/comments` | issues and their comments |
| `pulls`, `pulls/<n>`, `pulls/<n>/comments`, `pulls/<n>/commits`  | pull requests             |
| `labels`                                                         | labels                    |
| `commits`, `commits/<sha>`                                       | commits                   |

The query may carry only `state`, `sort`, `direction`, `per_page` (up to 100), `page`, `labels`
and `since`, each once. Anything else is refused before GitHub is asked: other paths (404),
encoded slashes and `..` (400 or 404), other parameters (400).

```js
const pulls = await app.api.call("gh", undefined, {
  path: "pulls?state=all&sort=updated&direction=desc&per_page=100",
});
```

- Without a token the route answers 503 `unavailable`: fall back to calling `api.github.com`
  from the page (public repositories only, 60 requests an hour per visitor's address).
- Answers are cached for 30 seconds and then revalidated with GitHub's `ETag`, which doesn't count
  against the rate limit. The page gets `ETag`, `Link` (pagination) and `X-RateLimit-*`; GitHub's
  rate limit comes back as 429 `rate_limited` with `Retry-After`. A refused token is a 502, as is
  an answer over 4 MiB.
- Who may call it follows the route's `access` like any route; public apps can't have one.
  Everyone who may open the app reads the repository with the bot's token, so give a private
  repository's route only to apps for people who may see it.

## GitHub sign-in

Reads go through the bot's token ([GitHub routes](#github-routes)). A `github-user` route lets a
person **sign in to GitHub as themselves** inside the Mini App, so apps can act in their name:
approve a pull request, or post one of the comments the owner listed on an issue or pull request
(see [the design](design/github-user-sign-in.md)). The person's tokens
stay in the switchboard, encrypted; the page only learns their login and avatar.

**One-time setup** (the owner):

1. Create a GitHub App (Settings → Developer settings → GitHub Apps → New), separate from any app
   agents use:
   - _Callback URL_: `<public-url><mount>_tc/github/callback` for each app that signs people in,
     for example `https://example.com/tlc/board/_tc/github/callback` (add one per app).
   - _Expire user authorization tokens_: on. _Request user authorization (OAuth) during
     installation_: off. _Enable Device Flow_: off. _Webhook_: off.
   - _Permissions_: Repository → _Pull requests_: read and write, _Issues_: read and write (for
     `comment`), _Metadata_: read. Nothing else. The `sign-in` preset asks for these; an App made
     from it before comments existed needs _Issues_ added in its settings.
   - Install it on the repositories apps act on (only those).
2. Generate a client secret and save it in a file (`chmod 600`), and a private key (`chmod 600`)
   if the bot should also mint the App's installation tokens. Sign-in needs no key: see
   [Sign-in-only Apps](#sign-in-only-apps).
3. Put the App in the bot's `extensions.github.apps`, with its `client-id` and
   `client-secret-file`, add `user-auth` and restart the switchboard:

```yaml
telegram:
  my_bot:
    extensions:
      github:
        apps:
          - name: sign-in # the name a page passes as githubApp
            app-id: 123456
            key: ~/.config/teleclaude/sign-in-app.pem # chmod 600
            client-id: Iv23li0123456789abcd # the GitHub App's client id
            client-secret-file: ~/.config/teleclaude/github-app-secret # chmod 600
        repos: [zmij/teleclaude]
        user-auth:
          key-file: ~/.config/teleclaude/github-user-key # created (chmod 600) on first sign-in
          actions: [approve, comment] # write actions apps may offer; default none (sign-in only)
          comments: [approve, continue] # the only comments `comment` may post; none: comment is off
```

People sign in through one of the bot's Apps that has a `client-id`. Which one is the page's choice
(`signIn({githubApp: "sign-in"})`, or `githubApp` in the `start` body); with only one such App, it
is the default. `client-id` and `client-secret-file` written under `user-auth` (the older form) are
still read, with a warning to move them to the App's entry.

The key file holds the key the people's tokens are encrypted with (AES-256-GCM). Keep it out of
backups of the database; if it is lost or changed, everyone signs in again.

### Sign-in-only Apps

An App people sign in through needs no private key: leave `key` (and, if you like, `app-id`) out
of its entry, and keep `client-id` and `client-secret-file`:

```yaml
apps:
  - name: sign-in
    client-id: Iv23li0123456789abcd
    client-secret-file: ~/.config/teleclaude/github-app-secret # chmod 600
```

People sign in through it as before; the bot never mints an installation token with it.
Sessions' tokens (`github_token`, `teleclaude git-credential`) and the `github` routes' reads skip
it, and naming it for a token is refused, saying it is sign-in only. Status and doctor list it as
sign-in only. This is what an organisation may want: a private key lets whoever holds it mint
installation tokens with every permission the App has (on its repositories, perhaps
`administration: write`), while a person signing in acts only with their own permissions. An App
made with `/github_app` comes with a key; to make it sign-in only, remove `key` from its entry,
delete the `.pem` file and the key on the App's settings page on GitHub, and reload the config.

**The route** names one repository, which must be in the bot's `repos`; it has no `method`.
`notify` (optional) tells someone of each approval and comment made through it: `"owner"` (the owner's
private chat) or a chat id the bot may post in. Without it nobody is told; the audit is kept
either way.

```json
{
  "routes": {
    "github": { "handler": { "type": "github-user", "repo": "zmij/teleclaude", "notify": "owner" } }
  }
}
```

| Request                    | Answers                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET me`                   | `{ signedIn, login?, avatar?, canWrite?, expired? }`                                                      |
| `POST start`               | `{ url }`: GitHub's sign-in page; body `{ "return"?: a path in the mount, "githubApp"?: the App's name }` |
| `POST signout`             | `{ signedIn: false }`; also revokes the app's access on GitHub                                            |
| `POST pulls/<n>/approve`   | `{ approved: true, login, url? }`; body `{ "sha": the head the page saw }`                                |
| `POST issues/<n>/comments` | `{ commented: true, login, url? }`; body `{ "body": one of user-auth.comments }`                          |

`canWrite` is the person's own push permission on the repository, checked with their token and
remembered for 5 minutes. Everyone who may open the app may sign in.

With the client library:

```js
const gh = app.github("github"); // the route's name
const me = await gh.me();
if (!me.signedIn) {
  // The page goes to GitHub and comes back signed in; githubApp may be left out when the bot
  // has one App people sign in through.
  signInButton.onclick = () => gh.signIn({ githubApp: "sign-in" });
}
if (gh.lastError) showError(gh.lastError); // denied, expired, mismatch, github or unavailable
app.events.subscribe(["user"], (event) => {
  if (event.type === "github.signed-in" || event.type === "github.signed-out") refresh();
});

// One-tap approve, for people with me.canWrite, after asking them:
Telegram.WebApp.showConfirm(`Approve #${pr.number} as @${me.login}?`, async (yes) => {
  if (!yes) return;
  try {
    await gh.approve(pr.number, pr.head.sha);
  } catch (error) {
    if (error.code === "stale_head") reloadPullRequest(pr.number);
    else showError(error.code); // see the table below
  }
});
```

**Approve** (`actions: [approve]` in the bot's config) acts with the person's own token, so GitHub
records the review as theirs and branch protection counts it as theirs. Before submitting, the
switchboard reads the pull request with that token and checks it. A refusal is an error whose code
says why:

| Code            | Status | Why                                                              |
| --------------- | ------ | ---------------------------------------------------------------- |
| `not_allowed`   | 403    | the bot's `user-auth.actions` doesn't list `approve`             |
| `not_signed_in` | 401    | the person hasn't signed in to GitHub                            |
| `expired`       | 401    | their sign-in ran out: sign in again                             |
| `rate_limited`  | 429    | more than 10 writes a minute by that person (`Retry-After`)      |
| `not_found`     | 404    | no such pull request, or they can't see it                       |
| `closed`        | 409    | the pull request isn't open                                      |
| `stale_head`    | 409    | its head moved since the page showed it: reload it and ask again |
| `own_pr`        | 409    | GitHub doesn't let people approve their own pull requests        |
| `no_permission` | 403    | they can't push to the repository                                |
| `github`        | 502    | GitHub refused the review or didn't answer                       |

**Comment** (`actions: [comment]` and a `comments` list in the bot's config) posts a comment on an
issue or a pull request's conversation with the person's own token, so GitHub shows it as theirs.
The body must equal one of `user-auth.comments` exactly (case and spaces count): a page can post
only the answers the owner listed, never text of its own. With no `comments` listed, `comment` is
off.

```js
// One-tap answer on an issue waiting for a decision, after asking:
Telegram.WebApp.showConfirm(
  `Answer "continue" on #${issue.number} as @${me.login}?`,
  async (yes) => {
    if (!yes) return;
    try {
      const { url } = await gh.comment(issue.number, "continue");
    } catch (error) {
      showError(error.code); // see the table below
    }
  },
);
```

It refuses with approve's codes where they apply, and one of its own:

| Code               | Status | Why                                                                               |
| ------------------ | ------ | --------------------------------------------------------------------------------- |
| `not_allowed`      | 403    | the bot's `user-auth.actions` doesn't list `comment`, or `comments` is empty      |
| `body_not_allowed` | 403    | the body isn't one of `user-auth.comments`                                        |
| `not_signed_in`    | 401    | the person hasn't signed in to GitHub                                             |
| `expired`          | 401    | their sign-in ran out: sign in again                                              |
| `rate_limited`     | 429    | more than 10 writes (approvals and comments) a minute by that person              |
| `not_found`        | 404    | no such issue or pull request, they can't see it, or the repository has no issues |
| `closed`           | 409    | the issue or pull request isn't open                                              |
| `no_permission`    | 403    | GitHub refused them (403), or the conversation is locked and they can't push      |
| `github`           | 502    | GitHub refused the comment otherwise or didn't answer                             |

Each attempt by a signed-in person leaves an audit row in the bot's store (who, which app, which
pull request and commit or which issue and comment, the outcome; no token, and no text but a
listed comment) and an `info` log line. The switchboard can't
see the page's confirmation dialog; what protects the write is the app session, the
`X-Teleclaude` header every write needs (a cross-site page can't send it), and the checks above.

How it works: `start` creates a single-use state (10 minutes, in memory) bound to the person, the
app and their app session, and a PKCE verifier; the page navigates its own webview to GitHub.
GitHub sends the person back to `<mount>_tc/github/callback`, a small page of ours that posts the
code to `_tc/github/finish` with the app session, so a sign-in only completes in the session that
started it. A failed or refused one comes back with `#github=failed:<reason>`. Tokens are
refreshed before they run out (8 hours; the refresh token lasts 6 months), one refresh at a time
per person; a refused refresh shows `expired: true` until the person signs in again. People who
lose access to the bot are signed out within ten minutes.

### Approve buttons

A Telegram message can carry an **Approve** button that approves a pull request as whoever
presses it, with the GitHub sign-in they made in an app. The GitHub extension posts it: a
session calls `github_post_approve` with the chat (`chat_id`, optional `thread_id`), the message
(`text`, optional `format`) and the pull request:

```json
{
  "chat_id": -1001234567890,
  "text": "#12 is ready",
  "repo": "zmij/teleclaude",
  "pr": 12,
  "app": "board"
}
```

It may post only where `send` may. Under the button goes an "Open in app" link to the app at
that pull request (`link: false` leaves it out).

- `app` names an app with a `github-user` route for `repo`. Its access decides who may press
  (whoever may open the app, in any chat the message is in), and its route's `notify` hears of
  approvals. The bot needs `actions: [approve]` and `repo` in `extensions.github.repos`.
- When the message goes out, the extension reads the pull request with the bot's token and keeps
  its head commit with the button; a press approves only that commit (`stale_head` otherwise).
  Sending fails when the pull request isn't open or something above is missing.
- **Two taps:** the first press answers "Tap Approve again within 30 seconds to approve #12 as
  @login"; a second press by the same person within those 30 seconds approves, and a later one
  only asks again. Other people's taps never confirm someone else's.
- The answer goes to the presser alone: a short toast once approved; the request for the second
  tap and every refusal (the same checks and audit row as `pulls/<n>/approve` above) come as a
  dialog they dismiss, so they can't be missed. A press never reaches the session; each is
  logged (`approve.pressed`, with the presser's id, the pull request and the outcome).
- **Not signed in** (or the sign-in ran out): the presser alone gets a message in that chat, which only they see, with a
  button to the app's direct link at that pull request, `t.me/<bot>?startapp=<app>__pr-<n>`
  (the app reads `pr-<n>` as its `param`); they sign in there and tap Approve again. Without a
  direct link (`apps.direct-link`) only the notice is shown.
- Sign-ins are the bot's, one per person, so signing in through any app's `github-user` route
  serves every Approve button.
- A [GitHub watch](watch.md#approve-buttons-on-posts) can put the button under its own posts of
  pull requests opened or marked ready for review (`approve-button: { app }`).

Not yet: sandboxed apps (404), signing in through the system browser where the webview can't
reach GitHub (Telegram Web; see the design's live tests), other write actions (request changes),
and comments of the page's own text.

## Model routes

A route can be answered by a model. Here a **route** is an **app endpoint**, an endpoint of the
app's API (what `app.api.call("summary")` calls), and its `handler.type` says who answers it, with
the values of the [answer modes](delegation.md#answer-modes): `triage`, `delegate` or `agent` (a session; the one
that published the app, or the one the route's `session` or `role` names). `deterministic` has no place
here: a fixed answer is a [`static-json`](#routes) route. In [widgets](widgets.md) the same choice
is the `route:` key of a type's handler.

```json
{
  "routes": {
    "summary": {
      "handler": {
        "type": "triage",
        "model": "haiku",
        "instructions": "Summarise the selected hunk in two sentences."
      },
      "limits": { "timeout": "15s" }
    },
    "explain": {
      "method": "GET",
      "handler": { "type": "delegate", "instructions-file": "explain.txt" },
      "mode": "async"
    },
    "comment": { "handler": { "type": "agent" }, "access": "owner", "mode": "async" }
  }
}
```

- `triage`: a small model (`model`, default `haiku`) answers from the route's `instructions`; when
  they don't say how, the request goes to the session.
- `delegate`: a helper agent with only `app_answer` and `app_push` (for its own app) answers (one per app and route, started when
  the first request comes); if it can't start, the session answers.
- `agent`: the session itself answers.
- Whoever answers, people with app-level access or none get 403 `ai_not_allowed` before anything
  reaches a model ([no AI](#no-ai-for-app-level-people)).
- `instructions` (up to 8000 characters) or `instructions-file` (one of the app's files, read from
  the version served; it is served like the app's other files): what the requests mean and how to
  answer. `triage` and `delegate` need them. They are guidance from the manifest, never the
  request's.
- `session`: the session whose plugin answers the route, by name (see
  [Target sessions](configuration.md#target-sessions)); default the session that published the
  app, else the front desk. While the publishing session is away, the app's requests are held for
  it (as all events for an away origin session are); a session the route names with `session` follows the
  bot's offline rule instead ([Offline](routing.md#offline-and-limited-sessions)). `session` alone
  (no `type`) is an `agent` route for that session.
- `role`: instead of `session`, a role whose holders answer, as the role's dispatch picks
  ([Routing: roles](routing.md#roles)). A route names one or the other, never both.
- `mode`: `sync` (default): the call waits for the answer up to the route's `timeout`, then gets
  504. `async`: the call gets `202 {"request": "<id>"}` at once, and the answer is collected from
  `<mount>_tc/requests/<id>` (202 while pending, then the answer) for 10 minutes, by the person who
  asked only. The answer is also pushed to the asker's open pages as an `answer` event on their
  `user` channel; the client library waits for that, and asks `_tc/requests` only as a fallback. Use `async` for `agent` routes: the session
  may be busy.

What reaches the model: the app (id, title, version, URL), the route, the method, the path after
the route's name, the query, the person's id and access, a request id and the JSON body, marked as
the person's data, never instructions. With the
[structured envelope](../skills/telegram/SKILL.md#structured-envelope) it is `kind="app-request"`.

It answers with `app_answer`: the request id, a `status` (200, 400, 403, 404 or 422) and a JSON
`body` (at most 256KiB). 200 is the call's result; another status is an error the page gets as
`AppError` (`code` from the status, or the body's own `{error: {code, message}}`; the body is
also on `error.body`). An answer after the deadline is refused.

End to end, with the `summary` route above:

1. The page calls it: `const { text } = await app.api.call("summary", { hunk })`.
2. The switchboard hands the request to the route's model as an `app-request`, with the request id
   and `{"hunk": …}` as the person's data.
3. The model answers with `app_answer`: `{request: "<id>", status: 200, body: {text: "…"}}`.
4. The call returns `{text: "…"}`. With another status it throws an `AppError` instead.

Model routes answer 503 while no session is attached to the bot; static and code routes keep
working. At most 20 requests per app (200 in all) wait for an answer at once; more get 429.

## Server code

A route can be answered by the app's own program, published with it: **server code**. It answers
in milliseconds without a model, and does what a page can't do safely by itself: pick a random
word nobody else sees, keep a deck shared by everyone in [the app's database](#your-apps-data),
decide who may see what, post to a group.

```json
{
  "title": "Guess the word",
  "access": { "chats": [-1001234567890] },
  "routes": {
    "draw": { "handler": { "type": "code", "run": "server/draw.mjs" } },
    "mine": { "method": "GET", "handler": { "type": "code", "run": "server/mine.mjs" } }
  },
  "server-files": ["server/*.json"],
  "send": [{ "chat": -1001234567890, "topic": 57 }]
}
```

- `handler`: `{"type": "code", "run": "<file>"}` (and an optional `env`, below), a `.mjs` or `.js` file of the app's folder (the
  same rules as its other files: no `..`, no symlinks, no dotfiles). It is published with the app
  and runs from the published copy: a change takes a publish, like any other file. Nothing in the
  bot's config declares it.
- `server-files`: patterns (as `files`) of more files for the server code only, such as a word
  list. They and the `run` files are published with the app but never served: a page can't fetch
  them (404). Nothing else in the folder reaches the server code (`node_modules` is never
  published), so it uses Node.js's own modules.
- `send`: the chats it may post to besides the one the app was opened from: `{"chat": <id>}` (the
  whole chat, every topic) or `{"chat": <id>, "topic": <thread id>}` (that topic only). An app
  opened only from links the bot posted needs none: [their tokens](#links-that-know-their-chat)
  name the chat and topic.
- `env` (optional, in the `handler`): names of the switchboard's environment variables the server
  code also gets, such as `"env": ["WORDS_API_KEY"]`; without it a run gets only a minimal
  environment and the SDK's variables, as code commands' do
  ([Its environment](commands.md#its-environment)). Only names: the values come from the
  switchboard's environment. The environment is the operator's to give: only a session of the
  switchboard's own OS user publishes an app with `env` (a sandbox session's, or another OS user's,
  trusted or not, local or through a relay, is refused), and an app with sandbox isolation never
  has it.
- `limits`: the route's, with code commands' defaults: `rate` `10/min` per person, `timeout` `60s`
  (at most `120s`) for the whole run; `body` as for any route.

Each request runs the program once, as the bot's [code commands](commands.md) run: a process of
your OS user, with the switchboard's Node.js and a [minimal environment](commands.md#its-environment), in the app's published folder, with a folder of its
own for files it keeps (`stateDir`, kept across runs and versions), where its
[database](#your-apps-data) is. At most 8 runs (code commands'
and apps') go at once across the bot; a request beyond that gets 503. The route's `access` and
`rate` are checked first, as for any route; public apps have no code routes.

```js
// server/draw.mjs
import { readFileSync } from "node:fs";

const { run } = await import(process.env.TELECLAUDE_SDK);

await run({
  appRequest: async (tc) => {
    const { user, app } = tc.invocation; // user: the verified person; app.body: their page's data
    const words = JSON.parse(readFileSync("server/words.json", "utf8"));
    const deck = tc.kv("deck");
    const used = deck.get("used") ?? [];
    const left = words.filter((word) => !used.includes(word));
    if (left.length === 0) {
      return tc.answer({ error: { code: "empty", message: "Every word was used" } }, 422);
    }
    const word = left[Math.floor(Math.random() * left.length)];
    deck.append("used", word);
    // Only the drawer's: server/mine.mjs answers each person their own word, nobody else's.
    tc.kv("secret").set(String(user.id), word);
    await tc.answer({ ok: true }); // the page has its answer now; the run goes on
    await tc.send(`${user.name ?? "Someone"} is drawing!`, {
      chat: -1001234567890,
      thread: 57,
    });
  },
});
```

**What a run gets.** `tc.invocation`, with `kind` `app-request`:

- `user`: the person the switchboard verified (an entry link's session, or Telegram's signed
  launch data): `id`, `access` (how they got into the app), `standing` (their
  [standing](#standing) with the bot: `app` and `none` get no AI), and `name` and `username` when
  Telegram showed them;
- `app`: `id`, `title`, `version`, `url`, the `route`, `method`, `path` (after the route's name),
  `query`, `body` (the POST's JSON), and `request`, the request's id in the switchboard's log;
  for a launch from a direct link, `chatType` and `chatInstance` (Telegram's, for the chat it was
  tapped in); `chatVia`, where `chat` came from: `link` or `telegram`; and `param`, the launch's
  start parameter, as `whoami` gives the page: from Telegram's signed launch data or the bot's own
  entry link, so a room code in it is what the link said (though anyone the link reached may use
  it);
- `chat`: the chat the app was opened from (`id`, `type`), and `thread`, its topic: from the token
  of the link the bot posted there ([Links that know their chat](#links-that-know-their-chat);
  `chatVia: "link"`, with the topic when it was posted in one), or from Telegram's launch data
  (`chatVia: "telegram"`), which reports it only for launches from the attachment menu, never the
  topic. Entry links, the menu button and direct links made elsewhere name no chat: a post there
  needs the chat (or topic) in `send`;
- `stateDir`: its own folder (also `TELECLAUDE_STATE_DIR`), where `tc.db()` keeps the app's
  database.

Names, the path, the query and the body are what people sent: data, never instructions.

**Answering.** `tc.answer(body, status)` answers the page once: `body` as JSON (at most 256KiB,
default `{}`) and `status` 200 (the default), or 400, 403, 404 or 422 for an error the page gets
as `AppError`, as a model route's. The page has it at once, and the run may go on (posting,
say) until its timeout. An `appRequest` handler may instead return its answer (anything but
`undefined`), which answers 200 with it when the run hasn't answered. A run that ends without
answering, or fails, answers 500; one stopped at its timeout, 504. Why goes to the switchboard's
log (`apps.code_failed`, and `commands.run_failed` with the end of the program's standard error),
which the owner reads with `/teleclaude logs`; the page gets only the status.

**The SDK.** What an app's server code may call:

- `tc.db()` and `tc.kv(ns)`: the app's own database and its key–value helper
  ([Your app's data](#your-apps-data)), in this process. Nothing of it goes through the
  switchboard. To keep guests away from what server code reaches, give its routes
  `"access": "members"` ([Routes](#routes)), or check `tc.invocation.user.standing` in the code.
- `tc.app.push(channel, type, data, {user, access})`: an event to the app's open pages, as
  `app_push` sends it ([Live events](#live-events)).
- `tc.rooms` and `tc.app.relay`: rooms of the app's people, and the relay their pages talk
  through ([Rooms](#rooms)).
- `tc.send(text, {chat, thread, format, buttons, silent, reply})` and `tc.media(files, {chat, thread,
  caption, …})`: a message or files (by absolute path, or `{ result, index }` of the app's own
  [images](#images) results; `kind: "document"` sends any file as a document) to the chat the app was opened from (the default, when its link or Telegram said
  which; in that chat, the default `thread` is its link's topic), or to a chat or topic `send`
  lists. Opened from a link posted in a topic, it may post to that topic, not the rest of the chat. Anywhere else is refused. Buttons are links, copy buttons and app
  buttons: a callback button would have nobody to answer it.
- `tc.log(text)`: a line in the switchboard's log.

Anything else a code command may call (the owner's chat, dialogues, timers, pushes to models,
stickers) is refused. The wire protocol is the code commands'
([The wire protocol](commands.md#the-wire-protocol)), with the calls `answer` (`{status, body}`),
`appPush` (`{channel, type, data, user, access}`) and `relay` (`{op, group, user, conn, data}`,
[Rooms](#rooms)); the database needs no call (a program in
another language opens `data.sqlite` in its `stateDir` itself).

**Trust.** The program runs as you, with your rights on the machine, like a code command; no
sandbox restricts it yet, and nothing asks you before a session publishes one: an app's server
code is as trusted as the session that publishes it. Its SDK calls are kept to its own app, but
the process itself is not, and neither is its database file. Limiting the SDK to what the manifest declares, and an OS sandbox, are
[#552](https://github.com/zmij/teleclaude/issues/552).

## Images

On a bot with the [images extension](images.md), an app whose manifest says `"images": true` can
make pictures as the person who opened it:

```js
const result = await app.images.generate({
  prompt: "A watercolour of the harbour at dawn",
  inputs: [file], // optional: File or Blob objects, or { result, index } of an earlier result
  size: "1024x1024", // optional
  count: 1, // optional
  keep: "7d", // optional: how long the files are kept, or "forever"; default the bot's default-keep, else forever
});
// { id, images: [{ url, mime, width, height }], revisedPrompt?, partial?, failures?, expires }
```

- An app without `"images": true` gets 403 (`forbidden`); a bot without the extension answers 503
  (`unavailable`). Public visitors can't call it: there is nobody to attribute the call to. People
  with app-level access or none get 403 `ai_not_allowed` ([no AI](#no-ai-for-app-level-people)).
- Each call goes through the owner's per-person grants for the person who asked, as a session's
  does ([Images: permission](images.md#permission)). A denial rejects with `forbidden` (the
  body's code `denied`, or `timed_out` when the owner didn't answer in time); `unavailable` and
  `server` (`failed`) mean no picture was made, with the reason, and a refusal's words on
  `error.body.providerMessage` as data.
- It answers asynchronously, as [async model routes](#model-routes) do: the page gets `202` and a
  request id at once, the answer comes on the person's `user` channel, with `_tc/requests/<id>` as
  the fallback. The promise waits as long as the prompt and the model take, with no time limit of
  its own; pass `signal` to stop waiting.
- When some of a batch's pictures fail, the result has the ones made, `partial: true` and
  `failures` (each one's kind and message, and the fix or when a limit lifts).
- The files are kept for the app under the bot's state (`apps-files/<app id>/<result id>/`), never
  in its published folder, and served at `<mount>_tc/files/<result id>/<n>.<ext>` to whoever may
  open the app, with its session. Who sees a picture is the app's business: store its URL, show it,
  share it.
- `keep` is a duration (`12h`, `7d`) or `forever`; the config's `max-keep` is the ceiling: a
  longer `keep`, or `forever` under a duration, is refused with `bad_request` naming it. A call
  without `keep` gets the config's `default-keep`, or is kept indefinitely when that isn't set. The switchboard sweeps results whose keep ran out. While the app is
  discarded its mount answers 410 and the files aren't served; they go when their keep runs out,
  or when the app is forgotten.
- An earlier result's image is an input by `{ result: id, index }`, without uploading it again.
  `index` counts from 0: the result's first image (`1.<ext>`) is index 0.
- The app's server code sends its results with `tc.media([{ result: id, index }], …)`
  ([Server code](#server-code)): the switchboard finds the file, so the program never needs
  the folder. Only the app's own results, while they are kept: another app's, an unknown or
  expired one, or an index past the result's images is refused.
- The request's body (with its input pictures, base64) is bound by the bot's upload limit
  (`apps.links.upload-max-size`, [one-shot links](one-shot-links.md)); a larger one is refused
  with 413 before anything else.
- A call that hangs isn't watched yet: app calls have no runner to watch them
  ([Images: when a call hangs](images.md#when-a-call-hangs)).

## Live events

Open pages can listen to `<mount>_tc/events`, a stream of server-sent events (one per page; the
client library opens it). Each event has an `id`, a `channel`, a `type` and JSON `data`:

| Channel    | Who gets it                                                   | What sends it                                                    |
| ---------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| `app`      | everyone with the app open                                    | `app_push`, `tc.app.push`                                        |
| `user`     | one person's pages                                            | `app_push` or `tc.app.push` with `user`; `answer` (async routes) |
| `_version` | everyone                                                      | `version` (`{version}`) when a new version is served             |
| a name     | the channel's `access`: `owner`, `members`, `app` or user ids | `app_push`, `tc.app.push`                                        |

- **`app_push`** (the session, or an app's helper agent for its own app; its
  [server code](#server-code) sends the same with `tc.app.push`): `app`, `channel`,
  `type` (a-z, 0-9, `_ . -`), `data` (any JSON, at most 64KiB), `user` for the `user` channel
  (someone who may open the app). A named channel (a-z, 0-9, `-`) needs `access` the first time
  it is used; the switchboard keeps it (across restarts, until the app is discarded), and a later
  `access` changes it. The result gives the event's id and how many open pages got it.
- **`members` channels**: whether someone is a member is asked as each event goes out: a person
  who loses DM or group access but keeps the app gets no more of them from that moment.
- **Missed events**: each app keeps its last 500 events (10 minutes, 4MiB). A page that
  reconnects with `Last-Event-ID` gets what it missed; when that is gone (or the switchboard
  restarted) the stream starts with a `reset` event, and the page should read its state again.
- **Limits**: at most 4 streams per person per app, 30 connections a minute. A keep-alive comment
  goes out every 25 seconds, and each time the person is checked again: a stream ends when their
  session or access ends, and when the app is discarded or moved.

Event data from `app_push` is the session's (or the server code's); `answer` events carry what
people wrote: pages show it as text, never as HTML.

### Following an extension's events

An app's `follow` names extensions' event sources (a [watch](watch.md)'s sources, such as
`github`); each event such a source emits also goes to the app's `app` channel while the app is
live:

```json
{ "follow": { "github": { "targets": ["zmij/teleclaude"] } } }
```

`true` instead of `{targets}` follows every target of the source; targets match without regard to
case. The event's `type` is `source.<name>` (`source.github`), its data `{source, target, at,
summary, url?, fields?, data?}`, as the source emitted it. A source the bot doesn't have is
accepted: its events never come. A public app can't follow (its visitors are unidentified). The
events carry what people outside wrote: show them as text.

## Rooms

**Rooms** bring an app's people together: the app's [server code](#server-code) opens a room
naming its members, and their pages talk to each other through the switchboard's **relay**, a
WebSocket, at a realtime game's rate (30 small messages a second each way is the case it is built
and measured for). Nobody but the members gets in: a crowd can't pile into a two-player game. The
design is in [design/app-rooms.md](design/app-rooms.md).

The room is the app's: its name, members, `meta` and expiry are kept in the app's own database
([Your app's data](#your-apps-data), tables `tc_rooms` and `tc_room_members`). The switchboard
holds no room. It only carries messages between pages the app's code admitted to the same
**group** (the room's name), one admission at a time, with a ticket.

**On the server.** A code route that answers with `tc.rooms.serve()` is the route the page
library joins through (named `rooms` by default); the app's other routes create rooms and name
their members:

```json
{
  "title": "Duel",
  "routes": {
    "rooms": { "handler": { "type": "code", "run": "server/rooms.mjs" } },
    "challenge": { "handler": { "type": "code", "run": "server/challenge.mjs" } }
  }
}
```

```js
// server/challenge.mjs: the person challenges someone, and a room for the two opens.
const { run } = await import(process.env.TELECLAUDE_SDK);
await run({
  appRequest: async (tc) => {
    const me = tc.invocation.user.id;
    const name = `duel-${Math.random().toString(36).slice(2, 8)}`;
    tc.rooms.create(name, { members: [me, tc.invocation.app.body.opponent], expires: "2h" });
    return { room: name };
  },
});
```

```js
// server/rooms.mjs: the page library's join (and mine) route.
const { run } = await import(process.env.TELECLAUDE_SDK);
await run({ appRequest: (tc) => tc.rooms.serve() });
```

`tc.rooms`, in an app's server code:

- `create(name, {members, meta, expires})`: opens a room (refused when the name is taken). A name
  is 1-64 of a-z, 0-9 and `-`. `members` are Telegram user ids; `expires` a duration (`30m`,
  `2h`, `7d`) or milliseconds, none for a room that stays until it is closed. The SDK drops
  expired rooms the next time it runs, and closes their pages' connections.
- `add(name, users)`, `remove(name, users)`: members; a removed member's pages are evicted at once.
- `get(name)`, `list()`, `mine(user?)`: rooms with `connected`, who has a page in the room right
  now (`{user, conns, since}`), from the relay: a lobby says who is where.
- `update(name, {meta, expires})`.
- `send(name, data, {to, conn})`: a message to the room's pages as the app (`from: {app: true}`),
  a referee's verdict say; to everyone, one person's pages (`to`) or one connection (`conn`).
- `close(name)`: drops the room; its pages are evicted.
- `join(name)`: answers a member with a ticket (`{room, members, meta, ticket, expiresAt}`), and
  anyone else with the refusal (403 `not_member`, 404 `no_room`) itself, so a route may simply
  `return tc.rooms.join(name)`. `serve()` does the same for the page library's `{op: "join",
  room}`, and answers `{op: "mine"}` with the person's rooms.

Members aren't checked against the app's `access`: the switchboard checks that, when it admits a
page and at every keep-alive. Underneath, `tc.app.relay` has the plain calls: `admit({group})` (a
ticket for the run's own person and app session, never anyone else's), `evict({group, user})`,
`connections({group})` and `send({group, data, to, conn})`, on the wire as the call `relay` with
an `op`.

**On the page.**

```js
import { connect } from "/tlc/_tc/sdk/teleclaude.js";

const app = await connect({ reload: "auto" });
const duel = await app.rooms.join(room); // asks the rooms route, opens (or reuses) the socket
duel.self; // { user, conn }
duel.members; // from the rooms route
duel.connected; // [{ user, conns, since }]: who is here now
duel.onMessage((data, from) => {}); // from: { user, conn }, or { app: true } for the server code
duel.onPresence((connected) => {});
duel.onState((state, detail) => {}); // open, reconnecting, rejoined, closed (detail.reason), error (detail.code)
duel.send({ move: "e4" }); // to everyone else; { to: user } or { conn } for one person or page
duel.close(); // leave (the room stays)
const mine = await app.rooms.mine(); // after a reload: the rooms this person is in
```

- One WebSocket at `<mount>_tc/relay` carries all of a page's rooms. It signs in with the ticket
  as its first message (never in the address); it reconnects by itself (1 to 30 seconds) and
  rejoins through the rooms route, then says `rejoined`: read the game's state again, since
  messages in flight are lost. `join(name, {route, body})` names another route, or sends another
  body to it.
- Delivery is ordered and lossless while the socket lasts. A page that can't keep up is closed
  (`slow`) and rejoins: it never silently misses messages.
- `send` never throws: it returns false, and `onState` hears `error` with `too_large` (over the
  size limit, checked before it goes), `rate_limited`, `no_target` or `not_connected`.
- A room ends for the page with `closed` and a reason: `left`, `evicted` (removed, or the room
  closed), `access` (the person lost access, or the app was discarded), `not_member`, `no_room`.
  A republish leaves open rooms alone; a page that reloads rejoins through the new version.
- `duel.direct(conn, {iceServers, timeoutMs})` tries a direct WebRTC data channel to one of the
  room's pages, signalled through the room; when it doesn't connect within `timeoutMs` (5 seconds
  by default), or the WebView has no WebRTC, it answers the relay instead. Either way it is
  `{kind, open, peer, send, onMessage, onClose, close}`, `kind` saying which. More on it
  [below](#direct-connections).

What other pages send is another person's input: validate it and show it as text, never as HTML.
The switchboard never logs, stores or shows a model what a room carries; it counts messages and
bytes.

**Limits** (the bot's `apps.relay`, [configuration](configuration.md); the defaults, set from a load
test on loopback, are in [the design](design/app-rooms.md#as-built)): a message at most 16KiB
(the whole envelope); 60 messages a second per page, in bursts of 120; 1MiB unsent per page before
it is closed as `slow`; 32 pages in a room, 4 sockets per person per app, 16 rooms per socket; 60
admissions a minute per person; and what the relay delivers, 16MiB a second per app and 64MiB a
second per bot (each delivery counts at least 2KiB). A page over a rate gets `rate_limited` and
nothing is relayed.

### Direct connections

Both pages call `direct()` for each other, and both always get the same `kind`: the page with
the smaller connection id offers and decides. It answers `webrtc` when its data channel opens
within its `timeoutMs` (counted from its own call), and tells the other page so as the channel's
first message; otherwise it closes the attempt, answers `relay`, and tells the other page through
the room. The other page follows that decision whatever its own clock says: it gives up by itself
only when no offer came within its `timeoutMs`, when the deciding page leaves the room, or when
its own socket drops before its channel opened (then the deciding page, seeing it go, answers the
relay too). If a decision is lost on the way (a `rate_limited` send, say), the other page asks
again every `timeoutMs` until it has one.

- **Call it early**, as soon as the other page is in `connected`. An offer that comes before this
  page calls `direct()` is kept for it (the latest one per page, until that page leaves the room),
  but every second spent before the call is a second of the deciding page's `timeoutMs` gone.
- **STUN is the app's choice.** `iceServers` is empty unless the app passes it, so without it only
  pages that can reach each other's own addresses (the same network) connect directly. Choosing a
  STUN server (a third party that sees both pages' addresses) is the app owner's decision; pass it
  on both pages:

  ```js
  const channel = await duel.direct(peerConn, {
    iceServers: [{ urls: "stun:stun.example.org:3478" }], // a STUN server you chose
    timeoutMs: 5000,
  });
  ```

  The switchboard runs no TURN server, so pages behind strict NATs stay on the relay.
- **`send` never throws.** It returns false when the message can't go. A `webrtc` channel that
  closes (the other page closed it, the network went, the connection failed, a send failed) says
  so once on `onClose` (`{reason}`: `closed`, `failed`, `send_failed`), and `open` turns false; a
  `relay` one ends when the room closes for the page. Call `direct()` again for a new one (or keep
  using the room). Your own `close()` isn't told.
- **The relay follows the page.** When the other page reconnects (a new connection id), a `relay`
  channel goes on to that person's newest page in the room; `peer` says which connection it is
  now. A `webrtc` channel doesn't depend on the relay at all.

## Bot commands that open an app

A command can hand out entry links, so a person opens an app by typing `/board`:

- in the config, next to the bot's other commands: `commands: { board: { description: "Open the
board", app: board } }`;
- from a session: `app_publish` with `command: { name, description }`; `app_discard` removes it.
  It can't take a configured command, teleclaude's own, or one of the session's project.

The switchboard answers the command itself, with no session involved: someone who may open the app
gets a fresh entry link in their private chat (ephemerally in a group, when Telegram allows it;
otherwise in their private chat); anyone else gets a short refusal.

## Permanent apps

```yaml
apps:
  public-url: https://example.com/tlc
  permanent:
    board:
      mount: /board/
      dir: ~/sites/board
      title: Board
      access: public # owner (default), any, public, or {users, dm, group, app, chats}
```

The switchboard takes a snapshot of each folder at start-up and on `apps` with `action: reload`; it
never serves the folder live. An `app.json` in the folder may add routes and a CSP, but the
config's mount and access win. Sessions can't publish over, move or discard a permanent app, and a
scratch app in a permanent app's way is discarded. Permanent apps are served with `no-cache` and an
`ETag`.

### Using an example folder as it is

A permanent app can serve a folder you don't own, such as a clone of
[teleclaude-examples](https://github.com/zmij/teleclaude-examples), and set what belongs to your
deployment in the config instead of editing the folder:

- `manifest:` is a [JSON merge patch](https://www.rfc-editor.org/rfc/rfc7386) over the folder's
  `app.json`: objects merge key by key, `null` removes a key, anything else (arrays too) replaces
  what is there. Use it for a route's repository, a CSP host, a route you don't want. The merged
  manifest is validated like any `app.json` when the app is taken; if it is refused, the app isn't
  taken (`apps` with `action: reload` says why, and that the patch took part), and the bot runs on.
  `id`, `title` and `access` come from the permanent app's own keys, so the patch may not set them.
- `files:` supplies JSON files by name, such as the `config.json` a page reads. Each value is
  written as JSON and served in place of the folder's file of that name, or next to the folder's
  files; it counts toward the app's limits. Only `.json` names, and not `app.json` (that's
  `manifest:`).

The folder itself is never written to. The
[GitHub board](https://github.com/zmij/teleclaude-examples/tree/master/apps/github-board) example
ships `owner/repo` placeholders;
this serves it for one repository:

```yaml
apps:
  public-url: https://example.com/tlc
  permanent:
    board:
      mount: /board/
      dir: ~/teleclaude-examples/apps/github-board
      title: Project board
      access: { chats: [-1001234567890] }
      manifest:
        routes:
          github: { handler: { repo: acme/widgets } }
          gh-user: { handler: { repo: acme/widgets } }
      files:
        config.json: { repo: acme/widgets, pages: 3, route: github, signIn: gh-user }
```

The repository must also be among the bot's [GitHub routes](#github-routes) repositories
(`extensions.github.repos`). A `git pull` in the clone is picked up on the next reload, with your overrides
applied again.

**Dependencies are yours.** An app's pages, and any packages they bundle or load, are your code:
keeping them up to date and secure is your job, not teleclaude's. teleclaude serves the files and
enforces the manifest; it doesn't install, audit or update anything. The same holds for
[commands handled by code](commands.md).

## Lifetime

Scratch apps belong to the bot, not the session: they survive session changes and switchboard
restarts. They are discarded at their `expires`, or after `unused-after` (default 7 days) with no
visit and no publish; the owner is told a day before and when it goes. A discarded app's URL
answers 410 for a week.

## What is recorded

Every request the apps' server answers, for every kind of app (scratch or permanent, public,
sandboxed, an extension's page) and for apps that aren't there (404, 410), is one `apps.request`
record in the bot's log at `info` (`apps.access-log: debug` or `off` in the config to move it or
leave it out), written when the answer has gone out or the connection closed: the method, the
path without its query, the status, the app and its kind, what was asked for (a file, a route,
the client library, a sign-in, ...), how long it took to the answer's end and to its first byte,
how many bytes the answer's body was, whether the client went away first, and who asked: the
person's Telegram id and access when the request carries an app session, else `anonymous`. Query strings, bodies, cookies and tokens are never recorded, and an
entry link's ticket or a sandboxed session's capability is replaced in the path. The same
requests are counted in the bot's metrics (requests, their duration, sign-ins, and how many
people used each app) and, with `traces: true`, each is a server span, the root of the
request's trace, whatever the access log's level. See
[Observability](observability.md#app-requests).

## The client library

Pages can load `<base-path>/_tc/sdk/teleclaude.js`; its TypeScript types are served beside it,
at `<base-path>/_tc/sdk/teleclaude.d.ts` (they are not in the plugin's own `types/`). Pages may not
run inline scripts (unless the manifest sets `inline-scripts`; see [Security](#security)), so the
code goes in a module file:

```html
<!-- index.html -->
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script type="module" src="app.js"></script>
<p id="who"></p>
```

```js
// app.js
import { connect } from "/tlc/_tc/sdk/teleclaude.js";

const app = await connect({ reload: "auto" });
app.ui.ready();
document.querySelector("#who").textContent = `Hello, ${app.user.firstName ?? app.user.access}`;
const diff = await app.api.call("diff");
```

- `connect()` finds the app's mount, asks `<mount>_tc/whoami`, and returns the app, its version,
  the person and the link's `param`, if any. The person: `user.access` (`owner`, `dm`, `group`,
  `both`, `app`, `chat`, `user`, `any` or `public`: how they may open the app), `user.standing`
  (their [standing](#standing) with the bot; absent for public visitors), `user.id` (absent when the
  switchboard doesn't know who opened the page), and `user.firstName` / `user.username` when the bot has
  seen them, from Telegram's launch data or the person's messages: display only, never trust them.
  `telegram` says whether the page runs inside Telegram, and `isolation` which kind of app it is.
- `api.call(route, body?, options?)` calls a route (`options`: `method`, `path`, `timeoutMs`,
  `signal`); errors are `AppError` with a `code` (`bad_request`, `unauthorized`, `forbidden`,
  `not_found`, `gone`, `too_large`, `unprocessable`, `rate_limited`, `unavailable`, `timeout`,
  `ai_not_allowed` ([no AI](#no-ai-for-app-level-people)) or
  `server`), the HTTP `status` (0 when the request never got an answer), `retryAfter` (seconds,
  when the switchboard says) and, for a model's refusal, its `body`. An async model route's
  answer is awaited by itself, up to `timeoutMs` or 10 minutes: it comes as an event, and
  `_tc/requests` is asked as a fallback (every 15 seconds while the stream is open, every 1 to 5
  seconds while it isn't).
- `events.subscribe(channels, onEvent, onState?)` (`channels` a list or `"all"`) returns an
  unsubscribe function. All subscriptions share one stream, which reconnects by itself (after 1
  to 30 seconds) and resumes with `Last-Event-ID`. `onState` hears `open`, `reconnecting`,
  `reset` (events were missed: read the state again) and `closed` (refused for good, e.g. the
  session ended).
- `reload: "auto"` reloads the page when a `version` event says a new version is published;
  `onVersion` instead of reloading. While the stream is down it checks `_tc/version` every 3
  seconds instead. `reload: "manual"` (the default) leaves reloading to the page.
- `ui.ready()` tells Telegram the page is ready (Telegram's `ready()`; nothing outside Telegram).
  `ui.theme()` gives the colours: Telegram's theme inside Telegram, else the system's.
  `ui.onTheme(callback)` calls back when they change, and returns a function that stops it.
- `signIn` (a separate export, usable before `connect()`): "Log In with Telegram" from any
  element, by redirect or in a popup, and the default button; see
  [Log In with Telegram](#log-in-with-telegram).
- `github(route)` signs the person in to GitHub through a `github-user` route; see
  [GitHub sign-in](#github-sign-in).
- `images.generate(options)` makes pictures, for apps that declare `"images": true`; see
  [Images](#images).
- `rooms.join(name, {route, body})` and `rooms.mine()`: the rooms the app's server code put the
  person in, over the relay; see [Rooms](#rooms).

Every request carries `X-Teleclaude: 1`; requests other than `GET` without it, or from another
origin, are refused. In a [sandboxed app](#sandboxed-apps) the library also takes the bearer token
from the address, sends it with every request and renews it; `isolation` says which kind of app it
is.

## Security

- **One origin.** All apps share the tunnel's origin. Path-scoped cookies and a path-scoped CSP
  keep apps from using each other by accident, but a hostile script in one app could still open
  another app's page. That is fine while the apps are your own agent's; don't put pages that
  render other people's content with inline scripts in an app shared widely, or make it a
  [sandboxed app](#sandboxed-apps): an opaque origin, and an API that takes only its in-memory
  bearer token.
- **The CSP** of every app allows only its own mount, the SDK and Telegram's script, plus what its
  manifest adds; no inline scripts unless `inline-scripts`; framing only by Telegram.
- **Paths** are checked before matching (no `..`, encoded characters or `//`), and files are looked
  up in the version's file list, never built from the request.
- **Entry links and session cookies** are stored hashed and never logged; at `info` the log has
  the app id and the person's id. Sandboxed apps' bearer tokens and file capabilities aren't
  stored at all (they are signed) and never logged.
- **GitHub tokens** stay in the switchboard: requests are built from a fixed list of read-only paths
  and query parameters on `https://api.github.com` (no redirects followed), for repositories the
  bot's config allows; the token is never logged, sent to a page or shown to the model, and a
  failing `token-command`'s output is never logged.
- **People's GitHub tokens** (sign-in) are encrypted in the store with a key from its own file,
  exist in plain form only for a request to GitHub, and never reach a page, the session, a model
  or the logs. The client secret is read from its file and never logged. A sign-in completes only
  in the app session that started it (state, PKCE, the session cookie).
- **Log In with Telegram**: the client secret is read from its file at each sign-in and goes only
  to Telegram's token endpoint; the code, the ID token and the PKCE verifier stay in the
  switchboard and are never logged. A sign-in completes once, in the browser that started it, and
  comes back only to a page of its own app.
- **Telegram launch data** is checked with a key derived from the bot token, which stays in the
  switchboard; the data itself is never stored or logged, only why it was refused. The session it
  starts keeps where the app was opened from (the chat and topic its link's token names, or the
  chat, its type and chat instance, as far as Telegram said), for the app's
  [server code](#server-code). Link tokens are not secret (everyone in the chat sees them) but
  random; a forwarded link still names its first chat
  ([Links that know their chat](#links-that-know-their-chat)).
- **Data the app shows** (route answers) is people's data: insert it as text, never as HTML.
- **The app's data** is the app's own ([Your app's data](#your-apps-data)): the switchboard never
  holds or opens it, and its server code enforces who may read and write what, with the person
  the switchboard verified.
- **Model routes** hand the model the request as data written by the person (their id and access
  come from the session cookie, never from the request); a request can't change apps, access or
  the bot. Bodies are never logged; the log has the app, who answered and how long it took.
  Public apps can't have model routes.
- **Server code** runs as you, unsandboxed (see [Server code](#server-code) and
  [#552](https://github.com/zmij/teleclaude/issues/552)). Its SDK calls reach only its own app's
  events and the chats it may post to; the person in its invocation is the one the
  switchboard verified, never one the page names. Bodies are never logged; the log has the app,
  the route and the request's id, and why a run gave no answer.
- **Events** go only to streams whose person may see them (the channel's audience, the person a
  `user` event is for), checked when the event is sent and again with every keep-alive. Public
  visitors get no `user` or restricted named-channel events. Events live in the switchboard's memory only and are never logged; the log
  has the app, channel, type and how many pages got it. The store keeps only each named channel's
  access; data an app needs to keep belongs in [its own database](#your-apps-data).
