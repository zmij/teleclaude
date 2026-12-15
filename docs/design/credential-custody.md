# LLM provider credential custody: design

Status: sketch for discussion, nothing built; fourth pass. The owner's brief and answers are under
[Decided](#decided), deferred work under [Follow-ups](#follow-ups); what this sketch chooses on
its own is under [Assumptions for review](#assumptions-for-review), and what is still open under
[Open questions](#open-questions). Builds on [the headless wrapper](headless-wrapper.md),
[spawning](spawning.md), [Codex models](../codex.md) and the
[budget fact](session-metadata.md#the-budget).

Today each harness signs in by itself: Claude Code holds its claude.ai login in
`~/.claude/.credentials.json` (or the macOS Keychain), the Codex proxy holds one ChatGPT sign-in in
its auth folder. One OS user has one account per provider, and a session out of usage pauses until
the window resets.

**Credential custody** (opt-in) gives each OS user a **custodian**: its own process, outside the
sidecar and the wrappers, that holds that user's **plans** (accounts), keeps their credentials
fresh, reads their usage and runs a Codex proxy per plan. A wrapper gets a plan's credentials from
the custodian and launches its harness with them; switching a session to another plan is a restart
with `--resume`, confirmed by the owner in Telegram.

## Goals and non-goals

Goals:

- Each OS user's provider credentials held by that user's custodian, a single subscription too.
- Wrapped sessions run on credentials the wrapper gets from the custodian at launch; a wrapper may
  run sessions on different plans.
- The user-wide login (`~/.claude`, `~/.codex`) independent of wrapped sessions, touched only when
  the user moves it into custody.
- Switching: all of a plan's sessions when it runs out, or one session at any time, on a turn
  boundary; confirmed in Telegram.
- Usage and limits as plan facts in the sidecar.
- Secrets never pass through the sidecar, its store, logs, a session or the model.

Non-goals: the [follow-ups](#follow-ups); providers other than Anthropic and OpenAI; unwrapped
sessions.

## What the providers offer

**Tried** marks what was run on this machine (Claude Code 2.1.341, Linux) with a throwaway `HOME`
and `CLAUDE_CONFIG_DIR`, fake tokens and a fake API on `127.0.0.1` (`ANTHROPIC_BASE_URL`), never
completing a login and never touching the real `~/.claude`; the rest is cited.

### Claude Code: credentials at launch

- **`CLAUDE_CODE_OAUTH_TOKEN`** is documented as an "OAuth access token for claude.ai
  authentication", above the stored login in precedence; "Unless you run `/login`, Claude Code uses
  the token you set for the whole session. To replace an expired token, generate a new one and
  restart" ([env vars](https://code.claude.com/docs/en/env-vars),
  [precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)).
- **Tried:** a session with no credentials file and the token only in `CLAUDE_CODE_OAUTH_TOKEN`
  sent that token on its requests and wrote no credentials file. So the wrapper can hand a session
  its credentials at launch, with nothing on disk in the session's config folder.
- **Refresh:** a process's environment is fixed, and the variable carries no refresh token: a
  session on it runs until the access token expires, then needs a restart with a fresh one. No
  documented helper fetches an OAuth token at run time (`apiKeyHelper` is for API keys).
- **Whether a `/login` access token (not a `setup-token`) works in the variable** isn't stated
  beyond "OAuth access token"; to try with a real login. Its scopes are wider than a
  `setup-token`'s (`user:profile user:inference user:sessions:claude_code` in the docs' example),
  so Remote Control and connectors may work with it; wrapped sessions don't need either.
- **A read-only credentials file doesn't stay read-only** (tried): with a 0400
  `.credentials.json` holding fake tokens, Claude Code, rejected by Anthropic, wrote a temporary
  file, renamed it over the original, and set it to 0600. A file is no way to give a session
  credentials it can't change; the environment is.
- **A stored login refreshes in its own folder** (tried, earlier pass): before refreshing, Claude
  Code takes `<config folder>/.oauth_refresh.lock` and `<config folder>.lock`; a refresh token
  "works once". With `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` and `CLAUDE_CODE_OAUTH_SCOPES` set,
  `claude auth login` exchanges a refresh token without a browser and writes the new login into its
  folder ([env vars](https://code.claude.com/docs/en/env-vars)). The custodian refreshes this way.
- **Logging in:** `claude auth login` works without a terminal: it prints the URL and `Paste code
  here if prompted >`, and reads the code on stdin (tried). No device flow. The sign-in itself ends
  on a fixed date (`claude auth status --text`).

### Claude Code: `setup-token`

- **What it is:** `claude setup-token` runs the same browser authorization as `/login` and prints a
  one-year OAuth access token (`sk-ant-oat01-…`). It stores nothing and comes with **no refresh
  token**: it is never refreshed, only replaced, by running the command again
  ([long-lived token](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)).
- **Its scope:** only `user:inference` (seen in its authorization URL:
  [DevelopersIO, 2026-08](https://dev.classmethod.jp/articles/claude-setup-token-scope-restriction/)).
  Model requests work; it can't read the account's profile (`claude auth status` shows only
  `oauth_token`, no e-mail or plan), fetch claude.ai connectors or start Remote Control (the last
  two are in the docs). Whether `/usage` works with it is unknown, likely not (no profile scope).
- **How Claude Code takes it:** only as `CLAUDE_CODE_OAUTH_TOKEN`, for the whole session.
- **Limits:** the docs say it "authenticates with your Claude subscription and requires a Pro, Max,
  Ultra, Team, or Enterprise plan"; the article above notes a leaked one consumes the plan's usage.
  That it draws on the same limits as a `/login` session is the reading of both, but no Anthropic
  page states it; unconfirmed.
- **Making one:** needs a pseudo-terminal (tried: without one it prints nothing; with one, the URL
  and a paste prompt).
- **In custody:** the custodian stores the token in the plan; the wrapper gets it and starts the
  session with it. No refresh, no restarts for expiry.

### Codex (ChatGPT)

- **It needs refresh.** A ChatGPT login (`auth.json`) holds an id token, an access token, a refresh
  token, the account id and `last_refresh`. Codex refreshes when `last_refresh` is older than about
  8 days, and on a 401 (reloading the file first), and writes the new tokens back; the refresh token
  rotates, and a reused one fails for good (`refresh_token_reused`)
  ([CI/CD auth](https://developers.openai.com/codex/auth/ci-cd-auth); `codex-rs/login/src/auth/manager.rs`).
  "Do not share the same file across concurrent jobs or multiple machines."
- **CLIProxyAPI refreshes its own sign-ins** when the access token expires
  ([`internal/auth/codex`](https://pkg.go.dev/github.com/router-for-me/CLIProxyAPI/v6/internal/auth/codex)),
  and round-robins across all sign-ins in its auth folder.
- **So a Codex plan has one refresher: its proxy.** The session never sees a ChatGPT token, only
  the proxy's address and local key.

## The model

- **The custodian:** one process per OS user and host, `user@host`, run as that user's service,
  opt-in. Each OS user has its own plans; the custodian is reachable only by its own user (a socket
  in the user's runtime folder). It connects to the sidecar of every bot the user's config names as
  a client (as the bridge does), to report plan facts and to talk to the owner; no custody logic
  runs in the sidecar.
- **Plans:** the owner's own accounts, a Claude subscription (a login or a `setup-token`), a Codex
  subscription, or an API key, each with a name.
- **Custody files**, mode 600 in a folder of mode 700, YAML for teleclaude's own:
  - `~/.config/teleclaude/custody.yaml`: the plans, editable by hand (the owner edits in vim) and
    by the custodian, which keeps comments and layout;
  - `~/.config/teleclaude/custody/<plan>/`: what a plan's CLI keeps in its own format: a Claude
    login's config folder (`.credentials.json`, `.claude.json`), where the custodian logs in,
    refreshes and reads usage; a Codex plan's proxy auth folder.
- **A wrapper's plans:** its YAML config lists the plans its sessions may use, with optional
  per-session overrides. A spawned session inherits the plans of the session it was spawned from
  (the topic it was asked in), or the wrapper's when spawned outside a session.

## Components

```
        Telegram (owner)
             │
        ┌────┴─────┐  routes: plan facts, the owner's commands, prompts and replies
        │ sidecar  │◄──── a client connection per bot in the user's config ────┐
        └──────────┘                                                         │
   host A, user alice                                                        │
   ┌─────────────────────────────────────────────────────────────────────────┴┐
   │ custodian alice@A ── custody.yaml, custody/<plan>/                          │
   │    │  runs: claude auth login (log in, refresh), /usage, one CLIProxyAPI    │
   │    │        per Codex plan                                                  │
   │    │ socket in alice's runtime folder                                       │
   │ wrapper ── launches claude with the plan's token, or the plan's proxy       │
   └─────────────────────────────────────────────────────────────────────────────┘
```

- **Wrapper ↔ custodian:** the wrapper asks for a session's credentials at each launch: a Claude
  access token (with its expiry), a `setup-token`, or a Codex proxy's address and local key. It
  starts claude with them in the harness's environment (`CLAUDE_CODE_OAUTH_TOKEN`, or
  `ANTHROPIC_BASE_URL` and the proxy key as today), and reports limits and the plan each session
  uses.
- **Custodian ↔ sidecars:** plan facts (which plans exist, their usage and limits), and the
  owner's commands, prompts and replies, routed by the sidecar like any client's. The sidecar never
  holds a credential.
- **Proxies:** one CLIProxyAPI per Codex plan, run by the custodian, with that plan's sign-in
  alone, on its own loopback port and key. This replaces the user-wide `proxy` service.

## Refresh and restarts

- **Claude logins:** the custodian refreshes each plan in its own folder ahead of expiry, the only
  refresher of that login. A session holds an access token in its environment until it restarts:
  the wrapper restarts it with a fresh token, at a turn boundary, before the token it has expires.
  How often depends on the access token's lifetime (in the login's `expiresAt`; to measure).
- **`setup-token` plans:** no refresh, no restarts for it; the custodian warns before the year ends.
- **Codex:** the plan's proxy refreshes; the custodian keeps the proxy running.
- **The user-wide login** is never used by wrapped sessions under custody and never touched, except
  when the user moves it into custody (below).

## Switching

- A switch is the wrapper restarting a session with `--resume` and the new plan's credentials, at a
  turn boundary.
- **A plan runs out** (the wrapper sees it in `rate_limit_event` and the turn's error): the owner
  confirms in Telegram, and **every session on the plan** switches; each then continues.
- **Any session, any time:** the owner picks another plan for a session from Telegram; it switches
  at its next turn boundary.
- Which plans the prompt offers, and when, is a [follow-up](#follow-ups); the switch comes first.

## Adding plans

- **Moving the user-wide login:** the custodian moves `~/.claude/.credentials.json` and the account
  from `~/.claude.json` into a new plan's folder (Codex: `~/.codex/auth.json`); the user's own
  `claude` is then signed out. A copy would leave two refreshers of one login.
- **Logging in:** `claude auth login` in the new plan's folder; the URL goes to the owner in
  Telegram, the code comes back to the CLI's stdin. A `setup-token` the same way, under a
  pseudo-terminal.
- **By hand:** the owner edits `custody.yaml` (on any OS user's account he uses: they are his
  service accounts, the subscriptions his), or adds a plan from Telegram, choosing the custodian
  when several are connected.
- Codex sign-in, API keys and logins through the sidecar are [follow-ups](#follow-ups).

## Usage and limits

- The sidecar knows each plan exists and its usage and limits: **plan facts**, reported by the
  custodian. A session reports the plan it uses; its budget comes from that plan's facts.
- The custodian reads a Claude plan's usage in the plan's folder (`claude -p "/usage"`), one poll
  per plan instead of the bridges' per-folder polls. The wrapper's `rate_limit_event` readings
  count too. Codex usage: an [open question](#open-questions).

## Security

- **Never leaves the user's account and host:** logins, refresh tokens, `setup-token`s, API keys,
  the proxies' sign-ins. They live in the custody files; a session gets only an access token (or a
  proxy key) in its harness's environment.
- **The sidecar sees:** custodians, plan names and their facts; during a login, the URL it shows
  the owner, and the owner's reply with a code in transit, deleted from Telegram at once.
- **The model sees:** at most a plan's name and facts.
- **The limit:** a session's tools run as the same OS user and can read its harness's environment
  and the custody files. Custody keeps credentials out of Telegram, logs, the sidecar and other
  hosts.

## Steps

1. **Check the mechanics:** a `/login` access token in `CLAUDE_CODE_OAUTH_TOKEN`; the access
   token's lifetime; a refresh with `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` in a plan's folder; whether
   separate logins of one account get independent refresh tokens.
2. **The custodian:** opt-in service, `custody.yaml`, plan folders, refresh, the wrapper's launch
   with a plan's credentials, plans in the wrapper config.
3. **Switching:** per plan when it runs out, per session at a turn boundary, confirmed in Telegram.
4. **Plan facts** in the sidecar; sessions report their plan.
5. **Adding plans:** moving the user-wide login, `claude auth login` and `setup-token` through
   Telegram.
6. **Codex proxies per plan** under the custodian.
7. Then the [follow-ups](#follow-ups).

## Decided

The brief: a private per-user configuration of plans, mode 600, maintained automatically; a plan
is stored credentials for an account (a subscription or an API key); wrapped sessions get a list of
plans they can use and switch among; a custodian per user (`user@host`), outside the wrappers,
reporting usage and limits to the sidecar, the rendezvous; the wrapper gets credentials from it to
start or restart harnesses; running the proxy for each proxied plan is the custodian's job; login
through Telegram; adding a plan chooses the custodian, the provider and the confirmation method.

The owner's answers:

1. **Custody of all credentials**, a single subscription too; wrapped sessions always run on
   credentials from the custodian. Complying with a subscription's terms is the user's
   responsibility.
2. **Switching** among the user's own subscriptions; confirmed in Telegram.
3. **One custodian process per OS user**, outside the sidecar, shared by the bots' sidecars and the
   user's wrapped sessions; each OS user has its own plans; not reachable by other accounts.
4. **The wrapper owns the harness's launch** and gets the credentials from the custodian; no
   environment variables pass between unrelated processes.
5. **The user-wide login stays independent** of wrapped sessions; it is touched only when moving
   it into custody.
6. **`setup-token` plans** are offered: stored by the custodian, used at session start.
7. **No fresh login every time:** adding a plan can move the user-wide login.
8. **An exhausted plan switches all its sessions**; any session can switch at any time, on a turn
   boundary.
9. **Plans in the wrapper's config**, for all its sessions, with per-session overrides; spawned
   sessions inherit from the session they were spawned from, or from the wrapper.
10. **Codex:** proxy and custodian, one proxy per plan.
11. **Other OS users** are the owner's service accounts with his subscriptions: he can add his
    credentials to their custodians; managing plans outside Telegram, in an editable config, is
    welcome.
12. **Opt-in:** without custody, sessions start on the existing auth, as now.
13. **Plan facts:** the sidecar knows plans exist and their usage and limits; a session reports its
    plan, and its usage and limits derive from it.
14. **YAML** for teleclaude's own files; JSON only where outside software requires it.

## Follow-ups

- The switch offer: which plans, when, across providers (after the switch itself).
- Logins through the sidecar (callback, paste page).
- Codex sign-in through Telegram.
- API-key delivery.
- Logins started by sessions.
- Moving and sharing plans between custodians.
- macOS: the Keychain and passing credentials, to try on a Mac.
- Unwrapped sessions (and a user-wide link, maybe).

## Assumptions for review

1. A plan's fields: a name, provider, kind, the account as the provider reports it, when its
   sign-in ends.
2. `custody.yaml` and `custody/<plan>/` under `~/.config/teleclaude/`.
3. The custodian rewrites `custody.yaml` keeping comments (as the GitHub extension edits
   `config.yaml`) and reloads it when the owner edits it.
4. It runs as a service of the user, installed like the sessions' services.
5. The wrapper talks to it over a socket in the user's runtime folder.
6. The custodian refreshes a Claude login with `claude auth login` and the refresh token, in the
   plan's folder, at some margin before expiry.
7. The wrapper restarts a session before its access token expires, at a turn boundary, and tells
   nobody (a routine restart).
8. A switch prompt names the plan that ran out; one press switches all its sessions.
9. The owner picks a session's plan from its topic (`/plan`) and sees plans in `/plans`.
10. The custodian's Telegram surface (commands, prompts, replies) goes through the sidecar like any
    client's; the owner's reply with a code is deleted at once.
11. Moving the user-wide login signs the user's own `claude` (or `codex`) out.
12. The custodian polls a Claude plan's usage with `claude -p "/usage"` in the plan's folder.
13. One CLIProxyAPI per Codex plan replaces the user-wide `proxy` service and `teleclaude proxy`.
14. Credentials never cross hosts; one account on several hosts is a login on each.

## Open questions

1. **Sessions' config folders:** with the token in the environment, a session needs no credentials
   in its folder: keep a folder per session / sessions use the user's config folder as today
   (nothing of custody is written there).
2. **If a `/login` access token doesn't work in `CLAUDE_CODE_OAUTH_TOKEN`:** Claude logins as
   `setup-token` plans only / a credentials file per session that the custodian rewrites
   (Claude Code rereads it on every request, tried in the third pass).
3. **Codex usage:** from the sessions' `rate_limit_event` only / the custodian reads it with the
   proxy's current access token, without refreshing.
4. **Moving a Codex login:** convert `~/.codex/auth.json` into CLIProxyAPI's format (to check) /
   Codex plans only through the proxy's own login (a follow-up).
