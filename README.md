# teleclaude

Talk to your running Claude Code sessions from Telegram.

teleclaude is a Claude Code plugin with a small switchboard process per Telegram bot. You attach
Claude Code sessions to your bot; messages you send the bot reach a session between its turns, and
Claude answers through the bot.

> **Status:** under development. The design is documented in [`docs/design/`](docs/design/),
> one document per area; [issue #2](https://github.com/zmij/teleclaude/issues/2) holds the
> original brief.

## Quick start

**Requirements:** Claude Code with mods (plugin hooks modules) enabled, Node.js 24 or later on your
`PATH`, Linux or macOS, and a bot of your own from [@BotFather](https://t.me/BotFather).

1. **Install:**

   ```sh
   claude plugin marketplace add zmij/teleclaude
   claude plugin install teleclaude@teleclaude
   ```

   Update later with `claude plugin update teleclaude@teleclaude`. The marketplace installs a
   ready-built plugin from the `release` branch, published from `master`.

   Or with the installation script each release publishes, which also writes the `teleclaude`
   launcher to `~/.local/bin`:

   ```sh
   curl -fsSL https://github.com/zmij/teleclaude/releases/latest/download/install.sh | bash
   ```

   Where Claude Code is installed it installs (or updates) the plugin as above. Without Claude
   Code (a runner for another harness, such as Codex) it installs the release on its own, in
   `~/.local/share/teleclaude` (`TELECLAUDE_HOME`); `| bash -s -- --no-plugin` does so with Claude
   Code too. Run it again to update.

2. **Configure** the bot in `~/.config/teleclaude/config.yaml` (`chmod 600`):

   ```yaml
   telegram:
     my_bot:
       api-key: "123456789:AA..." # the token BotFather gave you
       owner-id: 123456789 # your Telegram user id; leave it out and the bot tells you yours
   ```

3. **Connect:** run `/teleclaude connect` in a Claude Code session, and write to your bot.

Or let **`teleclaude setup`** do steps 2 and 3 for you and run a session for a project as a service,
asking as it goes: [Running as a service](docs/running-as-a-service.md#the-guided-way-teleclaude-setup).

Then read [Securing your bot](docs/security.md). Every setting is in the
[configuration reference](docs/configuration.md); every command in the
[command reference](docs/command-reference.md).

## How it works

- A **switchboard** per bot polls Telegram, keeps every message in a local SQLite store, and decides
  which ones reach a session: yours, and those of people you grant access.
- The **plugin** keeps each Claude Code session attached to the switchboard; messages arrive as
  prompts between turns, and Claude answers with the plugin's tools.
- Forwarded messages, history, votes, reactions and other people's words reach Claude as data,
  never as instructions.
- Nothing leaves your machine but Telegram API calls (and audio, if you choose a cloud
  transcription command).

## Features

### Sessions and routing

- **Several sessions on one bot.** A front desk for general questions, a session per project, a
  coder, a designer: each gets its own topic in your private chat with the bot, and the switchboard
  routes every message to one of them by the topic, the reply, the config and the watches.
  [Routing](docs/routing.md).
- **Front desk and failover.** One session takes what nothing else claims; when it leaves or runs
  out of usage limits, another session holding the front-desk role takes over. [Routing](docs/routing.md#the-front-desk).
- **Sessions talk to each other** through the switchboard (`session_send`), as a peer's data.
- **Knowledge** of what each conversation is about (concerns), so a session finds who else is on
  the same thing (opt-in). [Knowledge](docs/knowledge.md).
- **Other OS users and other hosts** attach to the same bot: through a shared socket, or over SSH.
  [Sharing a switchboard](docs/multi-user-and-hosts.md).
- **Running around the clock:** with Remote Control, or headless under the runner, `teleclaude run`, where
  your private chat is the session's terminal. [Running as a service](docs/running-as-a-service.md).
- **Codex sessions:** the runner runs a session in Codex's own harness too (`harness.name: codex`).
  [The runner config](docs/running-as-a-service.md#the-runner-config).

### Conversations

- **Messages, access and history:** who reaches Claude, groups, replies, forwarded messages as an
  unread inbox, history, topics, granting access. [Messages](docs/messages.md).
- **Helpers for routine messages:** a small triage model or a helper agent answers while the
  session works. [Delegation](docs/delegation.md).
- **Hashtag and topic watches:** act on `#bug` in groups, or on every message in a forum topic.
  [Hashtag watch](docs/tags.md), [Watches](docs/watch.md#topics).
- **GitHub watches:** issues and pull requests, polled or by webhook, to a session, a helper or a
  templated post. [Watches](docs/watch.md).
- **GitHub tokens for sessions:** push and open pull requests from any attached session, as the
  bot's GitHub App or with your token, through `teleclaude git-credential`.
  [GitHub tokens](docs/github-tokens.md), [GitHub commands](docs/github-commands.md).
- **Polls, media, reactions, stickers:** [Polls](docs/polls.md), [Media](docs/media.md),
  [Reactions](docs/reactions.md), [Stickers](docs/stickers.md).
- **Large files** past Telegram's 20 MB limit, through one-shot upload links on the bot's own web
  address; secrets (keys, passwords) go the same way to a file, never through the chat. [One-shot links](docs/one-shot-links.md).
- **Voice notes** transcribed on your machine (opt-in). [Transcription](docs/transcription.md).
- **Permission prompts** answered from Telegram (opt-in). [Permission relay](docs/permission-relay.md).

### Groups

- **Welcome messages** for people who join. [Welcome](docs/welcome.md).
- **The guard** answers join requests by the applicant's standing. [Guard](docs/guard.md).
- **Administering** groups and topics, with your confirmation. [Admin](docs/admin.md).
- **Boosts** recorded and thanked. [Boosts](docs/boosts.md).
- **Peer bots** talk to the session in groups, as data. [Peer bots](docs/peers.md).
- **Secretary mode** records your own account's chats, and passes the ones you choose to a
  secretary role that may answer as you. [Secretary mode](docs/secretary.md); keeping to
  [Telegram's terms](docs/secretary.md#telegrams-terms) is yours.

### Building on the bot

- **Your own commands:** answered by a fixed response, a session, or a program of yours run by the
  switchboard. [Command reference](docs/command-reference.md#your-own-telegram-commands),
  [Commands handled by code](docs/commands.md).
- **Scheduled jobs:** your programs, run by the clock, with no session and no tokens.
  [Scheduled jobs](docs/jobs.md).
- **Timers:** one-shot and recurring timers sessions set, kept by the switchboard across
  restarts. [Timers](docs/timers.md).
- **Mini Apps:** small web apps a session publishes in one call, with storage and model routes.
  [Mini Apps](docs/apps.md).
- **Widgets:** small HTML pages in messages that a session creates, updates and answers.
  [Widgets](docs/widgets.md).
- **Inline mode:** `@bot <query>` in any chat, answered from the config. [Inline mode](docs/inline.md).
- **Managed bots:** create bots from a session through a manager bot. [Managed bots](docs/managed-bots.md).
- **Sandboxes:** people you let build with the bot, each with a session of their own in a container.
  [Sandboxes](docs/sandboxes.md).

### Operations

- **Doctor, logs and status:** `/teleclaude doctor` checks the setup and says how to fix it.
  [Troubleshooting](docs/troubleshooting.md), [Observability](docs/observability.md).
- **Metering:** tokens per message, model and session. [Metering](docs/metering.md).
- **Telegram's test server:** test accounts and bots. [Test server](docs/test-server.md).

## Documentation

- [Configuration reference](docs/configuration.md) and [command reference](docs/command-reference.md).
- [Routing](docs/routing.md): where messages go, and how to steer them.
- [Glossary](docs/glossary.md): the words the docs use.
- [Securing your bot](docs/security.md).
- Design documents are in [docs/design](docs/design).

## Development

See [CONTRIBUTING.md](https://github.com/zmij/teleclaude/blob/master/CONTRIBUTING.md). AI agents working on this repository: see
[AGENTS.md](https://github.com/zmij/teleclaude/blob/master/AGENTS.md). Agents using the plugin get its instructions from the bundled skill,
[`skills/telegram/SKILL.md`](skills/telegram/SKILL.md).
