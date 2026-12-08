# teleclaude

Talk to a running Claude Code session from Telegram.

teleclaude is a Claude Code plugin with a small sidecar process per Telegram bot. You attach
one Claude Code session to your bot; messages you send the bot are delivered to that session
(after its current turn finishes), and the session can reply to you through the bot. Any
number of sessions can run; only one is attached to a given bot at a time, and attaching
another session takes over from the previous one.

> **Status:** under development. Installation instructions will follow once the plugin
> is usable. The design is tracked in [issue #2](https://github.com/zmij/teleclaude/issues/2).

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

# Optional. Which bot a project uses. Not stored in the project, so nothing is committed;
# a directory also covers everything below it, such as Claude Code worktrees.
projects:
  ~/src/side-project: my_bot
  ~/src/day-job: work_bot

# Optional. The bot for projects not listed above (not needed with a single bot).
default-bot: my_bot
```

The bot used by a session is chosen in this order: the `TELECLAUDE_BOT` environment variable,
the most specific matching entry under `projects`, `default-bot`, and finally the only bot when
just one is configured.

Each bot gets its own sidecar, so several bots (for example a personal and a work bot) can run
side by side on one machine.

## Securing your bot

A Telegram bot is public: anyone who finds its username can message it. Whoever gets messages
into your attached session can make Claude work on your machine with your permissions and
spend your Claude usage. Protect it in layers:

1. **Restrict the bot in BotFather.** In the bot's settings, under _Access_, turn on
   **Restrict bot usage** and leave **Allowed users** as just you. Telegram then keeps
   other users from interacting with the bot at all.
2. **Set `owner-id`.** teleclaude accepts messages only from this numeric user ID, in a
   private chat, and silently ignores everything else; such messages never reach Claude.
   This still protects you if the BotFather restriction is turned off or someone else is
   added to the allowed users. It is also the chat teleclaude sends replies to.
   To find your ID, message [@userinfobot](https://t.me/userinfobot) (or any similar bot).
3. **Keep the token secret.** The token is full control of the bot. Keep it only in the
   config file, which must be readable by you alone (`chmod 600`; teleclaude refuses to
   start otherwise; keep the directory private too, with `chmod 700`). Never commit it.
   teleclaude never logs the token or shows it to Claude. If it leaks, revoke it in
   BotFather (`/revoke`) and update the config.
4. **Keep the bot out of groups.** In BotFather, disable _Allow Groups_ (`/setjoingroups`).
   teleclaude only handles private chats anyway.
5. **Mind the session's permission mode.** Messages from Telegram are handled with the
   attached session's permissions. Attaching a session that runs with permission checks
   bypassed lets anyone who can message it run commands unchecked.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). AI agents: see [AGENTS.md](AGENTS.md).
