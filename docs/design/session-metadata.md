# Session facts, capabilities and tags: design

Status: steps 1 (facts, with the periodic facts) and 2 (capabilities) built, with roles'
`require:` and `prefer:` as warnings; the rest proposed. Builds on [several sessions on one bot](multi-session.md), [roles](roles.md) and
[fan-out](fan-out.md). The **central config**, **bot config**, **runner config** and **plugin
options** are used as defined in the [glossary](../glossary.md).

Two sessions can hold the same role: `dev` on the maintainer's Linux machine and `dev` on a Mac.
Today the switchboard knows each session's name, project, host and OS user (the identity claim of
[#225](https://github.com/zmij/teleclaude/issues/225)), and nothing about what the session can
do or what it is for. So nobody can send macOS work to the Mac holder, or ask "the session with
Codex" or "the one with the Claude Docs" for something.

This design adds three kinds of metadata, all for **selecting between sessions that hold the same
role**:

- **Facts:** what a running instance reports about itself on attach (OS, arch, harness, model).
- **Capabilities:** what a running instance has at hand, declared in its config (a Codex
  subscription on that machine and user).
- **Tags:** what a session is for, set per session (this one is used to access the Claude Docs).

All three are shown, stored and usable as filters. None changes who holds a role or what a role
dispatches by default.

## Facts: reported on attach

**Built.** The attach request's identity claim has a `facts` object. The plugin's ctl (a Node
process on the session's host, which inherits the harness's environment) fills what it can see;
the runner and `teleclaude service` add what only they know through the environment
(`TELECLAUDE_RUNNER`, `TELECLAUDE_SERVICE`). A session the runner attaches itself (Codex, which
has no plugin) is attached through the same ctl, run by the runner: it marks it as the runner's
(`TELECLAUDE_RUNNER`), names the harness with the version Codex's app-server gave
(`TELECLAUDE_HARNESS`, `codex 0.179.0`), and reports the model the thread runs on. Nobody types
them.

| Fact         | Example                                     | Reported by                                                                                           |
| ------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `os`         | `darwin`, `linux`                           | plugin (ctl: Node's `os.platform()`)                                                                  |
| `arch`       | `arm64`, `x64`                              | plugin                                                                                                |
| `os-version` | `25.6.0`                                    | plugin                                                                                                |
| `harness`    | `claude-code 2.1.347`, `codex 0.179.0`      | plugin (Claude Code's `AI_AGENT`, else `CLAUDE_CODE_EXECPATH`); runner for Codex                      |
| `mode`       | `interactive`, `headless`, `remote-control` | plugin (`CLAUDE_CODE_ENVIRONMENT_KIND=bridge`); `headless` set by the runner                          |
| `service`    | `systemd`, `launchd`, none                  | runner (`teleclaude service` writes it; else systemd's `INVOCATION_ID`, launchd's `XPC_SERVICE_NAME`) |
| `model`      | the session's current model                 | plugin (runner for Codex), on attach and on change (as [attribution](fan-out.md#attribution) needs)   |
| `via`        | `ssh`, `shared-socket`, local               | switchboard (it already knows)                                                                        |

`host` and `user` stay where they are. No probes (is `xcodebuild` on PATH?): what an instance has
is a capability, declared. More facts will come; each is a new key the plugin or runner reports.

- **Stored per identity** in the store, replaced on each attach (the latest report wins), with the
  time of that report. A fact that a newer plugin stops sending disappears with the next attach.
- **Bounded:** known keys only, short strings, as the identity claim's fields are today.
- **Metadata, never authentication.** A session could lie about its OS; that only routes work to
  it that it then can't do, and gives it nothing it couldn't already get.

### Periodic facts

**Built.** Facts that change while a session runs, measured on its host by its bridge (a Node
child of the plugin, so a long count never holds up the session; the runner's sessions have one
too), reported when the bridge registers, when the session attaches and after each measurement:

| Fact      | Example                                                             | Measured                                                                           |
| --------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `load`    | `1.52 over 5 min on 8 CPUs (19%)`                                   | `os.loadavg()[1]` and the CPU count, every `facts.every` (default 5m)              |
| `disk`    | `120.3 GiB free of 500.0 GiB`                                       | `statfs` of the session's folder, with the load                                    |
| `dirSize` | `3.4 GiB`, or `at least 3.4 GiB`                                    | a walk of the session's folder, every `facts.dir-size-every` (default 30m)         |
| `budget`  | `5h 23% · week 41% (resets Mon 06:00) · credits $0/$100 this month` | the session's usage reports, and the CLI, every `facts.budget-every` (default 15m) |

- **The folder's size is the expensive one:** an asynchronous walk counting allocated blocks as
  `du -s` does (hard links once, symbolic links not followed), stopped after
  `facts.dir-size-budget` (default 1m). Out of time, or with entries it couldn't read, the size is a
  lower bound, marked so, and the bridge logs why; nothing is skipped silently.
- **Stored like the other facts:** only the latest of each, with when it was measured, and shown
  with its age. The switchboard takes them only from the connection that registered the session.
- **Settings:** `facts:` in the bot's section of the central config (docs/configuration.md); no
  other limits.

### The budget

**Built.** The subscription usage of the session's account (`src/shared/budget.ts`), one fact
inside the facts JSON (no store step of its own):

- `windows`: only the windows the source reports, each with a kind (`five_hour`, `seven_day`,
  `seven_day:<model>`, `spend_limit`, ...), the percentage used, when it resets and, from Claude's
  `/usage`, a severity (`normal`, `warning`, `critical`);
- `limited` (and when it lifts), the usage credits (Claude's extra usage this month in cents, with
  its cap; Codex's balance), `source` (`claude` or `codex`) and when it was measured (`at`).

Three sources, the newest reading wins:

1. **The usage reports teleclaude already gets:** the plugin's `ctl limits` (`session.measure`'s
   rate limits) and the runner's `rate_limit_event`. The switchboard keeps them in the facts too, not
   only in memory for failover.
2. **`claude -p --safe-mode --no-session-persistence --output-format stream-json --verbose
   "/usage"`,** run by the bridge (execFile, no shell) at attach and every `budget-every`: a local
   command, no model turn and no cost. Its synthetic message carries the `usage_report` (Claude
   Code calls it experimental, so it is read leniently).
3. **`codex app-server`** for a session on Codex models (the runner marks them
   `TELECLAUDE_PROVIDER=codex`) when the `codex` CLI is installed: JSON-RPC on stdio, `initialize`,
   `initialized`, then `account/rateLimits/read` only (never `account/rateLimitResetCredit/consume`,
   which spends a credit). The primary window is the five hours, the secondary the week. Through
   the proxy, this is the **Codex CLI's** account: right only when the CLI is signed in to the
   same ChatGPT account as the proxy.

The poll runs once per account and machine: each bridge of the OS user reads a cache file per
source and account (the CLI's config directory) in the runtime directory, polls only when it is
older than `budget-every`, and holds a lock file while it does, so one session polls and the
others take its reading. A failure is cached for the round too; a CLI that isn't installed is told
once in the bridge's log and not tried again. A session on an API key or another gateway has no
budget and is not polled.

**Alerts** (`/budget_alert on`, off by default or as the config's `budget-alert` says; the owner's
choice is kept in the store's `bot_settings`, schema 54, and wins over the config until `/settings
save` writes it there):
the owner is told when an account's window reaches warning and again at critical: the severity
Claude reports, else 75% and 90% (Claude's own meter). Once per account (the OS user, host and
CLI), window and level, until the window's reset time passes or its level drops below it. What was
told (account, window, level, reset time) is kept in the store's `budget_alerts_sent`, also schema
54, so a switchboard restart (every release) doesn't tell it again; a reset or a drop clears it.

## Capabilities: per running instance

**Built.** Reported inside the identity claim's `facts` (`capabilities: [codex, xcode]`), so they
are stored and replaced with the facts, with no store step of their own. The plugin passes its
option to ctl (`--capabilities`); the runner gives its config's list to its sessions as
`TELECLAUDE_CAPABILITIES`, and ctl reports both together. Names are lower-case letters, digits,
`.`, `_` and `-`, up to 32 of them, each up to 32 characters.

What the running instance (a runner, or the plugin in an interactive Claude Code) has at hand:
`codex`, `xcode`, `docker`, `gpu`. Free-form tags. Never a secret, a token or a path to one: a
capability says that something is available, not how to reach it.

Declared in that instance's own config, and reported with its facts on attach:

- **Interactive sessions:** the plugin options (`pluginConfigs.teleclaude.options.capabilities` in
  Claude Code's settings). User-level settings cover every session of that user on that machine (a
  Codex subscription belongs there); a project's settings can add to them.
- **Runner sessions:** the runner config (`capabilities:`), added to what the hosted Claude
  Code's plugin options say.

The switchboard keeps the last report per identity, like the facts, and doesn't interpret the tags:
routing only compares them. Capabilities are changed where they are declared, so a session or the
owner can't add one from Telegram: they describe the instance, not a wish.

## Tags: per session

What a session is for: `claude-docs`, `site`, `release`, `qa`. Free-form. They name the session's
job, so they can change while it runs.

- **In config:** the runner config's `tags:` for a runner session. An interactive session starts
  with none from config.
- **From Telegram (the owner):** `/teleclaude tag add|remove <tag>` in a session's topic, and from
  the `sessions` list.
- **By the session itself:** a `session_tags` tool (add, remove, list), e.g. when the owner says
  "you're the docs session now".

Kept per session identity in the store, so they outlive restarts and reattaches. Config tags are
the starting set; adds and removes from Telegram and the tool are applied on top and kept, so a
restart doesn't undo them. `status` says where each tag came from.

## Visibility

- **`sessions`** (the tool and the Telegram list) shows each session's OS and arch next to its host,
  its capabilities and its tags:
  `teleclaude@zmij (zmijs-m4-max.local, darwin arm64; codex; #claude-docs)`.
- **`status`** shows this session's facts, capabilities and tags, and where each came from.
- **Sessions read their peers'** through `sessions`, so a session handing work over can pick the
  peer that fits.
- **Pick choosers** get them: a deterministic handler sees each holder's facts, capabilities and
  tags, and a triage pick gets them in its prompt.

## Selecting between holders

Facts, capabilities and tags become a **filter**: a small expression over them, `os=darwin`,
`capability=codex`, `tag=claude-docs`, `os=darwin,capability=xcode` (all must match).

A filter narrows the holders of a role, or the sessions a message goes to:

- **In `session_send`,** as a target: `role: dev, where: os=darwin`, or `where: tag=claude-docs`
  across all sessions.
- **In fan-out:** `@all:os=darwin` or `@all:dev,os=darwin` in the owner's chat (with fan-out's
  [multicast](fan-out.md) step).
- **In a pick chooser,** which can read the work ("this is a launchd bug") and choose the macOS
  holder: the model decides per message, within the holders the role has.
- **By the front desk,** handing work to the holder that fits.

**Who routes:** sessions and the front desk may route by facts, capabilities and tags on their
own. The owner's explicit routes (a topic, a tag watch, a `/role lead`) still win. A message sent
without a filter goes as the role's dispatch says: with the two `dev` holders, `dev` work keeps
going to its lead (the Linux session) unless a sender or a pick names `os=darwin`.

## Steps

1. **Facts on attach (built):** the identity claim's `facts`, stored per identity (a store step),
   shown in `sessions`, `status` and `info` (`/info` in a session's topic, `/teleclaude info` in a
   session). The runner adds `mode` and `service`. With them, the periodic facts (load, free
   disk, the folder's size), measured by the bridge.
2. **Capabilities:** the plugin option and the runner config key, reported with the facts; shown
   the same way.
3. **Tags:** the runner config key, the store, `/teleclaude tag`, the `session_tags` tool; shown the
   same way.
4. **Filters in sending:** `where:` on `session_send`, and facts, capabilities and tags in pick
   choosers' input.
5. **Fan-out by filter:** `@all:<filter>`, with fan-out's multicast step.

## Decided

- Capabilities belong to a running instance (runner or plugin), declared in its config; tags
  belong to a session.
- Tags are set in config and also added or removed from Telegram (the owner) and by the session.
- Both are free-form.
- They select between sessions holding the same role.
- Sessions and the front desk may route by them on their own.
- Facts are the automatic set above; probes are out of scope for now, and more facts will come.

## Roles' require: and prefer:

**Built, as warnings.** A role's `require:` and `prefer:` are filters (the syntax above, with `|`
for alternatives) on its holders. They don't route: the switchboard checks each holder,
deterministically, when it attaches, when its roles change and when its model changes. An unmet
`require:` is told to the owner in Telegram once per session identity, role and condition, and
what was told is kept in the bot's store (`role_warnings`, schema 53), so a switchboard restart
doesn't tell it again: only a change does (the condition met in between and unmet again, a
changed `require:`, or other facts leaving a different condition unmet). A condition met again,
or no longer asked for, is dropped; forgetting the identity drops them all. An unmet `prefer:` is
never told: `sessions` and `status` show it, with the unmet `require:`, under the session. Who holds the role and who gets its work stay the owner's and the
role's dispatch's: the owner, told, gives the role elsewhere or changes the conditions.

## Open questions

None at the moment.
