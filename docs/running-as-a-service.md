# Running Claude Code as a service with teleclaude

This guide sets up a computer so that a Claude Code session for a project is always available and
able to talk to you through your Telegram bot. It covers Linux (systemd user services) and macOS
(launchd agents), in two variants that share everything but the command the service starts:

- **Remote Control:** `claude remote-control` runs in the project directory as a long-lived
  server. You open its sessions from claude.ai/code or the Claude mobile app, and attach one to
  the bot.
- **Headless:** an interactive `claude` runs in a terminal nobody looks at (a detached `screen` or
  `tmux`), attached to the bot from its first prompt. Telegram is the only way in.

The plugin's runner, [`teleclaude run`](#the-teleclaude-runner), replaces the
`screen` for the headless variant, and [`teleclaude service`](#the-short-way-teleclaude-service)
writes and starts the service for either variant. [`teleclaude setup`](#the-guided-way-teleclaude-setup)
does all of it for the runner, asking as it goes ([its design](design/service-setup.md)).

In both, the teleclaude plugin is loaded into the session and starts the bot's switchboard on demand,
and each service sets which bot its sessions use, so two projects can use two different bots on the
same machine.

## The guided way: `teleclaude setup`

If you'd rather not write configs and units yourself, install Claude Code, run `claude` once to log
in, make a bot with [@BotFather](https://t.me/BotFather), and run:

```sh
claude plugin marketplace add zmij/teleclaude
claude plugin install teleclaude@teleclaude
"$(claude plugin list --json | node -p 'JSON.parse(require("fs").readFileSync(0)).find((p) => p.id === "teleclaude@teleclaude").installPath')/bin/teleclaude" setup
```

(The last line finds the installed plugin and runs its `teleclaude` once; setup puts the command in
`~/.local/bin`, so later it is just `teleclaude`. In a Claude Code session, `teleclaude` is on
`PATH` already.) Setup asks its questions in the terminal and walks through:

1. **Checks:** Node.js 24 or later, and Claude Code installed.
2. **The bot:** its token from BotFather, read without showing it, checked with Telegram and written
   to `~/.config/teleclaude/config.yaml` (created readable by you only; an existing file is edited in
   place, comments kept, with a backup next to it). A bot already there can be picked instead.
3. **You, the owner:** it asks you to send `/start` to the bot, shows who wrote, and asks
   "Is this you?". It waits for that until it comes, or until you press Ctrl-C. No ids to look up.
4. **The plugin:** installed if it isn't, and the `teleclaude` command in `~/.local/bin`
   (what `/teleclaude install-cli` writes), which the service runs.
5. **The project:** its folder, and what the session may do without asking you (`acceptEdits` by
   default; it asks you in Telegram for the rest). It writes the session's
   [runner config](#the-runner-config) to `~/.config/teleclaude/services/<name>.yaml`, or uses the
   project's own `.teleclaude.yaml`. If Claude Code doesn't trust the folder yet, it offers to open
   Claude Code there so you can answer its trust question once.
6. **The service:** [`teleclaude service install`](#the-short-way-teleclaude-service), so a systemd
   user unit or a launchd agent named after the folder (`--name` sets another), started at once and
   at each login.

Then write to your bot. Running it again changes nothing that is already right, and asks before
replacing anything (another token for the same bot, a session config or a service it finds). It
never prints the token.

```sh
teleclaude setup status               # the config's bots (never a token), the plugin, the services
teleclaude setup uninstall myproject  # stops and removes the service and its session config
teleclaude setup --dir ~/src/myproject --name myproject  # the folder and the name, unasked
```

`uninstall` asks first, and leaves `config.yaml`, the plugin and the conversation alone.

## The short way: `teleclaude service`

Once the plugin is installed ([1](#1-prerequisites) and [2](#2-install-the-plugin) below) and
`/teleclaude install-cli` has been run once in a session, one command makes the service: a systemd
user unit on Linux, a launchd agent on macOS. It starts at once and at each login.

```sh
# The runner, with its config (see "The runner config" below):
teleclaude service install --config ~/src/myproject/.teleclaude.yaml
# Or Remote Control in a folder, for the Claude app:
teleclaude service install --remote-control --dir ~/src/myproject --bot my_bot \
  -- --spawn worktree --permission-mode acceptEdits
```

- **What it writes:** `~/.config/systemd/user/teleclaude-<name>.service` or
  `~/Library/LaunchAgents/com.teleclaude.<name>.plist`, nothing else, and it lists the file. The
  name is the config's folder (or `--dir`'s) unless `--name` gives one; a `--name` names the
  session too (`teleclaude run --name`), else the session takes the config's `name:` or its
  folder's. It runs the
  `~/.local/bin/teleclaude` launcher, which follows plugin updates, never the plugin's versioned
  folder.
- **The service's `PATH`** is made small on purpose, not copied from your shell (whose `PATH`
  holds project tools and per-shell or per-boot folders that are gone by the service's next
  start): node's folder and claude's, then `~/.local/bin`, `/opt/homebrew/bin` (macOS) and
  `/usr/local/bin` when they exist, then the system folders. Node's folder is one that follows
  upgrades: the `node` on your `PATH` (fnm's default alias, Homebrew's `/opt/homebrew/bin`), never
  the versioned folder it resolves to, nor fnm's per-shell `fnm_multishells`. Install prints the
  `PATH` it wrote; `--path <PATH>` sets your own instead.
- **Its folder** is the config's `dir:`, else the config's folder (`--dir` wins). `--bot` goes to
  `teleclaude run --bot` (or `TELECLAUDE_BOT` for Remote Control); arguments after `--` go to
  claude.
- **`--dry-run`** prints the file and the commands and changes nothing. Running `install` again
  rewrites the file and restarts the service. `teleclaude service --help` lists the options.
- **Stopping lets the turn finish.** The runner lets the current turn finish for its stop timeout
  (60 s, or `--stop-timeout <seconds>` given to `install`, which passes it on to `teleclaude run`);
  the file tells the service manager to wait that long, plus claude's 10 s grace and a 10 s margin,
  before it kills the runner (`TimeoutStopSec=` in the unit, `ExitTimeOut` in the plist, whose
  default of 20 s would cut the turn).
- **Installing from inside the service.** A session may run `teleclaude service install` for its
  own runner. On macOS the reinstall waits until the old agent has really gone (its turn
  finished) before it loads the new one; run from inside that agent, it hands the reload to a
  detached process, which outlives the agent, and says so; that process's output goes to the
  agent's `.err.log`. On Linux `systemctl --user restart` finishes in systemd whatever happens
  to the process that asked for it, so the service comes back even though the install itself
  is stopped with it.
- **No sudo.** On Linux it tells you when your user services stop at logout and prints the
  `sudo loginctl enable-linger` to run once yourself.

Then:

```sh
teleclaude service list                # the services it installed, and their state
teleclaude service status myproject    # state, the file, the logs and their last lines
teleclaude service restart myproject   # graceful: the current turn finishes first
teleclaude service uninstall myproject # stops it and deletes its unit or plist
```

- **Only its own files.** It touches only files it wrote: they carry a `written by teleclaude
  service install` comment, and a marker that survives editing: a `TeleclaudeService` key in a
  plist (PlistBuddy, `plutil` and Xcode drop comments, not keys; launchd ignores the key), an
  `X-Teleclaude-Service=` line in a unit. You may edit the file by hand and still `install`,
  `restart` and `uninstall` it. A file without either is left alone, and the error names the way
  out by hand (`launchctl bootout gui/$(id -u)/<label>` and delete the plist; on Linux
  `systemctl --user disable --now <unit>`, delete it, `systemctl --user daemon-reload`).
- **Logs:** on Linux the journal (`journalctl --user -u teleclaude-<name>.service`); on macOS
  `~/Library/Logs/teleclaude-<name>.err.log`, where the runner writes (the `.out.log` stays
  empty). The journal stamps each line with its time; anywhere else that isn't a terminal (the
  macOS log file, a redirect to a file) the runner puts an ISO-8601 UTC time with milliseconds
  in front of each line itself, claude's relayed lines included. `uninstall` keeps them and says
  where they are.
- **A switchboard restart doesn't restart claude:** the runner links to the new switchboard again and the
  session reattaches within seconds (tested on macOS).

### A bot without sessions

A bot that answers without any session, a public bot whose commands, inline answers and Mini
Apps are [answered without AI](commands.md#a-public-bot) say, or one with [scheduled
jobs](jobs.md), needs only its switchboard. Once started, a switchboard stays up whether or not a
session is attached; what it lacks is something that starts it after a reboot. Run it as a
service:

```sh
teleclaude service install --switchboard --bot my_bot
teleclaude service status --switchboard --bot my_bot   # or: teleclaude service status switchboard-my_bot
teleclaude service uninstall --switchboard --bot my_bot
```

- **What it writes:** `teleclaude-switchboard-<bot>.service` or
  `com.teleclaude.switchboard-<bot>.plist` (the service is named `switchboard-<bot>`; a bot on
  Telegram's test server is `switchboard-test.<bot>`), which runs `teleclaude switchboard --bot
  <bot>` through the `~/.local/bin/teleclaude` launcher in your home folder, with the small `PATH`
  above (`--path` sets your own). It starts at login, on Linux also at boot with lingering on.
- **Its build:** like a session's service, it takes the plugin version installed when it starts,
  never a versioned folder.
- **Restarts:** systemd's `Restart=always` (5 seconds after it exits) or launchd's `KeepAlive`, so
  a switchboard that is asked to restart (`/teleclaude restart`, `/restart_switchboard`, a reload
  that needs one) comes back on its own, with no session to start it. `systemctl --user stop`
  (or `uninstall`) stops it for good. `KillMode=mixed`: the stop signal goes to
  `teleclaude switchboard`, which passes it on, so the switchboard stops gracefully.
- **Sessions start it through the service.** With the unit or plist there, a session that finds
  no switchboard runs `systemctl --user start` (or `launchctl kickstart`) instead of starting one
  of its own, so there is never a second switchboard beside the service's (nor a
  `teleclaude-switchboard-<bot>.scope`; `/teleclaude status` and `doctor` say it runs as its
  service). If that fails, the session starts one itself, as before, and notes why in the bot's
  log; the service's switchboard then waits for that one to exit and takes over.
- **Upgrades:** a session on a newer build than the running switchboard asks it to restart, as
  ever; the service starts it again on the plugin version installed now, which is the newer one
  once the plugin is updated. A session run from a checkout newer than the installed plugin can't
  get its own build into the service: it gives up after three restarts and works with the
  installed one. `teleclaude service restart switchboard-<bot>` after `claude plugin update` moves
  it to the new version at once.
- **Installing it** asks a switchboard that already runs for the bot (a session started it) to
  hand over: it stops gracefully, and the service's takes over within seconds; the attached
  sessions reattach by themselves. `--dry-run` prints the file and the commands and changes
  nothing.
- **Logs:** the switchboard's own files, as for any switchboard (see [Troubleshooting](troubleshooting.md));
  warnings and errors also go to the journal (`journalctl --user -u
  teleclaude-switchboard-<bot>.service`) or `~/Library/Logs/teleclaude-switchboard-<bot>.err.log`,
  each line with its time.
- **Uninstalling** stops the switchboard; the next session that needs it starts it again, without
  the service.

The sections below are the same setups by hand, and what to know about each.

## 1. Prerequisites

1. **Claude Code**, installed for your user (`~/.local/bin/claude` with the native installer) and
   logged in with a Claude account that has a subscription: run `claude` once interactively.
2. **Trust each project folder once.** Run `claude` in the project directory and accept the trust
   prompt; a service has no terminal to ask on. (A headless session that meets the prompt sits on
   it, with _No, exit_ selected.)
3. **Node.js 24 or later.** Any installation works; the service only needs to find `node` on its
   `PATH`. With [fnm](https://github.com/Schniz/fnm): `fnm install 24 && fnm default 24`.
4. **A Telegram bot** and the teleclaude configuration, `~/.config/teleclaude/config.yaml`; see the
   [configuration reference](configuration.md) and
   [Securing your bot](security.md). Headless, the bot is the only way to reach
   a session that can run commands on the machine: keep its allowlist short.
5. **Headless only:** `screen` or `tmux`.

## 2. Install the plugin

```sh
claude plugin marketplace add zmij/teleclaude
claude plugin install teleclaude@teleclaude
```

This installs a ready-built plugin for your user, so every service picks it up; a session starts
nothing until it connects to a bot.

To run a development checkout instead, build it (`pnpm install && pnpm build`) and point the
service at it with `Environment=CLAUDE_CODE_PLUGIN_DIRS=/path/to/teleclaude` (Linux) or the
same key under `EnvironmentVariables` (macOS), rather than installing from the marketplace.

## 3. Choose the command

### Remote Control

```sh
claude remote-control --name myproject --spawn worktree --permission-mode acceptEdits
```

### Headless

The plugin delivers a Telegram message by submitting it to the session as a prompt between turns,
the way you would type one, and the session answers with the teleclaude tools. So the session has
to stay alive and idle between messages, as an interactive `claude` does:

- **`teleclaude run`** (the plugin's runner): works; see
  [The teleclaude runner](#the-teleclaude-runner) below.
- **Interactive `claude` in a detached `screen` or `tmux`:** works; this is the setup below.
- **`claude -p "…"`:** does not work. The session ends once its answer is printed, so later
  messages have no session to go to.
- **`claude -p --input-format stream-json`:** works while its input stays open, and prompts the
  plugin submits start turns there; `teleclaude run` does exactly this, and keeps it running.
- **The Agent SDK:** untested, and it needs an API key instead of your Claude subscription.
- **`claude --bg`** (Claude Code's own background sessions): untested.
- **Anything with `--bare`:** does not work; `--bare` skips plugins, so teleclaude never loads.

A new session has to be attached once, so give it `/teleclaude connect` as its first prompt. A
session that comes back under the **same session id** (Claude Code's id of the conversation)
reattaches by itself, and `claude --continue` (or `--resume <id>`) keeps the id, so later starts
continue the conversation instead. Either way the session keeps its teleclaude **identity**, which
belongs to the project and name, not to the conversation (see [the glossary](glossary.md)):

```sh
claude "/teleclaude connect" --permission-mode acceptEdits   # the first start
claude --continue --permission-mode acceptEdits              # every start after that
```

Put the prompt **before** options that take several values, such as `--allowedTools`: after
them it is read as one more value.

`--continue` picks the most recent conversation in the folder, so keep other Claude Code sessions
out of it, or pin one: start it with `--session-id <uuid>` and continue it with `--resume <uuid>`.

### Permissions

A service has nobody at its terminal to answer a permission prompt, so decide what the session may
do without asking:

- **`--permission-mode acceptEdits`** (a good default): edits go ahead; most shell commands ask.
  Turn on the [permission relay](permission-relay.md) so those questions come to you in Telegram,
  with Allow and Deny buttons. Headless without it, a session that asks waits until someone opens
  its terminal.
- **`--permission-mode auto`:** a classifier decides, asking only for what it considers risky.
- **`--permission-mode dontAsk --allowedTools "mcp__teleclaude__*"`:** the session can talk to you
  through Telegram and nothing else; anything not allowed is refused without asking. Useful to try
  a setup out. Don't use `--tools ""` for this: a session without built-in tools takes none from
  plugins either, so the teleclaude tools are missing.
- **`bypassPermissions` / `--dangerously-skip-permissions`:** never on a machine you care about.
  Anyone who gets a message through to the session could have it run anything.

## 4. Linux: a systemd user service

The short way is [`teleclaude service install`](#the-short-way-teleclaude-service): it writes the
unit with a minimal `PATH`, enables it and starts it:

```sh
teleclaude service install --config ~/src/myproject/.teleclaude.yaml --dry-run  # look first
teleclaude service install --config ~/src/myproject/.teleclaude.yaml
```

By hand, create `~/.config/systemd/user/claude-myproject.service`:

```ini
[Unit]
Description=Claude Code for myproject
After=network-online.target

[Service]
WorkingDirectory=%h/src/myproject
ExecStart=%h/.local/bin/claude remote-control --name myproject --spawn worktree --permission-mode acceptEdits
# Which teleclaude bot this project's sessions use (a name from config.yaml).
Environment=TELECLAUDE_BOT=my_bot
# Where node lives; adjust to your installation (this is fnm's default alias).
Environment=PATH=%h/.local/share/fnm/aliases/default/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=15

[Install]
WantedBy=default.target
```

For a **headless** session, replace `ExecStart` with one that runs `claude` in a detached `screen`
held in the foreground (`-D -m`), so systemd sees `claude` exit and restarts it; give it a terminal
type, and restart it whenever it ends:

```ini
ExecStart=/usr/bin/screen -DmS claude-myproject %h/.local/bin/claude --continue --permission-mode acceptEdits
Environment=TERM=xterm-256color
Restart=always
```

Start the session once by hand first (as `screen -S claude-myproject claude "/teleclaude connect"
--permission-mode acceptEdits` in the folder, then detach with `Ctrl-a d` and quit it), so there is
a conversation to continue. To look at the running session, `screen -r claude-myproject`, and
detach again with `Ctrl-a d`; typing `/exit` there ends it, and the service starts it again.

Then enable and start the service:

```sh
systemctl --user daemon-reload
systemctl --user enable --now claude-myproject
# Keep your user services running while you are logged out:
sudo loginctl enable-linger "$USER"
```

Logs: `journalctl --user -u claude-myproject -f`.

To change the bot or `PATH` of an existing service without editing its unit, add a drop-in
instead, for example `~/.config/systemd/user/claude-myproject.service.d/teleclaude.conf` holding
the two `Environment=` lines, then `daemon-reload` and restart.

To try the headless variant without writing a unit, run it as a transient one:

```sh
systemd-run --user --unit=claude-try --collect -p WorkingDirectory="$PWD" \
  -E TELECLAUDE_BOT=my_bot -E PATH="$PATH" -E TERM=xterm-256color \
  /usr/bin/screen -DmS claude-try claude "/teleclaude connect" \
  --permission-mode dontAsk --allowedTools "mcp__teleclaude__*"
systemctl --user stop claude-try   # stops screen and the session; the bot is left unattached
```

### The teleclaude runner

The plugin ships `teleclaude`, an executable that runs Claude Code headless, with no terminal and
no `screen`. In the project folder:

```sh
teleclaude run --bot my_bot -- --permission-mode acceptEdits
```

It runs `claude -p` with JSON on stdin and stdout and the teleclaude tools allowed, attaches a new
session to the bot (`/teleclaude connect`), and remembers the session in
`~/.local/state/teleclaude/`. When `claude` exits it starts it again with `--resume` after a
back-off (5 s, doubling to 5 min), and attaches the resumed session again. SIGTERM or Ctrl-C stops
it at the edge of each session's turn (see [Restarts and stops](#restarts-and-stops)), within
`--stop-timeout` (60 s by default). It sets `SHELL` to bash when
bash is installed (`--shell` or `--keep-shell` change that), because zsh's word splitting often
makes the agent run a command twice. `teleclaude --help` lists the rest.

claude's own arguments come from two places only: the [runner config](#the-runner-config) and
what follows `--`, such as `teleclaude run -- --permission-mode auto`. The flags the runner sets
itself are refused there with an error: `-p`, `--input-format`, `--output-format`, `--verbose`,
`--replay-user-messages`, `--include-partial-messages`, `--permission-prompt-tool`, `--append-system-prompt`, `--resume`,
`--continue` and `--session-id`.

Claude Code sessions have `teleclaude` on `PATH` already. For your shell and for services, run
`/teleclaude install-cli` once in a session: it writes a small launcher to
`~/.local/bin/teleclaude` that always runs the plugin version Claude Code has installed, so plugin
updates need nothing more (`/teleclaude install-cli remove` deletes it). Nothing is written there
unless you ask.

As a systemd unit, the runner replaces the `screen` line and restarts `claude` itself:

```ini
ExecStart=%h/.local/bin/teleclaude run --bot my_bot -- --permission-mode acceptEdits
Restart=on-failure
```

Its log goes to the journal (`journalctl --user -u claude-myproject -f`): starts, exits and the
session id, never message text; `--debug` adds the type of every event `claude` emits.

#### The runner config

A session's settings can live in a file instead of on the command line: `.teleclaude.yaml` in the
folder the runner starts in, read when it is there, or any file you name with `--config <path>`
(under `~/.config/`, or in a repository of your own):

```yaml
dir: ~/src/project # the session's working folder; default: the folder the runner starts in
name: myproject # the session's name (and its topic's); default: its folder's; --name wins
session: true # false: no session of its own; it serves /plans, /sessions and spawns only (below)
add-dirs: [~/src/shared-lib] # more folders the session may access (claude's --add-dir)
claude: ~/.local/bin/claude # the harness, when not the one on PATH (as --claude)
harness:
  name: claude # or codex: Codex's own harness (below)
  plugins: [~/src/my-plugin] # plugin folders (claude's --plugin-dir)
  settings: claude-settings.json # claude's --settings: a settings file, or the settings inline
  tools: { allow: ["Bash(git *)"], deny: [WebFetch] } # --allowedTools, --disallowedTools
  args: [--permission-mode, auto] # any other claude arguments, as they are
model:
  name: opus # claude's --model
  effort: high # claude's --effort: low, medium, high, xhigh or max
capabilities: [codex, xcode] # what this instance has at hand, reported with its sessions' facts (roles' require:/prefer: check them)
commands: # the Claude Code commands and skills your menu offers as /h_ entries; none without it
  menu: [compact, code-review] # in this order; a session's own list under sessions: <name>: [...]
custody: # opt-in: run the sessions on plans the custodian holds (credential custody, below)
  plans: [sfp] # they start on the first, /plans switches; a session's own list under sessions: <name>: [...]; the bot's list, where it has one, replaces this
spawn: # sessions this runner starts on request (below)
  root: ~/work/spawns # where spawns get new folders; default: spawns/ next to the session's folder
  default: persistent # or transient: a spawn's lifetime when the request names none
  models: # optional filters on the Claude models spawns may name (below); none: all
    anthropic: { allow: ["*"], deny: ["*haiku*"] } # globs (* and ?); deny wins
extensions: # the extensions whose runner parts this runner runs (below); none without it
  github: # Git worktrees for spawns; every key optional
    repo: owner/repo # else from the origin remote (a github.com URL)
    checkout: ~/src/project # the repository worktrees come from; default: the session's folder
    branch: "{type}/{number}-{slug}" # an issue's new branch; {number} is required
    bot: my_bot # optional: whose GitHub extension lists issues and PRs; only the runner's own bot is reachable
extension-paths: # optional: runner parts of your own, loaded from a folder instead of a bundled part (below)
  jira: ~/teleclaude-extensions/jira # holds the built runner.mjs; relative paths from this file's folder
teleclaude:
  bots: # the bots to attach to, and the session's roles on each
    my_bot: { roles: [designer] } # the first is the runner's own; every bot's owner chat is a terminal
    other_bot: {} # no roles: the bot's default role
```

`harness.settings` takes a path, or the settings themselves as a mapping, passed to claude as JSON;
what they hold is claude's business:

```yaml
harness:
  settings:
    permissions: { allow: ["Bash(pnpm *)"] }
    env: { NODE_OPTIONS: --max-old-space-size=4096 }
```

Every key is optional. Paths starting with `~` are taken from your home folder, other relative
paths from the config file's folder. The file is checked when the runner starts: an unknown key, a
value of the wrong kind, an unknown effort level or an invalid role stops it with a message naming
the file and the key (exit code 2).

`teleclaude run`'s options win over the config, key by key: `--bot`, `--role`, `--claude`, and
`--model`, `--effort` and `--settings` after `--`. Folders, plugins and tool lists add up: claude
gets the config's and the ones after `--`. A flag after `--` replaces the same flag in
`harness.args` (`teleclaude run -- --permission-mode plan` beats the example's `auto`). The flags
the runner sets itself are refused in `harness.args` as they are after `--`.

`harness.name: codex` runs the session in Codex's own harness (`codex app-server`, the `codex` on
`PATH`, signed in with `codex login`) instead of Claude Code; `claude` is the default. It is a
first step (docs/design/harness-adapters.md): you talk to the session in your chat, steer it
while it works and stop it. Its permission requests reach you as Claude Code's do. The runner
attaches it to its bots as the plugin attaches a Claude Code session, hands it what they deliver
(group messages and other events, marked as data as the plugin marks them), and gives it
teleclaude's MCP server for its tools: the same tools a Claude Code session has (`send`, `reply`,
history, polls, widgets, apps, sessions and the rest), and the extension tools of the bots it is
attached to (`github_*`, `images_generate`, `knowledge_*` and whatever else they have on). Only
the plugin's own connection tools (`connect`, `disconnect`, `restart`) are not among them: the
runner attaches the session for its whole life. Stall checks find and stop a stalled command, as for claude, and
a usage-limit refusal is checked against Codex's own reading of the account's limits.
Its thread runs in Codex's `workspace-write` sandbox: it writes in its project without asking,
and asks you for anything outside it. A `sandbox_mode` in `harness.args`
(`-c sandbox_mode=read-only`) chooses another one instead. With `custody:` its sessions run on
Codex plans (a Codex access token; [custody](configuration.md#codex-plans)).
`harness.args` then go to
`codex app-server`. The keys only claude takes (`add-dirs`, `claude`, `harness.plugins`,
`harness.settings`, `harness.tools`, `model`, `commands`) are refused with it, rather
than left out unseen.

The session attaches to every bot under `teleclaude.bots`, each with its roles. One of them is the
runner's own: `--bot` picks it, else it is the first listed (without bots in the config, the
project's bot). `--role` sets the roles on that bot only, replacing the config's for it; the other
bots keep the config's. `--bot` naming a bot the config doesn't list makes that one the runner's
own, with `--role`'s roles only, and the listed ones are attached too.

Every listed bot's private chat with you is the session's terminal
([#287](https://github.com/zmij/teleclaude/issues/287)): you can write to the session in any of
them, and its turns, drafts, questions and permission requests go to all of them (in the session's
topic in each). A permission request is answered by the first press, in whichever chat; the
request then shows the answer, without its buttons, in all of them. Each bot's `runner: drafts:`
holds in its own chat ("typing…" there when it is off), and so does its `runner: typing:`; the
other `runner:` settings (`progress`,
`stall`, `updates`, `brief`) act on the session itself and are the runner's own bot's. The
runner's own notices (its self-update, say) go to its own bot's chat only.

#### A runner with no session of its own

A runner can start with nothing to run: `session: false` in its runner config. It still links to
every bot under `teleclaude.bots` (or `--bot`'s), and it runs, as a service too, until you stop it.
On such a bot you add plans with `/plans` (its custodian logs in to new ones, or you attach ones
it has), spawn sessions with `/spawn` or `/sessions` when you want them, and the bot's pictures
can be made on its plans ([images](images.md)):

```yaml
# ~/.config/teleclaude/services/home.yaml
session: false
dir: ~/work # the folder /spawn offers as the runner's own, and spawns/ goes next to it
custody: {} # optional: run the spawns on plans (credential custody, below)
spawn:
  root: ~/work/spawns
teleclaude:
  bots:
    my_bot: {}
```

```ini
ExecStart=%h/.local/bin/teleclaude run --config %h/.config/teleclaude/services/home.yaml
```

Every runner, with sessions or without, has this link of its own beside its sessions', so the bot
reaches it while none of its sessions runs there (all stopped, or not started yet). It needs a
switchboard of this version or later; with an older one the runner says so in its log and is
reached through its running sessions only, as before.

#### Spawned sessions

A runner also starts new interactive sessions when you ask ([design](design/spawning.md)): send
`/spawn` in your private chat with the bot. The bot answers with a form, one message with every
field filled in, and a button per field to change it:

- **Runner:** which runner starts it, with its machine. In a session's own topic it is that
  session's runner; with one runner, that one; otherwise you pick. Another OS user's runner that
  the bot does not trust (`share.trusted`) is shown locked.
- **Folder:** a new folder `<spawn.root>/<name>`, the runner's own, a path you type (it must
  exist), or, with the GitHub extension's runner part, a worktree: for ongoing work (the default
  then), an issue, a pull request, a new branch, or an existing worktree. Lists are paged, and
  the existing worktrees span your runners of the same repository; picking another runner's
  worktree makes that runner start it, and the form says so. An issue's branch can be edited
  (✏️ Branch…).
- **Session:** a fresh conversation, or one of the folder's earlier ones to continue (in a folder
  that exists: the runner's own, a typed path, an existing worktree). One a session runs now is
  locked.
- **Lifetime:** persistent or transient (the runner's `spawn.default` by default).
- **Roles:** its roles on the bot, by default the runner's session's; tap to switch each.
- **First message:** none, or one you write, passed as you wrote it.
- **Name:** suggested from the folder, the first message or the runner's name; or typed.
- **Model:** the runner's, or another the runner offers ([below](#models-for-spawned-sessions)).

A field you type (a path, a name, a message, an issue's number) is asked with a reply prompt;
`/cancel` goes back to the form. 🚀 Spawn starts it: the form says what it does meanwhile
("preparing the worktree…"), then the outcome; a refusal you can fix (a name taken, a folder that
isn't there) brings the form back with the reason. ✖️ Cancel creates nothing.

`/spawn <name> [folder]` fills in the form: when it is clear (a valid name, `.` for the runner's
own folder, an absolute path, or nothing for a new folder, and a runner to choose), the bot only
asks how long it lives and your press starts it; otherwise it opens the form with a note on what
needs you. Lines after the first are its first message. The runner runs the new session next to
its own, with the same harness, model, bots and config (and the custody plans of the session it
was asked from), in its own topic. You can also ask a session ("do this big job in another session"): it spawns one for
you with its `spawn` tool, its first message your request. A persistent spawn (the default, or `spawn.default`) comes back when the runner restarts; a transient
one does not, and on that restart its folder goes when the runner made it and it holds nothing to
lose: empty, or, with the GitHub extension's runner part on, a Git work tree of its own with
nothing uncommitted, unpushed or stashed. Without that part the runner keeps no Git of its own, so
a folder the session filled (a clone, a `git init`) is kept. The runner's log
names each spawn's lines (`[name]`); its state file lists the spawns. The runner stops once all its
sessions have stopped, and an update stops every one of them at its edge (see
[Restarts and stops](#restarts-and-stops)).

```ini
ExecStart=%h/.local/bin/teleclaude run --config %h/.config/teleclaude/myproject.yaml
```

A session's `spawn` tool may also name the spawn's model (`model`, claude's `--model` for that
session only, kept when it is revived) and a folder an extension makes (below). Both need a runner
of this version or later; an older one is never sent them, and the request is refused with why.

Runners of the same OS user on the same machine see each other's busy folders through the
switchboard: a spawn into a folder a session of another such runner runs in is refused, naming that
session. Other users' and other machines' folders are never shared.

#### Managing the sessions

`/sessions` in your private chat with the bot opens a dialogue with every runner's own session and
its spawns, each with its state (idle, busy, stopped, not running), lifetime, model and folder.
Pick one for its panel:

- **Model:** the models the runner offers; the switch happens at the end of the session's turn and
  is kept (a spawn's in its record, the runner's own session's in the runner config), as `/model`
  in its topic does.
- **Restart:** its claude starts again, resumed, at the end of the turn (`/restart_session`).
- **Clear:** a new conversation at the end of the turn (`/clear`); it asks first.
- **Stop** or **Start:** a stopped session is kept, not running, and stays stopped when the runner
  restarts, until you start it; its topic stays open. The runner's own session can be stopped too:
  the runner keeps running its spawns.
- **End** (spawns only, after asking): the spawn's claude stops, its record goes, persistent or
  transient, and its topic is closed. Its folder stays, for `/spawn clean`.
- **Topic:** a link to its topic.

A runner older than the dialogue is listed as too old: update it. `/spawn end <name>` and the like
point here.

#### Cleaning up spawns' folders

An ended spawn's folder stays, and so does a transient spawn's that held work when the runner
restarted. `/spawn clean` lists them, for each runner, with how each stands: empty or clean (✨),
gone already (⚪), with uncommitted, unpushed or stashed work (⚠️), or not under version control, so
nothing tells whether it holds work (❔). A clean one goes at a press, and **Remove the clean ones**
removes them all; a dirty or bare one asks first. Only folders the runner made (a new folder under
the root, or a worktree its GitHub extension made) are listed: the runner's own folder, a path you
named and an existing worktree are never removed. A folder a session runs in is locked, as is a
worktree whose extension is off on the runner. A worktree goes as its extension removes it
(`git worktree remove`, never forced: Git keeps one with uncommitted changes, and says so), and its
branch only when it is merged. Spawns ended before this version left no record, so they are not
listed.

#### Models for spawned sessions

A spawned session may ask for its own model. The runner offers what Claude Code lists now, never
a stored list: the models Claude Code itself lists (its answer to the runner's `initialize`
request, the one that also brings the `/h_` menu's commands); until a session has answered, the
built-in `opus`, `sonnet` and `haiku`.

The runner asks at start and about once a day. A list that falls back to the built-in one is
marked as such. `spawn.models.anthropic` filters the list with glob patterns (`*` and `?`, case
matters): `allow` keeps only the matches, `deny` takes matches out, and deny wins; without a
filter it offers everything listed, and a key other than `anthropic` is an error. A spawn whose
model the filter takes out, or that the list doesn't offer, is refused with the reason. The runner
tells the switchboard the list, for the spawn form.

#### Runner extensions

Some extensions have a part that runs in the runner, on its machine and as its OS user
([design](design/runner-extensions.md)). A runner runs a part only when its runner config has
the extension's section under `extensions:`; a mistake in a section turns only that extension off,
said in the runner's log at start. A part of your own loads from a folder that the runner config's
`extension-paths:` names (`name: ~/folder`, holding the built `runner.mjs`; relative to the config
file's folder), instead of a bundled part of that name.

**GitHub** (`extensions.github`) makes Git worktrees for spawned sessions, in the checkout (the
session's folder, or `checkout:`), at `<spawn.root>/<name>`. A session asks for one with its
`spawn` tool: folder `extension`, extension `github`, and a spec:

- `{"option": "ongoing"}`: a worktree detached at origin's default branch.
- `{"option": "issue", "number": 292}`: a new branch from `branch:`, from origin's default branch.
  `{type}` is the issue title's Conventional Commits prefix (`fix(runner): ...` makes `fix`; `feat`
  without one) and `{slug}` a short slug of the title, which the bot's triage helper suggests
  (`feat/292-bot-as-secretary`); both come from the bot's GitHub extension
  ([below](#issues-and-pull-requests-from-the-bot)). Without it the branch is `feat/292`.
  `"branch": "fix/292-x"` names another.
- `{"option": "pr", "number": 301}`: the pull request's branch when it is one of origin's, else a
  local `pr/301` from the fetched head (a fork's), tracking nothing.
- `{"option": "branch", "branch": "feat/x"}`: that branch: the local one, origin's (tracked), or a
  new one from origin's default branch.
- `{"option": "existing", "path": "/abs/worktree"}`: an existing worktree of the checkout, as it
  is; never removed at cleanup.

A branch that is checked out in a worktree already gets that worktree, unless a session runs there.
Branch names are checked (letters, digits, `.`, `_`, `/`, `-`; no `..`) and Git runs without a
shell, without prompts, with its errors scrubbed of credentials. Fetches use the checkout's own
credentials (`teleclaude git-credential`, when it is set up). At cleanup a transient spawn's
worktree goes with `git worktree remove` (never forced) when it is clean, and a branch the part
made goes only when it is merged (`git branch -d`).

##### Issues and pull requests from the bot

The runner part asks the bot's own GitHub extension (`extensions.github` in the bot config, with
the repository in its `repos`) for what needs GitHub's API, so tokens stay in the switchboard and
one cache serves every runner of the bot:

- **Lists** of the repository's open issues and pull requests for the spawn form: the 300 most
  recently updated of each, kept for a minute. When GitHub does not answer, the last list is shown
  with its age; without one, the form asks for the number.
- **An issue's branch:** the type and the slug above. The slug is the triage helper's suggestion
  (it sees the title as data, and only a lowercase slug of up to five words is taken), cached per
  issue; when the helper does not answer within 8 s, or no session is attached to answer, it is
  the title's first words. `slug: false` in the bot's `extensions.github` turns the helper off,
  and `slug: {model: haiku}` picks its model ([configuration](configuration.md#mini-apps-and-github-routes)).

Without the bot's extension (it is off, the switchboard is older, or `bot:` names another bot),
issues and pull requests are taken by number, and an issue's branch is `feat/<number>`.

#### Credential custody

With `custody:` in the runner config, the runner's sessions run on plans (Claude `setup-token`s)
held by your custodian instead of your login in `~/.claude`: at each start of `claude` the runner
asks the custodian for the session's plan and puts its token in that `claude`'s environment alone.
The custodian is started by the first runner that needs it, in a systemd scope of its own on
Linux, so restarting the runner's service leaves it running. `/plans` in the session's topic shows
its plan and switches it to another of its list, between turns; when a plan runs out, the pause
notice offers the next one (below). Setting it up, the files and the keys:
[credential custody](configuration.md#credential-custody).

#### Your private chat as the session's terminal

Under the runner, your private chat with the bot is the session's terminal:

- **What you write there goes to the session** as your own input, one turn at a time: messages sent
  while it works wait their turn (up to 20). Voice messages go in as their transcript (when
  [transcription](transcription.md) is set up); photos and files as a note the session can
  download. A slash command, such as `/compact`, runs in the session; so does its `/h_` spelling
  (`/h_compact`), which the `/` menu lists with the session's skills (see
  [Commands](command-reference.md#claude-codes-commands-and-skills-h_)).
- **Its answers come back** live: what it writes shows as a draft while it writes, then as
  messages, Markdown kept (list items as "• "), split at Telegram's 4096 characters. While it isn't
  writing (thinking, running tools) the chat shows "typing…"; where drafts don't work it always
  does, and `--no-drafts` (or `drafts: false` below) turns them off.
- **Tool activity** shows as one line per turn, edited in place ("⚙️ ✏️ app.ts · 4 tools") and
  turned into a summary when the turn ends ("✓ 4 tools · 1 m 20 s"). Only tool names and short
  arguments (a file's name, a search pattern, a command's own description), never output or whole
  command lines. A subagent is one line, by its name when it has one and its type unless it is
  the general one ("🤖 researcher (Explore): Survey the docs · 3 tools"); a message to one names
  it ("✉️ researcher"), and one continued in a later turn keeps its name. `--progress none` shows only the answers, `--progress each` a line per tool call;
  `--progress throttled` keeps the one line but edits it at most every `progress-interval` (15 s by
  default; `line` edits it at most every 3 s), each edit showing the latest; `--progress summary`
  shows nothing while the turn runs and one line when it ends ("✓ 🔧 12 tool calls: Read ×5,
  Bash ×4, Edit ×3 · 2 m 5 s"). Whatever the mode, only tool calls are folded: the session's
  questions, its permission requests and its own text always come in full. Each of a progress line's edits is a Bot API call to your chat, and
  Telegram's flood control counts a chat's calls together, so a bot with many sessions in one chat
  (each in its topic) does well with `throttled` or `summary`. The bot's config sets the default,
  and `/progress none|line|throttled|summary|each` in a session's topic switches that session's
  until the runner restarts. `typing: false` (or `--no-typing`) stops the runner's sessions
  showing "typing…" in the chat at all, for runners nobody watches as they work:

  ```yaml
  telegram:
    my_bot:
      runner:
        progress: line # none | line | throttled | summary | each
        progress-interval: 15s # throttled: at most one edit of the line this often
        typing: true # "typing…" while a turn runs; false: never
        drafts: true # stream answers as drafts with a Stop button
        updates: true # restart on a newly installed version between turns; installed on its own: manual | ask | auto
        brief: false # a brief of each session's work in its topic (below); default off
        stall: # when to tell you a turn may be stuck; false: never
          model: 2m # no output from Claude's API
          tool: 10m # a command (Bash, or another slow tool) still running
          quick: 2m # a read, search or edit still running
          background: 30m # a background command still running
  ```

- **`/stop`**, or the ⏹ Stop button, interrupts the current turn; what it wrote so far stays as a
  message. The button sits on the turn's progress line (with `--progress each`, on its first batch
  of lines) and goes when the turn ends; only your press counts. The draft may carry one of
  Telegram's own too. With `--progress none` or `summary` there is no progress line: use `/stop`.
- **API errors** that are passing (a connection lost mid-answer, an overloaded or failing server)
  don't end the work: the runner tells the session to go on where it left off, after 5 s, then
  10 s, 20 s and so on (5 attempts), with one silent status message edited in place. `/stop`, or a
  message of yours, ends the wait. A plain rate limit (a 429 from the API) is retried the same
  way. When the error says when its limit lifts (OpenAI's "try again in 20s", a `resets_at`), the
  runner waits for that once instead ("going on at 14:05 (in 20 s), when it lifts"), without
  spending attempts; one that lifts more than 5 minutes off, or a plan's usage limit, pauses the
  session until then (below), and one more than 7 days off is only reported. Such a refusal is
  first checked against a fresh reading of the account's limits (at most 2 minutes old): when they
  show room, the runner takes it as stale and tries again in 30 s, twice at most, and says so with
  both sides; the third refusal in a row is believed. Without a reading, the refusal is believed.
  The status names who refused (Claude's API, or OpenAI's for a Codex session), the limit when the error names it (requests or tokens per minute, the plan's usage
  limit), and the error's own message, cut to a line. Errors retrying can't fix (sign-in,
  billing) are reported and left to you.
- **Usage limits** (the subscription's five-hour or weekly window) pause the session: a silent
  "⏸ Paused until 14:05 (usage limit)" with ▶️ Resume now and ✖ Cancel. Your messages wait
  meanwhile; at the reset the session is told to continue, then your messages follow. It goes on
  sooner when a usage reading taken during the pause shows room again (you moved the machine's
  Claude login to another subscription, say): the notice then says "▶️ Usage is available again".
  The runner reads the same `/usage` reading the session's budget fact comes from, so this can
  take up to `facts.budget-every` (15 min by default). Resume now
  goes on at once (if the limit has really lifted); Cancel, or `/stop`, doesn't go on, and your
  waiting messages go. A session on a [custody plan](configuration.md#switching-plans) doesn't go on
  early on that reading (it is the account-wide login's, not the plan's); its notice names the plan
  and, when the session has another, offers 🔀 Switch to it: your press moves the session, and the
  runner's other sessions on that plan, to the next plan, and they go on there. A pause for a
  limit an API error named (a Codex session's usage limit, say) ends with a
  message of yours, which tries at once: the plan may have changed meanwhile. A turn that goes
  through ends any usage limit the runner remembered, whatever its reset said. The runner also reports the session's usage to the switchboard, so with
  several sessions the front desk fails over to one with headroom (below).
- **`/plans`** (sessions on [custody plans](configuration.md#switching-plans) only) shows the plan the
  session runs on, with a button per other plan of its list; `/plans <name>` switches. The session
  restarts on the other plan (`--resume`d) once the current turn ends; your messages wait for it.
- **Restarts and updates** don't lose your messages. Messages that wait for the session are kept
  on disk across a restart, and a turn a restart cuts off (or one claude stops in) ends
  "✗ interrupted by restart". Once the session is back you're asked whether to go on with it
  (▶️ Continue) or drop it with what waited (🗑 Drop); a message of yours goes on too, `/stop`
  drops. When Claude Code installs a newer teleclaude, the runner restarts itself on it at its
  sessions' edges (see [Restarts and stops](#restarts-and-stops)), and says so with one silent
  message; `--no-updates` or `updates: false` keeps
  it on the version it started with. A runner installed on its own (the installation script,
  without Claude Code's plugin) does the same when `current` moves to another release, and
  `updates:` says how new releases come: `manual` (as `true`), only when you run the script again;
  `ask`, it looks for a newer release every 6 hours and asks you in your private chat with the bot,
  with an Install button, once per version; `auto`, it installs one by itself and tells you.
  Either way it installs as the script does, then restarts on it at its sessions' edges. A runner without
  a session of its own (`session: false`) has nowhere to ask: `ask` offers nothing there (its log
  says so), and `auto` installs and says so in its log only.
- **`/restart_runner`** in the session's topic restarts the whole runner, with every session of
  it, at their edges (see [Restarts and stops](#restarts-and-stops)): on the installed teleclaude version (unless
  updates are off), its config read again, no `systemctl restart` needed. `kill -USR2 <pid>`
  asks the same, from a script or from the session itself: the runner's sessions find its PID in
  `TELECLAUDE_RUNNER_PID`, so you can ask the session to restart its runner. A sandbox runner
  takes `SIGUSR2` too, and restarts once its sessions' current turns end, as on SIGTERM.
- **The `runner_restart` tool** asks a runner to restart from a session, through the bot: the
  runner of the session it names (by name or identity, on any host, as long as that runner is
  linked to the bot), else the session's own. `when: idle` (the default) is `/restart_runner`;
  `when: now` restarts at once, cutting every running turn, and once the session is back you're
  asked whether to go on with the cut turn. A session that restarts its own runner `now` answers
  first, then its own turn is cut. Only your own sessions (and a trusted OS user's, `share.trusted`) see and use it;
  a sandbox's or an untrusted user's are not offered it, and the switchboard refuses their
  request. The runner logs who asked ("restart asked by session dev through runner_restart (when
  now)"). A runner on a teleclaude older than the tool says it can't, and the answer points to
  `/restart_runner`; a sandbox runner restarts only on `SIGUSR2`.
- **Stalls.** When a turn gets no output from Claude's API for 2 minutes, or a command runs for
  10 minutes (a read or search for 2), you get one quiet message about it, and the progress line
  shows "⏳ ▶️ pnpm test · 14 m". Its buttons: 🔪 Kill ends that command (and what it started),
  and the session goes on with the turn; ⏹ Stop turn (for an API stall, ⏹ Stop and continue,
  which stops the turn and tells the session to go on where it left off); ⏳ Keep waiting. A
  background command still running after 30 minutes gets the same message, with Kill. A
  background agent's commands are watched between turns too, and their ⏹ stops the session's
  background work. The message says so when the stall ends by itself.
- **Background agents** go on after the turn that started them ended: what they do doesn't hold
  the session, and your next message goes to it at once. With no turn running, `/stop` stops the
  background work. `--stall-model`, `--stall-tool` and
  `--no-stall-checks` set it for one run, `runner: stall:` for the bot.
- **Briefs** (off by default): `/brief on` in a session's topic, or `brief: true` under `runner:`
  for every session, and when the session goes idle after work (three minutes with nothing
  running or waiting, while its prompt cache is still warm), the runner asks it for Claude Code's
  own `/recap` and posts it quietly in its topic: "📝 Porting the parser; next: the tests." The
  recap is paid from the session's own plan, cheaply (it reuses the cache), and its turn is the
  runner's: never shown as an answer, never counted as your message. There is none when nothing
  happened since the last one, while background commands run, or near the rate limit (Claude
  Code's own warning). With briefs on, a turn after which the session says it needs you
  (`needs_action`) is flagged at once, with a notification: "❗ Needs you: …". `/brief` shows the
  setting; `/brief off` stops them; your choice is kept for the session across restarts and wins
  over the config.
- **Shell commands**: a message that starts with `!` (`!git status`) is a shell command, as in
  Claude Code's own `!` mode. The runner runs it itself, not the model, in the session's folder
  with the session's environment, through its `SHELL` (`$SHELL -c`); it starts no turn. A message
  shows it running with ⏹ Kill (pressed again, it kills by force), then its output in a code block
  with the exit code; output past what one message holds goes as a file, its tail in the message.
  Once it ends, the command and its output go to the session as a message of their own (in a
  `<teleclaude-shell>` envelope, with Claude Code's record of a `!`), so the session knows them. Commands run beside the session's turns, like a second
  terminal, with no time limit; a stop or restart of the runner kills those still running. Only
  the bot's owner may run them; anyone else's `!` is refused and nothing runs. A bare `!` says how
  to use it. The log notes that a command ran, its exit and how long it took, never its text or
  output.
- **Questions** the session asks (AskUserQuestion) come as a message with a button per option:
  press one, or just type your own answer (a voice note works too); your next message while a
  question waits is its answer. The message then shows what you answered. `/stop` cancels it.
- **Permission requests** (a tool the session may not use on its own, such as reading outside the
  project) come as a message showing the tool and what it would run or touch, with Allow and Deny.
  Only your press of that message's button answers it, never a text message; nobody else's press
  counts. A request waits until you answer; `/stop` cancels it.

When the bot's private chats have topics (threaded mode), the session gets a topic of its own in
your chat, named after the project folder (`--name` or the runner config's `name:` sets another
name), and only that topic is its
terminal; your other topics stay as they are. Everything else (groups, other people, your messages
while the runner is down) reaches the session as in any other session, and it answers those with
the teleclaude tools. The topic's name ends with a connection dot: 🟢 while the runner runs, ⏳ while a
question or permission request waits for you, 🔴 once the runner is gone (each rename posts a
service message, so there are no other states).

With several sessions on one bot, `--role front-desk` gives the runner session the `front-desk`
role ([roles](routing.md#roles); `--role` is repeatable, for any role the bot config defines): the
switchboard gives it General and the messages no session has of its own when the role is free, or
held by a session that doesn't hold the role. Those reach it as teleclaude
events, as in any other session; only its own topic is its terminal. The front desk and its
switchovers are for several sessions only: the session that takes the role is told so (the first
to attach after a switchboard restart too, once several sessions have been attached), and a session
alone on the bot never hears about it. A person's `/teleclaude role remove front-desk`, sent
to the session, or your `/role` in its topic, overrides it (the latest command wins). `/frontdesk` in a session's topic moves the role by hand,
and that choice survives a switchboard restart: the session gets the role back when it reconnects
(not on a deliberate `/teleclaude connect`; a failover on usage limits forgets the choice). Choosing
a session that is out of limits works, with a warning saying until when its messages wait.
The switchboard prefers the session holding the front-desk role with the most usage left, and when the
front desk runs out of its usage limits the role moves to another holder ("Front desk is now b (a is out of limits
until 14:05)" in Status), with its unanswered messages. If none has headroom, the front desk's
messages wait in its role queue until one has ([The role queue](routing.md#the-role-queue)). The role doesn't switch back when the limit resets.
See [the design](design/multi-session.md#choosing-the-front-desk).

## 5. macOS: a launchd agent

The short way is [`teleclaude service install`](#the-short-way-teleclaude-service): it writes the
plist in the shape tested below ([the runner on macOS](#the-teleclaude-runner-on-macos)) with a
minimal `PATH`, loads it and starts it:

```sh
teleclaude service install --config ~/src/myproject/.teleclaude.yaml --dry-run  # look first
teleclaude service install --config ~/src/myproject/.teleclaude.yaml
```

By hand, create `~/Library/LaunchAgents/com.example.claude-myproject.plist` (replace `alice` and the
paths with yours; launchd does not expand `~` or variables):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.example.claude-myproject</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/alice/.local/bin/claude</string>
    <string>remote-control</string>
    <string>--name</string>
    <string>myproject</string>
    <string>--spawn</string>
    <string>worktree</string>
    <string>--permission-mode</string>
    <string>acceptEdits</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/alice/src/myproject</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>TELECLAUDE_BOT</key>
    <string>my_bot</string>
    <key>PATH</key>
    <!-- Where node lives: fnm's default alias, or /opt/homebrew/bin for Homebrew. -->
    <string>/Users/alice/Library/Application Support/fnm/aliases/default/bin:/Users/alice/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>15</integer>
  <key>StandardOutPath</key>
  <string>/Users/alice/Library/Logs/claude-myproject.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/alice/Library/Logs/claude-myproject.log</string>
</dict>
</plist>
```

Load and start it:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.example.claude-myproject.plist
launchctl kickstart -k gui/$(id -u)/com.example.claude-myproject   # restart later
launchctl bootout gui/$(id -u)/com.example.claude-myproject        # stop and unload
```

### The teleclaude runner on macOS

For a **headless** session, run the [teleclaude runner](#the-teleclaude-runner) (after
`/teleclaude install-cli`) with its [config](#the-runner-config), not `screen`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.example.claude-myproject</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/alice/.local/bin/teleclaude</string>
    <string>run</string>
    <string>--config</string>
    <string>/Users/alice/src/myproject/.teleclaude.yaml</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/alice/src/myproject</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/Users/alice/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>15</integer>
  <key>StandardOutPath</key>
  <string>/Users/alice/Library/Logs/claude-myproject.out.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/alice/Library/Logs/claude-myproject.err.log</string>
</dict>
</plist>
```

Tested on macOS 26 (Apple Silicon) with Homebrew's node:

- **`PATH` is required**, with node on it (Homebrew's `/opt/homebrew/bin`, or fnm's default
  alias). launchd's own is `/usr/bin:/bin:/usr/sbin:/sbin`. Without node there, the runner and
  `claude` still start, but the plugin's bridge inside the session doesn't: `/teleclaude connect`
  prints "the bridge for my_bot did not come up", and the session runs unattached. The runner says
  so in its log and the bot tells you in the session's topic about a minute later.
- **A folder:** `WorkingDirectory`, or `dir:` in the runner config. launchd starts in `/`.
- **`KeepAlive` `<true/>`** is fine: the runner restarts `claude` itself, and launchd only
  restarts the runner. A killed runner takes `claude` and the bridge with it, and comes back
  resuming the same session.
- **Graceful stops:** `bootout` and `kickstart -k` send SIGTERM, so the current turn finishes and
  the session is resumed on the next start.
- **A switchboard restart** doesn't restart `claude`: the runner logs "the link to the switchboard
  dropped; linking again", then "linked", and the session is attached again within seconds.
- **Logs:** the runner writes to stderr (`StandardErrorPath`), each line with an ISO-8601 UTC
  time in front; stdout stays empty. Read them with `tail -f ~/Library/Logs/claude-myproject.err.log`.
- **No terminal needed:** no `TERM` or `LANG`.
- **Your user-level hooks load** in the headless session, as in any other (a terminal's Stop hook,
  for example): harmless, but they run.
- **Installed with `teleclaude service`:** install, a second install (it unloads the agent and
  waits for launchd to let go), `status`, `restart` and `uninstall` all tried.
- **Not yet tried on macOS:** the runner's self-update on a new plugin release under launchd, and
  sleep and wake.

A launch agent runs while you are logged in. Keep the Mac awake for as long as you want to reach
the session (for example with _Prevent automatic sleeping when the display is off_ on a power
adapter, or `caffeinate`).

## 6. Attach a session to the bot

A headless session attaches from its first prompt; the bot tells you in Telegram. With remote
control:

1. Open the project's session from claude.ai/code or the Claude app.
2. Run `/teleclaude connect`. The bot tells you in Telegram that the session is attached.

Then message the bot. The message reaches Claude once its current turn ends; Claude replies through
the bot, in the same chat and thread.

`/teleclaude status` shows the bot, whether its switchboard is polling and which sessions are
attached; `/teleclaude disconnect` detaches. If another program starts polling the same bot,
teleclaude pauses and tells the attached sessions; `/teleclaude resume` takes the bot back.

Several sessions can attach to one bot at once, each with its own topic in your private chat with
the bot (from the second one on). One of them is the **front desk**: it gets General, other
people's private chats, and whatever is not routed to a particular session. Give the service's
sessions the `front-desk` role (`--role front-desk` on the runner, `/teleclaude role add
front-desk`, or your `/role add front-desk` in a session's topic) to let them take that role; each
session keeps its own watches, delegation and widget handlers. Where each message goes, and how
to steer it, is in [Routing](routing.md).

Each session has an identity with the bot, kept per project and name (the runner's `--name`, its
config's `name:`, or the project folder) in `~/.local/state/teleclaude/identities/`. The watches, delegation and widget
handlers a session sets belong to that identity: a session that comes back (a restart, a crash, a
new session in the same project) gets them back, and after `/clear` the model is told what it
still holds. A second live session under the same identity is refused unless you run
`/teleclaude connect <bot> takeover`; `/teleclaude disconnect` clears what the session held, and
`/teleclaude forget` also drops the identity, so the next connect starts afresh.

The name a session goes by is the runner's too: a name given explicitly (`--name`, or `name:` in
the runner config; not the folder's) replaces, each time the runner starts, a name the session
gave itself (`session_name`, `/teleclaude name`) or the owner gave it (`/rename`) before then. A
name given during the run stays until the runner starts again; claude restarting within the run
keeps it. With only the folder's name, a name given on purpose stays. The identity itself is not
changed: it is still kept per project and the runner's name.

## 7. Restarts and upgrades

Restarting the service ends its running sessions (a runner's at the edges of their turns: see
[Restarts and stops](#restarts-and-stops)); the conversations are kept. A session that
comes back under the same session id reattaches to its bot by itself: with Remote Control, when
you next message it from the app; headless, as soon as `--continue` brings it back. A new session
needs `/teleclaude connect`. The bot's switchboard doesn't stop with them: it stays up with no
session attached, and restarts only when asked to (`/teleclaude restart`) or when a session on a
newer build replaces it; a stopped one starts again when a session needs it, or by its service
([A bot without sessions](#a-bot-without-sessions)). The [custodian](configuration.md#credential-custody),
when you use custody, is restarted on the new version by the first runner of that version
that needs it.

To update the plugin:

```sh
claude plugin marketplace update teleclaude
claude plugin update teleclaude@teleclaude
systemctl --user restart claude-myproject                       # Linux
launchctl kickstart -k gui/$(id -u)/com.example.claude-myproject  # macOS
teleclaude service restart myproject                            # either, if it installed it
```

### Restarts and stops

The runner restarts (an update, `/restart_runner`, `kill -USR2`, `runner_restart`) and stops
(`systemctl --user stop`, `launchctl`, Ctrl-C) at the edge of each session's turn, never in the
middle of one:

- Once a restart or stop is pending, no turn starts in any of its sessions. What you send meanwhile
  waits, and goes to the session after the restart.
- A session in the middle of a turn stops at its next tool call: the call waits, doesn't run, and
  the runner ends the session there. After the restart the session is told to make that call
  again, and goes on with its turn by itself. Its progress line says "↻ paused for a restart of
  the runner: goes on after it", and you aren't asked whether to go on.
- A turn that ends before another tool call is the edge itself.
- Background commands, background agents and monitors a session started (or its subagents did)
  hold its edge: they would end with the session, so the runner waits until they have finished,
  however long that takes. What you send meanwhile waits, as above.
- The runner restarts, or exits, once every session has reached its edge. Tool calls come seconds
  to minutes apart, so that is soon; background work can take longer.
- A stop waits at most `--stop-timeout` (60 s by default). If a session is still in its turn then
  (one long command, say), or its background work still runs, its turn and that work are cut as
  before, and once it is back you're asked whether to go on with it. The runner's log says which
  happened. A restart has no such bound: it waits for the edges, with no turn starting meanwhile.
  `runner_restart`'s `when: now` cuts at once. After a held tool call the session is told which
  background work was cut, to start again what it still needs.

This holds for Claude Code sessions. A Codex session (`harness.name: codex`) can't hold a tool
call, so it stops at the end of its turn (and a stop's timeout cuts it, as before); a sandbox
runner's sessions let their current turns finish within the stop timeout.

## Troubleshooting

- **No `/teleclaude` command:** check that the plugin is installed (`claude plugin list`) and
  that the service was restarted afterwards.
- **"cannot start the bridge", or "the bridge for <bot> did not come up; check the toast or the
  switchboard log":** `node` is not on the service's `PATH`. Under the runner the session still runs,
  unattached; the runner's log and a notice in the session's topic say so.
- **Wrong bot, or "several bots are configured":** set `TELECLAUDE_BOT` in the service, or map
  the project under `projects` in `config.yaml`.
- **A headless service exits at once:** look at its screen (`screen -r claude-myproject`) or the
  journal. Common causes: the folder is not trusted yet, the prompt came after `--allowedTools`,
  or there is no conversation to `--continue`.
- **Did the plugin load?** `~/.local/state/teleclaude/plugin-start.log` gets a line each time it
  starts in a session.
- **Switchboard problems:** its log is `teleclaude/<bot>.log` in `$XDG_RUNTIME_DIR` on Linux, or in
  `$TMPDIR/teleclaude-<uid>/` on macOS; see [Troubleshooting](troubleshooting.md).
