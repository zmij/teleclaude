# GitHub sign-in for apps: design

Status: proposed. Issue [#158](https://github.com/zmij/teleclaude/issues/158). Nothing here is built
yet.

The [github-board](https://github.com/zmij/teleclaude/issues/158) Mini App lists a repository's
pull requests and issues. It reads them through the bot's token (the `github` route,
[GitHub routes](../apps.md#github-routes)), so anyone who may open the board sees it without signing
in. This document adds the next step: a person **signs in to GitHub as themselves** inside the
Mini App, and the board can then act in their name, starting with a one-tap **Approve** on a pull
request.

The feature lives in the apps layer and is generic: any app of the bot may use it, and the board
is its first user.

## Goals and non-goals

Goals:

1. **Sign in inside the Mini App**, with GitHub's ordinary web sign-in (authorization code with
   PKCE). No device code, no detour through the system browser on clients where the webview can
   do it.
2. **Readable without signing in.** Reads stay on the bot's token; signing in only adds actions.
3. **GitHub-style UI.** A "Sign in" button top right; once signed in, the person's avatar there,
   with a menu to sign out.
4. **Act as the person.** An approval is the person's review on GitHub, counted like any other.
5. **Tokens never reach the page**, the session, a model or the logs.

Non-goals: signing in to teleclaude itself with GitHub (Telegram stays the identity), write access
beyond a short allowlist of actions, and GitHub Enterprise Server.

## 1. The GitHub App

A new GitHub App, owned by the maintainer and separate from the bot account's existing app (which
has broader rights and is used by agents):

- **Permissions:** _Pull requests_: read and write (to submit a review); _Metadata_: read. Nothing
  else. A user token can do only what **both** the app and the person may do
  ([GitHub](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)).
- **Expiring user tokens** on (8 hours, refresh token 6 months; see section 6). GitHub makes this
  the only option for apps registered from January 2027.
- **Callback URL:** the app's callback route (section 3), e.g.
  `https://wip.bandf.team/tlc/board/_tc/github/callback`.
- No webhook, no private key (installation tokens aren't used), device flow off.
- **Installed** only on the repositories the board shows. A person's token reaches a repository
  only where the app is installed.

The client secret is created once on GitHub and saved in a file (mode 600). Sign-in needs it to
redeem a code, refresh a token and revoke a grant.

## 2. Configuration

In the bot's private `config.yaml` only (never a settings file), next to the existing `github:`
token for reads:

```yaml
telegram:
  my_bot:
    github:
      token-file: ~/.config/teleclaude/github-token # reads, as today
      repos: [zmij/teleclaude]
      user-auth:
        client-id: Iv23li0123456789abcd
        client-secret-file: ~/.config/teleclaude/github-board-secret # chmod 600
        key-file: ~/.config/teleclaude/github-user-key # chmod 600; created on first use
        who: access # access (default), owner, or a list of Telegram user ids
        actions: [approve] # the write actions apps may offer; nothing else is allowed
```

An app opts in with a route in its `app.json`:

```json
{ "routes": { "me": { "handler": { "type": "github-user", "repo": "zmij/teleclaude" } } } }
```

The repository must be in `repos`. The route has fixed sub-paths (section 4); everything else is
refused. Public apps can't have one, as with `github` routes.

## 3. Signing in inside the Mini App

### The flow

1. The page (signed in to the app with Telegram's launch data, as today) shows **Sign in**. A tap
   posts to `<mount>_tc/github/start` (`X-Teleclaude: 1`, the app session).
2. The sidecar checks `who`, creates a **sign-in state**: 32 random bytes, a PKCE verifier, the
   Telegram user id, the app, the app session's id and the page's return path (inside the mount).
   It lives 10 minutes, in memory, and is used once. The answer is GitHub's authorize URL with
   `client_id`, `redirect_uri`, `state`, `code_challenge` and `code_challenge_method=S256`
   ([PKCE on GitHub](https://github.blog/changelog/2025-07-14-pkce-support-for-oauth-and-github-app-authentication/)).
3. The page navigates the webview there (`location.assign`). The person signs in to GitHub if the
   webview has no GitHub session (password and 2FA), then taps **Authorize**. GitHub shows the
   authorize page only the first time; later sign-ins pass straight through.
4. GitHub redirects to `<mount>_tc/github/callback?code=…&state=…`. The callback lives under the
   app's mount, so the browser sends the app's session cookie with it. The sidecar takes the state
   (once), checks that the cookie's session is the one that started it, redeems the code with the
   client secret and the verifier, reads `GET /user` (id, login, avatar), and stores the link
   (section 5).
5. It answers `303` to the saved return path. The page loads again, on its own origin, with its
   cookie, and `whoami` now carries `github: { login, avatar }`.

On a refused or abandoned sign-in (`error=access_denied`, an expired or unknown state, a session
that doesn't match), the callback redirects back with `#github=failed:<reason>` and nothing is
stored.

### What the webview does on the round trip

These are the points the flow depends on, and what the docs say about each:

- **Leaving the app's origin.** The Mini Apps docs describe `openLink` (opens a link in the
  external browser, keeping the Mini App open) and `openTelegramLink`, but say nothing about the
  page navigating its own webview to another site
  ([Mini Apps](https://core.telegram.org/bots/webapps)). On the mobile clients the webview is
  ours to navigate. Whether every client allows it is a **live test** (section 9).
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
- The callback stores the link as **pending** and shows a plain page: "Signed in as @login. Go back
  to Telegram."
- The Mini App, waiting with a spinner, hears of it on its live events channel (or by polling
  `me` every few seconds). It shows "Continue as @login?", and the link becomes active only on
  that tap. That confirmation is what stops someone from slipping their own GitHub account into
  another person's sign-in.

The page picks the fallback by itself on `Telegram.WebApp.platform` values where the in-app flow
is known not to work (after the live tests), and offers "Use the browser instead" on the signing-in
screen everywhere else.

## 4. The `github-user` route

Sub-paths, all with the app session; writes need `X-Teleclaude: 1`:

| Request                  | Does                                                            |
| ------------------------ | --------------------------------------------------------------- |
| `GET me`                 | `{ signedIn, login, avatar, canWrite, expired }`, or signed out |
| `POST start`             | `{ url }` to navigate to, or `{ url, external: true }`          |
| `POST confirm`           | activates a pending (external) link                             |
| `POST signout`           | revokes and forgets the link                                    |
| `POST pulls/<n>/approve` | approves pull request `n` at `{ sha }` (section 7)              |

`canWrite` is the person's own `permissions.push` on the repository, read with their token and
cached for 5 minutes. The board shows Approve only when it is true.

## 5. Storage

A new store table, so `SCHEMA_VERSION` goes up by one with a migration and an upgrade test:

- `github_users`: Telegram user id (primary key), GitHub id and login, avatar URL, the access token
  and its expiry, the refresh token and its expiry, state (`active` or `pending`), created and last
  used.
- `github_actions`: an audit row per write: time, Telegram user id, GitHub login, app, repository,
  action, target (pull request and SHA), outcome. No token, no message text.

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
  The sidecar refreshes on demand, when a request finds the token within 5 minutes of expiry, under
  a per-person lock so two requests can't spend the same refresh token. A `bad_refresh_token`
  marks the link **expired**: the page shows "Sign in again".
- **Sign-out** deletes the link and revokes the grant on GitHub, `DELETE
/applications/{client_id}/grant` with the client id and secret and the person's token
  ([OAuth authorizations](https://docs.github.com/en/rest/apps/oauth-applications)). That ends
  every token of the app for that person. If GitHub can't be reached, the link is deleted anyway
  and the failure logged; the person can also revoke the app on GitHub's settings page.

## 7. Approve

`POST pulls/<n>/approve` with `{ sha }`, the head commit the page showed. The sidecar:

1. checks the person's link is active (refreshing it if due), `who`, and `approve` in `actions`;
2. limits it to 10 writes a minute per person;
3. reads the pull request **with the person's token**: it must be open, its head must be `sha`
   (else 409 `changed`: the page reloads it), and its author must not be the person (GitHub
   refuses approving one's own pull request; checking first gives a clear message);
4. checks `canWrite` (section 4);
5. submits `POST /repos/{owner}/{repo}/pulls/{n}/reviews` with `event: APPROVE` and `commit_id`;
6. writes the audit row and an `info` log line (person, login, pull request, outcome).

The page asks first with Telegram's `showConfirm`: "Approve #n as @login?". The sidecar can't see
that dialog; what protects the write server-side is the app session, `X-Teleclaude: 1` (which a
cross-site page can't send without a preflight our origin refuses), and the checks above.

Whether the bot or the session is told of approvals is open (section 10).

## 8. The board's UI

- **Signed out:** the board as today, and a **Sign in** button top right in GitHub's style (outline
  button with the mark). No Approve buttons.
- **Signing in:** the webview is on GitHub; on return, a short "Signing in…" until `me` answers.
  In the fallback, a spinner with "Finish signing in in your browser" and a "Cancel" link.
- **Signed in:** the avatar top right; tapping it opens a menu with "Signed in as @login" and
  **Sign out**. Pull requests the person may approve get an **Approve** button; after approving, a
  green check and "Approved", and the list refreshes.
- **Expired:** the avatar greyed with a dot; Approve buttons become "Sign in again".
- **Errors** (changed head, refused, rate limited) as a short toast; nothing is retried
  automatically.

## 9. Phases and tests

| Phase           | Contents                                                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1. Sign-in      | `user-auth` config, the key file, the tables, `start`, the callback, `me`, `signout`, refresh; the board's button and avatar |
| 2. Approve      | the `approve` action with its checks and audit; the board's Approve button                                                   |
| 3. The fallback | external sign-in with the pending link and confirmation, if the live tests show a client needs it (Telegram Web does)        |
| later           | more actions on request (request changes, comment), other apps                                                               |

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
5. The fallback with `openLink`, and returning to the Mini App.

## 10. Open questions

1. **Who may sign in:** everyone with access to the app (`who: access`), or only listed people?
2. **Telling someone:** should an approval through the board notify the owner, the session, or the
   group the board belongs to?
3. **More actions:** Request changes and Comment in phase 2 too, or Approve alone first?
4. **The GitHub App:** name ("teleclaude board"?) and owner (your account or an organization).
5. **The fallback:** build it only for the clients the live tests rule out, or offer "Use the
   browser" everywhere from the start?
