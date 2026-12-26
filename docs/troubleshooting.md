# Troubleshooting

## Where to look

- **The doctor:** `/teleclaude doctor` (or asking the session to run its `doctor` tool) checks
  the whole setup and says how to fix each problem; see [below](#the-doctor).
- **The switchboard log:** one per bot, `$XDG_RUNTIME_DIR/teleclaude/<bot>.log` on Linux (usually
  `/run/user/<uid>/teleclaude/`), `$TMPDIR/teleclaude-<uid>/<bot>.log` elsewhere, macOS included.
  It never contains the token or message text.
- **Status:** `/teleclaude status` in Claude Code, or `/status` to the bot in Telegram.
- **The bot's settings:** `/teleclaude info`, or `/info` in your private chat.
- **The plugin's start in each session:** `~/.local/state/teleclaude/plugin-start.log` (see
  below).

## The doctor

`/teleclaude doctor [bot]` runs local checks and prints one line per check, ✓ pass, ! warn or
✗ fail, with what to do for each warning and failure:

- **config:** the file exists, is closed to other users (`chmod 600`: it holds the tokens) and
  parses; which bots it configures, bots still in setup mode (no `owner-id`), and bots set aside
  because their own section is invalid (a fail for that bot only);
- **node:** Node.js 24 or newer is the `node` on `PATH`;
- **build:** `dist/` has its bundles; in a checkout, that they are newer than `src/`;
- **folders:** the runtime, data and telemetry folders are yours and closed to others, and the
  telemetry folder is writable;
- **plugin start:** the last session start recorded in `plugin-start.log`, and whether it failed;
- **per bot:** whether its switchboard runs, its health (polling, the last update, Telegram errors),
  whether it runs the installed build (else `/teleclaude restart`), the systemd scope it runs in
  (`teleclaude-switchboard-<bot>.scope`; a warning when it fell back to a direct start, n/a without
  systemd or with `switchboard.scope` off), Telegram's `getMe` through it, and its transcription
  environment.

It starts no switchboard: a bot whose switchboard isn't running is reported as such, and Telegram isn't
checked for it. It never prints a token. Without a bot name it checks every configured bot. For
scripts, `node <plugin>/dist/ctl.mjs doctor [--bot=<bot>]` prints the same as one JSON line and
exits 0 when everything passes, 1 with warnings, 2 with failures.

## Status and health

`/teleclaude status` (or asking the session for the status) shows, besides the attached session
and polling:

