# LLM provider credential custody: design

Status: sketch for discussion, nothing built; third pass. The owner's brief and answers are under
[Decided](#decided); everything else this sketch chooses is listed under
[Assumptions for review](#assumptions-for-review), and what is still open under
[Open questions](#open-questions). Builds on [the headless wrapper](headless-wrapper.md),
[Codex models](../codex.md),
[sessions of other OS users and hosts](multi-session.md#sessions-of-other-os-users) and the
[budget fact](session-metadata.md#the-budget).

Today each harness signs in by itself: Claude Code holds its claude.ai login in
`~/.claude/.credentials.json` (or the macOS Keychain), the Codex proxy holds one ChatGPT sign-in in
its auth folder, and an API key comes from the environment. One OS user has one account per
provider, a login needs a terminal on that machine (or the Codex device code, which the wrapper
already sends to Telegram), and a session out of usage pauses until the window resets.

**Credential custody** moves every credential into one place per user and host, the
**custodian**: one process per OS user that holds the user's **plans** (accounts), logs them in
through Telegram, reads their usage, and keeps the credentials wrapped sessions run on. Sessions
reach a plan's credentials through files the custodian manages; switching a session to another
plan is relinking and a restart with `--resume`, confirmed by the owner in Telegram.

## Goals and non-goals

Goals:

- All of a user's provider credentials held by the custodian: subscriptions and API keys, Claude
  and Codex, a single subscription too.
- Wrapped sessions always run on credentials from the custodian; a wrapper may run sessions on
  different plans.
- Adding a plan from Telegram, with no terminal on the machine that keeps it, or by moving the
  user's existing login into custody.
- Switching sessions among the owner's own plans: all of a plan's sessions when it runs out, or one
  session at any time, on a turn boundary; confirmed in Telegram.
- Usage and limits per plan, reported to the sidecar.
- Secrets never pass through the sidecar's store, logs, a session or the model.

Non-goals (this pass): providers other than Anthropic and OpenAI; a vault or OS keychain
integration beyond what Claude Code itself uses; sharing a plan between people.

## What the providers offer

The design runs the providers' own, unmodified CLIs, so their mechanics decide much of it.
**Tried** marks what was run on this machine (Claude Code 2.1.341, Linux) with a throwaway `HOME`
and `CLAUDE_CONFIG_DIR`, fake credentials and a fake API on `127.0.0.1` (`ANTHROPIC_BASE_URL`),
never completing a login; the rest is cited.

### Claude Code

- **Where a login lives:** inside the config folder (`CLAUDE_CONFIG_DIR`, default `~/.claude`).
  Linux: `.credentials.json`, mode 600. macOS: the Keychain, in an entry keyed to that folder; the
  file only when the Keychain refuses the write, "such as when it's locked in an SSH session"
  ([credential management](https://code.claude.com/docs/en/authentication#credential-management)).
  No documented switch makes macOS use the file. A third-party reader reports the entry's name as
  `Claude Code-credentials` for the default folder and `Claude Code-credentials-<first 8 hex of the
  SHA-256 of the folder's path>` otherwise
  ([ai-usagebar](https://docs.rs/crate/ai-usagebar/0.21.0/source/src/anthropic/keychain.rs)).
- **The account:** the folder's `.claude.json` keeps the account's details (`oauthAccount`) with
  per-folder state (projects, trust, settings it writes). With `CLAUDE_CONFIG_DIR` set, it is inside
  the folder (tried); for the default folder it is `~/.claude.json`.
- **Credentials are read on every request** (tried): a running headless session, its
  `.credentials.json` a symlink into another folder, sent each turn's request with the token then in
  the file: rewritten in place, or replaced by a rename. strace shows the file opened dozens of
  times in one turn. This fits the owner's observation that switching the account under a live
  session disconnects its Remote Control.
- **Refresh and its lock** (tried, strace, an expired fake token, the network blocked): before
  refreshing, Claude Code takes `<config folder>/.oauth_refresh.lock` (a directory, with an
  `.owner` file) and `<config folder>.lock` next to the folder. Both are per config folder:
  **processes in different folders don't coordinate, even when their credentials file links to one
  file.** A refresh token "works once, because the exchange replaces it"
  ([env vars](https://code.claude.com/docs/en/env-vars), `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`).
- **A write replaces the link** (tried): when the real token endpoint rejected the fake tokens,
  Claude Code wrote an emptied credential (empty access and refresh tokens, `expiresAt` 0), and the
  session's `.credentials.json` became a regular file, the link gone, the linked file untouched.
  The success path is expected to write the same way (not seen: no real login).
- **Refreshing on demand:** with `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` and `CLAUDE_CODE_OAUTH_SCOPES`
  set, `claude auth login` exchanges the refresh token without a browser and writes the new login
  into its folder ([env vars](https://code.claude.com/docs/en/env-vars)).
- **The sign-in ends** on a fixed date that use doesn't extend; `claude auth status --text` shows
  it ([renew](https://code.claude.com/docs/en/authentication#check-when-a-stored-login-ends)).
- **The flow:** browser OAuth with PKCE: a loopback listener of the CLI's for a browser on the same
  machine, otherwise Anthropic's page (`platform.claude.com/oauth/code/callback`, in the binary)
  shows a code to paste. The redirect URIs are Anthropic's
  ([#24870](https://github.com/anthropics/claude-code/issues/24870),
  [#36015](https://github.com/anthropics/claude-code/issues/36015)). **No device flow.**
- **What each command prints** (tried):
  - `claude auth login` needs no terminal: with pipes it prints `If the browser didn't open,
    visit:`, the URL (`https://claude.ai/oauth/authorize?<opaque id>`), and `Paste code here if
    prompted >`, then reads the code on stdin; the login goes into its `CLAUDE_CONFIG_DIR`.
  - `claude setup-token` needs a pseudo-terminal; then the same kind of URL and paste prompt. It
    prints a one-year token and stores nothing.
  - `/login` in a headless `-p` session: "/login isn't available in this environment."
- **`setup-token` and the subscription:** the token "authenticates with your Claude subscription
  and requires a Pro, Max, Ultra, Team, or Enterprise plan"; it can't do Remote Control or claude.ai
  connectors ([long-lived token](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)).
  That its use counts against the plan's limits like a `/login` session follows from that, but no
  Anthropic page says the limits are the same; unconfirmed. It is documented only as
  `CLAUDE_CODE_OAUTH_TOKEN`; whether Claude Code takes it from `.credentials.json` (as an access
  token with no refresh token) is to try.
- **API keys:** `ANTHROPIC_API_KEY`, or `apiKeyHelper`, a command Claude Code runs for the key and
  re-runs on a TTL or a 401 ([apiKeyHelper](https://code.claude.com/docs/en/settings-reference#apikeyhelper)).

### Codex (ChatGPT)

- **Where a login lives:** `$CODEX_HOME/auth.json` (default `~/.codex`), or the OS keyring
  (`cli_auth_credentials_store`) ([Codex auth](https://developers.openai.com/codex/auth)).
  CLIProxyAPI, our Codex proxy, keeps its own sign-ins in its auth folder.
- **Refresh:** Codex refreshes by itself; the refresh token rotates. "Do not share the same file
  across concurrent jobs or multiple machines"
  ([CI/CD auth](https://developers.openai.com/codex/auth/ci-cd-auth)).
- **`codex login`** (source, `codex-rs/cli/src/login.rs`): "Starting local login server on
  http://localhost:1455. If your browser did not open, navigate to this URL to authenticate:", the
  URL, then "On a remote or headless machine? Use `codex login --device-auth` instead." Fixed
  redirect, no paste prompt.
- **`--device-auth`** (`codex-rs/login/src/device_code_auth.rs`): a link (`<issuer>/codex/device`)
  and a one-time code, "(expires in 15 minutes)"; turned on first in the ChatGPT account's security
  settings.
- **CLIProxyAPI** load-balances round-robin across all sign-ins in its auth folder
  ([README](https://github.com/router-for-me/CLIProxyAPI)), and has its own device login.

### What this means

- **No callback through the sidecar** for either provider: both redirect only to loopback (and
  Claude to its code page). The exposed sidecar can serve a page for a pasted code or key.
- **Files work for Claude on Linux:** sessions read credentials per request, so a link to a file
  the custodian manages carries changes to running sessions.
- **Sessions don't coordinate refreshes across folders**, and a session's write replaces its link.
  So the custodian refreshes, ahead of the sessions ([below](#refresh)).
- **macOS keeps logins in the Keychain**, per folder; files apply there only where the Keychain
  refuses writes. An open question.

## The model

- **The custodian:** one process per OS user and host, identified as `user@host`, shared by every
  bot's sidecar that user connects to and every wrapped session of that user. It runs outside the
  wrappers, as a service of the user.
- **Plans** (profiles): the owner's own accounts, a subscription or an API key, Claude or Codex,
  each with a name, its provider and kind, the account as the provider reports it, and when its
  sign-in ends.
- **The custody folder** `~/.config/teleclaude/custody/` (mode 700), maintained by the custodian
  only:
  - `plans.json` (mode 600): the plans, API keys, and which sessions use which plan;
  - `profiles/<plan>/`: a Claude plan's own config folder, holding the auth file
    (`.credentials.json`) and the account (`.claude.json`). The custodian runs Claude Code in it to
    log in, to refresh, and to read usage;
  - a Codex plan's proxy auth folder.
- **A session's folder** `~/.local/state/teleclaude/sessions/<session>/claude/` is its
  `CLAUDE_CONFIG_DIR` for its whole life, with its own history and state. Settings, plugins, skills
  and agents are links into `~/.claude`; `.credentials.json` is a link to its plan's profile.

## Components

```
        Telegram (owner)
             │
        ┌────┴─────┐  rendezvous: plans (no secrets), usage, login flows, switch prompts
        │ sidecar  │◄──── one connection per bot the user's config names ───┐
        └──────────┘                                                        │
   host A, user alice                                                       │
   ┌────────────────────────────────────────────────────────────────────────┴─┐
   │ custodian alice@A ── custody/plans.json, profiles/<plan>/.credentials.json │
   │    │  runs: claude auth login / refresh / /usage in profiles/<plan>,       │
   │    │        one CLIProxyAPI per Codex plan                                 │
   │    │ local socket                                                           │
   │ wrapper ── claude in sessions/<s>/claude ── .credentials.json → profile     │
   └────────────────────────────────────────────────────────────────────────────┘
```

- **Custodian ↔ sidecars.** The custodian connects to each bot's sidecar as the bridge does
  (`connectToBot`: the private socket, the shared socket with the file proof, or the ssh relay and
  `auth-remote`), registers as `custodian user@host`, reports its plans (never a secret) and their
  usage, and carries login flows and switch prompts. The sidecar never holds a credential.
- **Wrapper ↔ custodian.** A local socket in the user's runtime folder (mode 600). The wrapper asks
  for its session's folder and plan, reports limits, and asks for switches; the custodian makes the
  links. No credential passes over it: it moves through the files.
- **Proxies.** For each Codex plan in use the custodian runs a CLIProxyAPI with that plan's sign-in
  alone, on its own loopback port and local key. A session on a Codex plan gets that proxy's
  address and key in its folder's settings (`env` in a per-session `settings.json`), not from the
  custodian's environment. This replaces the user-wide `proxy` service.
- **API keys:** an `apiKeyHelper` in the session's settings, a `teleclaude` command that asks the
  custodian for the current key: a switch needs no restart.

## Refresh

- **The custodian is the refresher.** It refreshes each Claude plan in the plan's own profile
  folder, well before the access token expires: `claude auth login` with
  `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` and `CLAUDE_CODE_OAUTH_SCOPES` set for that child only (or
  letting the usage poll's `claude` refresh there). The new file replaces the old one in the
  profile; sessions' links name the path, so the next request of every session reads the new token
  (tried: rereads per request, through a link, after a rename).
- **Sessions then never refresh**: their token never reaches expiry. If one does (the custodian
  down or late), its write replaces its link with a regular file. The custodian watches sessions'
  folders: a newer valid login is taken into the profile and every link restored; an emptied one
  (a failed refresh) is discarded and the link restored.
- **The sessions-handle-it way doesn't hold across folders** (tried: the lock is per folder). It
  would hold only for sessions sharing one config folder, which per-session folders rule out.
- **To verify:** a real refresh with a real login (the file replaced, not written through the
  link); that a session picks up a token refreshed elsewhere mid-turn; Claude Code's own margin
  before expiry, which the custodian must beat.

## Switching

- **Switching a session** is the custodian relinking its `.credentials.json` to the new plan's
  profile and copying the new account (`oauthAccount`) into the session's `.claude.json`, then the
  wrapper restarting claude with `--resume`, at a turn boundary. `.claude.json` is per session, so
  it is edited, not linked, while claude is stopped.
- **A plan runs out** (the wrapper sees it in `rate_limit_event` and the turn's error): the owner
  gets one prompt for the plan, with a button for each other plan with headroom ("Switch to max-2 ·
  5h 12%"), and Wait. A press switches **every session that was on the plan**; each continues with
  "continue" after its restart. Without a press they wait for the reset, as today.
- **Any session, any time:** `/plan` in a session's topic shows its plan and buttons for the
  others; `/plans` lists plans with their sessions and a Move button per session. The switch
  happens at the session's next turn boundary: a turn in progress finishes first, then relink and
  restart; messages queue meanwhile.

## Login flows

| Method                                   | Claude (`claude auth login`)                      | Codex (proxy sign-in)                                         |
| ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| Callback through the sidecar             | no: redirect fixed by Anthropic                   | no: redirect fixed to `localhost:1455`                        |
| Localhost callback (browser on the host) | yes: the CLI's loopback listener                  | yes: the listener on 1455, one login per host at a time       |
| Device code                              | none offered                                      | yes, once turned on in ChatGPT's security settings            |
| Code reply                               | yes: Anthropic's page shows the code, CLI's stdin | the failed redirect URL, replayed to the listener (to verify) |
| API key                                  | the key, sent by the owner                        | the key, sent by the owner                                    |

**Adding a Claude plan by logging in:** the custodian makes the plan's profile folder and runs
`claude auth login --claudeai` there with pipes; it sends the URL to the owner; a browser on the
host completes it through the loopback listener, elsewhere the owner sends the code Anthropic's
page shows and the custodian writes it to the CLI's stdin. Then `claude auth status` there gives
the account and when the sign-in ends.

**Adding a `setup-token` plan:** the same, with `claude setup-token` under a pseudo-terminal; the
token goes into the profile.

**Moving the existing login** (the default where one exists): the custodian moves
`~/.claude/.credentials.json` (macOS: the `Claude Code-credentials` Keychain entry) and the
account from `~/.claude.json` into a new profile. Codex: `~/.codex/auth.json` into a new plan's
proxy auth folder. What the user's own `claude` and `codex` do afterwards is an open question.

**Codex by logging in:** CLIProxyAPI's login into the plan's proxy auth folder, as today: the
device code, or its browser login with the localhost listener.

**A code or key from the owner:** in the private chat, taken by the sidecar before anything else
(like `telegram.takeOwnerDocument`), deleted at once, never stored or routed to a session; or on a
Mini App page when the sidecar is exposed (`bot.publicUrl`), so it doesn't go through Telegram. An
OAuth code is one-time and useless without the PKCE verifier the CLI holds; an API key is the real
secret.

## Plan management over Telegram

- **`/plans`**: per custodian, each plan's provider, kind, account, state (signed in, sign-in ends
  on, limited until), usage, and its sessions (each with Move); buttons Add, Sign in again, Remove,
  Rename.
- **Add**: where (with more than one custodian connected, a button each: `alice@box`,
  `zmij@laptop`), provider, kind, then the method (move the existing login when there is one, log
  in, `setup-token`, an API key), then the flow, which times out after 30 minutes (the device code
  after its 15).
- **Remove**: with a confirmation, only for a plan no session uses; the custodian deletes its
  profile and stops its proxy, and says what it can't revoke.
- **Sign in again** before a sign-in ends; the custodian warns ahead, from `claude auth status`.
- **`/plan`** in a session's topic: its plan and the switch buttons.

## Usage and limits

- The custodian polls each plan's usage once per round in the plan's profile folder (`claude -p
  "/usage"` there; Codex: open question), replacing the bridges' per-folder polls, and reports per
  plan to the sidecar.
- A session's `budget` fact names its plan; the wrapper's `rate_limit_event` readings mark the plan
  too. Budget alerts go per plan. The switch buttons show each plan's headroom.

## Security

- **Never leaves the custodian's host and user:** subscription tokens, refresh tokens, API keys,
  the proxies' sign-ins. They live in the custody folder; sessions reach them through links and the
  key helper. Kept in `Secret` in code.
- **The sidecar sees:** custodians, plan names, provider, kind, account labels, states, usage;
  during a flow, the login URL and device code it shows the owner, and a pasted code or key in
  transit, deleted from Telegram at once, never stored or logged.
- **The model sees:** at most a plan's name and state. No session tool returns a credential.
- **Telegram:** only the owner; flows and switch prompts in the private chat.
- **The limit:** a session's tools run as the same OS user, so they can read the linked file.
  Custody protects against leaks through Telegram, logs, the sidecar, other users and other hosts,
  not against the session's own tools.

## Other users and hosts

- Each OS user on each host runs its own custodian, connected to every bot that user's sessions
  use. The sidecar lists custodians as `user@host`, with "via ssh" as for sessions.
- A wrapper uses only its own user's custodian on its own host; credentials never cross hosts. One
  account on several hosts means a login on each.

## Steps

1. **Check the mechanics:** a real refresh in a profile folder, and sessions linked to it picking
   it up; Claude Code's refresh margin; `setup-token` in `.credentials.json`; the macOS Keychain and
   file fallback; `oauthAccount` after a relink; moving `~/.codex/auth.json` into CLIProxyAPI's
   format; replaying a Codex redirect.
2. **The custodian, local:** the service, the custody folder, plans added and moved on the
   terminal, sessions' folders and links, the refresh.
3. **Switching** in the wrapper: per plan when it runs out, per session at a turn boundary.
4. **The rendezvous:** custodians attach to the sidecars, report plans and usage; `/plans`, `/plan`.
5. **Telegram logins:** code reply, localhost, device code, `setup-token`; the paste page.
6. **Codex proxies per plan**; `teleclaude proxy` migrated.
7. **Other users and hosts.**

## Decided

The brief: a private per-user configuration of plans, mode 600, maintained automatically; a plan
is stored credentials for an account (a subscription or an API key); wrapped sessions get a list of
plans they can use and switch among; a custodian per user in the network (`user@host`), outside
the wrappers, reporting usage and limits to the sidecar, which is the rendezvous; the wrapper gets
credentials from it to start or restart harnesses; running the proxy for each proxied plan is the
custodian's job; login flows through Telegram: the callback preferred (through the sidecar when it
is reachable from the internet, else on localhost), then the device flow, then a code sent in
Telegram; adding a plan from Telegram, choosing the custodian when several are connected, then the
provider, then the confirmation method.

The owner's answers:

1. **Custody of all credentials**, a single subscription too; wrapped sessions always run on
   credentials from the custodian. Complying with a subscription's terms is the user's
   responsibility.
2. **Switching** among the user's own subscriptions, not sharing them; confirmed by the user in
   Telegram.
3. **A config folder per session**; switching substitutes its credentials.
4. **One plan in two sessions:** the custodian way is checked first (this pass: the evidence is for
   it).
5. **No environment variables between processes:** one custodian process per OS user, shared by
   the bots' sidecars and the wrapped sessions; a wrapper may run sessions on different plans;
   credentials go through files.
6. **Links:** settings, plugins and the like linked from `~/.claude`; the auth file managed by
   teleclaude in per-profile folders of the custodian and linked into sessions' folders; switching
   is relinking and restarting with `--resume`; the custodian reads usage with the profile's auth.
7. **No fresh login every time:** adding a plan can move the user-wide login into custody.
8. **`setup-token` plans are offered.**
9. **An exhausted plan switches all the sessions that used it**; any session's plan can be switched
   at any time, on a turn boundary.

## Assumptions for review

Choices this sketch makes that the owner hasn't confirmed:

1. Plans and profiles are the same thing: one account each.
2. The custody folder is `~/.config/teleclaude/custody/` (`plans.json`, `profiles/<plan>/`).
3. A session's folder is `~/.local/state/teleclaude/sessions/<session>/claude/`, kept after the
   session ends until it is forgotten.
4. A plan has a name the owner gives, provider, kind, account label, sign-in end.
5. The custodian runs as a service of the user, installed like the sessions' services.
6. It connects to every bot in its user's config, as the bridge does, and registers as
   `custodian user@host`.
7. The wrapper talks to it over a local socket in the runtime folder.
8. The custodian refreshes each Claude plan well before expiry (when exactly: halfway through the
   token's life), with `claude auth login` and the refresh token, in the profile folder.
9. A session that refreshed anyway: a newer valid login is adopted into the profile; an emptied one
   discarded; the link restored.
10. On a switch, the session's `oauthAccount` is copied from the profile; the "continue" message
    follows the restart.
11. The out-of-usage prompt is one per plan, with headroom on each button and a Wait button;
    unanswered, the sessions wait for the reset as today.
12. `/plans` and `/plan` (in a session's topic) as the commands; Move per session in `/plans`.
13. Remove only for a plan no session uses.
14. Moving the existing login is the default Add method where a login exists.
15. A Codex session gets its proxy's address and key through `env` in its folder's
    `settings.json`; API keys through an `apiKeyHelper` that asks the custodian.
16. One CLIProxyAPI per Codex plan replaces the user-wide `proxy` service and `teleclaude proxy`.
17. The custodian polls usage per plan instead of the bridges; budget alerts per plan.
18. A pasted code or key: the sidecar deletes the message at once; on an exposed sidecar, a Mini App
    paste page.
19. Login flows time out after 30 minutes (the Codex device code after its 15).
20. The custodian warns before a sign-in ends.
21. No session tool returns a credential; the model sees plan names and states only.
22. One account on several hosts is a login on each; credentials never cross hosts.

## Open questions

1. **macOS:** the custodian writes each session folder's Keychain entry and propagates by rewriting
   them (does Claude Code reread the Keychain per request?) / sessions run where the Keychain
   refuses writes, so Claude Code falls back to the file / ask Anthropic for a file-storage switch.
2. **After moving the user's login:** `~/.claude/.credentials.json` becomes a link to the profile
   (the user's own `claude` keeps working, refreshes handled as a session's) / the user-wide login
   is left signed out. For Codex: the user's `codex` signed out / kept on a separate login.
3. **`setup-token` delivery:** in the profile's `.credentials.json` as an access token without a
   refresh token (if Claude Code takes it) / `CLAUDE_CODE_OAUTH_TOKEN` in the session folder's
   `settings.json` `env`.
4. **Which plans a switch offers:** every plan with headroom / the session's list in the owner's
   order; across providers (Claude ↔ Codex, same conversation) or not; offered at a window's
   warning level too, or only at the limit.
5. **Where a session's plan list lives:** the wrapper config (`model.plans`) / set over Telegram
   and kept by the custodian / both.
6. **Who refreshes a Codex plan, and how its usage is read:** the plan's proxy alone, usage from
   `rate_limit_event` only / a `codex app-server` on the proxy's sign-in (a second refresher) /
   the custodian refreshes and writes the proxy's auth folder.
7. **Codex proxies:** one CLIProxyAPI per plan / one with all plans and its round-robin.
8. **The callback through the sidecar** (no provider allows it today): a generic route now / only
   the paste page / both.
9. **Codex code reply** (replaying the failed `localhost:1455` URL): offer it / device code only.
10. **Entering an API key:** a Telegram message deleted at once / the paste page only / the
    terminal only / any of these.
11. **Other users' custodians:** may the owner add plans to an untrusted share user's custodian
    (that user can read them) / only the owner's and `share.trusted` users' / any. And may a
    custodian's own user manage its plans outside Telegram?
12. **Same-user exposure:** accept it / run the custodian and the profiles under a separate OS
    user (sessions then can't link to files they can't read).
13. **No custodian running:** refuse to start the session / start it on the last links, which keep
    working until the token expires.
14. **Core or extension:** custody's sidecar side in the core / as an extension.
15. **Sessions and the model:** may the owner's sessions start a login, list plans or switch (a
    tool) / Telegram and the CLI only.
16. **The sidecar's memory of plans:** in memory, re-reported on reconnect / in the store.
17. **Moving a plan to another custodian:** never, log in on each / API keys only / any.
18. **Interactive sessions** (the plugin without the wrapper): out of scope / covered by the
    user-wide link of question 2 / a per-session folder for them too.
