# Running Claude Code as a service with teleclaude

This guide sets up a computer so that a Claude Code session for a project is always available,
reachable from the Claude app or claude.ai, and able to talk to you through your Telegram bot.
It covers Linux (systemd user services) and macOS (launchd agents).

The pieces:

- **`claude remote-control`** runs in the project directory as a long-lived server. You open its
  sessions from claude.ai/code or the Claude mobile app.
- **The teleclaude plugin** is loaded into each of those sessions. It starts the bot's sidecar on
  demand; `/teleclaude connect` attaches a session to the bot.
- **One service per project.** Each service sets which bot its sessions use, so two projects can
  use two different bots on the same machine.

## 1. Prerequisites

1. **Claude Code**, installed for your user (`~/.local/bin/claude` with the native installer) and
   logged in with a Claude account that has a subscription: run `claude` once interactively.
2. **Trust each project folder once.** Run `claude` in the project directory and accept the trust
   prompt; a service has no terminal to ask on.
3. **Node.js 24 or later.** Any installation works; the service only needs to find `node` on its
   `PATH`. With [fnm](https://github.com/Schniz/fnm): `fnm install 24 && fnm default 24`.
4. **A Telegram bot** and the teleclaude configuration, `~/.config/teleclaude/config.yaml`; see the
   [configuration reference](../README.md#configuration-reference) and
   [Securing your bot](../README.md#securing-your-bot).

## 2. Install the plugin

```sh
claude plugin marketplace add zmij/teleclaude
claude plugin install teleclaude@teleclaude
```

This installs a ready-built plugin for your user, so every service picks it up; a session starts
nothing until you run `/teleclaude connect` in it. To update later, run
`claude plugin update teleclaude@teleclaude` and restart the services.

To run a development checkout instead, build it (`pnpm install && pnpm build`) and point the
service at it with `Environment=CLAUDE_CODE_PLUGIN_DIRS=/path/to/teleclaude` (Linux) or the
same key under `EnvironmentVariables` (macOS), rather than installing from the marketplace.

## 3. Linux: a systemd user service

Create `~/.config/systemd/user/claude-myproject.service`:

```ini
[Unit]
Description=Claude Code Remote Control (myproject)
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

Then enable and start it:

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

## 4. macOS: a launchd agent

Create `~/Library/LaunchAgents/com.example.claude-myproject.plist` (replace `alice` and the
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

A launch agent runs while you are logged in. Keep the Mac awake for as long as you want to reach
the session (for example with _Prevent automatic sleeping when the display is off_ on a power
adapter, or `caffeinate`).

## 5. Attach a session to the bot

1. Open the project's session from claude.ai/code or the Claude app.
2. Run `/teleclaude connect`. The bot tells you in Telegram that the session is attached.
3. Message the bot. The message appears as a toast and reaches Claude once its current turn ends;
   Claude replies through the bot, in the same chat and thread.

`/teleclaude status` shows the bot, whether its sidecar is polling and which session is attached;
`/teleclaude disconnect` detaches. Connecting another session takes the bot over from the previous
one. If another program starts polling the same bot, teleclaude pauses and tells the attached
session; `/teleclaude resume` takes the bot back.

## 6. Restarts and upgrades

Restarting the service ends its running sessions; the conversations are kept, and a session
continues when you next message it from the app. Attachment does not survive a restart: run
`/teleclaude connect` again. The bot's sidecar exits on its own 15 minutes after the last session
disconnects and starts again when a session needs it.

## Troubleshooting

- **No `/teleclaude` command:** check that the plugin is installed (`claude plugin list`) and
  that the service was restarted afterwards.
- **"cannot start the bridge":** `node` is not on the service's `PATH`.
- **Wrong bot, or "several bots are configured":** set `TELECLAUDE_BOT` in the service, or map
  the project under `projects` in `config.yaml`.
- **Sidecar problems:** its log is `teleclaude/<bot>.log` in `$XDG_RUNTIME_DIR` on Linux, or in
  `$TMPDIR/teleclaude-<uid>/` on macOS; see [Troubleshooting](troubleshooting.md).
