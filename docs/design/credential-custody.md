# LLM provider credential custody: design

Status: steps 2 and 3 built (the custodian, `custody.yaml`, the runner's launch on a plan,
switching; see [Steps](#steps)); the rest is a sketch; sixth pass. The owner's brief and answers are under
[Decided](#decided), deferred work under [Follow-ups](#follow-ups); what this sketch chooses on
its own is under [Assumptions for review](#assumptions-for-review), and what is still open under
[Open questions](#open-questions). Builds on [the runner](headless-runner.md),
[spawning](spawning.md), [Codex models](../codex.md) and the
[budget fact](session-metadata.md#the-budget).

Today each harness signs in by itself: Claude Code holds its claude.ai login in
`~/.claude/.credentials.json` (or the macOS Keychain), the Codex proxy holds one ChatGPT sign-in in
its auth folder. One OS user has one account per provider, and a session out of usage pauses until
the window resets.

**Credential custody** (opt-in) gives each OS user a **custodian**: its own process, outside the
switchboard and the runners, that holds that user's **plans** (accounts) and runs a Codex proxy per
Codex plan. A Claude plan is a **`setup-token`**: the runner gets it from the custodian and starts
its harness with it. Switching a session to another plan is a restart with `--resume` and the other
plan's token, confirmed by the owner in Telegram. The user's own `/login` and interactive sessions
are untouched.

## Goals and non-goals

Goals:

- Each OS user's plans held by that user's custodian.
- Runner sessions run on a plan's credentials, which the runner gets from the custodian at
  launch; a runner may run sessions on different plans.
- The user's own login (`~/.claude`) and interactive sessions untouched.
- Switching: all of a plan's sessions when it runs out, or one session at any time, on a turn
  boundary; confirmed in Telegram.
- Usage and limits as plan facts in the switchboard.
- Secrets never pass through the switchboard, its store, logs, a session or the model.

Non-goals: the [follow-ups](#follow-ups); providers other than Anthropic and OpenAI; sessions
without a runner.

## What the providers offer

**Tried** marks what was run on this machine (Claude Code 2.1.341, Linux) with a throwaway `HOME`
and `CLAUDE_CONFIG_DIR`, fake tokens and a fake API on `127.0.0.1` (`ANTHROPIC_BASE_URL`), never
completing a login and never touching the real `~/.claude`; the rest is cited.

### Claude Code: `setup-token`

- **Making one:** `claude setup-token` runs the same browser authorization as `/login` and prints a
  one-year OAuth access token. It stores nothing
  ([long-lived token](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)).
  It needs a terminal: without one it prints nothing; under a pseudo-terminal (tried) it prints
  "This will guide you through long-lived (1-year) auth token setup for your Claude account", the
  URL (`https://claude.ai/oauth/authorize?<opaque id>`, also as a terminal hyperlink) and a
  `Paste code here if prompted` prompt. On success it prints (the binary's own text) "Long-lived
  authentication token created", the token, "Store this token securely. You won't be able to see it
  again." and "Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=<token>". The token
  (`sk-ant-oat01-…`) is parsed from that line. The output is drawn with cursor movements, so the
  custodian reads it through a terminal emulation or by pattern, not line by line.
- **What it is:** an access token with **no refresh token**: never refreshed, only replaced, by
  making a new one. Its scope is only `user:inference` (seen in its authorization URL:
  [DevelopersIO, 2026-08](https://dev.classmethod.jp/articles/claude-setup-token-scope-restriction/)).
- **How Claude Code takes it:** `CLAUDE_CODE_OAUTH_TOKEN`, above the stored login, for the whole
  session ([precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)).
  Tried: a session with no credentials file and only the variable sent that token and wrote no
  credentials file.
- **What it can't do:** Remote Control and claude.ai connectors (the docs); the account's profile
  (`claude auth status` shows only `oauth_token`, no e-mail or plan: the article above).
- **Limits:** the docs say it "authenticates with your Claude subscription and requires a Pro, Max,
  Ultra, Team, or Enterprise plan"; the article notes a leaked one consumes the plan's usage. That
  it draws on the same limits as a `/login` session is the reading of both; no Anthropic page states
  it; unconfirmed.

### Claude Code: usage with a `setup-token`

- **No `claude usage` command** in 2.1.341: `claude --help` lists none, and `claude usage` is taken
  as a prompt. The usage read is the `/usage` command in a headless run.
- **`/usage`** (tried, `claude -p "/usage"` with a fake token in the variable, the real network
  blocked): the session tried the real network (four connections, none to the fake API) and
  printed only the session's cost summary ("Estimated cost", "Usage: 0 input, 0 output…"), no
  subscription windows and no `usage_report`, which the budget poll reads. With the network open
  it may differ, but with `user:inference` alone the account's usage is unlikely to be readable.
- **Response headers:** subscription traffic carries `anthropic-ratelimit-unified-*` headers: the
  five-hour and seven-day utilisation (0 to 1) and reset times, a status and the
  "representative claim" (the window that binds)
  ([#12829](https://github.com/anthropics/claude-code/issues/12829)); undocumented by Anthropic.
  They come with model requests, so they work for any token that can make them.
- **`rate_limit_event`:** a headless session reports them in its stream, and the runner already
  reads it (`src/runner/conversion.ts`): `status` (`allowed`, `allowed_warning`, `rejected`),
  `rateLimitType`, `utilization`, `resetsAt`, `isUsingOverage`, and `unifiedWindows` with each
  window's utilisation, reset and status.
- **Tried with a real `setup-token` (2026-12-16):**
  - `claude -p "/usage"` answers in milliseconds with only the cost summary: it doesn't ask the
    service. Asked directly, `GET https://api.anthropic.com/api/oauth/usage` (where `/usage` reads
    from) refuses the token: 403, `OAuth token does not meet scope requirement user:profile`
    (`oauth_scope_insufficient`). A `setup-token` can't read usage that way.
  - A one-word `claude -p --model haiku` request works and reports a `rate_limit_event`:
    `status`, `rateLimitType`, `resetsAt`, `overageStatus`, `isUsingOverage` and `unifiedWindows`
    (that run: `seven_day` at 0.06, resetting 2026-12-22 05:00 UTC, the same as the account's own
    `/usage`). Its cost was about $0.0013 of the plan.
  - Two more plans, read the same way: one at 0.01 of its week (`status: allowed`); one used up.
    On the used-up plan the request is refused (the result is an error, "You've hit your weekly
    limit · resets …") but the `rate_limit_event` still comes: `status: rejected`, `seven_day` at
    1 with `surpassedThreshold: 1`, and its `resetsAt`. So the read also works, at no cost, on an
    exhausted plan, and tells when it comes back. Both reported `overageStatus: rejected`
    (`overageDisabledReason: org_level_disabled`).
- **So the custodian reads a Claude plan's usage** with a minimal model request on the plan's
  token and its `rate_limit_event`; between polls, its sessions' `rate_limit_event`s.

### Codex (ChatGPT)

- **It needs refresh.** A ChatGPT login holds an id token, an access token, a refresh token, the
  account id and `last_refresh`; Codex refreshes when `last_refresh` is older than about 8 days, and
  on a 401; the refresh token rotates, and a reused one fails for good
  ([CI/CD auth](https://developers.openai.com/codex/auth/ci-cd-auth); `codex-rs/login/src/auth/manager.rs`).
- **CLIProxyAPI refreshes its own sign-ins** when the access token expires
  ([`internal/auth/codex`](https://pkg.go.dev/github.com/router-for-me/CLIProxyAPI/v6/internal/auth/codex)),
  and round-robins across all sign-ins in its auth folder.
- **So a Codex plan has one refresher, its proxy;** the session sees only the proxy's address and
  local key.
- **Usage:** teleclaude already reads it (the budget fact, [#332](https://github.com/zmij/teleclaude/pull/332),
  `readCodexRateLimits` in `src/bridge/budget.ts`): `codex app-server` over JSON-RPC on stdio,
  `initialize`, `initialized`, then `account/rateLimits/read` only (never
  `account/rateLimitResetCredit/consume`, which spends a credit). It returns a five-hour primary
  and a one-week secondary window, and credits. It reads the Codex CLI's own sign-in
  (`$CODEX_HOME/auth.json`).
- **The proxy's sign-in file** (CLIProxyAPI's `internal/auth/codex/token.go`): `codex-<…>.json`
  (the name from the account's e-mail and plan), mode 600, written by a temporary file and a rename,
  holding `id_token`, `access_token`, `refresh_token`, `account_id`, `last_refresh`, `email`,
  `type: codex`, `expired` (the access token's expiry), and `plan_type`. Codex's `auth.json` holds
  `tokens.{id_token, access_token, refresh_token, account_id}` and `last_refresh`. The two map
  field for field; `email` and `plan_type` are claims in the id token, `expired` the access token's
  `exp`.
- **Device login:** CLIProxyAPI's `-codex-device-login` (what `teleclaude proxy login` runs today)
  and Codex's `codex login --device-auth`, both once turned on in ChatGPT's security settings.
- **Tried on macOS (2026-12-16; codex-cli 0.172.0, CLIProxyAPI 8.1.25 from Homebrew):**
  - **Device login** (`cliproxyapi -config <throwaway> -codex-device-login -no-browser`) prints
    "Codex device URL: https://auth.openai.com/codex/device" and "Codex device code: XXXX-XXXXX" on
    stdout without a terminal, waits, then "Codex device authentication successful!". It writes
    `codex-<8 hex>-<email>-<plan>.json` (mode 600); the access token lasts 10 days. The printed path
    holds the e-mail: mask it before relaying. A second sign-in coexists with the user's own proxy.
  - **Conversion** of a Codex-format `auth.json` (built from that device login, not the CLI's own)
    into the proxy's file works as mapped above: the proxy loaded it and served a request. On load it
    rewrites the file, adding `disabled: false` (tokens and `last_refresh` unchanged): write it in the
    conversion, and judge a refresh by `last_refresh` or the tokens, not by the file changing. The
    file name is free. The auth folder also holds `<name>.json.lock` and `kv.db`: list only sign-ins.
  - **The proxy refreshes in the background** ("core auth auto-refresh started (interval=15m0s)"),
    not only on requests; when it refreshes wasn't seen.
  - **`codex app-server` without a refresh token:** with `refresh_token` left out,
    `account/rateLimits/read` answers "codex account authentication required to read rate limits";
    with `refresh_token: ""` it answers the windows (5h primary, 1-week secondary, credits, plan)
    and leaves `auth.json` byte for byte as it was. Not tried: an expired access token or an old
    `last_refresh`.
  - **Version:** the release pin (8.1.27) is Linux-only; on macOS `teleclaude proxy install` takes
    Homebrew's version (8.1.25 there), so the proxy's version isn't pinned on macOS.

## What runner sessions lose on a `setup-token`

- **Remote Control:** not used by runner sessions; it is the other service variant
  (`teleclaude service install --remote-control`), which keeps the user's own login.
- **claude.ai connectors:** MCP servers a user adds in claude.ai's settings (Connectors: Gmail,
  Google Drive, Calendar, Sentry and the like). Claude Code loads them into sessions signed in with
  that claude.ai account, where they appear as `claude.ai <name>` MCP servers
  ([MCP](https://code.claude.com/docs/en/mcp#use-mcp-servers-from-claude-ai)). A `setup-token`'s
  inference-only scope can't fetch them, so a runner session on a plan goes without them; sessions
  on Codex already do. Custody is opt-in: a runner session that needs them runs without custody, on
  the account-wide login, and has them as now. MCP servers configured locally (in Claude Code's own settings or a project)
  and plugins, teleclaude among them, still work.
- **Account details** in `/status` and `claude auth status`: no e-mail or plan.
- **The bridge's budget poll** (`claude -p "/usage"` per config folder): no windows with the token;
  under custody the plan's facts replace it ([below](#usage-and-limits)).
- Nothing in the runner (`src/runner/`) reads the account or uses Remote Control or connectors.

## The model

- **The custodian:** one process per OS user and host, `user@host`, run as that user's service,
  opt-in. Each OS user has its own plans; the custodian is reachable only by its own user (a socket
  in the user's runtime folder). It connects to the switchboard of every bot the user's config names as
  a client (as the bridge does), to report plan facts and to talk to the owner; no custody logic
  runs in the switchboard.
- **Plans:** the owner's own accounts: a Claude `setup-token`, or a Codex subscription behind its
  proxy, each with a name.
- **Custody files**, mode 600 in a folder of mode 700, YAML for teleclaude's own:
  - `~/.config/teleclaude/custody.yaml`: the plans (name, provider, kind, when made), no secret,
    editable by hand (the owner edits in vim) and by the custodian, which keeps comments and layout;
  - `~/.config/teleclaude/custody/<plan>/`: a plan's secret: `setup-token` for a Claude plan (the
    token alone), a Codex plan's proxy auth folder (CLIProxyAPI's own format).
- **A runner's plans:** its YAML config lists the plans its sessions may use, with optional
  per-session overrides. A spawned session inherits the plans of the session it was spawned from
  (the topic it was asked in), or the runner's when spawned outside a session.
- **Sessions keep their config folder** (`~/.claude`, or the one the runner config names), as
  today: nothing of custody is written there, and the token in the environment wins over its stored
  login.

## Components

```
        Telegram (owner)
             │
      ┌──────┴──────┐  routes: plan facts, the owner's commands, prompts and replies
      │ switchboard │◄── a client connection per bot in the user's config ───┐
      └─────────────┘                                                        │
   host A, user alice                                                        │
   ┌─────────────────────────────────────────────────────────────────────────┴┐
   │ custodian alice@A ── custody.yaml, custody/<plan>/                          │
   │    │  runs: claude setup-token (adding), one CLIProxyAPI per Codex plan     │
   │    │ socket in alice's runtime folder                                       │
   │ runner ── claude with CLAUDE_CODE_OAUTH_TOKEN, or with the plan's proxy     │
   └─────────────────────────────────────────────────────────────────────────────┘
```

- **Runner ↔ custodian:** at each launch the runner asks for a session's plan credentials: a
  Claude `setup-token`, or a Codex proxy's address and local key. It starts claude with them in
  the harness's environment (`CLAUDE_CODE_OAUTH_TOKEN`, or `ANTHROPIC_BASE_URL` and the proxy key as
  today), and reports each session's plan and its `rate_limit_event` readings.
- **Custodian ↔ switchboards:** plan facts, and the owner's commands, prompts and replies, routed by
  the switchboard like any client's. The switchboard never holds a credential.
- **Proxies:** one CLIProxyAPI per Codex plan, run by the custodian, with that plan's sign-in
  alone, on its own loopback port and key. This replaces the user-wide `proxy` service.

## Lifetimes

- **Claude:** a `setup-token` lasts a year, with no refresh and no restarts for it. The custodian
  warns the owner ahead of the end and offers to make a new one; the runner takes the new token at
  each session's next launch.
- **Codex:** the plan's proxy refreshes; the custodian keeps it running.

## Switching

- A switch is the runner restarting a session with `--resume` and the other plan's credentials, at
  a turn boundary.
- **A plan runs out** (the runner sees it in `rate_limit_event` and the turn's error): the owner
  confirms in Telegram, and **every session on the plan** switches; each then continues.
- **Any session, any time:** the owner picks another plan for a session from Telegram; it switches
  at its next turn boundary.
- Which plans the prompt offers, and when, is a [follow-up](#follow-ups); the switch comes first.
- Built (step 3) for the sessions of one runner; sessions of the same plan in other runners
  are a [follow-up](#follow-ups).

## Adding plans

- **A Claude plan:** the owner asks in Telegram (choosing the custodian when several are
  connected) or runs the custodian's command on the host. The custodian runs `claude setup-token`
  under a pseudo-terminal, in a throwaway config folder, and sends the owner the URL. The owner
  signs in, Anthropic's page shows a code, and the owner sends it to the bot: the reply is passed
  to the custodian and deleted from Telegram at once. The custodian types it into the prompt, parses
  the token from the output, stores it in `custody.yaml` and deletes the throwaway folder. A token
  made elsewhere can be put into `custody.yaml` by hand.
- **On another OS user's account:** the same, with that user's custodian: they are the owner's
  service accounts, the subscriptions his.
- **Codex, from an existing sign-in:** the custodian converts the user's `~/.codex/auth.json` into a
  CLIProxyAPI sign-in file in the new plan's proxy folder (the mapping above) and removes the
  original, so the proxy is its only refresher; the user's own `codex` is then signed out.
- **Codex, otherwise** (or when the conversion fails): the device login, CLIProxyAPI's
  `-codex-device-login` into the plan's proxy folder, as `teleclaude proxy login` does today
  (through Telegram: a follow-up).

## Custody adapters

Credentials are the harness's, so each harness has a **custody adapter** (on its harness
adapter, [harness adapters](harness-adapters.md#what-moves-into-the-adapters)): the provider whose
plans it runs on, the variable of its environment a plan's token goes in by the plan's kind, and the
variables it takes over that token (warned about, as for claude). The custodian is the same for
every harness: it serves the kinds it knows from their own file in the plan's folder, and its
`credentials` answer names the plan's provider and kind; the runner refuses a plan its harness's
adapter doesn't take.

| Harness     | Plans                 | The token's file              | Given as                  | Taken over it                               |
| ----------- | --------------------- | ----------------------------- | ------------------------- | ------------------------------------------- |
| Claude Code | claude, `setup-token` | `custody/<plan>/setup-token`  | `CLAUDE_CODE_OAUTH_TOKEN` | `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` |
| Codex       | codex, `access-token` | `custody/<plan>/access-token` | `CODEX_ACCESS_TOKEN`      | not known yet                               |

A **Codex access token** follows the Claude pattern: a long-lived token made by the owner (in the
ChatGPT workspace's settings, for Business and Enterprise workspaces), held by the custodian, given
to the harness at each launch in its environment, with no refresh and the user's own `~/.codex`
sign-in untouched. A ChatGPT sign-in (Plus, Pro) needs a refresher; for claude on Codex models it is
the plan's proxy (step 6), and a ChatGPT sign-in for Codex's own harness is a later kind. Not checked
yet: a real access token through `codex app-server`, and which variables Codex takes over it.

## Usage and limits

- The switchboard knows each plan exists and its usage and limits: **plan facts**, reported by the
  custodian. A session reports the plan it uses; its budget comes from that plan's facts.
- **Turns first:** usage and limits a turn brings (`rate_limit_event`) are recorded as the plan's
  facts; the runner passes them to the custodian, and the newest reading wins.
- **Polls for the rest:** a plan no turn has read within the interval is polled, on one
  configurable interval for all plans, whether or not a session of this user is on it: the account
  may be in use elsewhere.
- **Claude plans:** a minimal model request with the plan's token and its `rate_limit_event`
  (`/usage` can't read a `setup-token`'s usage; [above](#claude-code-usage-with-a-setup-token)).
- **Codex plans:** `codex app-server` and `account/rateLimits/read`, as the budget poll does today,
  run with a throwaway `CODEX_HOME` whose `auth.json` the custodian writes from the proxy's current
  sign-in with an **empty refresh token** (`refresh_token: ""`; left out, the read is refused) and
  `last_refresh` now, so it can't refresh and become a
  second refresher. If the access token has just expired, the read fails and the next poll, after
  the proxy refreshed, succeeds. Whether `codex app-server` accepts such a file is to check.
- The bridge's own budget poll is skipped for a session on a plan.

## Security

- **Never leaves the user's account and host:** `setup-token`s, the proxies' sign-ins. They live in
  the custody files; a session gets only its token (or a proxy key) in its harness's environment.
- **The switchboard sees:** custodians, plan names and their facts; while adding a plan, the URL it
  shows the owner, and the owner's reply with a code in transit, deleted from Telegram at once.
- **The model sees:** at most a plan's name and facts.
- **The limit:** a session's tools run as the same OS user and can read the harness's environment
  and the custody files. Custody keeps credentials out of Telegram, logs, the switchboard and other
  hosts.

## Steps

1. **Check the mechanics.** Done for Claude (2026-12-16): `claude setup-token` completes through a
   pseudo-terminal with a pasted code (the code typed, then Enter on its own: typed together they
   arrive as a paste and nothing is submitted), and the token is parsed from its output; `/usage`
   can't read a `setup-token`'s usage (`user:profile` scope), a minimal request's
   `rate_limit_event` can. Done for Codex on macOS (2026-12-16,
   [above](#codex-chatgpt)): the device login, the conversion, `codex app-server` with an empty
   refresh token. On macOS a session started with only `CLAUDE_CODE_OAUTH_TOKEN` (fake token) wrote
   no Keychain item and no credentials file. Left: a real `setup-token` turn on macOS; Codex usage
   with an expired access token; the conversion on the Linux-pinned CLIProxyAPI (8.1.27).
2. **The custodian:** opt-in service, `custody.yaml`, the runner's launch with a plan's token,
   plans in the runner config. Built: `teleclaude custodian` (`src/custodian/`), started on
   demand by the first runner that needs it, as clients start the switchboard (detached, in a
   systemd scope of its own where there is one, one per user by a lock in the runtime folder),
   rather than installed as a service: custody then needs nothing beyond its files, and a
   service unit can run `teleclaude custodian run` later if polling (step 4) wants it up without
   runners. It reads `custody.yaml` and the plan's `custody/<plan>/setup-token` at each request
   (hand edits count at once, no token stays in its memory) and refuses files other users could
   read or change. The runner config's `custody:` gives the runner's plans and a session's own
   by name; a spawn inherits the list of the session whose topic asked for it, kept in its
   record. A session runs on the first plan of its list; the runner asks at every launch of
   `claude` (so a resume takes a replaced token) and sets `CLAUDE_CODE_OAUTH_TOKEN` in that
   process's environment only; without the token it doesn't start `claude` and retries after
   the back-off. The runner asks the custodian's plugin version first and restarts one of another
   version (once per runner; the custodian stops once no request is in flight). A session on a
   plan whose launch would carry `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` (which win over the
   plan's token) gets the owner a setup warning in the session's chat, once per plan and set of
   keys; the keys are left as they are. Seams for later: the request names a plan (switching picks another), the
   protocol has room for Codex credentials, and the runner knows each session's plan to report.
3. **Switching:** per plan when it runs out, per session at a turn boundary, confirmed in Telegram.
   Built, in the runner:
   - **The switch:** the runner ends the running `claude`'s input between turns (no turn runs, no
     question waits), and the supervisor starts it again at once, `--resume`d, asking the
     custodian for the plan chosen by then (a back-off waiting on missing credentials is cut
     short). The owner's messages meanwhile wait for the new process. `claude` gets the plan's
     name in `TELECLAUDE_PLAN`.
   - **Any session, any time:** `/plans` in the session's topic (the runner's command, only in a
     session on plans; elsewhere it goes to the session) shows the plan and a button per other plan
     of the session's list; `/plans <name>` or a button switches. Only plans in the session's own
     list, and only one the custodian lists as ready (its `plans` answer, no secret); otherwise the
     owner is told why and the session stays.
   - **A plan runs out:** the usage-limit pause names the plan and offers 🔀 Switch to the next
     plan of the session's list after it (going round), beside Resume now and Cancel. The owner's
     press (only the owner's counts) ends the pause, switches the session, and every other session
     of the same runner on that plan that has the new plan in its list; each goes on with the
     usage-limit continue prompt (worded for a switch). A switch asked during a turn that then hits
     the limit goes on on the new plan with no pause.
   - **Persistence:** the chosen plan is kept in the session's runner state (`plan`), used while it
     is still in the list; `custody.yaml` and the runner config are never written.
   - **Budget on a plan:** the bridge's `/usage` poll is skipped for a session with
     `TELECLAUDE_PLAN` or `CLAUDE_CODE_OAUTH_TOKEN` (its reading, cached per config folder, was the
     account-wide login's), and a plan's pause never ends early on it; the session's own
     `rate_limit_event` readings still go to the switchboard and can end the pause.
4. **Plan facts** in the switchboard, from the sessions' readings; sessions report their plan.
   Built so far, in the custodian: each turn's reading of its plan's limits goes there (the
   `reading` request), the newest per plan is kept in memory and listed with the plans, and the
   runners use them: a used-up plan isn't offered or switched to until its reset, and the runner
   config's `custody.on-limit: switch` switches a session off a plan that runs out by itself
   (`offer`, the default, is the owner's press), and before a turn on a plan known to be used
   up. Left: the facts in the switchboard, and the polls.
5. **Adding Claude plans** through Telegram.
6. **Codex proxies per plan** under the custodian, their settings in `custody.yaml` (today's
   `proxy.json` goes), the conversion of an existing sign-in, the device login.
7. Then the [follow-ups](#follow-ups).

## Decided

The brief: a private per-user configuration of plans, mode 600, maintained automatically; a plan
is stored credentials for an account; runner sessions get a list of plans they can use and switch
among; a custodian per user (`user@host`), outside the runners, reporting usage and limits to the
switchboard, the rendezvous; the runner gets credentials from it to start or restart harnesses;
running the proxy for each proxied plan is the custodian's job; login through Telegram; adding a
plan chooses the custodian, the provider and the confirmation method.

The owner's answers:

1. **Custody of the credentials runner sessions use**; complying with a subscription's terms is
   the user's responsibility.
2. **Claude plans for runner sessions are `setup-token`s**, stored by the custodian and given at
   session start: cleaner than taking `/login` from under interactive sessions.
3. **Switching** among the user's own subscriptions, confirmed in Telegram: an exhausted plan
   switches all its sessions; any session can switch at any time, on a turn boundary.
4. **One custodian process per OS user**, outside the switchboard, shared by the bots' switchboards and the
   user's runner sessions; each OS user has its own plans; not reachable by other accounts.
5. **The runner owns the harness's launch** and gets the credentials from the custodian; no
   environment variables pass between unrelated processes.
6. **The user-wide login stays independent** of runner sessions.
7. **Plans in the runner's config**, for all its sessions, with per-session overrides; spawned
   sessions inherit from the session they were spawned from, or from the runner.
8. **Codex:** proxy and custodian, one proxy per plan.
9. **Other OS users** are the owner's service accounts with his subscriptions: he can add plans to
   their custodians; managing plans outside Telegram, in an editable config, is welcome.
10. **Opt-in:** without custody, sessions start on the existing auth, as now.
11. **Plan facts:** the switchboard knows plans exist and their usage and limits; a session reports its
    plan, and its usage and limits derive from it.
12. **YAML** for teleclaude's own files; JSON only where outside software requires it.
13. **The custodian polls every plan's usage periodically**, used here or not: the account may be
    used elsewhere. For Claude, `CLAUDE_CODE_OAUTH_TOKEN=<token>` with Claude Code's usage read is
    to check first.
14. **Codex usage:** the custodian checks it, the way the budget poll does (`codex app-server`,
    `account/rateLimits/read`).
15. **An existing Codex sign-in:** converted into the proxy's format where possible; otherwise the
    device login.
16. **claude.ai connectors:** runner sessions on a plan go without them; a session that needs them
    runs without custody, on the account-wide login, as now. No `/login` plan kind.
17. **Usage readings:** usage and limits a turn brings (`rate_limit_event`) are recorded as the
    plan's facts; plans with no turn reading them are polled, all on one configurable interval.

## Follow-ups

- The switch offer: which plans, when, across providers (after the switch itself).
- Switching the sessions of other runners of the same OS user when a plan runs out (step 3
  switches the sessions of the runner whose notice the owner pressed). A small way: the custodian
  records "plan X ran out, the owner chose Y" with a time, and each runner asks for it at its own
  sessions' next pause on X (or polls while one is paused).
- `/plans` in the chat's command menu: the menu is the switchboard's, one list for every runner
  session, and `/plans` means something only in sessions on plans.
- Logins through the switchboard (callback, paste page).
- Codex sign-in through Telegram.
- API-key plans.
- Logins started by sessions.
- Moving and sharing plans between custodians.
- macOS: a real `setup-token` turn (the environment token wrote nothing to the Keychain with a
  fake token); pinning the proxy's version there.
- Sessions without a runner.
- Model tools on a plan (proposed, [model tools](model-tools.md#the-opt-in-on-the-plan)): a plan
  says which model tools its account may be spent on (`allow: [images.generate]`), and runners
  offer those calls only on plans that allow them.

## Assumptions for review

1. A plan's fields: a name, provider, its `setup-token` (Claude), and when the token was made (for
   the yearly warning).
2. `custody.yaml` and `custody/<plan>/` under `~/.config/teleclaude/` (or
   `$XDG_CONFIG_HOME/teleclaude/`); a Claude plan's token in `custody/<plan>/setup-token`.
3. The custodian rewrites `custody.yaml` keeping comments (as the GitHub extension edits
   `config.yaml`) and reloads it when the owner edits it.
4. It runs as a process of the user, started on demand by the runner like the switchboard (step 2);
   a service unit may come with the polls.
5. The runner talks to it over a socket in the user's runtime folder.
6. The custodian runs `claude setup-token` in a throwaway config folder, so nothing touches
   `~/.claude`.
7. A switch prompt names the plan that ran out; one press switches all its sessions (step 3: those
   of the same runner).
8. The owner sees and picks a session's plan from its topic with `/plans` (built in step 3; not
   `/plan`, which is Claude Code's plan mode and still goes to the session).
9. The custodian's Telegram traffic (commands, prompts, replies) goes through the switchboard like any
   client's; the owner's reply with a code is deleted at once.
10. The runner passes each turn's `rate_limit_event` reading to the custodian; a plan's next poll
    is due an interval after its newest reading, so busy plans aren't polled. The newest reading
    wins. The bridge's budget poll is skipped for sessions on a plan.
11. The custodian warns a few weeks before a `setup-token`'s year ends.
12. Removing a plan deletes its token from custody; revoking it is the owner's, in his claude.ai
    settings (the CLI prints "You can revoke it later at" a claude.ai page).
13. One CLIProxyAPI per Codex plan replaces the user-wide `proxy` service and `teleclaude proxy`.
14. Credentials never cross hosts; one account on several hosts is a token (or proxy sign-in) on
    each.
15. The Codex usage read runs on a throwaway `CODEX_HOME` with the access token and an empty refresh
    token.
16. Converting `~/.codex/auth.json` removes the original (the user's `codex` signed out), so the
    proxy is the only refresher.

## Open questions

None.