- the switchboard's build (plugin version and, for a release, its source commit) and uptime;
- when the last Telegram update arrived, and the last Telegram API error (the method and
  Telegram's description, never message content);
- what is waiting: voice notes queued for transcription, open polls, admin actions waiting for
  the owner's confirmation;
- any health checks that are not ok;
- **"This switchboard runs build X, older than this plugin's Y"** when the running switchboard was started
  by an older build than the plugin you now have, typically right after `claude plugin update`. A
  switchboard keeps the build it started with until it restarts, and in its own systemd scope it
  outlives the session that started it. This fixes itself: see [Updates](#updates). **"…not this
  plugin's Y; run /teleclaude restart"** means it is newer (or another build of the same version),
  which a session leaves alone.

The owner's Telegram `/status` also shows the build and uptime.

For scripts, `node <plugin>/dist/ctl.mjs health --bot=<bot>` prints a JSON report of named checks
and exits 0 (ok), 1 (degraded) or 2 (down; also when no switchboard runs):

| Check                        | Fails when                                                                 |
| ---------------------------- | -------------------------------------------------------------------------- |
| `polling` (down)             | the switchboard isn't polling Telegram (stopped by a conflict or an error) |
| `heartbeat` (degraded)       | no successful poll for over 75 seconds                                     |
| `telegram-errors` (degraded) | 5 or more Telegram API errors in the last 5 minutes                        |
| `store` (down)               | the message store doesn't answer                                           |
| `transcription` (degraded)   | transcription is configured but failed                                     |
| `event-loop` (degraded)      | the switchboard's event loop lags over a second (p99)                      |

## Common problems

- **"No switchboard is running" or messages stop arriving.** The session is not attached. After a
  switchboard restart or a plugin reload (a plugin update, or editing the plugin during development) a
  session that was attached attaches again by itself ("reconnected to … after a switchboard restart" or
  "… after a plugin reload", and the bot's [status board](messages.md#the-status-board) notes
  "Attached to … (reconnected)."), with its project
  commands and delegation, unless another session attached in the meantime. The same goes for a
  restart of the session itself (Claude Code restarted, or a remote-control service): each bot's
  store records which session was attached last and how that ended, and a session whose
  attachment only dropped attaches again when it starts ("reconnected to … after this session
  restarted"), however long ago that was, with what it had changed while attached (watched tags,
  delegation, widget handlers), which the store keeps for it. This covers that session only, not a
  new one. A disconnect or a take-over leaves it detached for good, and drops those changes: run `/teleclaude connect` (any session can
  always take a bot over). A switchboard stays up with no session attached; one that was stopped
  starts again on the next connect, or by its service ([A bot without
sessions](running-as-a-service.md#a-bot-without-sessions)).
- **After updating teleclaude, or when the switchboard misbehaves:** `/teleclaude restart [bot]`. It
  asks the running switchboard to stop (the status board notes "Restarting (requested by …)."), or stops it
  by signal if it does not answer, starts a fresh one with the current build and attaches this
  session again, with its project commands and delegation. It works after a plugin reload too.
  A session that is not attached to the bot only restarts it and stays detached: the sessions
  attached there start the fresh switchboard and attach again by themselves.
  From Telegram, the owner sends
  [`/restart_switchboard`](command-reference.md#in-telegram-the-bots-own-commands) in their private
  chat with the bot; the attached sessions' bridges start the new switchboard, and the chat says
  when it is back.
- **"cannot start the bridge", or "the bridge for <bot> did not come up; check the toast or the
  switchboard log".** The session's bridge couldn't start; under a service (systemd or launchd) it's
  almost always `node` missing from the service's `PATH`. A session run by the teleclaude runner
  keeps running unattached, and the runner's log and a notice in the session's topic say so. See
  [Running as a service](running-as-a-service.md#the-teleclaude-runner-on-macos).
- **`/teleclaude resume` says the session isn't attached.** Polling is back, but messages go
  nowhere until you run `/teleclaude connect`.
- **"Polling stopped" (conflict).** Another program polls the same bot token (another machine, a
  webhook, a second tool). The switchboard stops instead of fighting over the bot and tells the attached
  session. Stop the other program, then `/teleclaude resume`.
- **"Polling stopped" (unauthorized).** Telegram rejected the token: it was revoked or mistyped.
  Update `api-key` and reconnect.
- **The bot ignores group messages.** It only takes mentions and replies to its own messages, from
  you or users with group access. To see other group messages at all, disable its privacy mode in
  BotFather (`/setprivacy`).
- **A group became a supergroup** (turning on topics, for one, does that) **and got a new id.**
  Telegram tells the bot, and the switchboard moves what it kept of the group (history, kept and
  pinned messages, polls, watches, timers, dialogues and so on) to the new id, once, and sends you
  a message in your private chat with the group's title, the old and the new id, and the places in
  the bot's config that still name the old id. It never rewrites the config: change those entries
  to the new id yourself. A message sent to the old id meanwhile goes to the new one.
- **No reactions from a group.** Telegram reports reactions in groups only to administrators.
- **A stale lock.** Each bot has a lock file next to its log. A lock left by a process that no
  longer runs is detected and replaced on the next start; there is nothing to delete by hand.
- **"written by a newer teleclaude (schema N)".** The bot's database was upgraded by a newer
  version and an older one is running now. Update the plugin (`claude plugin update
  teleclaude@teleclaude`), or restore a backup of `~/.local/share/teleclaude/<bot>.sqlite` made
  before the upgrade.
- **The config is refused.** The error names the key. The file must be readable by you alone
  (`chmod 600`). An error in one bot's section sets only that bot aside (the others run); one in
  the shared keys refuses the file.

## Where the switchboard runs

A bot's switchboard is shared by every session that uses the bot and outlives them. On Linux with
systemd, the session that first needs it starts it in a transient systemd scope of its own,
`teleclaude-switchboard-<bot>.scope` (the bot name escaped as `systemd-escape` does, so `my-bot`
becomes `my\x2dbot`). Without it, a switchboard stays in the cgroup of whichever service started it
(a `claude remote-control` unit, say), and restarting that service stops it too, along with any
other project's bot it happened to start.

- **See it:** `systemctl --user status 'teleclaude-switchboard-<bot>.scope'`, or
  `systemctl --user list-units 'teleclaude-switchboard-*'`. `/teleclaude status` says when the switchboard
  runs in its own scope.
- **Nothing to install:** systemd creates the scope when the switchboard starts and removes it when the
  switchboard exits (`/teleclaude restart`, an upgrade). Its output still goes to the bot's log file
  and its OpenTelemetry files, not the journal.
- **Fallback:** where systemd isn't running (macOS, containers) or `systemd-run` fails, the switchboard
  starts directly, as before; the reason is noted in the bot's log file.
- **Turning it off:** `switchboard: { scope: false }` at the top level of the config, or under a bot.
- **After you log out:** the user's systemd manager stops everything of yours, switchboards included,
  unless lingering is on: `loginctl enable-linger`.
- **Its environment:** a switchboard starts with only what it needs (paths, locale, XDG and proxy
  settings, `TELECLAUDE_*`, `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, pip and Hugging Face
  settings), never the starting session's own variables or tokens.

## Updates

A switchboard runs the build it was started with, whichever session started it. When a session on a
newer build connects to a switchboard on an older one, it replaces it: it asks the switchboard to restart
(as `/teleclaude restart` does), and starts its own build. The bot notes it in its status
message ("Restarting: updating to 0.1.59 (…) (requested by …)."), sessions connected to it see a
toast, and the switchboard's log and OpenTelemetry log (`switchboard.shutdown`, with the reason) record
it. The session that was attached attaches again by itself.

- **Newer only.** The version is compared first; for two builds of the same version (another
  release commit), the one installed last wins, once. A session on an older build never replaces a
  newer switchboard: it keeps working with it. So it settles after one restart, never a loop. A
  session gives up after three restarts that still leave an older switchboard (another old session
  keeps starting its own); `/teleclaude restart` from a session on the new build fixes that once
  the old sessions are gone.
- **Starting picks the newest installed build.** When no switchboard answers, the session (or
  runner) that starts one starts the newest teleclaude installed where its own build came from
  (Claude Code's installed plugin, or the installation script's `current`) when that is newer than
  its own, so an older session that wins the race after a restart doesn't start a build that
  refuses a config written for the newer one. A checkout (`--plugin-dir`) starts its own build.
- **Never stopped for one that can't start.** A restart, or a newer session replacing an older
  switchboard, first reads the bot's config as it is now; if that build refuses it, the running
  switchboard is left alone and the refusal says why, naming the newer installed build when there
  is one (restart the session on it).
- **Not mid-task.** If the switchboard is transcribing voice notes, installing transcription, or
  waiting on a permission prompt, the session waits until it is done (looking again every 30
  seconds, for 15 minutes at most) before replacing it.

What a restart keeps and what it loses:

- **Kept** (in the store): messages and history, open polls and their timers, widgets, admin
  actions waiting for confirmation, the attachment (the session attaches again with its project
  commands, delegation and tag watches). Messages sent to the bot while it restarts wait at
  Telegram and arrive when the new switchboard polls.
- **Lost** (in memory only): voice notes queued for transcription (ask again), an unanswered
  permission prompt (the prompt stays in the app; answer it there), the "typing…" indicator, and
  the metrics, which start from zero.

## After the rename to switchboard and runner

Earlier releases called the switchboard the **sidecar** and the runner the **wrapper**, in the
code, the config keys, the logs and the systemd scopes. This release uses the new names
everywhere and accepts no old ones: a config with `sidecar:` or a bot's `wrapper:` is refused
with an error that names `teleclaude migrate`. Run it once after updating:

```sh
teleclaude migrate --dry-run   # what it would change
teleclaude migrate             # change it
```

It renames the old keys (`sidecar:` to `switchboard:`, at the top and in a bot's section; a bot's
`wrapper:` to `runner:`) in the central config, `managed-bots.yaml` and every bot's settings file,
changing only the keys, so comments and layout stay, and writes a backup of each file it changes
(`<file>.bak-<time>`). It checks the runner configs you name (`teleclaude migrate
path/to/.teleclaude.yaml`, or a project folder) and those of the central config's `projects`, renames
the runner's state files (`~/.local/state/teleclaude/wrapper-*.json` to `runner-*.json`), stops a
sidecar still running for one of your bots and any `teleclaude-sidecar-*.scope` left, and removes a
stale lock or socket. It prints each change; `--no-stop` leaves running processes alone. Running it
again changes nothing.

You don't have to stop anything by hand: a session that starts the switchboard, and the
switchboard itself, stop an old sidecar of the same bot first (it would otherwise keep the bot and
speak the old protocol), and the bot's log says so ("stopped the old sidecar of …"). A runner takes
over its state file under the old name by itself. What changes outside teleclaude: the systemd
scope is `teleclaude-switchboard-<bot>.scope`, the bundle `dist/switchboard.mjs`, the
OpenTelemetry service `teleclaude-switchboard`, and a runner session's variable `TELECLAUDE_RUNNER`;
update scripts and dashboards that name the old ones.

## `/teleclaude` is missing, or says teleclaude could not start

The plugin records every session start as one JSON line in
`~/.local/state/teleclaude/plugin-start.log` (the last 50 starts): the steps it got through,
which environment variable _names_ the engine passed (never their values), where it found the
plugin folder and the session id, the plugin version, and what failed.

- `/teleclaude` is registered first, so it exists even when a later step fails; it then answers
  with the failure instead of running.
- The plugin folder normally comes from `CLAUDE_PLUGIN_ROOT`. Without it, the plugin uses the
  installed copy listed in `~/.claude/plugins/installed_plugins.json`, or the link
  `~/.local/share/teleclaude/plugin` if a service loads teleclaude from there (`rootFrom` says
  which).
- The session id normally comes from `CLAUDE_CODE_SESSION_ID`, else from the engine
  (`sessionIdFrom`).
- No line at all for a session start means the plugin's code did not run there (only its skill
  was loaded); check that the plugin is enabled for that kind of session.

### Remote Control sessions

In sessions started with `claude remote-control` (and other app-driven sessions), the app may not
list `/teleclaude` even though the plugin started fine (its startup line says `"ok": true`): such
clients seem to read the command list once, before the plugin's startup registers the command. The
plugin registers it again on the first turn and a few seconds after startup (lines with
`"refreshed"`), which may make it appear.

Either way, you can **ask the session** in plain words: "connect to questodo_bot", "disconnect",
"restart the bot", "what's the bot's status". The session has tools for these (`connect`,
`disconnect`, `restart`, `status`) that do exactly what the `/teleclaude` subcommands do; "reload
the bot's config" is the `restart` tool's `reload` action, `/teleclaude reload`.

## Transcription

- `/teleclaude transcription status` shows the state of the managed environment: missing,
  installing, ready, or failed with the reason.
- **"python3-venv" missing:** the install needs Python's `venv` module; on Debian and Ubuntu,
  `sudo apt install python3-venv`, then `/teleclaude transcription install`.
- **A failed install** is not retried in a loop; fix the cause and run
  `/teleclaude transcription install`, or restart the switchboard.
- **The folder is refused:** teleclaude installs only into a missing or empty folder, and uninstalls
  only a folder it created (it carries a marker file). Point `venv` elsewhere or empty the folder.
- **Slow or failing transcriptions:** check the switchboard log for the command's error. On a machine
  without a GPU, choose a smaller model (`model: small`); see [Transcription](transcription.md).

## The switchboard's logs

Besides the runtime log (crashes and warnings as text), the switchboard writes structured
OpenTelemetry logs to `~/.local/state/teleclaude/otel/<bot>.logs.jsonl` (macOS:
`~/Library/Logs/teleclaude/otel/`). A session can read them with the `logs` tool, and
`/teleclaude logs` shows the last hour at a glance. See [Observability](observability.md).

## Metrics

`node <plugin>/dist/ctl.mjs metrics --bot=<bot> --format=prometheus` prints the switchboard's
counters and gauges for a quick look: Bot API calls by method and outcome
(`teleclaude_telegram_requests_total`), 429s and the `retry_after` they asked for, why polling
stopped, IPC requests by type and error code, how late updates arrive, queue sizes and memory.
Without `--format` it prints the same as one JSON line. The switchboard also writes them every 30
seconds to `<bot>.metrics.jsonl` next to its logs; with `telemetry.traces: true` it records
spans for each update and request in `<bot>.traces.jsonl`. See
[Observability](observability.md#metrics).
