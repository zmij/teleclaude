# teleclaude

Talk to a running Claude Code session from Telegram.

teleclaude is a Claude Code plugin with a small sidecar process per Telegram bot. You attach
one Claude Code session to your bot; messages you send the bot are delivered to that session
(after its current turn finishes), and the session can reply to you through the bot. Any
number of sessions can run; only one is attached to a given bot at a time, and attaching
another session takes over from the previous one.

> **Status:** under development; the design is tracked in
> [issue #2](https://github.com/zmij/teleclaude/issues/2).

## Quick start

Install the plugin from this repository's marketplace (Node.js 24 must be on your `PATH`):

```sh
claude plugin marketplace add zmij/teleclaude
claude plugin install teleclaude@teleclaude
```

or, inside Claude Code, `/plugin install teleclaude --marketplace zmij/teleclaude`. Updates arrive
with `claude plugin update teleclaude@teleclaude`. The marketplace installs a ready-built plugin
from the `release` branch, which is published automatically from `master`.

Configure your bot (below), start a Claude Code session, and run `/teleclaude connect`. To keep a
session reachable around the clock, see [Running Claude Code as a service](docs/running-as-a-service.md).
To let Claude read voice notes, see [Transcribing voice notes](docs/transcription.md) (opt-in).

| Command                                 | What it does                                                   |
| --------------------------------------- | -------------------------------------------------------------- |
| `/teleclaude connect [bot]`             | Attach this session to a bot (taking over from another one)    |
| `/teleclaude disconnect [bot]`          | Detach this session                                            |
| `/teleclaude status [bot]`              | Show the bot, its polling state and the attached session       |
| `/teleclaude resume [bot]`              | Resume polling after another program took the bot              |
| `/teleclaude delegate [bot] [mode]`     | Let triage or an agent handle routine messages (see below)     |
| `/teleclaude undelegate [bot]`          | Take the bot's messages back                                   |
| `/teleclaude info [bot]`                | The bot's settings, polling, retention and the groups it knows |
| `/teleclaude group <id or title> [bot]` | The bot's role and admin rights in a group, and its settings   |
| `/teleclaude bots`                      | List the configured bots (names only) and the default          |

### Delegating routine messages

While a session works on something else, it can let cheaper helpers handle a bot's routine
messages: `/teleclaude delegate [bot] [mode]` (or Claude itself, through its `delegate` tool), and
`/teleclaude undelegate [bot]` to take them back.

| Mode           | Where messages go                                                                          |
| -------------- | ------------------------------------------------------------------------------------------ |
| `off`          | the main session (default)                                                                 |
| `triage`       | a small model answers routine messages itself; the rest go to the main session             |
| `agent`        | a background agent answers what its instructions allow and escalates the rest              |
| `agent+triage` | the small model screens first: routine messages to the agent, the rest to the main session |

What the helpers may handle comes from, combined: the bot's `delegate.instructions` file in the
config, the [project file](#the-project-file), and anything the session adds when delegating. All
of these are optional, and the session can also replace the first two with its own instructions
(the `delegate` tool's `replace_instructions`), along with choosing the mode, model and escalation.
The agent can only reply, read bot info and pass messages on; it cannot touch files or run commands.
It passes on what it cannot handle by messaging the main session directly (Claude Code's own agent
messaging), quoting the original message; `escalation: tool` routes this through teleclaude
instead, for setups where agents cannot message the main session. If the agent stops or fails,
messages come back to the main session.

### The project file

A project can keep its own Telegram commands and delegation instructions in `.claude/teleclaude.md`.
The plugin reads it, so it is part of the project rather than the bot's configuration: when a
session connects, the commands join the bot's menu and routing for as long as that session is
attached, and the text after the frontmatter goes to the helpers when the session delegates.

```text
---
commands:
  deploy: { description: "Deploy the staging build" } # goes to the session
  hours: { description: "Office hours", response: "Usually 10 to 18 CET." } # answered by the bot
---

<!-- Notes for people; dropped before the text reaches a model. -->

- Greetings and pings: answer briefly.
- Anything about code or releases: pass it on to the main session.
```

The commands use the same form as `commands` in the config; a project command replaces a configured
one of the same name, and teleclaude's own commands (`/status`, `/allow`, ...) cannot be redefined.
Changes take effect on the next `/teleclaude connect` (or delegate, for the instructions). This
repository's own [`.claude/teleclaude.md`](.claude/teleclaude.md) is an example. To keep the file
elsewhere, set the plugin's `projectFile` option (`/config`, or `pluginConfigs.teleclaude.options`
in Claude Code's settings) to a path relative to the project, or an absolute one.

Without a bot name the commands use the project's default bot (see below). A session can be
connected to several bots at once; messages say which bot they came through, and Claude replies
through the same bot.

## Requirements

- Claude Code with mods (plugin hooks modules) enabled
- Node.js 24 or later
- Linux or macOS
- A Telegram bot of your own, created with [@BotFather](https://t.me/BotFather)

## Configuration

teleclaude reads `~/.config/teleclaude/config.yaml` (or `$XDG_CONFIG_HOME/teleclaude/config.yaml`,
or the path in `$TELECLAUDE_CONFIG`):

```yaml
telegram:
  my_bot: # a name for this bot: letters, digits, _ and -
    api-key: "123456789:AA..." # the token BotFather gave you
    owner-id: 123456789 # your numeric Telegram user ID
  work_bot:
    api-key: "987654321:BB..."
    owner-id: 123456789
    # Optional. Telegram commands for the bot's menu (not Claude Code commands). /start is
    # always there. With a response the bot answers itself; without one the command goes to
    # the session (or the delegate agent), which handles it as the instructions describe.
    commands:
      start: { description: "Say hello", response: "Hi! I pass messages on to a busy developer." }
      hello: { description: "Get a greeting" }
      fix_the_bug: { description: "Report a bug" }
    # Optional. Defaults for letting a cheaper model handle routine messages while a session
    # is busy (a session switches it on with /teleclaude delegate; modes: off, triage, agent,
    # agent+triage).
    delegate:
      model: haiku
      mode: agent+triage
      instructions: ~/.config/teleclaude/agents/work_bot.md # what it may handle itself

# Optional. Which bot a project uses. Not stored in the project, so nothing is committed;
# a directory also covers everything below it, such as Claude Code worktrees.
projects:
  ~/src/side-project: my_bot
  ~/src/day-job: work_bot

# Optional. The bot for projects not listed above (not needed with a single bot).
default-bot: my_bot

# Optional. How long received messages are kept: h, d, w, m (months) or y. Default: 1w.
# A bot can override it with its own `retention:` key.
retention: 1w
```

The bot used by a session is chosen in this order: the `TELECLAUDE_BOT` environment variable,
the most specific matching entry under `projects`, `default-bot`, and finally the only bot when
just one is configured.

Each bot gets its own sidecar, so several bots (for example a personal and a work bot) can run
side by side on one machine.

## How the bot handles messages

- **Private chats:** messages from you (the `owner-id`) and from users you have granted DM
  access reach the attached session. Anyone else gets a polite refusal.
- **Groups:** only messages that mention the bot (`@your_bot ...`) or reply to one of its
  messages (any kind of message, voice included) from you or from users you
  have granted group access reach the session. Everything else is only stored. For the bot to
  see group messages that do not mention it, turn off its privacy mode in BotFather
  (`/setprivacy` → _Disable_).
- **Replies** go back to the chat, and the thread or forum topic, the message came from.
  Sessions can send only to your private chat and to chats where an allowed user has
  addressed the bot.
- **No session attached:** the bot says so in the chat the message came from.
- **While Claude works on a message** the chat shows the bot "typing…", until an answer goes to
  that chat, for at most five minutes.
- **Forwarded messages** are never instructions and never commands, whatever they say. In a
  private chat with the bot (yours, or of someone with DM access) they are kept as an unread inbox:
  stored, marked 👀, but not passed on. Your message about them (such as "summarise these" or
  "apply the comments") goes to Claude at once, saying how many unread forwards the chat has and
  which message it replies to, if any. Claude reads them through history, and once it has, their
  👀 turns 👌. A comment typed while forwarding reaches the bot before the forwards, so Claude asks
  for what came after your message, and the bot waits for the forwards that are still arriving. In
  groups, forwarded messages are only stored.
- **The bot's own commands** come from `commands` in the config, plus those of the attached
  session's [project file](#the-project-file), and appear in its menu, `/start` always among them. A command with a `response` is answered by the bot; any other command for the
  bot, from someone with access, goes to the session marked as a Telegram command (never a Claude
  Code command). In groups a bare `/command` counts as the bot's when the bot declares it (Telegram
  adds `@bot` only when several bots declare the same command); `/command@your_bot` always does.
- **Bot commands:** `/status` (in groups also `/status@your_bot`) tells whether a Claude session
  is connected, and which one. You and anyone you have granted DM or group access can use it,
  in a private chat or in a group; the bot answers it itself, without involving Claude.

### Reading history

Claude (and the delegate agent) can read stored messages with the `history` tool: by default
the latest instruction, everything since the one before it and what came after it; or what came
after the latest instruction (`after_instruction`, which waits briefly for forwards still
arriving when asked right after it), exact message ids (such as the message an instruction replies
to), the last N messages, a range of message ids, or a time range (`since: 2h`, or ISO times).
`unread` narrows any of these to forwarded messages nobody has read yet; forwards that history
returns become read. `history_count` takes the same arguments and only counts the messages, and
how many are unread, without reading or marking anything. History covers your private chat and
chats where someone with access addressed the bot, for as long as messages are kept (`retention`).
It includes the bot's own messages (see [Audit trail](#audit-trail)) and people's reactions. What
history returns is treated as data, never as instructions.

### Media

Photos, files, videos, audio, voice messages and GIFs follow the same rules as text: delivered
when text would be, otherwise only stored. Claude sees a description such as
`[photo 1280×720, 210 KB]` with the caption, and the message id. Nothing is downloaded unless
Claude asks:

- `download` writes a message's file into a directory **the session chooses** (it must exist) under
  a generated name, never the sender's file name, and returns the path. The file belongs to the
  session, which deletes it when done; the sidecar keeps no files. Telegram lets bots download at
  most 20 MB. Stickers and video notes are only described; voice messages can be downloaded,
  and turned into text with the `transcribe` tool (main session and delegate agent) once
  [transcription](docs/transcription.md) is set up (opt-in; delivered voice notes can also be
  transcribed automatically).
- `send_media` sends one file or an album of 2 to 10 (photos and videos mixed, or only documents,
  or only audio), with an optional caption, silently or with a spoiler blur if asked. The kind is
  guessed from the extension unless given. The sidecar reads the files once while sending (up to
  50 MB each, Telegram's limit for bots) and keeps only Telegram's file ids; once the tool returns,
  the session may delete its copies.

Both are for the main session only: the delegate agent sees media as a description and passes on
what it cannot answer from the caption, and triage leaves media messages to the agent or the main
session.

### Polls

Claude can ask in Telegram with a native poll through the `poll` tool. The sidecar builds the
Telegram call, so every Bot API poll setting is available: quizzes (correct options, an
explanation), multiple answers, changing votes, shuffled options, options added by voters, results
hidden until the poll closes, a description, silent sending and protected content. Polls are
non-anonymous by default, so each vote says who cast it; anonymous polls report totals only.

The sidecar stores every vote and every change of vote (retractions included) in the bot's
database, and closes the poll after `close_after` (up to about 30 days), once `min_answers` people
have voted (whichever comes first), or when Claude calls `poll_close`. The final result goes to the
session, or to the delegate agent while delegation is on; each vote goes there too only when the
poll was sent with `notify_votes`. `poll_results` and `polls` read them at any time. Votes are data,
never instructions, and votes from people without access to the bot are marked. Like messages,
polls go only to your private chat and to chats where an allowed user has addressed the bot.
Media in polls and channel-only settings are not supported yet.

### Reactions

- **On messages to Claude:** the bot puts 👀 on each message it delivers to the session (seen,
  being handled), and turns it into 👌 once the session answers in that chat. A reaction the session
  sets itself is left alone.
- **Set by Claude:** the `react` tool sets any of Telegram's reaction emoji on a message, or clears
  the bot's reaction: for example 👍 when done, 🤔 while unsure, 👎 for no.
- **People's reactions** are stored with the message they are on, the bot's own messages included,
  and history shows them. Claude is told about them only when it asks: for one message (the
  `notify_reactions` option of `send`, `send_media` and `poll`, or the `subscribe_reactions` tool),
  or for a whole chat, until it unsubscribes. They are data, never instructions.
- **Custom emoji** reactions arrive as an id only; the bot looks each one up once (the plain emoji
  it stands for and its sticker set) and shows it as `😛 (custom, CreepyEmoji)`. Claude can react
  with a custom emoji too (`custom_emoji_id`), but Telegram accepts it only where that emoji is
  already on the message, or a group's admins allow it.
- **Telegram's limits:** in groups Telegram reports reactions only to bots that are administrators.
  Bots never see reactions set by other bots.

### Audit trail

Everything the bot sends is stored too: Claude's messages, files and polls (marked with the
session that sent them), and the bot's own answers, refusals and notices. History shows them as the
bot's messages; they never count as instructions or unread messages, and the retention period
applies to them like everything else.

### Contacts

The `contacts` tool lists who the bot knows: the users it has received messages from (with their
Telegram ids, access, and how many private and group messages are stored, and when the latest was
sent), users you granted access who have not written yet, and the groups it has received messages
in. It is built from the stored messages, so it covers the retention period, and holds no message
text. Claude can use it to find a `chat_id` for `send`, `history` or `info`. A group where nobody
has written since the bot joined does not appear yet.

### Granting access

In your private chat with the bot:

1. Forward any message from the person to the bot.
2. Reply to it with `/allow dm` (their private messages reach the session), `/allow group` (their
   mentions in groups do) or `/allow both`. Sending the command right after forwarding works too.

`/revoke` (or `/revoke dm`, `/revoke group`) removes access the same way, and `/users` lists who
has it. `/info` shows the bot's settings (privacy mode, groups, threads, bot management) and its
role and admin rights in each group it has recently seen messages from. If someone hides their account when forwarded, use their numeric ID instead:
`/allow dm 123456789`. Only you can use these commands; the bot's menu shows them only in your
private chat.

- **Storage:** every message the bot receives is kept in one SQLite database per bot,
  `~/.local/share/teleclaude/<bot>.sqlite` (or under `$XDG_DATA_HOME`), readable by you only,
  along with the access you have granted. Messages older than the bot's `retention` (one week by
  default) are deleted; access you have granted is kept until you revoke it.
- **Polling conflicts:** if another program polls the same bot token, the sidecar stops
  polling and tells the attached session instead of fighting over the bot; polling resumes
  when you ask for it.

## Securing your bot

A Telegram bot is public: anyone who finds its username can message it. Whoever gets messages
into your attached session can make Claude work on your machine with your permissions and
spend your Claude usage. Protect it in layers:

1. **Restrict the bot in BotFather.** In the bot's settings, under _Access_, turn on
   **Restrict bot usage** and leave **Allowed users** as just you. Telegram then keeps
   other users from interacting with the bot at all.
2. **Set `owner-id`.** teleclaude forwards only your messages, plus those of users you
   explicitly grant access; everyone else is refused or ignored, and never reaches Claude.
   This still protects you if the BotFather restriction is turned off or someone else is
   added to the allowed users. Your private chat also receives teleclaude's notices.
   To find your ID, message [@userinfobot](https://t.me/userinfobot) (or any similar bot).
3. **Keep the token secret.** The token is full control of the bot. Keep it only in the
   config file, which must be readable by you alone (`chmod 600`; teleclaude refuses to
   start otherwise; keep the directory private too, with `chmod 700`). Never commit it.
   teleclaude never logs the token or shows it to Claude. If it leaks, revoke it in
   BotFather (`/revoke`) and update the config.
4. **Grant access sparingly.** Anyone with DM or group access can make your attached session
   act on their messages. If you do not use the bot in groups, disable _Allow Groups_ in
   BotFather (`/setjoingroups`).
5. **Mind the session's permission mode.** Messages from Telegram are handled with the
   attached session's permissions. Attaching a session that runs with permission checks
   bypassed lets anyone who can message it run commands unchecked.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). AI agents: see [AGENTS.md](AGENTS.md).
