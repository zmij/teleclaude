# LLM provider credential custody: design

Status: sketch for discussion, nothing built; second pass, with the owner's answers to the first
three questions ([Decided](#decided)). The shape is the owner's (zmij's brief, summarised in
[The model](#the-model)); this sketch adds how the providers' real sign-in mechanics fit it, and
the [open questions](#open-questions). Builds on [the headless wrapper](headless-wrapper.md),
[Codex models](../codex.md),
[sessions of other OS users and hosts](multi-session.md#sessions-of-other-os-users) and the
[budget fact](session-metadata.md#the-budget). Proposals not in the brief are marked
**(proposal)**.

Today each harness signs in by itself: Claude Code holds its claude.ai login in
`~/.claude/.credentials.json` (or the macOS Keychain), the Codex proxy holds one ChatGPT sign-in in
its auth folder, and an API key comes from the environment. One OS user has one account per
provider, a login needs a terminal on that machine (or the Codex device code, which the wrapper
already sends to Telegram), and a session out of usage pauses until the window resets.

**Credential custody** moves every credential into one place per user and host, the
**custodian**: it holds the user's **plans** (accounts), logs them in through Telegram, reports
their usage, and gives each wrapped session the credentials of a plan it may use. When a plan
runs out, the owner confirms in Telegram which plan the session switches to.

## Goals and non-goals

Goals:

- All of a user's provider credentials held by the custodian, in one private file it maintains:
  subscriptions and API keys, Claude and Codex, a single subscription too.
- Wrapped sessions always run on credentials from the custodian.
- Adding a plan from Telegram, with no terminal on the machine that keeps it.
- Switching a session to another of the owner's own plans when one runs out, confirmed by the owner
  in Telegram.
- Usage and limits per plan, reported to the sidecar.
- Secrets never pass through the sidecar's store, logs, a session or the model.

Non-goals (this pass): interactive (non-wrapped) sessions taking plans (an
[open question](#open-questions)); providers other than Anthropic and OpenAI; a vault or OS
keychain integration; sharing a plan between people.

## What the providers offer

The design runs the providers' own, unmodified CLIs, so their mechanics decide much of it. Tried
on this machine (Claude Code 2.1.341, Linux) with a throwaway `HOME` and `CLAUDE_CONFIG_DIR`,
without completing a login; Codex from its documentation and source.

### Claude Code

- **Where a login lives:** inside the config folder (`CLAUDE_CONFIG_DIR`, default `~/.claude`). On
  Linux, `.credentials.json`, mode 600. On macOS, the Keychain, in an entry keyed to that folder,
  and the file only when the Keychain refuses the write
  ([credential management](https://code.claude.com/docs/en/authentication#credential-management)).
  The folder's `.claude.json` also keeps the account's details (`oauthAccount`), next to settings,
  plugins and session history.
- **Refresh:** a `/login` credential is a short-lived access token and a refresh token; Claude Code
  refreshes it and writes the new pair back to the folder, taking a lock file in the folder while
  it does (the binary's own text: "Claude Code takes this lock while it refreshes its sign-in
  tokens"). Processes sharing one folder coordinate through it; processes in different folders
  don't. A refresh token "works once, because the exchange replaces it"
  ([env vars](https://code.claude.com/docs/en/env-vars), `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`). The
  sign-in as a whole ends on a fixed date that use doesn't extend; `claude auth status --text`
  shows it ([renew](https://code.claude.com/docs/en/authentication#check-when-a-stored-login-ends)).
- **Precedence:** cloud provider, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper`,
  `CLAUDE_CODE_OAUTH_TOKEN`, profiles, then the folder's login
  ([precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)).
- **The flow:** browser OAuth with PKCE. When the browser is on the same machine, a loopback
  listener of the CLI's takes the redirect; otherwise Anthropic's own page
  (`platform.claude.com/oauth/code/callback`, in the binary) shows a code to paste. The redirect
  URIs are Anthropic's (users report no way to change host or path:
  [#24870](https://github.com/anthropics/claude-code/issues/24870),
  [#36015](https://github.com/anthropics/claude-code/issues/36015)). **No device flow.**
- **What each command prints** (tried):
  - `claude auth login` (`--claudeai` default, `--console`, `--email`, `--sso`) needs **no
    terminal**: with stdin and stdout as pipes it prints `If the browser didn't open, visit:`, the
    URL (`https://claude.ai/oauth/authorize?<opaque id>`, a short handle, not the full OAuth
    query), and `Paste code here if prompted >`, then waits for the code on stdin. It writes the
    login into its `CLAUDE_CONFIG_DIR`.
  - `claude setup-token` prints nothing without a terminal; under a pseudo-terminal, the same kind
    of URL and a paste prompt. It prints a one-year token and stores nothing
    ([long-lived token](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)).
  - `/login` in a headless `-p` stream-json session (the wrapper's harness) answers "/login isn't
    available in this environment." It can't be used for adding a plan.
- **API keys:** `ANTHROPIC_API_KEY`, or `apiKeyHelper`, re-run on a TTL or a 401
  ([apiKeyHelper](https://code.claude.com/docs/en/settings-reference#apikeyhelper)).
- **Subprocess scrub:** `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` strips credentials from the
  environments of Bash commands, hooks and stdio MCP servers.

### Codex (ChatGPT)

- **Where a login lives:** `$CODEX_HOME/auth.json` (default `~/.codex`), or the OS keyring
  (`cli_auth_credentials_store`) ([Codex auth](https://developers.openai.com/codex/auth)).
  CLIProxyAPI, our Codex proxy, keeps its own sign-ins in its auth folder.
- **Refresh:** Codex refreshes by itself and writes the tokens back; the refresh token rotates. "Do
  not share the same file across concurrent jobs or multiple machines"
  ([CI/CD auth](https://developers.openai.com/codex/auth/ci-cd-auth)). **One plan, one refresher.**
- **What `codex login` prints** (source, `codex-rs/cli/src/login.rs`): "Starting local login server
  on http://localhost:1455. If your browser did not open, navigate to this URL to authenticate:"
  and the URL, then "On a remote or headless machine? Use `codex login --device-auth` instead." The
  redirect is the fixed `localhost:1455`; there is no paste prompt.
- **`--device-auth`** (`codex-rs/login/src/device_code_auth.rs`): "Open this link in your browser
  and sign in to your account" (`<issuer>/codex/device`), "Enter this one-time code" and the code,
  "(expires in 15 minutes)". It must first be turned on in the ChatGPT account's security settings.
- **API keys:** `codex login --with-api-key` reads stdin; through the proxy, a key in its config.
- **CLIProxyAPI** load-balances round-robin across all sign-ins in its auth folder
  ([README](https://github.com/router-for-me/CLIProxyAPI)), and has its own device login (what
  `teleclaude proxy login` uses today).

### What this means for the brief

- **The callback through the sidecar fits neither provider today**: both redirect only to
  loopback (and Claude to Anthropic's code page). The exposed sidecar stays useful as a **page that
  takes a pasted code or key**.
- **"Localhost callback" is the CLI's own listener** on the custodian's host, for a browser on that
  host.
- **The code reply fits Claude natively** (`claude auth login` reads the code on stdin). For Codex
  it is the failed redirect: the browser ends on `http://localhost:1455/auth/callback?code=…`, the
  owner sends that URL, and the custodian replays it to the waiting listener on its own host. To
  verify.
- **The device flow exists for Codex only.**
- **One refresher per credential**, for both providers: two holders of one refresh token break
  each other at the next refresh. That shapes [Claude subscriptions](#claude-subscriptions).

## The model

From the brief and the owner's answers:

- **The custodian:** one per user and host, identified as **`user@host`** (the identity
  `auth-remote` already uses). It runs outside the wrappers, as a service of that OS user.
- **Plans:** stored credentials for an account, a subscription or an API key: the owner's own
  accounts. **(proposal)** Each has a name the owner gives (`max-personal`), a provider (`claude`,
  `codex`), a kind (`subscription`, `api-key`), the account as the provider reports it, when it was
  signed in and when the sign-in ends.
- **The private file:** per user, mode 600, maintained by the custodian only: **(proposal)**
  `~/.config/teleclaude/custody/plans.json` in a folder of mode 700, written through a temporary
  file and a rename. It holds every plan and its credentials: Claude logins (access and refresh
  tokens, account details), API keys. A Codex plan's sign-in lives in its proxy's auth folder under
  `custody/plans/<plan>/`, the one place that refreshes it.
- **Custody of everything:** a user with a single subscription too. The custodian takes over the
  user's credentials (adding a plan, or importing an existing login), and a wrapped session always
  starts on credentials from the custodian, never on a login of its own.
- **Sessions' plans:** a wrapped session gets the list of plans it may use, and switches among them
  with the owner's confirmation.

## Components

```
        Telegram (owner)
             │
        ┌────┴─────┐  rendezvous: plans (no secrets), usage, login flows, the owner's replies
        │ sidecar  │◄──────────────────────────────┐
        └──────────┘                                │ IPC: local socket, shared socket,
                                                    │ or ssh relay (+ auth-remote)
   host A, user alice                               │
   ┌───────────────────────────────────────────────┴───┐
   │ custodian alice@A ── plans.json (600)               │
   │    │  runs: claude auth login, CLIProxyAPI logins,  │
   │    │        one CLIProxyAPI per Codex plan           │
   │    │ local socket (alice only)                       │
   │ wrapper ── claude, CLAUDE_CONFIG_DIR = the session's │
   │            folder, credentials put there by custodian │
   └─────────────────────────────────────────────────────┘
```

- **Custodian ↔ sidecar.** The custodian connects to the bot's sidecar as the bridge does
  (`connectToBot`): the private socket for the owner's user, the shared socket with the file proof
  for another OS user, the ssh relay and `auth-remote` from another host. It registers as
  `custodian user@host`, reports its plans (names, provider, kind, account, state, never a secret)
  and their usage, and carries login flows: the sidecar asks the owner, the custodian runs the
  CLI. The sidecar never holds a credential.
- **Wrapper ↔ custodian.** Local only, same OS user: a socket in the user's runtime folder
  (`$XDG_RUNTIME_DIR/teleclaude/custodian.sock`, mode 600). **(proposal)** Requests: `plans`;
  `lease {session, plans}` (the custodian puts the plan's credentials into the session's folder, or
  returns the environment for an API key or a Codex proxy); `limited {plan, until}`; `switch
  {session, plan}`; `release`. A wrapper on another host talks to its own host's custodian;
  credentials never cross hosts.
- **Proxies.** For each Codex plan in use the custodian runs a CLIProxyAPI with that plan's
  sign-in alone, on its own loopback port and local key (the brief: "running the proxy for each
  proxied profile is the custodian job"). The session gets that proxy's address and local key; the
  ChatGPT tokens stay in the proxy. This replaces the user-wide `proxy` service.

## Claude subscriptions

The owner's answer: **each session has its own config folder, and the custodian substitutes the
credentials in it on rotation.**

- **The session's folder** **(proposal)**: `~/.local/state/teleclaude/sessions/<session>/claude/`,
  mode 700, the session's `CLAUDE_CONFIG_DIR` for its whole life. Its history stays there, so
  `--resume` works whatever the plan. What it shares with the user's `~/.claude` (settings, the
  plugins, teleclaude among them, skills, agents) is an open question.
- **Starting:** the custodian writes the plan's login into the folder (`.credentials.json` and the
  account in `.claude.json`); the wrapper starts claude there.
- **Switching:** the wrapper stops claude, the custodian takes the folder's current login back
  into the plan, writes the new plan's login, and the wrapper starts claude with `--resume` and
  "continue". A restart, not a swap under a running harness: whether Claude Code rereads a changed
  file mid-session is unverified, and the switch waits for the owner anyway.
- **Refresh is the catch.** The harness refreshes and writes the new tokens into its own folder;
  the custodian's copy and any other session's copy of the same plan are then stale, and the next
  refresh with a stale token fails. Claude Code's refresh lock coordinates processes sharing one
  folder, not separate folders. So the custodian must take refreshed tokens back (watching each
  folder's `.credentials.json`), and a plan used by two sessions at once needs one of the
  arrangements in the [open questions](#open-questions).
- **macOS:** with the Keychain writable, Claude Code keeps the login in a Keychain entry keyed to
  the folder, not in the file; the entry's name isn't documented. Substituting there is an open
  question.
- **`setup-token`** stays useful as a different kind of plan: a one-year token with no refresh, so
  any number of sessions can share it and nothing diverges; given as `CLAUDE_CODE_OAUTH_TOKEN`,
  it also avoids the Keychain. It can't do Remote Control or claude.ai connectors; whether
  `/usage` works with it is unverified.

## Starting, restarting and switching

- **Start.** The wrapper asks the custodian for a lease from the session's list:
  - Claude subscription: the login in the session's folder (above);
  - Claude API key: `ANTHROPIC_API_KEY`, or **(proposal)** an `apiKeyHelper` that asks the
    custodian, so a key can change without a restart;
  - Codex: the plan's proxy, `ANTHROPIC_BASE_URL` and its local key, the model tiers as today.
- **A plan runs out** (the wrapper detects it from `rate_limit_event` and the turn's error): the
  wrapper pauses as today and tells the custodian (`limited`). The pause message in the session's
  topic gets a button for each other plan in the session's list that has headroom ("Switch to
  max-2 · 5h 12%"), next to Resume now and Cancel. **Nothing switches without the owner's press.**
  On a press, the session switches and continues; without one, it waits for the reset as today.
- **No custodian** (not installed, not running): an open question.

## Login flows

The owner picks the method; the custodian offers only those that can work:

| Method                                   | Claude (`claude auth login`)                      | Codex (proxy sign-in)                                         |
| ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| Callback through the sidecar             | no: redirect fixed by Anthropic                   | no: redirect fixed to `localhost:1455`                        |
| Localhost callback (browser on the host) | yes: the CLI's loopback listener                  | yes: the listener on 1455, one login per host at a time       |
| Device code                              | none offered                                      | yes, once turned on in ChatGPT's security settings            |
| Code reply                               | yes: Anthropic's page shows the code, CLI's stdin | the failed redirect URL, replayed to the listener (to verify) |
| API key                                  | the key, sent by the owner                        | the key, sent by the owner                                    |

**Adding a Claude subscription, built on `claude auth login`:**

1. The custodian makes a private, empty config folder and runs `claude auth login --claudeai`
   there (`--email` filled in when the owner gave one), with pipes, not a terminal.
2. It reads the URL from the output and sends it to the owner as a button, with "sign in, then
   send me the code the page shows".
3. A browser on the custodian's host completes it through the CLI's loopback listener. Elsewhere,
   Anthropic's page shows a code; the owner sends it, and the custodian writes it to the CLI's
   stdin.
4. The CLI writes the login into the folder. The custodian reads `claude auth status` there for
   the account and when the sign-in ends, moves the login into the plan and deletes the folder.

**Importing** an existing login (a single-subscription user's `~/.claude`): `teleclaude custodian
import` takes `~/.claude/.credentials.json` (or the Keychain entry) into a plan; what happens to
the original is an open question, since both would refresh.

**Codex:** CLIProxyAPI's login into the plan's proxy auth folder, as today: the device code (URL
and code in one message), or its browser login with the localhost listener.

**Where the owner sends a code or key:**

- in the private chat: the sidecar takes the message before anything else (like
  `telegram.takeOwnerDocument`), deletes it at once, never stores it or routes it to a session, and
  passes it to the custodian;
- **(proposal)** when the sidecar is exposed (`bot.publicUrl`): a Mini App page with a form, over
  HTTPS to the sidecar. Nothing goes through Telegram.

An OAuth code is one-time, short-lived, and useless without the PKCE verifier that only the CLI on
the custodian's host holds. An API key is the real secret: the poor case, as the GitHub App's
`.pem` in manual mode.

## Plan management over Telegram

**Adding** (the brief): the owner starts it in the private chat (**(proposal)** `/plans` →
**Add**).

1. **Where:** with more than one custodian connected, buttons for each (`alice@box`,
   `zmij@laptop`); with one, it is used.
2. **Provider:** Claude or Codex; subscription or API key; **(proposal)** the plan's name.
3. **Method:** from the table, only what works there.
4. **The flow:** the URL, the device code or the request for a code, as one message; each step's
   outcome, and on success the plan with its account. A flow times out (**(proposal)** 30 minutes;
   the device code's own 15).

**(proposal)** Also:

- **Listing:** `/plans`, per custodian: each plan's provider, kind, account, state (signed in,
  sign-in ends on, limited until), usage, and the sessions on it.
- **Sign in again** before a sign-in ends (the custodian warns ahead, from `claude auth status`).
- **Remove:** with a confirmation; the custodian deletes the plan's credentials and folder, stops
  its proxy, and says what it can't revoke.
- **Rename**, and **a session's plans**, from its topic.

## Usage and limits

- **(proposal)** The custodian polls each plan's usage once per round, instead of each host's
  bridges per CLI folder, and reports readings per plan to the sidecar.
- A session's `budget` fact names its plan; the wrapper's `rate_limit_event` readings still count,
  and also mark the plan.
- Budget alerts go per plan (today: per OS user, host and CLI folder).
- The switch buttons show each plan's headroom from these readings.

## Security

- **Never leaves the custodian's host and user:** subscription tokens, refresh tokens, API keys,
  the proxies' ChatGPT sign-ins. They go only to the private file, the plan folders, the sessions'
  folders and the environment of a harness the same user starts. Kept in `Secret` in code.
- **The sidecar sees:** custodians, plan names, provider, kind, account labels, states, usage;
  during a flow, the login URL and the device code it shows the owner, and a pasted code or key in
  transit, deleted from Telegram at once, never stored or logged.
- **The model sees:** at most a plan's name and state. No session tool returns a credential.
- **Telegram:** only the owner (allowlist, owner-only buttons); flows and switch prompts only in
  the private chat.
- **The limit:** a credential in a session's folder or environment is reachable by that session's
  own tools (same OS user). `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` covers the environment of Bash
  commands and hooks, not files. Custody protects against leaks through Telegram, logs, the
  sidecar, other users and other hosts, not against the session's own tools.

## Other users and hosts

- Each OS user on each host runs its own custodian, connected the way that user's sessions are.
  The sidecar lists them as `user@host`, with "via ssh" as for sessions.
- A wrapper uses only its own user's custodian on its own host. One account on several hosts means
  a login on each: copying a refresh token makes two refreshers.

## Steps

1. **Check the mechanics:** `claude auth login` completed with a pasted code; a separate login's
   refresh token independent of another's; whether Claude Code rereads a substituted
   `.credentials.json`, and runs on one with no refresh token; the macOS Keychain entry; replaying a
   Codex redirect; one CLIProxyAPI per plan.
2. **The custodian, local:** the service, the private file, plans added and imported on the
   terminal, sessions' folders and leases.
3. **Switching** in the wrapper, with the owner's confirmation.
4. **The rendezvous:** custodians attach to the sidecar, report plans and usage; `/plans`.
5. **Telegram logins:** code reply, localhost, device code; the paste page when exposed.
6. **Codex proxies per plan**; `teleclaude proxy` migrated.
7. **Other users and hosts.**

## Decided

1. **Custody of all credentials** (the owner): every credential goes to the custodian, a single
   subscription too; wrapped sessions always run on credentials from the custodian. Complying with
   a subscription's terms is the user's responsibility.
2. **Switching past a limit** (the owner): among the user's own subscriptions, which they pay for;
   not sharing them. Every switch is confirmed by the user in Telegram.
3. **Claude subscriptions** (the owner): a config folder per session; the custodian substitutes the
   credentials in it on rotation.

## Open questions

New with the answers:

1. **One plan in two sessions at once (refresh):** the custodian is the only refresher and gives
   sessions access tokens only, renewed ahead of expiry (needs Claude Code to reread the file and
   run without a refresh token) / sessions refresh, and the custodian takes each new token back and
   copies it to the others at once (a race when two refresh together) / one session per plan at a
   time / a separate login per session of the same account (if their refresh tokens are
   independent; a login per session).
2. **macOS:** the custodian writes the folder's Keychain entry (name undocumented) / sessions on
   macOS get `CLAUDE_CODE_OAUTH_TOKEN` instead / make Claude Code fall back to the file.
3. **What a session's folder shares with `~/.claude`:** links to settings, plugins, skills and
   agents / a copy at creation / nothing, configured by the wrapper (`--settings`, `--plugin-dir`).
   And moving today's wrapped sessions' history into their folders.
4. **Importing an existing login:** move it (the original deleted, not revoked; the user's
   interactive `claude` signs in again) / copy it (both refresh: one breaks) / no import, always a
   fresh login through the custodian.
5. **`setup-token` plans:** offer them as a kind (shareable, no refresh) / not.
6. **The switch prompt:** one per session / one per plan, switching all its paused sessions; with
   Resume at the reset when unanswered, as today, or kept until answered.

Carried over from the first pass (13, 17 and 18 changed by the answers):

7. **Who refreshes a Codex plan, and how its usage is read:** the plan's proxy alone, usage from
   `rate_limit_event` only / the custodian refreshes and writes the proxy's auth folder / a
   separate `CODEX_HOME` for `codex app-server` (a second refresher).
8. **Codex proxies:** one CLIProxyAPI per plan / one with all plans and its round-robin / today's
   user-wide `proxy` with only its auth folder managed.
9. **The callback through the sidecar** (no provider allows it today): a generic route now / only
   the paste page / both.
10. **Codex code reply** (replaying the failed `localhost:1455` URL): offer it / device code only.
11. **Entering an API key:** a Telegram message deleted at once / the paste page only / the
    terminal only / any of these.
12. **Where a session's plan list lives:** the wrapper config (`model.plans`) / set over Telegram
    and kept by the custodian / both.
13. **The switch offer:** which plans the buttons offer (all with headroom / the owner's order);
    across providers (Claude ↔ Codex, same conversation) or not; offered at a window's warning
    level too, or only at the limit.
14. **"Plan profiles":** a profile is one plan / a named group of plans (`work` = A, B).
15. **Other users' custodians:** may the owner add plans to an untrusted share user's custodian
    (that user can read them) / only the owner's and `share.trusted` users' / any. And may a
    custodian's own user manage its plans outside Telegram?
16. **Custodians and bots:** one per `user@host` for every bot in that user's config / one per bot.
17. **Same-user exposure:** accept it / run the custodian, proxies and sessions' folders under a
    separate OS user.
18. **No custodian running:** refuse to start the session / start it on the CLI's own login with a
    warning.
19. **Core or extension:** custody's sidecar side in the core / as an extension.
20. **Sessions and the model:** may the owner's sessions start a login or list plans (a tool) /
    Telegram and the CLI only.
21. **The sidecar's memory of plans:** in memory, re-reported on reconnect / in the store.
22. **Copying a plan to another custodian:** never / API keys only / any.
23. **Interactive sessions:** out of scope / a `teleclaude custodian env` for `claude` by hand.
