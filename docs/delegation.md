# Delegating routine messages

While a session works on something else, it can let cheaper helpers handle a bot's routine
messages: `/teleclaude delegate [bot] [mode]` (or Claude itself, through its `delegate` tool), and
`/teleclaude undelegate [bot]` to take them back.

| Mode           | Where messages go                                                                          |
| -------------- | ------------------------------------------------------------------------------------------ |
| `off`          | the main session (default)                                                                 |
| `triage`       | a small model answers routine messages itself; the rest go to the main session             |
| `agent`        | a background agent answers what its instructions allow and escalates the rest              |
| `agent+triage` | the small model screens first: routine messages to the agent, the rest to the main session |

- **The helpers' model** defaults to `haiku` (`delegate.model` in the config, or the tool's
  `model`).
- **What they may do:** the agent can reply, read history and bot info, react, run polls and
  transcribe voice notes; it cannot touch files or run commands. Media reaches it as a description.
  Triage leaves media, forwards and replies that need history to the agent or the main session.
- **Escalation:** the agent passes on what it cannot handle by messaging the main session directly
  (Claude Code's own agent messaging), quoting the original message. `escalation: tool` routes this
  through teleclaude instead, for setups where agents cannot message the main session.
- If the agent stops or fails, messages come back to the main session.
- Poll results and subscribed reactions go to the agent while delegation is on.

## Instructions

What the helpers may handle comes from, combined:

1. the bot's `delegate.instructions` file in the config;
2. the [project file](#the-project-file);
3. anything the session adds when delegating.

All of these are optional. The session can replace the first two with its own instructions (the
`delegate` tool's `replace_instructions`), along with choosing the mode, model and escalation.

## The project file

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
one of the same name, and teleclaude's own commands (`/help`, `/status`, `/allow`, ...) cannot be
redefined. Changes take effect on the next `/teleclaude connect` (or delegate, for the
instructions). This repository's own [`.claude/teleclaude.md`](../.claude/teleclaude.md) is an
example. To keep the file elsewhere, set the plugin's `projectFile` option (`/config`, or
`pluginConfigs.teleclaude.options` in Claude Code's settings) to a path relative to the project, or
an absolute one.

## Keeping settings in a repository

A bot's settings can live in a file of their own, for example in a git repository you share with
others, while its token stays in your private `config.yaml`:

```yaml
# ~/.config/teleclaude/config.yaml (chmod 600)
telegram:
  my_bot:
    api-key: "123456789:AA..."
    settings: ~/src/my-bot-settings/my_bot.yaml
```

```text
my-bot-settings/            # a git repository
├── my_bot.yaml
└── agents/
    ├── helpers.md          # what the delegated helpers may handle
    └── ideas.md            # what the helper for #idea does
```

```yaml
# my-bot-settings/my_bot.yaml
owner-id: 123456789
retention: 2w
delegate:
  mode: agent
  instructions: agents/helpers.md # relative to this file
tags:
  idea:
    to: agent
    instructions-file: agents/ideas.md
    chats: [-1001234567890]
```

- The settings file takes any of a bot's keys but `api-key` (and `settings`: no chains). A key may
  be set in `config.yaml` or in the settings file, not both, so nothing is overridden by surprise.
- Relative paths in the settings file resolve against its own folder; in `config.yaml`, paths stay
  absolute or `~/…`, and a relative `settings:` resolves against `config.yaml`'s folder.
- A tag's `instructions-file` is read into the tag's instructions when the sidecar starts. Only
  `config.yaml` and settings files may name one; a session's `tag_watch` request cannot.
- The sidecar reads the files when it starts: after changing them, restart it
  (`/teleclaude restart`). A mistake in them stops the sidecar with an error naming the file, as a
  mistake in `config.yaml` does.
