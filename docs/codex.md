# Codex models in a runner session

A session under the runner (`teleclaude run`) can use OpenAI's Codex models instead of
Anthropic's, through your ChatGPT account. It is still Claude Code: its tools, hooks, plugins,
skills, subagents, permission modes and teleclaude all work as usual. Only the model answering it
changes.

Claude Code speaks Anthropic's API. A small local proxy,
[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI), takes those requests on
`127.0.0.1`, answers them with Codex models, and holds your ChatGPT sign-in, so claude never sees
it. One proxy serves every session of your OS user that uses Codex; it runs as a service.

CLIProxyAPI is third-party software that sees the sessions' traffic and holds your ChatGPT
sign-in. Whether OpenAI allows a ChatGPT subscription to be used this way is for you to check;
teleclaude doesn't decide it. Personal use on your own machine is the case it is built for.

## The short way

When you install a session as a service, say yes to Codex:

```sh
teleclaude service install --config ~/src/myproject/.teleclaude.yaml
# Use Codex (OpenAI) models for this session, ...? [y/N] y
```

Or decide on the command line, without the question: `--codex`, or `--no-codex`. It asks only on
a terminal, and not when the config already says `model.provider: codex`.

With yes it does everything at once:

1. installs CLIProxyAPI if it isn't there: with Homebrew on macOS; on Linux, a release that
   teleclaude pins by version and checksum, into `~/.local/share/teleclaude/proxy/` (no root);
2. writes its config to `~/.config/teleclaude/proxy/`, readable by you only: loopback only, a
   random key for the sessions, no management panel, no request logs, and no cooling (the proxy
   doesn't remember a refused quota: each request asks OpenAI, so a plan upgraded meanwhile works
   at once; run `teleclaude proxy install` again to give an older install this). CLIProxyAPI
   also logs every failed request in full, the whole conversation included, whatever the config
   says, and no setting stops it: teleclaude removes those logs (`proxy/auth/logs/error-*.log`)
   and leaves their folder read-only so no more are written, on install and whenever a session on
   Codex models starts;
3. installs and starts it as the service `proxy` (`teleclaude-proxy.service`,
   `com.teleclaude.proxy`), the same way as the sessions' services;
4. signs it in to ChatGPT: it prints a URL and a code to enter there;
5. installs the session to run with `teleclaude run --codex`.

A proxy that can't be installed stops the install: the session isn't installed, so it never
answers with Anthropic's models when you asked for Codex. A sign-in that doesn't complete is only
a warning: the session asks you to sign in through Telegram (below).

## Usage budget

