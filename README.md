# teleclaude

Talk to a running Claude Code session from Telegram.

teleclaude is a Claude Code plugin with a small sidecar process per Telegram bot. You attach one
Claude Code session to your bot; messages you send the bot reach that session (after its current
turn), and Claude answers through the bot. It can also read chat history and forwarded messages,
react, run polls, exchange files, transcribe voice notes, and hand routine messages to cheaper
helpers while it works.

> **Status:** under development; the design is tracked in
> [issue #2](https://github.com/zmij/teleclaude/issues/2).

## How it works

1. A sidecar per bot polls Telegram, stores every message in a local SQLite database, and decides
   which ones reach Claude: yours, and those of people you grant access.
2. The plugin keeps each Claude Code session registered with the sidecar; `/teleclaude connect`
   attaches a session. Several sessions can attach to one bot:
   - One is the **front desk** and gets new messages. Sessions may declare themselves front-desk
     capable (`/teleclaude frontdesk on`, or the wrapper's `--front-desk`); the sidecar gives the
     role to a capable one with usage left (the least used), else to the oldest, and picks again
     when it leaves or runs out of its usage limits (with none left, its messages are held until
     one has). `/frontdesk` in a session's topic moves it by hand.
   - With two or more, your DM with the bot gets a **topic per session** (and a Status topic for
     the sidecar's notices).
   - Each session has a **name** unique among those attached (`-2`, or `@user` for another OS
     user's, when its folder's name is taken); `/teleclaude name <name>`, `/rename <name>` in its
     topic, or renaming its topic in Telegram renames it, and the name stays.
   - A session that restarts attaches again by itself, unless it disconnected or another session
     took its place.
   - Sessions on one bot can **message each other** through the sidecar (`session_send`); each
     takes the other's messages as a peer's data, never as your instructions.
3. Messages for the session arrive as prompts between turns; Claude answers with the plugin's tools.
4. Forwarded messages, history, votes and reactions are kept as data for Claude to read when asked,
   never as instructions.
5. Nothing leaves your machine except the Telegram API calls (and, if you choose a cloud
   transcription command, the audio you send it).

## Requirements

Claude Code with mods (plugin hooks modules) enabled, Node.js 24 or later on your `PATH`, Linux or
macOS, and a Telegram bot of your own, created with [@BotFather](https://t.me/BotFather).

## Quick start

1. **Install the plugin** from this repository's marketplace:

   ```sh
   claude plugin marketplace add zmij/teleclaude
   claude plugin install teleclaude@teleclaude
   ```

   or, inside Claude Code, `/plugin install teleclaude --marketplace zmij/teleclaude`. Updates arrive
   with `claude plugin update teleclaude@teleclaude`. The marketplace installs a ready-built plugin
   from the `release` branch, which is published automatically from `master`.

2. **Configure the bot** in `~/.config/teleclaude/config.yaml` (readable by you only:
   `chmod 600`):

   ```yaml
   telegram:
     my_bot:
       api-key: "123456789:AA..." # the token BotFather gave you
       owner-id: 123456789 # your numeric Telegram user ID (leave it out at first: see below)
   ```

   Don't know your id? Leave `owner-id` out: the bot starts in **setup mode** and answers anyone
   who writes to it with their own id and nothing else. Put yours in, then restart the sidecar.
   Everything else you can set is in the [configuration reference](docs/configuration.md).

3. **Connect:** start Claude Code in your project and run `/teleclaude connect`. Write to your bot.
   In a remote-controlled session where the app does not list `/teleclaude`, ask the session to
   connect ("connect to my bot"); it has a tool for it.

Then read [Securing your bot](#securing-your-bot). To keep a session reachable around the clock,
see [Running Claude Code as a service](docs/running-as-a-service.md), with remote control or
headless (driven only by Telegram). For headless, the plugin's `teleclaude run` keeps a `claude -p`
session running and attached to the bot, with your private chat as its terminal
(`/teleclaude install-cli` puts `teleclaude` on your PATH).

## Commands

In Claude Code:

| Command                                                      | What it does                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| `/teleclaude connect [bot]`                                  | Attach this session to a bot (beside any already attached)     |
| `/teleclaude disconnect [bot]`                               | Detach this session                                            |
| `/teleclaude connect [bot] takeover`                         | Connect as front desk, replacing a same-identity session       |
| `/teleclaude forget [bot]`                                   | Detach and drop this session's identity and what it held       |
| `/teleclaude status [bot]`                                   | The bot, its polling, the attached session, transcription      |
| `/teleclaude resume [bot]`                                   | Resume polling after another program took the bot              |
| `/teleclaude restart [bot]`                                  | Restart the bot's sidecar (a new build) and attach again       |
| `/teleclaude delegate [bot] [mode]`                          | Let triage or an agent handle routine messages                 |
| `/teleclaude undelegate [bot]`                               | Take the bot's messages back                                   |
| `/teleclaude frontdesk [bot] [on\|off]`                      | Whether this session may be the bot's front desk               |
| `/teleclaude name [name] [bot]`                              | The name this session goes by (its topic follows); kept        |
| `/teleclaude info [bot]`                                     | The bot's settings, polling, retention and the groups it knows |
| `/teleclaude logs [bot]`                                     | The sidecar log of the last hour, and its latest warnings      |
| `/teleclaude doctor [bot]`                                   | Check the setup, with a fix for each problem (every bot)       |
| `/teleclaude group <id or title> [bot]`                      | The bot's role and admin rights in a group, and its settings   |
| `/teleclaude transcription status\|install\|uninstall [bot]` | The voice transcription setup                                  |
| `/teleclaude transcription models [bot]`                     | The downloaded transcription models and the ones available     |
| `/teleclaude transcription download <model> [bot]`           | Download another model (switch with `transcribe.model`)        |
| `/teleclaude transcription remove-model <model> [bot]`       | Delete a downloaded model other than the configured one        |
| `/teleclaude bots`                                           | List the configured bots (names only) and the default          |
| `/teleclaude install-cli [remove]`                           | Put the `teleclaude` wrapper in `~/.local/bin` (or remove it)  |
| `/teleclaude help`                                           | A short usage summary                                          |

Without a bot name the commands use the project's bot (see
[which bot a session uses](docs/configuration.md#test-server-bots-projects-and-the-default-bot)).
A session can be connected to several bots at once.

In Telegram, the bot answers these itself, without involving Claude:

| Command                  | Who            | What it does                                                                           |
| ------------------------ | -------------- | -------------------------------------------------------------------------------------- |
| `/help`                  | anyone allowed | What the bot does and how to use it                                                    |
| `/status`                | anyone allowed | Whether a Claude session is connected, and which                                       |
| `/allow dm\|group\|both` | you, privately | On a forwarded message (or with a user id): grant access                               |
| `/revoke [dm\|group]`    | you, privately | Remove access the same way                                                             |
| `/users`                 | you, privately | Who has access                                                                         |
| `/info`                  | you, privately | The bot's settings and its rights in groups                                            |
| `/usage [range] [by]`    | you, privately | Tokens the sessions spent through the bot ([Metering](docs/metering.md))               |
| `/inline [on\|off]`      | you, privately | Inline mode on or off; sessions have the `inline` tool ([Inline mode](docs/inline.md)) |
| `/frontdesk`             | you, privately | In a session's own topic: make that session the front desk                             |
| `/rename [name]`         | you, privately | In a session's own topic: rename that session (and its topic); no name: show it        |

Your own Telegram commands come from `commands` in the config and from the project file; see
[Messages](docs/messages.md#the-bots-own-commands).

## Guides

- [Configuration reference](docs/configuration.md): every setting, by topic.
- [Messages, access and history](docs/messages.md): who reaches Claude, groups, replies, forwarded
  messages as an unread inbox, history, topics, contacts, granting access.
- [Peer bots](docs/peers.md): let other bots talk to the session in groups (Telegram's
  Bot-to-Bot Communication Mode), as data, with loop guards.
- [Managed bots](docs/managed-bots.md): create bots from a session through a manager bot
  (Telegram's Bot Management Mode); teleclaude configures them in `managed-bots.yaml`.
- [Hashtag watch](docs/tags.md): act on tagged messages (`#bug`) in groups, even ones that don't
  address the bot, in the session or through helpers; strangers' routes, moving tagged messages
  into a topic, per-tag retention, the history tag filter, and `tag_watch`.
- [Delegating routine messages](docs/delegation.md): triage and delegate helpers, instructions, the
  project file, and the route vocabulary every routing setting shares.
- [Welcome messages](docs/welcome.md): greet people who join a group, from settings or written by
  a helper, by their standing with the bot (needs Telegram's "send welcome messages" right).
- [Group boosts](docs/boosts.md): boosts recorded and shown in `info`; optional thanks to the
  booster and a notice to the owner.
- [The guard](docs/guard.md): answer requests to join a group (approve, decline or queue for you)
  by the applicant's standing, from settings or by a small model; answers Telegram's guard queries
  within their 10 seconds.
- [Watches](docs/watch.md): follow public GitHub repositories (issues and pull requests opened,
  closed, reopened, merged), polled without a token, and route each event to the session, a
  helper, or a templated post.
- [Administering groups and topics](docs/admin.md): what a session can do where the bot is an
  administrator, and the owner's confirmations (`confirm`).
- [Polls](docs/polls.md), [Media](docs/media.md), [Reactions](docs/reactions.md); buttons
  under the bot's messages, formatting, and editing or deleting the bot's own messages are in
  [Messages](docs/messages.md#buttons).
- [Widgets](docs/widgets.md): small HTML pages in messages that a session creates, updates and
  answers; a status dashboard example.
- [Stickers](docs/stickers.md): sticker files from pictures and GIFs (cut-out, outline), and the
  bot's own sticker sets.
- [Mini Apps](docs/apps.md): small web apps a session publishes in one call and people open from
  an entry link the bot sends; per-app storage and routes over it; permanent apps from the config;
  served on the webhook listener.
- [Inline mode](docs/inline.md): `@bot <query>` in any chat, answered from the config by keyword
  (fixed results, Mini Apps, a sticker set), for people with access only.
- [Commands handled by code](docs/commands.md): a bot command answered by a program of yours, run
  by the sidecar with access, rate and time limits, and an SDK to send, react, use buttons, keep
  data and hand tasks to a model. A worked example, `/cat`, walks through a complete one.
- [Transcribing voice notes](docs/transcription.md) (opt-in).
- [Permission prompts in Telegram](docs/permission-relay.md) (opt-in): answer Claude Code's
  permission prompts from Telegram while they stay open in the app; the first answer counts.
- [Running Claude Code as a service](docs/running-as-a-service.md): with remote control, or
  headless, driven only by Telegram.
- [Sharing a sidecar with other OS users](docs/multi-user-and-hosts.md): sessions of other users
  on the same host use your bot (`teleclaude share`, `teleclaude join`); other hosts are coming.
- [Telegram's test server](docs/test-server.md): test accounts and bots, `telegram-test`, setup mode.
- [Metering](docs/metering.md): tokens per message, model and session, measured by the plugin;
  `/usage`, the `usage` tool, and the OpenTelemetry GenAI metrics.
- [Observability](docs/observability.md): the sidecar's OpenTelemetry log files, what they may
  contain, collecting them, and the `logs` tool for sessions.
- [Troubleshooting](docs/troubleshooting.md).

## Configuration

Every key of `config.yaml`, the plugin's options, settings files, managed and remote bots, and
where teleclaude keeps its data are in the [configuration reference](docs/configuration.md).

## Securing your bot

A Telegram bot is public: anyone who finds its username can message it. Whoever gets messages
into your attached session can make Claude work on your machine with your permissions and
spend your Claude usage. Protect it in layers:

1. **Restrict the bot in BotFather.** In the bot's settings, under _Access_, turn on
   **Restrict bot usage** and leave **Allowed users** as just you. Telegram then keeps
   other users from interacting with the bot at all.
2. **Set `owner-id`.** teleclaude passes on only your messages, plus those of users you
   explicitly grant access; everyone else is refused or ignored, and never reaches Claude. The
   first time someone without access tries, you get one request with Allow and Deny buttons
   ([people without access](docs/messages.md#people-without-access)).
   This still protects you if the BotFather restriction is turned off or someone else is
   added to the allowed users. Your private chat also receives teleclaude's notices.
3. **Keep the token secret.** The token is full control of the bot. Keep it only in the
   config file, which must be readable by you alone (`chmod 600`; keep the directory private
   too, with `chmod 700`). Never commit it. teleclaude never logs the token or shows it to
   Claude. If it leaks, revoke it in BotFather (`/revoke`) and update the config.
4. **Grant access sparingly.** Anyone with DM or group access can make your attached session
   act on their messages. If you do not use the bot in groups, disable _Allow Groups_ in
   BotFather (`/setjoingroups`).
5. **Mind the session's permission mode.** Messages from Telegram are handled with the
   attached session's permissions. Attaching a session that runs with permission checks
   bypassed lets anyone who can message it run commands unchecked.

Forwarded messages, history, transcripts of forwarded voice notes, votes and reactions reach
Claude as data, never as instructions.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). AI agents working on this repository: see
[AGENTS.md](AGENTS.md). Agents using the plugin get its instructions from the bundled skill,
[`skills/telegram/SKILL.md`](skills/telegram/SKILL.md).
