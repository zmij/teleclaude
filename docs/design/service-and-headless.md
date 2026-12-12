# Running as a service, and the headless wrapper: design

Status: proposed. Issues [#201](https://github.com/zmij/teleclaude/issues/201) (setup),
[#202](https://github.com/zmij/teleclaude/issues/202) (wrapper POC),
[#203](https://github.com/zmij/teleclaude/issues/203) (conversion layer).

Today a session runs as a service the way [Running as a service](../running-as-a-service.md)
describes: you write a systemd unit or a launchd plist by hand, around `claude remote-control` or
an interactive `claude` in a detached `screen`. That works for the maintainer and is out of reach
for anyone who doesn't already know systemd. This document proposes two things:

1. **A guided setup** that does those steps for you.
2. **A second service variant, the headless wrapper:** teleclaude itself is the service, and it runs
   Claude Code headless with JSON on stdin and stdout. The wrapper sees everything the harness says
   and can answer for the person, which opens a direct Telegram ↔ harness path: your DMs become the
   session's input, its answers come back as DMs, its questions arrive as buttons and its
   permission requests as Allow/Deny.

## Goals and non-goals

Goals:

- Someone who can make a Telegram bot with BotFather can get a session running as a service by
  answering a few questions.
- A headless session needs no terminal, no `screen`, and no app to unblock it.
- The owner can hold a whole conversation with the session from Telegram, including its questions
  and permission requests.

Non-goals: Windows services; running several owners' sessions through one wrapper; replacing
remote control (it stays the variant for people who use the Claude app).

## 1. Guided setup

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
5. **The project.** Which folder, which variant (remote control, or the headless wrapper of
   section 2), which permission mode (default `acceptEdits` with the permission relay on). Trust
   the folder once: the script runs `claude` there and asks the person to accept the prompt.
6. **The service.** Linux: a systemd user unit `teleclaude-<project>.service`, `daemon-reload`,
   `enable --now`, and `loginctl enable-linger` (asks for sudo, explains why, can be skipped).
   macOS: a launch agent `com.teleclaude.<project>.plist`, `bootstrap` and `kickstart`, and the
   advice about sleep.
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

## 2. The headless wrapper (POC)

### What the harness offers

Claude Code runs headless with `-p` ([Run Claude Code
programmatically](https://code.claude.com/docs/en/headless)):

- **`--input-format stream-json`**: user messages arrive as JSON lines on stdin, and the session
  lives as long as stdin stays open. A message sent while Claude is working is queued and runs as
  its own turn.
- **`--output-format stream-json --verbose`**: every event (system init, assistant messages, tool
  calls and results, the final `result` of each turn) comes out as a JSON line;
  `--include-partial-messages` adds token-level deltas.
- **`--permission-prompt-tool mcp__<server>__<tool>`**: a tool call that needs approval is decided
  by that MCP tool; without one, or a `PermissionRequest` hook, it is denied.
  `--permission-prompts none` denies instead of waiting.
- **`--resume <id>` / `--continue`, `--session-id <uuid>`**: the conversation survives restarts.
- Plugins load as usual; `--bare` skips them, so never use it here.

The [Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) wraps the same harness with a
typed API: streaming input, `interrupt()`, and a `canUseTool` callback that receives both
permission requests and `AskUserQuestion` questions
([Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)).

**Decision for the POC: the CLI with stream-json, not the SDK.** It needs no new dependency, runs
under the person's existing Claude Code login, and loads the installed plugin exactly as their
other sessions do. Whether to move to the SDK (for `canUseTool` and `interrupt()`) is an open
question for phase 3; the conversion layer is written against our own event types, so either can
sit under it.

### The POC

A new entry point, `dist/wrapper.mjs`, run by the service instead of `claude`:

1. Starts `claude -p --input-format stream-json --output-format stream-json --verbose
   --permission-mode <mode> [--resume <id>]` in the project folder, with `TELECLAUDE_BOT` set.
2. On the first start, writes one user message: `/teleclaude connect`. The plugin attaches the
   session to the bot exactly as in an interactive session; from then on Telegram messages reach
   the session the way they do today (the plugin submits them between turns).
3. Reads stdout to the end (closing it early can stop background commands), keeps the session id
   from the `system/init` event in `~/.local/state/teleclaude/wrapper-<project>.json`, and logs
   events at debug level without message text.
4. **Supervises:** when `claude` exits, starts it again with `--resume <id>` after a back-off
   (5 s, doubling to 5 min); the plugin reattaches the resumed session by itself. SIGTERM to the
   wrapper closes stdin, waits for the current turn up to a timeout, then stops `claude`.

What the POC must answer, live:

- Do prompts the plugin submits between turns start turns in a `-p` stream-json session? (The
  service guide lists this as untested.) If not, the wrapper delivers Telegram messages itself as
  stdin user messages, which is phase 3's first step anyway.
- Does `/teleclaude connect` as a stdin message run the plugin's command?
- Does the session stay idle and alive between messages for hours?

The setup of section 1 offers the wrapper as the "headless" variant, replacing the `screen` recipe.

## 3. The conversion layer

Once the wrapper owns the session's stdin and stdout, it can talk to Telegram directly, and the
owner's private chat becomes the session's terminal:

| Harness (stream-json)                            | Telegram                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| user message in                                  | the owner's DM (text, voice transcript, files as paths)                                |
| assistant text out                               | a DM, streamed as an edited draft, split at Telegram's 4096 characters, Markdown kept  |
| tool calls and results                           | a short progress line ("✏️ editing src/app.ts", "▶️ pnpm test"), edited in place       |
| `AskUserQuestion`                                | a message with one button per option, plus "Other…" that takes the next DM as the text |
| permission request (prompt tool or `canUseTool`) | the existing relay's Allow/Deny message, answered from Telegram                        |
| turn `result`                                    | the draft finalised; errors and cost summary if configured                             |
| owner's `/stop`                                  | interrupt the turn                                                                     |

Relation to what exists:

- **Today's path stays** for interactive and remote-control sessions: the plugin's bridge delivers
  messages as prompts and the session answers with the `send` tool. In the wrapper, the transcript
  itself is the answer, so the session doesn't need to call `send` for the owner's DMs (the skill
  says so when it runs under the wrapper). Group messages, tags, polls, apps and every other
  feature keep going through the plugin and its tools: the wrapper only takes over the owner's
  private chat.
- **The permission relay moves into the wrapper** for wrapped sessions: the wrapper is the
  `--permission-prompt-tool` (or `canUseTool`), so there is one place that asks, and no race with an
  app that isn't there. Interactive sessions keep the plugin's relay.
- **The sidecar stays the only thing that talks to Telegram.** The wrapper is a sidecar client like
  the bridge: it gets the owner's DMs as events and sends through the sidecar, so access checks,
  rate limits and the store are unchanged.

Security:

- **Owner only, by default.** Only the owner's private chat is the session's input; everything else
  reaches it as data through the plugin, as now. Other people never get the wrapper's direct path.
- **Approvals can't be spoofed:** a permission answer counts only as a press of that request's
  button by the owner, matched to the pending request id, never as text.
- **Rate and size limits** on what goes in (a flood of DMs is queued, not run in parallel) and out
  (progress edits are throttled to stay inside Telegram's limits).
- **Secrets:** tool output can contain anything. Progress lines show tool names and short
  arguments, never output; full output only on request, and never for tools whose output the
  config marks as sensitive.

## 4. Phases

| Phase          | Contents                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Setup       | [#201](https://github.com/zmij/teleclaude/issues/201): checks, bot, owner discovery, plugin, unit or agent, status/update/uninstall.               |
| 2. Wrapper POC | [#202](https://github.com/zmij/teleclaude/issues/202): `wrapper.mjs`, connect on first start, resume, supervision; the live answers above.         |
| 3. Conversion  | [#203](https://github.com/zmij/teleclaude/issues/203): DMs in, transcript out, questions as buttons, permissions as Allow/Deny, progress, `/stop`. |

Phases 1 and 2 are independent; setup offers the wrapper once it exists.

## Open questions

1. **Setup's form:** a Node script shipped with releases (needs Node first, which the plugin needs
   anyway), or a shell one-liner that installs Node too?
2. **CLI or Agent SDK under the wrapper** for phase 3: the SDK gives `canUseTool` and
   `interrupt()` directly; the CLI keeps us dependency-free and on the person's own login.
3. **Where the transcript goes:** the owner's main DM, or a dedicated topic in it (threaded DMs) so
   the session's chatter doesn't bury everything else?
4. **How much of the tool activity to show** by default: none, one edited progress line, or a line
   per tool?
5. **Several projects:** one bot per project (today's advice), or one bot with a topic per wrapped
   session?
