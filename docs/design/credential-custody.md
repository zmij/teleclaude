# LLM provider credential custody: design

Status: steps 2 and 3 built (the custodian, `custody.yaml`, the runner's launch on a plan,
switching; see [Steps](#steps)), step 4 begun with [the `/plans` dialogue](#the-plans-dialogue)
(the bot's plan list, plan facts, detach, delete, a plan's model tools), step 5 built (logins to
new Claude and Codex plans from the dialogue); the rest is a sketch;
sixth pass. The owner's brief and answers are under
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

| Harness     | Plans                 | The token's file              | Given as                                 | Taken over it                               |
| ----------- | --------------------- | ----------------------------- | ---------------------------------------- | ------------------------------------------- |
| Claude Code | claude, `setup-token` | `custody/<plan>/setup-token`  | `CLAUDE_CODE_OAUTH_TOKEN`                | `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` |
| Codex       | codex, `access-token` | `custody/<plan>/access-token` | `CODEX_ACCESS_TOKEN`                     | not known yet                               |
| Codex       | codex, `codex-home`   | `custody/<plan>/auth.json`    | the session's `CODEX_HOME`, linked to it | not known yet                               |

A **Codex access token** follows the Claude pattern: a long-lived token made by the owner (in the
ChatGPT workspace's settings, for Business and Enterprise workspaces), held by the custodian, given
to the harness at each launch in its environment, with no refresh and the user's own `~/.codex`
sign-in untouched. A ChatGPT sign-in (Plus, Pro) needs a refresher; for claude on Codex models it is
the plan's proxy (step 6). A `codex-home` plan (a Codex CLI sign-in the CLI refreshes itself) is
served as its folder, for model calls ([model tools](model-tools.md)) and for Codex's own sessions.
Not checked yet: a real access token through `codex app-server`, and which variables Codex takes
over it.

A **Codex session on a `codex-home` plan** can't take the plan's folder as its `CODEX_HOME`: Codex
keeps the session's threads, history, caches and settings there too, which don't belong in
custody. Nor can it take a copy of the sign-in: the CLI rotates the refresh token at each refresh,
so one copy's refresh signs the others out. So the custody adapter names the kinds it runs on as a
sign-in (`signInKinds`), and for such a plan the runner gives the session a Codex home of its own
(`~/.local/state/teleclaude/codex-home-<session>/`, beside its state file, made on its first start
on such a plan) with `auth.json` and `auth.lock` as symbolic links to the plan's (and
`config.toml`, `AGENTS.md` linked from the user's usual Codex home, when there). The Codex CLI
(measured with 0.179) follows them: it reads the link, takes its lock (`flock`) on
`auth.json.lock` beside the plan's file, writes the new sign-in to a temporary file in the plan's
folder and renames it over the plan's `auth.json`, leaving the link in place; `auth.lock`, its
other lock, is opened through its link, so it is the plan's too. Every session on the plan, and
every model call (whose `CODEX_HOME` is the plan's folder), so reads and refreshes one file under
the same two locks. The custodian's checks still see a plain file in the plan's folder. A switch
of plans relinks the same home at the next launch, so the session goes on with its thread; a
spawn's home goes with its state. Codex has no setting that names the sign-in's file apart from
`CODEX_HOME` (`cli_auth_credentials_store` chooses a file or the keyring, not where the file is).

### Reading a plan's limits

A custody adapter may also **read a plan's limits** (`readLimits`): from the provider's own source,
with no model request, on the plan's sign-in in its folder. The custodian does the reading, as it
holds the plan: a runner asks it with `read-limits` (after a model call on the plan,
[model tools](model-tools.md#plans-limits)), and the custodian reads by the adapter of the plan's
provider, keeps the result as the plan's newest reading (as a turn's `reading`) and answers with
it: the windows, limited or not, the reset, and when it was read. Codex's adapter reads a
`codex-home` plan's: a `codex app-server` with the plan's folder as `CODEX_HOME`, asked
`account/rateLimits/read`. Any other plan (a Claude plan, an `access-token` one, whose sessions
report their own, a kind not served, one with a problem) is answered with no reading, as is a read
that fails (logged in the custodian's log); a plan it doesn't have is an error.

Reads are **debounced per plan**: a request while none of the plan's reads runs starts one; the
requests that come while it runs share one more read after it, whose result answers them all (a
read that began before a request can't answer it: the call behind the request may have spent the
plan after the read began). So a burst of calls on a plan makes at most two reads at a time, and no
clock is involved. A read takes as long as the provider's answer (`codex app-server` has its own
deadline): it holds neither a `stop` nor the connection's next request, and the runner asks without
the client's deadline, outside its one-at-a-time queue.

While traces are on, the runner's `read-limits` carries its span's W3C trace context
(`traceparent`, `tracestate`), and the custodian writes a server span of the read, that span's
child, to `custodian.traces.jsonl` ([Observability](../observability.md#traces)); a request
without one starts a trace of its own, and an older custodian ignores it.

A custodian from before `read-limits` doesn't know the request: it closes the connection (and
since then, a custodian answers a request of a type it doesn't know with an error). The runner
takes either as no reading, logged once until a read works again; the runner's version check
restarts a custodian of another version anyway.

## Usage and limits

- The switchboard knows each plan exists and its usage and limits: **plan facts**, reported by the
  custodian. A session reports the plan it uses; its budget comes from that plan's facts.
- **Turns first:** usage and limits a turn brings (`rate_limit_event`) are recorded as the plan's
  facts; the runner passes them to the custodian, and the newest reading wins.
- **Model calls too:** a model call on a plan (an image, [model tools](model-tools.md#plans-limits))
  brings no reading, so after it the runner asks the custodian to read the plan's limits
  ([above](#reading-a-plans-limits); Codex: `account/rateLimits/read`, no model request); the
  custodian keeps the reading, and the runner sends it with the call's result to the switchboard
  as the plan's fact, as a turn's. A plan used only for model tools has readings this way.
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
   Begun: every meter names the plan its session's harness was started on (`TELECLAUDE_PLAN`), so
   the token roll-up keeps it ([Metering](../metering.md#the-runner-and-the-plan)). Built from the
   readings: a runner's usage report (`limits`) names the plan the session's `claude` was started
   on, and the switchboard keeps the newest reading per custodian and plan in its store
   (`plan_facts`), for [the `/plans` dialogue](#the-plans-dialogue). A model call's reading of
   its plan, taken after the call ([model tools](model-tools.md#plans-limits)), comes with its
   `model-call-result` and is kept the same way, for the plan the switchboard gave the call on.
   The polls for plans no turn reads are not built.
   Also built, in the custodian: each turn's reading of its plan's limits goes there (the
   `reading` request), each model call's is read there (`read-limits`, debounced per plan), the
   newest per plan is kept in memory and listed with the plans, and the
   runners use them: a used-up plan isn't offered or switched to until its reset, and the runner
   config's `custody.on-limit: switch` switches a session off a plan that runs out by itself
   (`offer`, the default, is the owner's press), and before a turn on a plan known to be used
   up. Left: the polls.
5. **Adding Claude plans** through Telegram. Built in [the `/plans` dialogue](#the-plans-dialogue)
   (spawn protocol 8, `custody-login-*` queries; the custodian's `login-start`, `login-code`,
   `login-wait`, `login-cancel`): `claude setup-token` under `script` in a throwaway
   `CLAUDE_CONFIG_DIR` (in a 4000-column terminal, so the address and the token aren't wrapped),
   the owner's code as a secret form answer (deleted at once, never stored), the code typed, then
   Enter once the prompt shows the code back as it draws it (a `*` per character before `#`, the
   rest plain; no timed pause). A code Claude refuses ("OAuth error", "Press Enter to retry") ends
   the login as failed, without a retry: the owner starts a new one. Also the Codex device login (`codex login --device-auth`, `CODEX_HOME` the
   plan's folder), which makes a `codex-home` plan. A login has no deadline; it ends with the plan,
   the process's failure, ✖ Cancel, a new `/plans`, the custodian stopping, or the connection
   waiting for it closing (its runner gone).
6. **Codex proxies per plan** under the custodian, their settings in `custody.yaml` (today's
   `proxy.json` goes), the conversion of an existing sign-in, the device login.
7. Then the [follow-ups](#follow-ups).

## The `/plans` dialogue

The owner's brief: plan management as a dialogue, not typed commands. `/plans` (the owner, in the
private chat, outside a session's topic) opens a form with a brief table of the bot's plans: name,
provider, kind, the model tools allowed, and for Claude plans the usage of the 5-hour and weekly
windows with their resets, from the plan's facts; a plan with no reading says so, never a guess.
Tapping a plan opens its details: every window, its model tools as on/off toggles (written into
the plan's `allow:` through the custodian), 🔌 Detach and 🗑 Delete. ➕ Log in makes a new plan,
🔗 Attach puts one a custodian has already on the bot's list.

- **The bot's plan list** (`custody: { plans: [...] }` in the bot's config, its settings file where
  it has one) is the list a runner's sessions on that bot may use; it replaces the runner config's
  `custody.plans` for that bot, and `custody.sessions` choose among it. A runner asks its
  switchboard for the list (`bot-plans`) when it starts and at each spawn; a bot without a list
  leaves the runner's `custody.plans` as it was, so existing setups keep working. **This is the
  coordinator's decision in building the dialogue, not the owner's yet**, and may change: the
  alternatives were per-runner lists edited remotely, or both lists intersected.
- **Reaching custodians:** the design has each custodian connect to the switchboards as a client;
  that connection isn't built. The dialogue reaches custodians through the runners linked to the
  bot instead (spawn protocol 7, `custody-*` queries over the existing spawn-query exchange): one
  runner per `user@host`, the owner's own or a trusted user's. A runner is linked through
  [its own link](headless-runner.md#the-runners-own-link) whether or not a session of it runs, so
  a runner with no session (`session: false`) reaches its user's custodian: the owner starts the
  bot with such a runner, adds plans in `/plans`, and spawns sessions on them later. A user whose
  runner isn't linked is not reached ("No runner is attached" when the bot has none); a custodian
  is started on demand by the runner, as for a launch.
- **Detach** takes the plan off this bot's list. **Delete** lists the bots whose configs name the
  plan, then the custodian removes the entry from `custody.yaml` (keeping comments) and the plan's
  folder, and the plan is taken off those bots' lists (unless another reached custodian still has
  a plan of that name: lists name plans, not custodians).
- **Attach** (🔗 Attach a plan, beside ➕ Log in) puts a plan a reached custodian has already on
  this bot's list, so plans set up once serve several bots. It lists the plans of the reached
  custodians (the same ones the dialogue reaches: the owner's runners and trusted users') that the
  list doesn't name, with their kind and problem, and attaches the one picked after a
  confirmation. A name two custodians have shows once for each and is attached once (lists name
  plans). A plan with a problem may be attached: the problem is shown. Codex plans too: the list
  also serves model tools, and sessions skip plans their harness can't run on.
- **A plan's model tools:** a toggle writes `allow:` through the custodian; the runner that carried
  it re-checks its model tools at once, the others at their next start or spawn.

## Model tools on a plan

The owner's decision ([model tools](model-tools.md#the-opt-in-on-the-plan)): a plan says which
model tools its account may be spent on, `allow: [images.generate]` in `custody.yaml`, and runners
make those calls only on plans that allow them; a runner whose config has no `custody:` makes
none (as built, unless its bot has a plan list: the list turns custody on, when the runner starts
or, for a runner that started without one, once the bot gets one in `/plans`). A runner checks its user's plans (all of them, not only its sessions' lists) when it starts
and when it spawns a session, and reports what its harnesses can serve on them.

Codex plans weren't served, and their proxies (step 6) aren't built, so a Codex plan serves model
calls as a kind of its own, `codex-home`: a Codex CLI sign-in in the plan's folder
(`custody/<plan>/auth.json`, made with `CODEX_HOME=<folder> codex login`). The custodian checks it
as it checks a token (the folder mode 700, the file 600, both the user's, no link) and answers a
`credentials` request for it with the folder's path (`codexHome`), never the sign-in. The runner
starts `codex app-server` with that folder as `CODEX_HOME` for the check and each call; the CLI
reads and refreshes the sign-in there, and the user's own `~/.codex` is untouched. Sessions in
Codex's harness run on such a plan too, with a Codex home of their own whose sign-in is a link to
the plan's ([custody adapters](#custody-adapters)), so the calls and the sessions refresh the one
file under the CLI's locks.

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
- **Usage details** in the `/plans` dialogue (TBD; probably an app showing the metrics).
- Plan lists naming custodians, for plans of the same name on several custodians.
- Telling every linked runner at once when a plan's `allow:` changes (today the one that carried
  it re-checks; the others at their next start or spawn).
- `/plans` in the chat's command menu: the menu is the switchboard's, one list for every runner
  session, and `/plans` means something only in sessions on plans.
- Logins through the switchboard (callback, paste page).
- Codex sign-in through Telegram for a proxy plan (step 6); the `codex-home` device login is built.
- API-key plans.
- Logins started by sessions.
- Moving and sharing plans between custodians.
- macOS: a real `setup-token` turn (the environment token wrote nothing to the Keychain with a
  fake token); pinning the proxy's version there.
- Sessions without a runner.
- Model tools on a plan's proxy: once a Codex plan has its proxy (step 6), its model calls can go
  through it, as the `codex-home` plans' go through their own sign-in now
  ([below](#model-tools-on-a-plan)).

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
