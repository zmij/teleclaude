# Guided service setup: design

Status: built as `teleclaude setup`
([Running as a service](../running-as-a-service.md#the-guided-way-teleclaude-setup)), with step 6
as `teleclaude service`. Issue [#201](https://github.com/zmij/teleclaude/issues/201).

As built, it differs from the proposal below in these points: it is the runner's `teleclaude setup`
(run once from the installed plugin's `bin/`, then from the launcher it writes), not a separate
`setup.mjs`; it waits for the owner's `/start` until it comes or Ctrl-C, with no two-minute limit;
it sets up the runner variant only (Remote Control stays `teleclaude service install
--remote-control`); it writes the session's runner config to
`~/.config/teleclaude/services/<name>.yaml`; it doesn't ask about Codex models; and there is no
`setup restart`, `setup update` or "running" message to the owner yet (`teleclaude service
restart`, `claude plugin update` and the bot's status board serve).

Today a session runs as a service the way [Running as a service](../running-as-a-service.md)
describes: you write a systemd unit or a launchd plist by hand, around `claude remote-control` or
an interactive `claude` in a detached `screen`. That works for the maintainer and is out of reach
for anyone who doesn't already know systemd. This document proposes **a guided setup** that does
those steps for you.

A second service variant, where teleclaude itself is the service and runs Claude Code headless, is
designed separately in [The runner](headless-runner.md); the setup offers it as the
"headless" variant once it exists.

## Goals and non-goals

Goals:

- Someone who can make a Telegram bot with BotFather can get a session running as a service by
  answering a few questions.

Non-goals: Windows services; replacing Remote Control (it stays the variant for people who use the
Claude app).

## The setup

A `setup` command shipped with releases, run as `node <plugin>/dist/setup.mjs` or, once the plugin
is installed, `/teleclaude setup` for the parts that don't need a terminal. It walks through:

1. **Checks.** Claude Code installed and logged in (`claude --version`, and a hint to run `claude`
   once if not); Node 24+ on `PATH` (and where it is, so the service gets the same `PATH`);
   `systemctl --user` or `launchctl` present. Each failure says what to do, in one sentence.
2. **The bot.** Ask for the token from BotFather (read without echo), check it with `getMe`, and
   write the bot into `~/.config/teleclaude/config.yaml` (created with mode 600; an existing file is
   edited in place, never overwritten, with a backup). The token is never printed back.
3. **The owner.** "Send /start to @your_bot now": the script polls `getUpdates` for up to two
   minutes, shows the name of whoever wrote, asks "Is this you?", and writes their id as `owner-id`.
   No numeric ids to look up.
4. **The plugin.** `claude plugin marketplace add zmij/teleclaude` and `claude plugin install
   teleclaude@teleclaude`, skipped when already installed.
5. **The project.** Which folder, which variant (Remote Control, or the
   [runner](headless-runner.md)), which permission mode (default `acceptEdits` with the
   permission relay on). Trust the folder once: the script runs `claude` there and asks the person
   to accept the prompt.
6. **The service.** Linux: a systemd user unit `teleclaude-<project>.service`, `daemon-reload`,
   `enable --now`, and `loginctl enable-linger` (asks for sudo, explains why, can be skipped).
   macOS: a launch agent `com.teleclaude.<project>.plist`, `bootstrap` and `kickstart`, and the
   advice about sleep. **Built** as `teleclaude service install` (and `list`, `status`,
   `restart`, `uninstall`), which the setup will call. It prints the `enable-linger` command
   instead of running sudo itself.
7. **Done.** The bot sends the owner "Your session for <project> is running" with the status.

Also `setup status` (service state, the bot's status, the plugin's version), `setup restart`,
`setup update` (marketplace update, plugin update, restart the services the setup made), and
`setup uninstall <project>` (stops and removes the unit or agent; leaves config.yaml and the
conversation alone unless asked).

Rules: **idempotent** (running it twice changes nothing; a second project adds a unit), every file
it writes is listed at the end, **never prints secrets**, and every step can be skipped and done by
hand as the existing guide describes. It writes only under `~/.config`, `~/Library/LaunchAgents`
and `~/.config/systemd/user`, and runs `sudo` only for `enable-linger`, after asking.

Tests: the planning part (what to write, given what exists) is pure and tested with a fake
filesystem; the Telegram calls go through the existing fake `TelegramPort`.

## Phase

[#201](https://github.com/zmij/teleclaude/issues/201): checks, bot, owner discovery, plugin, unit
or agent, status/update/uninstall. Independent of the runner's phases; the setup offers the
runner once it exists.

## Decided questions

1. **Setup's form:** a Node script shipped with releases (the owner's decision). It needs Node
   first, which the plugin needs anyway.
2. **Several projects:** decided in [the runner's design](headless-runner.md#decided-questions):
   one bot per runner session, so the setup makes one unit and one bot per project.

## Open questions

None at the moment.