A session on Codex models reports its account's usage windows (the five hours and the week) and
credits as its `budget` fact ([routing](routing.md#session-facts)), read by its bridge from the
**Codex CLI** (`codex app-server`) when `codex` is installed. That is the CLI's own sign-in, not
the proxy's: the reading is right only when the Codex CLI is signed in to the same ChatGPT account
as the proxy (`codex login`). Without the CLI, the session has no budget fact.

When OpenAI refuses for the plan's usage limit, a [runner](running-as-a-service.md) session
doesn't take the refusal on its word: a refusal can be stale (CLIProxyAPI used to repeat a
remembered one for hours after the account had usage again). It first reads the account's limits
fresh (the Codex CLI's reading, at most 2 minutes old, polled then if the cache has none):

- **The reading agrees** (the account limited, or a window at 100%): the session pauses until the
  reset ("⏸ Paused until 19:31 (in 2 h 22 m): the plan's usage limit on OpenAI's API (Codex) is
  reached"), the reading's reset when the error gives none or another one (the notice says
  which). The same reading ends the pause sooner once it shows room (you upgraded the plan, say),
  and a message of yours tries again at once.
- **The reading disagrees** (every window short of full): the refusal is taken as stale. The
  runner restarts the proxy's service, which drops whatever it remembered, and tries again in
  30 s: "⚠️ The plan's usage limit on OpenAI's API (Codex) is reached, retry after 2 h 22 m. But
  the account's limits show the 5-hour window at 27% used, the weekly window at 41% (the Codex
  CLI's sign-in, which can be another account than the proxy's). Treating it as a stale refusal:
  restarted the proxy, trying again in 30 s (1 of 2). /stop to leave it." After 2 such tries in a
  row, the third refusal is believed, and the pause notice names the mismatch: check the proxy's
  sign-in (`teleclaude proxy status`) and the account.
- **No reading** (no Codex CLI, a failed poll): the refusal is believed, and the session pauses as
  the error says.

The runner's log has both sides of each check. CLIProxyAPI offers no reading of its own account's
limits, so a reading of another account can mislead the check: a wrong "disagrees" costs the two
tries, a wrong end of a pause one refusal. With cooling off (above), the proxy asks OpenAI again
after a pause rather than answering from a remembered refusal; the restart is the belt to that.

## Signing in

The sign-in is a device code: open the URL shown and enter the code.

**Turn on device code sign-in first.** ChatGPT accounts refuse device codes for Codex until it is
turned on in your ChatGPT account's security settings: it is off by default.

You can sign in three ways:

- **During install:** `teleclaude service install` and `teleclaude proxy install` sign in on the
  terminal, when there is one.
- **In Telegram:** a session using Codex checks the proxy when it starts. When it isn't signed in,
  the runner starts the sign-in itself and sends the URL and the code to your private chat (the
  session's topic). It tells you when it worked. When it didn't (a code expires after 15 minutes),
  or the proxy is missing or doesn't answer, you get a warning with a **Try again** button.
- **By hand:** `teleclaude proxy login`, also to sign in again or with another account.

Until the proxy is signed in, the session's turns fail; nothing falls back to Anthropic.

## The proxy

```sh
teleclaude proxy install [--dry-run]    # install or update: binary, config, service, sign-in
teleclaude proxy login                  # sign in to ChatGPT (again)
teleclaude proxy status                 # where it is, whether it answers and is signed in, logs
teleclaude proxy uninstall [--dry-run]  # stop and remove its service
```

Installing again keeps the key, so running sessions go on working. `uninstall` removes only the
service; the config and the sign-in stay in `~/.config/teleclaude/proxy/` until you delete that
folder. `teleclaude service status proxy` and `teleclaude service list` show it too; no session's
service may be named `proxy`.

## The session

`teleclaude run --codex`, or in the [runner config](running-as-a-service.md#the-runner-config):

```yaml
model:
  provider: codex # anthropic (the default) or codex
  name: gpt-6.3-astra # the conversation's model; default gpt-6.3-astra
  tiers: # optional: the models claude's opus, sonnet and haiku stand for
    opus: gpt-6.3-astra
    sonnet: gpt-6.2-sol # subagents and auto mode's classifier
    haiku: gpt-6-luna # background calls
```

The models are Codex's own names, not aliases: claude's opus, sonnet and haiku are mapped to
them, so subagents, auto mode's permission classifier and claude's background calls use Codex
too. The runner gives claude the proxy's address and key in its environment and takes away an
`ANTHROPIC_API_KEY` it may have inherited, so that key never reaches the proxy. `--codex` wins
over the config.

## Spawned sessions

A runner offers spawned sessions the proxy's models (its `/v1/models`, asked at start and about
once a day) while the proxy is installed, answering and signed in, filtered by `spawn.models.codex`
([running as a service](running-as-a-service.md#models-for-spawned-sessions)). A spawn that names
one of them runs on Codex through the proxy even when its runner runs on Anthropic, without
custody plans.

## Images

A bot with the [images extension](images.md) on its Codex provider makes pictures at Codex's own
image endpoints with the **Codex CLI**'s sign-in (`codex login`), where Codex's own image tool
works; it doesn't use the proxy. No session on Codex models is needed. The sign-in it uses is a
custody plan of kind `codex-home`
([model tools on a plan](configuration.md#model-tools-on-a-plan)): a full Codex CLI sign-in,
which sessions in Codex's own harness (`harness.name: codex`, not claude through this proxy) run on
too ([Codex plans](configuration.md#codex-plans)).

## Switching models

`/model` in a runner session's topic lists the runner's models by provider, Codex's among them
while the proxy is available, and `/model <name>` switches at the end of the turn
([command reference](command-reference.md#in-telegram-the-bots-own-commands)). Another Codex model, from a session
on Codex, is switched in place; the proxy isn't restarted, since the model travels in each
request. A switch between Anthropic and Codex starts the session's claude again, `--resume`d, with
the proxy's environment or without it: the conversation goes on with the other provider. The
runner's own session keeps the choice in the runner config (`model.name`, `model.provider`); a
session on custody plans there stays on Anthropic's models, and a `model.tiers` left for Codex
stops a switch back to Anthropic from being written (the runner says so).

## What to expect

- claude prints `[claude-code:unrecognized_model]` for each Codex model name: it doesn't know
  them, which is harmless.
- claude doesn't know the Codex models' context windows either, so it may compact a long
  conversation earlier or later than it would with a Claude model.
- With the proxy's key set, claude.ai connectors are off in that session (claude says so at
  start): that key replaces your claude.ai login there.
- Your ChatGPT plan's limits apply; check Codex usage in your ChatGPT account.
