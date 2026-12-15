# LLM provider credential custody: design

Status: sketch for discussion, nothing built. The shape is the owner's (zmij's brief, summarised
in [The model](#the-model)); what this pass adds is how the providers' real sign-in mechanics fit
it, and the [open questions](#open-questions), which are the point of this pass. Builds on
[the headless wrapper](headless-wrapper.md), [Codex models](../codex.md),
[sessions of other OS users and hosts](multi-session.md#sessions-of-other-os-users) and the
[budget fact](session-metadata.md#the-budget). Proposals not in the brief are marked
**(proposal)**.

Today each harness signs in by itself: Claude Code holds its claude.ai login in
`~/.claude/.credentials.json` (or the macOS Keychain), the Codex proxy holds one ChatGPT sign-in in
its auth folder, and an API key comes from the environment. One OS user has one account per
provider, a login needs a terminal on that machine (or the Codex device code, which the wrapper
already sends to Telegram), and a session out of usage pauses until the window resets.

**Credential custody** moves sign-ins into one place per user and host, the **custodian**: it
holds several **plans** (accounts), logs them in through Telegram, reports their usage, and hands
a wrapped session the credentials of a plan it may use, switching to another when one runs out.

## Goals and non-goals

Goals:

- Several plans per user (subscriptions and API keys, Claude and Codex), kept in one private file
  the custodian maintains.
- Adding a plan from Telegram, with no terminal on the machine that keeps it.
- A wrapped session starts and restarts its harness with a plan from its list, and rotates.
- Usage and limits per plan, reported to the sidecar.
- Secrets never pass through the sidecar's store, logs, a session or the model.

Non-goals (this pass): interactive (non-wrapped) sessions taking plans (an
[open question](#open-questions)); providers other than Anthropic and OpenAI; a vault or OS
keychain integration; sharing a plan between people.

## What the providers offer

The design has to run the providers' own CLIs, so their mechanics decide much of it.

### Claude Code

- **Where a login lives:** Linux `~/.claude/.credentials.json`, mode 600; macOS the Keychain
  (falling back to that file). `CLAUDE_CONFIG_DIR` moves it, and the Keychain entry is keyed to
  that folder; Anthropic's documented way to hold several accounts is one config folder per
  account ([Authentication](https://code.claude.com/docs/en/authentication#credential-management),
  [multiple accounts](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts)).
  But the config folder also holds settings, plugins and **session history**: a harness restarted
  with another `CLAUDE_CONFIG_DIR` can't `--resume` its conversation.
- **Precedence:** cloud provider, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper`,
  `CLAUDE_CODE_OAUTH_TOKEN`, profiles, then the `/login` credentials
  ([precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)).
- **`claude setup-token`:** the same browser authorization as `/login`; prints a **one-year**
  subscription OAuth token and stores nothing. It is used as `CLAUDE_CODE_OAUTH_TOKEN`, for the
  whole session; "to replace an expired token, generate a new one and restart". It can't establish
  Remote Control or fetch claude.ai connectors
  ([long-lived token](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token),
  [env vars](https://code.claude.com/docs/en/env-vars)). Whether `/usage` (the budget poll) works
  with it is not documented: to check.
- **`/login` credentials** refresh themselves but end on a fixed date ("using Claude Code doesn't
  extend the login"; `claude auth status --text` shows it). `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` (with
  `CLAUDE_CODE_OAUTH_SCOPES`) lets `claude auth login` exchange a refresh token without a browser;
  "a refresh token works once".
- **API keys:** `ANTHROPIC_API_KEY`, or `apiKeyHelper`, a command Claude Code runs for the key and
  re-runs on a TTL (`CLAUDE_CODE_API_KEY_HELPER_TTL_MS`) or on a 401
  ([apiKeyHelper](https://code.claude.com/docs/en/settings-reference#apikeyhelper)): a key can
  change without a restart.
- **The flow:** a browser OAuth with PKCE (public client, no secret). The redirect goes to a
  loopback listener the CLI opens on a port of its own choosing, or, when the browser is
  elsewhere, to Anthropic's own page, which shows a code to paste at the CLI's "Paste code here if
  prompted" ([log in](https://code.claude.com/docs/en/authentication#log-in-to-claude-code)). The
  redirect URIs are fixed by Anthropic's client (users report no way to use another host or path:
  [#24870](https://github.com/anthropics/claude-code/issues/24870),
  [#36015](https://github.com/anthropics/claude-code/issues/36015)). **No device flow.**
- **Subprocess scrub:** `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` strips credentials from the
  environments of Bash commands, hooks and stdio MCP servers.

### Codex (ChatGPT)

- **Where a login lives:** `$CODEX_HOME/auth.json` (default `~/.codex`), or the OS keyring
  (`cli_auth_credentials_store`: `file`, `keyring`, `auto`, `ephemeral`)
  ([Codex auth](https://developers.openai.com/codex/auth)). CLIProxyAPI, our Codex proxy, keeps its
  own sign-ins in its auth folder.
- **Refresh:** Codex refreshes by itself (when `last_refresh` is older than about 8 days, or on a
  401) and writes the new tokens back. The refresh token rotates: "Do not share the same file
  across concurrent jobs or multiple machines"; "use one `auth.json` per runner"
  ([CI/CD auth](https://developers.openai.com/codex/auth/ci-cd-auth)). **One plan, one refresher.**
- **The flow:** browser OAuth with a loopback listener on the **fixed** `localhost:1455`
  (`/auth/callback`). OpenAI's documented remote options are forwarding that port over ssh or
  copying `auth.json`. A non-localhost callback is not possible for this client. The fixed port also
  means one browser login at a time per host, across OS users.
- **Device code:** `codex login --device-auth` (beta), off until turned on in the ChatGPT
  account's security settings (workspace admins for business accounts). CLIProxyAPI's device login
  is what `teleclaude proxy login` uses today.
- **API keys:** `codex login --with-api-key` (stdin), or `OPENAI_API_KEY`; through the proxy, a key
  in CLIProxyAPI's config.
- **CLIProxyAPI** load-balances round-robin across all sign-ins in its auth folder
  ([README](https://github.com/router-for-me/CLIProxyAPI)): selecting a plan means one proxy (one
  auth folder) per plan.

### What this means for the brief

- **The callback through the sidecar fits neither provider today.** Both CLIs' OAuth clients
  redirect only to loopback (and Claude to Anthropic's code page). The sidecar's public URL can't
  receive those redirects. It stays useful as a **page that takes a pasted code or key** (below).
- **"Localhost callback" is the CLI's own listener**, on the custodian's host. It works when the
  owner's browser runs on that host; teleclaude listens to nothing itself.
- **The code reply fits Claude natively** (Anthropic's page shows the code). For Codex it is the
  failed redirect itself: the phone's browser ends on `http://localhost:1455/auth/callback?code=…
  &state=…`, which doesn't load; the owner copies that URL to the bot, and the custodian replays it
  to the listener waiting on its own `localhost:1455`. To verify; fragile on phones.
- **The device flow exists for Codex only**, and needs a ChatGPT setting turned on first.
- **Refresh decides who holds what:** a Codex plan has exactly one refresher; a Claude
  subscription in custody is simplest as a `setup-token` token (no refresh, a restart to change).

## The model

From the brief:

- **The custodian:** one per user and host, identified as **`user@host`** (the identity
  `auth-remote` already uses). It runs outside the wrappers, as a service of that OS user.
- **Plans:** stored credentials for an account, a subscription or an API key. **(proposal)** Each
  plan has a name the owner gives (`max-personal`), a provider (`claude`, `codex`), a kind
  (`subscription`, `api-key`), the account as the provider reports it (an e-mail or organization,
  when the CLI says), when it was signed in and when it ends (`setup-token`: a year).
- **The private file:** per user, mode 600, maintained by the custodian only (never hand-edited):
  **(proposal)** `~/.config/teleclaude/custody/plans.json` in a folder of mode 700, written through
  a private temporary file and a rename. It holds the plans and the secrets the custodian keeps
  itself (Claude `setup-token` tokens, API keys). Credentials a CLI must refresh itself stay where
  that CLI keeps them, one folder per plan under `custody/plans/<plan>/` (a Codex plan's proxy
  auth folder), named from the file.
- **Sessions' plans:** a wrapped session gets the list of plans it may use and rotates among them.

## Components

```
        Telegram (owner)
             │
        ┌────┴─────┐  rendezvous: plans (no secrets), usage, login flows, the owner's replies
        │ sidecar  │◄──────────────────────────────┐
        └──────────┘                                │ IPC: local socket, shared socket,
                                                    │ or ssh relay (+ auth-remote)
   host A, user alice                               │
   ┌───────────────────────────────────────────────┴──┐
   │ custodian alice@A ── plans.json (600)              │
   │    │  runs: claude setup-token / codex login,      │
   │    │        one CLIProxyAPI per Codex plan          │
   │    │ local socket (alice only)                      │
   │ wrapper ── claude (env from a lease)                │
   └────────────────────────────────────────────────────┘
```

- **Custodian ↔ sidecar.** The custodian connects to the bot's sidecar as the bridge does
  (`connectToBot`): the private socket for the owner's user, the shared socket with the file proof
  for another OS user, the ssh relay and `auth-remote` from another host. It registers as
  `custodian user@host`, reports its plans (names, provider, kind, account, state, never a secret)
  and their usage, and carries login flows: the sidecar asks the owner, the custodian runs the
  CLI. The sidecar is only the rendezvous: it never holds a credential.
- **Wrapper ↔ custodian.** Local only, same OS user: a socket in the user's runtime folder
  (`$XDG_RUNTIME_DIR/teleclaude/custodian.sock`, mode 600). **(proposal)** Requests: `plans`;
  `lease {session, plans}` → the plan picked and the environment for the harness; `limited {plan,
  until}`; `release`. A wrapper on another host talks to its own host's custodian; credentials
  never cross hosts.
- **Proxies.** For each Codex plan in use the custodian runs a CLIProxyAPI with that plan's
  sign-in alone, on its own loopback port and local key (the brief: "running the proxy for each
  proxied profile is the custodian job"). The lease of a Codex plan is that proxy's address and
  local key, as `--codex` sessions get today; the ChatGPT tokens stay in the proxy. This replaces
  the user-wide `proxy` service.

## Starting, restarting and rotating

- **Start.** The wrapper asks the custodian for a lease from the session's list and starts claude
  with its environment:
  - Claude subscription: `CLAUDE_CODE_OAUTH_TOKEN`;
  - Claude API key: `ANTHROPIC_API_KEY`, or **(proposal)** an `apiKeyHelper` that asks the
    custodian, so a key can change without a restart;
  - Codex (subscription or key): the plan's proxy, `ANTHROPIC_BASE_URL` and its local key, the
    model tiers as today.
- **One config folder.** The session keeps its `CLAUDE_CONFIG_DIR` whatever the plan, so
  `--resume` keeps working across plans.
- **Rotation.** On a usage limit (the wrapper already detects it from `rate_limit_event` and the
  turn's error) the wrapper tells the custodian (`limited`), takes the next lease, restarts claude
  with `--resume` and "continue", and tells the owner in the session's topic ("⇄ plan B; A is out
  until 14:05"). With no plan left, it pauses as today. When to rotate and in what order are open
  questions.
- **No custodian** (not installed, not running): **(proposal)** the wrapper behaves as today, on
  the CLI's own login.

## Login flows

The owner picks the method; the custodian offers only those that can work:

| Method                                   | Claude (`setup-token`)                                   | Codex (proxy sign-in)                                         |
| ---------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| Callback through the sidecar             | no: redirect fixed by Anthropic                          | no: redirect fixed to `localhost:1455`                        |
| Localhost callback (browser on the host) | yes: the CLI's loopback listener                         | yes: the CLI's listener on 1455, one login per host at a time |
| Device code                              | none offered                                             | yes, once turned on in ChatGPT's security settings            |
| Code reply                               | yes: Anthropic's page shows the code, the owner sends it | the failed redirect URL, replayed to the listener (to verify) |
| API key                                  | the key, sent by the owner                               | the key, sent by the owner                                    |

- The custodian runs the provider's **unmodified CLI** in a pseudo-terminal (`claude setup-token`,
  CLIProxyAPI's or `codex login`), reads its URL, code or result, and types a pasted code into it.
  Sign-in completes through the provider's own flow; teleclaude never implements a provider's
  OAuth.
- **Where the owner pastes a code or key:**
  - in the private chat: the sidecar takes the message before anything else (like
    `telegram.takeOwnerDocument`), deletes it at once, never stores it or routes it to a session,
    and passes it to the custodian; the owner is told it went through Telegram's servers;
  - **(proposal)** when the sidecar is exposed (`bot.publicUrl`): a Mini App page with a form,
    served over HTTPS, posting to the sidecar, which passes it on. Nothing goes through Telegram.
- An OAuth code alone is little use: it is one-time, short-lived, and needs the PKCE verifier that
  only the CLI on the custodian's host holds. An API key is the real secret: the poor case, as the
  GitHub App's `.pem` in manual mode.

## Plan management over Telegram

**Adding** (the brief): the owner starts it in the private chat (**(proposal)** `/plans` →
**Add**, or `/plan_add`).

1. **Where:** with more than one custodian connected, buttons for each (`alice@box`,
   `zmij@laptop`); with one, it is used.
2. **Provider:** Claude or Codex; then subscription or API key; **(proposal)** the plan's name.
3. **Method:** the table above, only what works there (no localhost button when that custodian's
   host has no browser the owner uses: the owner says so; no device code for Claude).
4. **The flow:** the URL, the device code or the request for a code, as one message; each step's
   outcome, and on success the plan with its account. A flow times out (**(proposal)** as the
   GitHub App's: 30 minutes, the device code's own 15).

**(proposal)** Also:

- **Listing:** `/plans`, per custodian: each plan's provider, kind, account, state (signed in,
  ends on, limited until), usage, and the sessions using it; custodians offline shown as such.
- **Sign in again**, for an ending or failed plan, the same flow.
- **Remove:** with a confirmation; the custodian deletes the plan's secrets and folder, stops its
  proxy, and says what it can't revoke (a `setup-token` token stays valid until revoked in the
  provider's account settings).
- **Rename** and **order** (the rotation order, if the owner wants one).
- **A session's plans:** per session, from its topic (see the open question on where the list
  lives).

## Usage and limits

- **(proposal)** The custodian polls each plan's usage once per round, instead of each host's
  bridges per CLI folder: Claude `/usage` with the plan's credential, Codex `account/rateLimits/read`
  for the plan's account (how, without a second refresher, is an open question). It reports
  readings per plan to the sidecar.
- A session's `budget` fact names its plan; the wrapper's `rate_limit_event` readings still count,
  and also mark the leased plan.
- Budget alerts go per plan (today: per OS user, host and CLI folder).
- The sidecar keeps the latest per plan; **(proposal)** in memory, re-reported on reconnect.

## Security

- **Never leaves the custodian's host and user:** subscription tokens, refresh tokens, API keys,
  the proxies' ChatGPT sign-ins. They go only to the private file and the plan folders, and into
  the environment of a harness the custodian's own user starts. Kept in `Secret` in code.
- **The sidecar sees:** custodians (`user@host`), plan names, provider, kind, account labels,
  states, usage; during a flow, the login URL and the device code it shows the owner, and a pasted
  code or key in transit, deleted from Telegram at once and never stored or logged.
- **The model sees:** at most a plan's name and state. No session tool returns a credential.
- **Telegram:** only the owner (allowlist, owner-only buttons); flows only in the private chat;
  every message carrying a pasted code or key deleted at once.
- **The honest limit:** a credential in a harness's environment is reachable by that session's
  own tools (same OS user). `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` keeps it out of Bash commands and
  hooks, but a tool can still read the parent's `/proc/<pid>/environ` or the custodian's files.
  Custody protects against leaks through Telegram, logs, the sidecar, other users and other hosts,
  not against the session's own tools in the same account. The Codex proxy pattern is stronger (the
  harness holds only a local key).
- The scrub also hides the credential from the plugin's bridge, whose `claude -p /usage` would then
  read another account: one more reason for the custodian to read usage.

## Other users and hosts

- Each OS user on each host runs its own custodian, connected to the sidecar the way that user's
  sessions are (shared socket and file proof, or the ssh relay and `auth-remote`). The sidecar
  lists them as `user@host`, with "via ssh" as for sessions.
- A wrapper uses only its own user's custodian on its own host: a plan serves the sessions of the
  user and host that keep it. Using one account on several hosts means a login on each (Codex's
  "one `auth.json` per runner" makes copying a refresh token unsafe).
- The owner drives every custodian from Telegram; which users' custodians may take plans is an
  open question (another user can read their own custodian's files).

## Steps

1. **Check the mechanics:** `setup-token` driven headless with a pasted code; `/usage` with its
   token; replaying a Codex redirect to `localhost:1455`; one CLIProxyAPI per plan, and how it
   picks up a changed auth folder.
2. **The custodian, local:** `teleclaude custodian` as a service of the user, the private file,
   plans added on the terminal (`teleclaude custodian add`), the wrapper's lease and the scrub.
3. **Rotation** in the wrapper, on a usage limit.
4. **The rendezvous:** custodians attach to the sidecar, report plans and usage; `/plans`.
5. **Telegram logins:** device code, code reply, localhost; the paste page when exposed.
6. **Codex proxies per plan** under the custodian; `teleclaude proxy` migrated.
7. **Other users and hosts.**

## Open questions

1. **Anthropic's terms on custody.** Anthropic's
   [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
   says OAuth is for subscribers' "ordinary use of Claude Code", and "developers may not collect,
   store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must
   complete through Anthropic's own flow"; it also allows "an end user signing in to the unmodified
   Claude Code binary with their own Claude subscription". Here the owner signs in to their own
   account through Anthropic's flow, and teleclaude stores the resulting token for their own
   sessions. Options: keep Claude subscriptions in custody (`setup-token`) / custody for Claude API
   keys only, subscriptions left to the CLI's own `/login` per config folder / ask Anthropic.
2. **Rotating past limits.** Anthropic: advertised limits "assume ordinary, individual usage";
   OpenAI's [terms](https://openai.com/policies/row-terms-of-use/): no "circumvent any rate limits
   or restrictions", no sharing account credentials. Options: automatic rotation among the owner's
   own accounts / only from a subscription to an API key / no automatic rotation, an owner's button.
3. **A Claude subscription's credential:** `setup-token` (a year, no refresh, a restart to change,
   no Remote Control or connectors, `/usage` unverified) / a full login in a per-plan
   `CLAUDE_CONFIG_DIR` (refreshes, but splits history and plugins and breaks `--resume` across
   plans) / both, per plan.
4. **Who refreshes a Codex plan, and how its usage is read:** the plan's proxy alone, usage from
   the session's `rate_limit_event` only / the custodian refreshes and writes the proxy's auth
   folder / a separate `CODEX_HOME` for `codex app-server` (a second refresher, against OpenAI's
   advice).
5. **Codex proxies:** one CLIProxyAPI per plan / one proxy with all plans and its round-robin (no
   per-session choice) / keep today's user-wide `proxy` and manage only its auth folder.
6. **The callback through the sidecar** (no provider's CLI allows it today): build a generic
   callback route now for later providers / drop it and use the exposed sidecar for the paste page
   only / both.
7. **Codex code reply** (replaying the failed `localhost:1455` URL): offer it / device code only.
8. **Entering an API key:** a Telegram message deleted at once / the paste page only (exposed) /
   the terminal on the custodian's host only / any of these.
9. **Where a session's plan list lives:** the wrapper config (`model.plans`) / set over Telegram
   and kept by the custodian / both, Telegram overriding.
10. **When and how to rotate:** at a usage limit only / at a window's warning level; in the owner's
    order / most headroom first; across providers (Claude ↔ Codex, same conversation) or not.
11. **"Plan profiles":** a profile is one plan / a named group of plans sessions refer to
    (`work` = A, B).
12. **Other users' custodians:** may the owner add plans to an untrusted share user's custodian
    (that user can read them) / only the owner's own and `share.trusted` users' / any connected
    one. And may a custodian's own user manage its plans, outside Telegram?
13. **Custodians and bots:** one custodian per `user@host` connected to every bot in that user's
    config / one per bot.
14. **Same-user exposure:** accept it (custody guards Telegram, logs, the sidecar, other users and
    hosts) / run custodian and proxies as a separate OS user / put Claude plans behind a local proxy
    too (see question 1).
15. **No custodian running:** fall back to the CLI's own login / refuse to start a session whose
    config names plans.
16. **Core or extension:** custody's sidecar side in the core / as an extension
    (`extensions/custody/`) on the extension SDK.
17. **Sessions and the model:** may the owner's sessions start a login or list plans (a tool, as
    `github_app_create`) / Telegram and the CLI only.
18. **The sidecar's memory of plans:** in memory, re-reported on reconnect / in the store (a schema
    step), shown while a custodian is offline.
19. **Copying a plan to another custodian:** never, log in on each / API keys only / any.
20. **Interactive sessions** (the plugin without the wrapper): out of scope / a `teleclaude
    custodian env` for starting `claude` by hand.
