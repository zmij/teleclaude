# GitHub user sign-in for Mini Apps: design

Status: phase 1 (sign-in) and phase 2 (approve, from apps and from [Approve buttons](../apps.md#approve-buttons) on Telegram messages) built, and `comment` with an allowlist of texts ([#668](https://github.com/zmij/teleclaude/issues/668)). Issue [#158](https://github.com/zmij/teleclaude/issues/158).
How to use what is built: [GitHub sign-in](../apps.md#github-sign-in).

Apps can already read a repository through the bot's token (the `github` route,
[GitHub routes](../apps.md#github-routes)). This document adds a switchboard feature any app of the bot
may use: a person **signs in to GitHub as themselves** inside the Mini App, and the app can then
ask the switchboard to perform a short allowlist of **write actions in their name**, starting with
approving a pull request. The first user is a private board of pull requests and issues; how it
looks is that app's business, not this document's.

## Goals and non-goals

Goals:

1. **Sign in inside the Mini App**, with GitHub's ordinary web sign-in (authorization code with
   PKCE). No device code, no detour through the system browser on clients where the webview can
   do it.
2. **Reads don't need it.** Apps keep reading through the bot's token; signing in only adds actions.
3. **A small app-facing API:** start a sign-in, ask the status, sign out, and call the allowed
   actions. The app draws its own UI.
4. **Act as the person.** An approval is the person's review on GitHub, counted like any other.
5. **Tokens never reach the page**, the session, a model or the logs.

Non-goals: signing in to teleclaude itself with GitHub (Telegram stays the identity), write access
beyond a short allowlist of actions, and GitHub Enterprise Server.

## 1. The GitHub App

A new GitHub App, owned by the maintainer and separate from the bot account's existing app (which
has broader rights and is used by agents):

- **Permissions:** _Pull requests_: read and write (to submit a review, and to comment on a pull
  request); _Metadata_: read; _Issues_: read and write when apps may `comment` (section 7). Nothing
  else. A user token can do only what **both** the app and the person may do
  ([GitHub](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)).
- **Expiring user tokens** on (8 hours, refresh token 6 months; see section 6). GitHub makes this
  the only option for apps registered from January 2027.
- **Callback URL:** the app's callback route (section 3), e.g.
  `https://example.com/tlc/board/_tc/github/callback` for an app mounted at `/board/`. GitHub
  allows several callback URLs, one per app that uses sign-in.
- No webhook, no private key (installation tokens aren't used), device flow off.
- **Installed** only on the repositories apps act on. A person's token reaches a repository only
  where the GitHub App is installed.

The client secret is created once on GitHub and saved in a file (mode 600). Sign-in needs it to
redeem a code, refresh a token and revoke a grant.

## 2. Configuration

In the bot's private `config.yaml` only (never a settings file). The App is described once, in the
bot's `extensions.github.apps`; `user-auth` holds only what is sign-in's own:

```yaml
telegram:
  my_bot:
    extensions:
      github:
        apps:
          - name: sign-in
            app-id: 123456
            key: ~/.config/teleclaude/sign-in-app.pem # chmod 600
            client-id: Iv23li0123456789abcd
            client-secret-file: ~/.config/teleclaude/github-app-secret # chmod 600
        repos: [zmij/teleclaude]
        user-auth:
          key-file: ~/.config/teleclaude/github-user-key # chmod 600; created on first use
          actions: [approve, comment] # the write actions apps may offer; nothing else is allowed
          comments: [approve, continue] # the only texts comment may post; none: comment is off
```

People sign in through one of the bot's Apps with a client id; the page names it (`githubApp` in
`start`), and with only one such App it is the default. Each link remembers its App (the
extension's `github_users.github_app`), so refresh and revoke use that App's client. The first
version had `client-id` and `client-secret-file` in `user-auth`; they are still read, as an App
named `user-auth`, with a warning to move them.

An app opts in with a route in its `app.json`:

```json
{ "routes": { "gh-me": { "handler": { "type": "github-user", "repo": "zmij/teleclaude" } } } }
```

The repository must be in `repos`. The route has fixed sub-paths (section 4); everything else is
refused. Public apps can't have one, as with `github` routes.

## 3. Signing in inside the Mini App

### The flow

1. The page (signed in to the app with Telegram's launch data, as today) calls `start` on its
   `github-user` route (`X-Teleclaude: 1`, the app session), on a tap of its own sign-in control.
2. The switchboard creates a **sign-in state**: 32 random bytes, a PKCE verifier, the
   Telegram user id, the app, the app session's id and the page's return path (inside the mount).
   It lives 10 minutes, in memory, and is used once. The answer is GitHub's authorize URL with
   `client_id`, `redirect_uri`, `state`, `code_challenge` and `code_challenge_method=S256`
   ([PKCE on GitHub](https://github.blog/changelog/2025-07-14-pkce-support-for-oauth-and-github-app-authentication/)).
3. The page navigates the webview there (`location.assign`). The person signs in to GitHub if the
   webview has no GitHub session (password and 2FA), then taps **Authorize**. GitHub shows the
   authorize page only the first time; later sign-ins pass straight through.
4. GitHub redirects to `<mount>_tc/github/callback?code=…&state=…`. The callback answers a small
   page of ours (no session check, `Referrer-Policy: no-referrer`) that takes the code out of the
   address and posts the code and state to `<mount>_tc/github/finish` from our origin, with
   `X-Teleclaude: 1`. That request carries the app's session cookie, even a `SameSite=Strict` one
   from an entry link, which a cross-site redirect wouldn't. The switchboard takes the state (once),
   checks that the session is the one that started it, redeems the code with the client secret
   and the verifier, reads `GET /user` (id, login, avatar), and stores the link (section 5).
5. The page goes on to the saved return path, on its own origin, with its cookie; `me` now
   answers `signedIn: true` with the login and avatar.

On a refused or abandoned sign-in (`error=access_denied`, an expired or unknown state, a session
that doesn't match), the callback redirects back with `#github=failed:<reason>` and nothing is
stored.

**Why the callback is ours, not a t.me link.** GitHub returns with `?code=…&state=…` appended to
the callback URL, while a t.me link passes only its `startapp` value into the Mini App, at most 512
characters of `A-Z`, `a-z`, `0-9`, `_` and `-` ([Mini Apps](https://core.telegram.org/bots/webapps)).
So the code exchange always happens on our server. In the in-webview flow no further redirect is
needed: GitHub returns straight into the app's page in the same webview.

### What the webview does on the round trip

These are the points the flow depends on, and what the docs say about each:

- **Leaving the app's origin.** The Mini Apps docs describe `openLink` (opens a link in the
  external browser, keeping the Mini App open) and `openTelegramLink`, but say nothing about the
  page navigating its own webview to another site
  ([Mini Apps](https://core.telegram.org/bots/webapps)). On the mobile clients the webview is
  ours to navigate. Whether every client allows it is a **live test** (section 8).
- **Telegram methods off-origin.** Since July 2026, Telegram refuses Mini App methods from origins
  other than the Mini App's own domain
  ([Bot API changelog](https://core.telegram.org/bots/api-changelog)). That is harmless here:
  GitHub's pages never call them, and the flow comes back to our origin before the page uses
  `showConfirm` or the back button again.
- **Launch data after the return.** Telegram passes launch data in the URL fragment of the first
  load. After the round trip the fragment is gone. Our session doesn't need it: the app session is
  a cookie on our origin. `telegram-web-app.js` keeps its launch parameters in `sessionStorage`
  for reloads on the same origin, so theme, viewport and `initDataUnsafe` should come back too;
  confirming that is a live test. If they don't, the page asks `whoami` for the person and theme
  and carries on, and a fresh launch fixes the rest.
- **The cookie.** It is `SameSite=None; Secure; Partitioned`. On the mobile clients the Mini App is
  the top-level page, so its partition is our site both before and after the round trip.
- **Framing.** GitHub forbids framing of its pages (`X-Frame-Options` and `frame-ancestors`;
  [GitHub's CSP journey](https://github.blog/engineering/platform-security/githubs-csp-journey/)),
  so the authorize page can't be shown in an iframe or a dialog of ours. Telegram Web runs Mini
  Apps **inside a frame**, so on Telegram Web the webview can't navigate to GitHub at all: it needs
  the fallback below.
- **Passkeys.** In an app's webview, WebAuthn works only where the host app allows it for the site
  (on iOS an entitlement for the domain; on Android an opt-in of the WebView). Telegram isn't
  likely to have that for github.com, so passkey sign-in may fail inside the webview. Password plus
  2FA (an authenticator app, SMS or GitHub Mobile) doesn't depend on it. A live test; a person
  whose only sign-in is a passkey uses the fallback.

### The fallback: the system browser

Where the webview can't do it (Telegram Web, any client that turns out to open github.com
externally, a passkey-only account), the same flow runs in the system browser:

- The page calls `Telegram.WebApp.openLink(authorizeUrl)`, which keeps the Mini App open. The state
  is marked **external**.
- The browser has no app cookie, so the callback can't check the session. Instead the state alone
  identifies the sign-in. It is random, single-use, 10 minutes, and bound server-side to the
  Telegram user and the app session.
- The callback stores the link as **pending** and then sends the browser **back into Telegram**: a
  `303` to the app's direct link, whatever `apps.direct-link` resolves to for that app
  (`t.me/<bot>?startapp=<app>` through the main Mini App, or the app's own `/newapp` link). That
  reopens Telegram and the app, which finds the pending sign-in. On phones the link opens the
  Telegram app directly; on desktop it goes through t.me's "Open in Telegram" page first. Without a
  direct link configured, the callback shows a plain page instead: "Signed in as @login. Return to
  Telegram."
- The Mini App hears of it on its live events channel (or by polling `me` every few seconds). It
  must ask the person to confirm the GitHub login it shows, and calls `confirm` only on their tap:
  the link becomes active only then. That confirmation is what stops someone from slipping their own GitHub account into
  another person's sign-in.

`start` answers `external: true` by itself for `Telegram.WebApp.platform` values where the in-app
flow is known not to work (after the live tests); an app may also ask for it (`{ external: true }`),
for example from a "Use the browser instead" control.

## 4. The `github-user` route

Sub-paths, all with the app session; writes need `X-Teleclaude: 1`:

| Request                    | Does                                                         |
| -------------------------- | ------------------------------------------------------------ |
| `GET me`                   | `{ signedIn, login, avatar, canWrite, expired, pending }`    |
| `POST start`               | `{ url }` to navigate to, or `{ url, external: true }`       |
| `POST confirm`             | activates a pending (external) link                          |
| `POST signout`             | revokes and forgets the link                                 |
| `POST pulls/<n>/approve`   | approves pull request `n` at `{ sha }` (section 7)           |
| `POST issues/<n>/comments` | comments `{ body }` on issue or pull request `n` (section 7) |

`canWrite` is the person's own `permissions.push` on the repository, read with their token and
cached for 5 minutes, so an app can offer actions only to people who may take them. The client
library wraps the route (`app.github(route)` with `.me()`, `.signIn()`, `.signOut()`, `.confirm()`,
`.approve(n, sha)`, `.comment(n, body)`), and the app's live events carry `github.signed-in` and `github.signed-out`.

## 5. Storage

A new store table, so `SCHEMA_VERSION` goes up by one with a migration and an upgrade test:

- `github_users`: Telegram user id (primary key), GitHub id and login, avatar URL, the access token
  and its expiry, the refresh token and its expiry, state (`active` or `pending`), created and last
  used.
- `github_actions`: an audit row per write: time, Telegram user id, GitHub login, app, repository,
  action, target (pull request and SHA, or issue and the listed comment), outcome. No token, and
  no text but a comment from the owner's list.

One link per person per bot, shared by every app of the bot that has a `github-user` route.

**Tokens are encrypted** with AES-256-GCM (a fresh nonce per value, the user id as associated data)
under a key read from `key-file`:

- The key is 32 random bytes, created with mode 600 on first sign-in, and read into a `Secret`.
- A separate file, rather than a key derived from the bot token, so that changing the bot token
  doesn't sign everyone out, and so that copies of the database (the release backups) don't carry
  what opens it.
- A missing or changed key makes the stored links unreadable: they are dropped and people sign in
  again. `doctor` reports a key file that is readable by others.

Tokens exist in plain form only in memory, inside `Secret`, for the length of a request to GitHub.
They never go into IPC messages, logs, errors, `whoami`, or anything the session sees.

A person's link is deleted when they lose access to the bot, and when they sign out.

## 6. Refresh and sign-out

- **Refresh.** An access token lasts 8 hours; the refresh token 6 months, and using it returns a
  new pair and ends the old one
  ([refreshing user tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)).
  The switchboard refreshes on demand, when a request finds the token within 5 minutes of expiry, under
  a per-person lock so two requests can't spend the same refresh token. A `bad_refresh_token`
  marks the link **expired** (`me` says so), and the person has to sign in again.
- **Sign-out** deletes the link and revokes the grant on GitHub, `DELETE
/applications/{client_id}/grant` with the client id and secret and the person's token
  ([OAuth authorizations](https://docs.github.com/en/rest/apps/oauth-applications)). That ends
  every token of the app for that person. If GitHub can't be reached, the link is deleted anyway
  and the failure logged; the person can also revoke the app on GitHub's settings page.

## 7. Approve and comment

### Approve

`POST pulls/<n>/approve` with `{ sha }`, the head commit the page showed. The switchboard:

1. checks the person's link is active (refreshing it if due) and `approve` in `actions`;
2. limits it to 10 writes a minute per person;
3. reads the pull request **with the person's token**: it must be open, its head must be `sha`
   (else 409 `stale_head`: the page reloads it), and its author must not be the person (GitHub
   refuses approving one's own pull request; checking first gives a clear message);
4. checks `canWrite` (section 4);
5. submits `POST /repos/{owner}/{repo}/pulls/{n}/reviews` with `event: APPROVE` and `commit_id`;
6. writes the audit row and an `info` log line (person, login, pull request, outcome).

An app should ask the person first (Telegram's `showConfirm`, naming the pull request and the GitHub
login). The switchboard can't see that dialog; what protects the write server-side is the app session, `X-Teleclaude: 1` (which a
cross-site page can't send without a preflight our origin refuses), and the checks above.

Whether anyone is told of approvals is an app setting (section 9).

### Comment

`POST issues/<n>/comments` with `{ body }` posts a comment on an issue or a pull request's
conversation as the person, so GitHub shows it as theirs: an app's one-tap answers on issues
waiting for a decision (`approve`, `continue`). The page must not be able to post text of its own
in someone's name, so the body is not free: `user-auth.comments` lists the texts, and the body must
equal one exactly. An empty list, or `comment` missing from `actions`, turns it off. The
switchboard:

1. checks `comment` in `actions` and a non-empty `comments` (`not_allowed`), and the body in the
   list (`body_not_allowed`; not audited, so the table keeps only listed texts);
2. checks the person's link is active, and shares approve's 10 writes a minute;
3. reads the issue **with the person's token** (`GET /repos/{owner}/{repo}/issues/{n}`, which
   answers for pull requests too): it must exist (`not_found`, also when the repository's issues
   are off) and be open (`closed`); a locked one needs `canWrite` (`no_permission`);
4. posts `POST /repos/{owner}/{repo}/issues/{n}/comments`; GitHub's 403 (the person may not
   comment, or the sign-in App lacks _Issues_ write) is `no_permission`, anything else but 201 is
   `github`;
5. writes the audit row (`comment`, `issue/<n>:<body>`) and the log line, and tells the route's
   `notify`.

The person's push permission isn't required: anyone GitHub lets comment may. Whoever reads the
answer (a board, an agent) sees on GitHub who wrote it.

## 8. Phases and tests

| Phase           | Contents                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1. Sign-in      | `user-auth` config, the key file, the tables, `start`, the callback, `me`, `signout`, refresh, the client library, docs |
| 2. Approve      | the `approve` action with its checks and audit                                                                          |
| 3. The fallback | external sign-in with the pending link and confirmation, if the live tests show a client needs it (Telegram Web does)   |
| Comment         | the `comment` action with an allowlist of texts (`user-auth.comments`), approve's checks where they apply               |
| later           | more actions on request (request changes)                                                                               |

**Tests** use a fake GitHub (a local HTTP server) that checks PKCE S256 against the verifier,
rotates refresh tokens and refuses a reused one, serves `/user`, pull requests and permissions,
records reviews, and accepts grant deletions. They cover: state reuse, expiry and session
mismatch; a code redeemed once; the refresh lock under concurrent requests; `bad_refresh_token` →
expired; the head-SHA, author, permission and rate-limit refusals; revocation on sign-out and on
losing access; tokens absent from logs, errors and `whoami`; the migration from the previous
schema; and a wrong key dropping links.

**Live tests** before relying on it:

1. The in-app round trip on iOS, Android, macOS, Telegram Desktop and Telegram Web (A and K): does
   the webview go to github.com and come back to our origin, with the cookie and with
   `telegram-web-app.js` working again?
2. GitHub sign-in inside the webview: password with an authenticator app, with GitHub Mobile, and
   with a passkey.
3. The callback: does GitHub accept a callback URL under the app's mount, and several callback
   URLs for several apps?
4. An approval through the app counts for branch protection's required reviews, and approving
   one's own pull request is refused.
5. The fallback with `openLink`, and the return through the direct link: on iOS and Android it
   should reopen Telegram and the app; on macOS, Telegram Desktop and Telegram Web it should go
   through t.me's "Open in Telegram" page. Does the reopened app find the pending sign-in, and does
   an app without a direct link show the plain page?

## 9. Decisions

From the owner's review (December 2026):

1. **Who may sign in:** everyone who may open the app; no extra list (`who` is dropped).
2. **Telling someone of an action:** an app setting, off by default: the `github-user` route's
   `notify`, `"owner"` or a chat id (built in phase 2). `"session"` is left for later: the session
   has no event for it yet. The audit table is kept either way.
3. **Actions:** Approve alone first; Request changes and Comment later, on request. Comment came
   with [#668](https://github.com/zmij/teleclaude/issues/668), limited to the texts the owner
   lists (`user-auth.comments`).
4. **The GitHub App:** one per bot, shared by its apps. For tcldbot it is "teleclaude github app",
   with the callback `https://wip.bandf.team/tlc/board/_tc/github/callback`.
5. **The fallback:** build the in-webview flow first; decide on the system-browser fallback after
   the live tests (section 8).

Built in phase 1: the `user-auth` config, the key file, the tables (schema 39), `start`, the
callback and `finish`, `me` (with `canWrite`), `signout` with revocation, refresh under a lock,
signing out people who lose access, `app.github(route)` in the client library and the
`github.signed-in` / `github.signed-out` events.

Built in phase 2: `POST pulls/<n>/approve` with the checks of section 7 (an error code per
refusal: `not_allowed`, `not_signed_in`, `expired`, `rate_limited`, `not_found`, `closed`,
`stale_head`, `own_pr`, `no_permission`, `github`), the audit rows, `.approve(n, sha)` in the
client library, and the route's `notify` (`"owner"` or a chat id). No schema change: phase 1's
`github_actions` table holds the audit.

Built with [#668](https://github.com/zmij/teleclaude/issues/668): `POST issues/<n>/comments` with
the checks of section 7 (`not_allowed`, `body_not_allowed`, `not_signed_in`, `expired`,
`rate_limited`, `not_found`, `closed`, `no_permission`, `github`), `user-auth.comments`, and
`.comment(n, body)` in the client library. No schema change: `github_actions` holds its rows too.

Not yet: sandboxed apps, the fallback, request changes, comments of the page's own text,
`notify: "session"`.
