# Delegating routine messages

While a session works on something else, it can let cheaper helpers handle a bot's routine
messages: `/teleclaude delegate [bot] [mode]` (or Claude itself, through its `delegate` tool), and
`/teleclaude undelegate [bot]` to take them back.

| Mode              | Where messages go                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `off`             | the main session (default)                                                                    |
| `triage`          | a small model answers routine messages itself; the rest go to the main session                |
| `delegate`        | a background helper agent answers what its instructions allow and escalates the rest          |
| `delegate+triage` | the small model screens first: routine messages to the delegate, the rest to the main session |

Here the **main session** is the session that delegated, as opposed to its helpers. With several
sessions attached to a bot, each delegates on its own: its helpers see only what was
[routed](routing.md) to it, and escalate to it. The main session need not be the front desk.

- **Each helper has its own definition:** the triage model and the delegate each take a `model`
  (default `haiku`) and instructions, under `delegation: triage:` and `delegation: delegate:` in the
  config. The tool's `model` replaces both for the session.
- **What they may do:** the delegate can reply, read history and bot info, react, run polls and
  transcribe voice notes; it cannot touch files or run commands. Media reaches it as a description.
  Triage leaves media, forwards and replies that need history to the delegate or the main session.
- **Escalation:** the delegate passes on what it cannot handle by messaging the main session
  directly (Claude Code's own agent messaging), quoting the original message. `escalation: tool`
  routes this through teleclaude instead, for setups where agents cannot message the main session.
- If the delegate stops or fails, messages come back to the main session.
- Poll results and subscribed reactions go to the delegate while delegation is on.
- **Hand-offs to roles:** triage can also hand a message to another [role](routing.md#roles)'s
  session, so the main session never sees it ([below](#handing-messages-to-roles)).

## Handing messages to roles

The triage helper's `handoff:` lists [roles](routing.md#roles) it may hand messages to, each with
what it takes. Triage is told those roles and may choose one for a message; a role not in the
list is ignored, and the message goes on as if triage had passed it to the main session.

```yaml
telegram:
  my_bot:
    roles:
      artist: { dispatch: first-available }
      reviewer: { dispatch: first-available }
    delegation:
      mode: triage
      triage:
        instructions: Answer greetings and pings.
        handoff:
          reviewer: Requests to review a change. # short form: role name: what it takes
          artist: # long form
            takes: Requests to draw, generate or change a picture. # required
            unavailable: # optional: what happens when no holder is available
              answer: "Sorry, nobody can draw right now; please ask again later." # optional: sent in the person's chat, as a reply to their message; without it, triage writes the refusal
              warn-owner: true # optional: a warning in your private chat; default false
        history: { within: 5m, max: 10 } # optional: the recent conversation triage reads to judge a hand-off; these are the defaults
```

- **Who gets it:** a holder of the role, as the role's own `dispatch` picks (every holder for
  `all`). It arrives there as the person's own Telegram message, as if routed there from the chat:
  same sender, access, chat and topic, marked as the role's work (`as_role`) and with who handed
  it on (`handed_off_by_role`, and the session in the `handed_off_by` payload). The holder
  answers in that chat, and replies to its answers go to it, as any reply does
  ([routing](routing.md#how-an-update-is-routed)). The session that handed it on does not
  process it. The holder's own triage sees who handed it on too, and may hand it on again: there
  is no limit.
- **Follow-ups go back to the holder that did the work:** with several holders, triage may name
  one along with the role, when the message follows up work that session posted in the
  conversation (an edit to a picture it drew, say). The switchboard checks that the named session
  holds the role and is available; then it gets the message, otherwise the role's `dispatch`
  picks as usual. A reply to a holder's message goes to it anyway, by the reply rule.
- **No holder available** (none attached, or all out of usage limits):
  - short form, or no `unavailable:`: the message is not lost and not kept for the role: it goes
    on to the session that triaged it, as it would without the hand-off, and the switchboard
    notes it in its log;
  - with `unavailable:`: the message goes to no session and nothing is kept for the role. The
    person gets a refusal in their chat, as a reply to their message: the `answer`, if set (a
    fixed text, no model), otherwise one triage writes in its own words (`unavailable: {}`, or a
    bare `unavailable:`). If triage can't write it (an error, or nothing within a minute), the
    message goes to the front desk as an ordinary message instead. With `warn-owner: true` you
    get a warning in your private chat naming the role, why it was unavailable, and whose
    message it was (the chat, the message id, and a link in a supergroup).
  - when the refusal can't be sent: if the person blocked the bot, it is dropped, nothing more; if
    their message is gone, it is sent again without the reply, starting with their @username (or
    name); on Telegram's rate limit, a server error (5xx) or a network error it is tried again
    with exponential backoff (from a second, doubling, and never sooner than Telegram's `retry_after`), until it
    is sent, the switchboard stops, or 5 minutes have passed since the first attempt. If Telegram
    answers 418 (I'm a teapot), a 🫖 goes instead, the same way, and a ☕ if that fails. Any other
    error is logged and the refusal dropped.
- **The session holds the role itself:** it keeps the message, whatever `unavailable:` says.
- **Decided on arrival:** triage decides as the message arrives; the switchboard takes a hand-off
  only within a minute of the message reaching the session. Nothing waits for a holder.
- **What triage reads:** for a plain text message, the text, and, with `handoff:` set, the recent
  conversation in that chat or topic: the messages of the last `history.within` (default 5
  minutes), no more than `history.max` of them (default 10, the latest), read without marking
  forwards read. It shows which session posted what. Media, forwarded messages and
  replies that need history are never answered by triage, but go through it for the hand-off
  alone: it judges from the text or caption, the media's description and the recent
  conversation, and a message that is part of ongoing work there (a picture sent while working on
  something with the session, say) is not handed off. If triage does not hand it off, it goes on
  exactly as without triage: to the delegate under `delegate+triage`, else to the session.
- **Checks:** the switchboard takes a hand-off only from the session the message was routed to,
  only for a role in the bot's `handoff:`, and only while that session has not answered in the
  chat. Each role must be one the bot's `roles:` defines; otherwise the config does not load, as
  for an unknown key in the long form or in `history:`, a long form without `takes`, or a
  `history.within` (a duration such as `90s`, `5m`, `1h`) or `history.max` (1 to 100) out of shape.

## Configuration

```yaml
telegram:
  my_bot:
    delegation:
      mode: delegate+triage # the mode /teleclaude delegate uses when none is named; default delegate
      triage:
        instructions: Answer greetings and pings; everything else is not routine.
        model: haiku
      delegate:
        instructions-file: ~/.config/teleclaude/agents/my_bot.md # or instructions: ...
        model: sonnet
```

Each definition takes `instructions` or `instructions-file`, and `model`; all are optional. The
triage helper's also takes `handoff:` ([Handing messages to roles](#handing-messages-to-roles)).

## Answer modes

Every routing setting in teleclaude uses one vocabulary for who answers, the **answer mode** (the
`route:` key):

| Answer mode (`route:`) | Who answers                                                           |
| ---------------------- | --------------------------------------------------------------------- |
| `agent`                | the session itself, not a helper                                      |
| `delegate`             | the delegate: a helper sub-agent, with its own instructions and model |
| `triage`               | the triage model: a small, cheap model, with its own instructions     |
| `deterministic`        | no model: the configured answer as written                            |

It is used by [tags](tags.md) (`route:`), topic and GitHub [watches](watch.md), [widget
handlers](widgets.md) (`route:`), Mini App model routes (`handler.type`), delegation modes (above),
[welcomes](welcome.md), [the guard](guard.md), other people's private chats (`dms:`) and strangers'
tag routes. Which session answers is a separate key, `session:` (or `role:`)
([Routing](routing.md#targets-which-session-answers)). Where a setting takes `triage` or
`delegate`, each may have its own definition under `triage:` / `delegate:`, so switching `route`
alone picks the right one. Not every setting takes every answer mode: people without access never reach
`agent`. The older names are configuration errors that name their replacement:

| Old                                             | New                                                                  |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| bot key `delegate:`                             | `delegation:`                                                        |
| `delegate: mode: agent` / `agent+triage`        | `delegation: mode: delegate` / `delegate+triage`                     |
| `delegate: model:`                              | `delegation: triage: model:` and `delegation: delegate: model:`      |
| `delegate: instructions:` (a file)              | `delegation: <helper>: instructions-file:`                           |
| tag `to: session` / `agent` / `triage`          | `route: agent` / `delegate` / `triage`                               |
| widgets `handler: session` / `agent` / `triage` | `route: agent` / `delegate` / `triage`, under `default:` or `types:` |

A session's stored settings (delegation, widget handlers, tag changes) are upgraded to the new
names by themselves.

## Instructions

What the helpers may handle comes from, combined:

1. the helper's own instructions in the config (`delegation: triage:` or `delegate:`);
2. the [project file](#the-project-file), for both helpers;
3. anything the session adds when delegating, for both helpers.

All of these are optional. The session can replace the first two with its own instructions (the
`delegate` tool's `replace_instructions`), along with choosing the mode, model and escalation.

## The project file

A project can keep its own Telegram commands and delegation instructions in `.claude/teleclaude.md`.
The plugin reads it, so it is part of the project rather than the bot's configuration: when a
session connects, the commands join the bot's menu for as long as that session is
attached, and the text after the frontmatter goes to the helpers when the session delegates.

```text
---
commands:
  deploy: { description: "Deploy the staging build" } # a session answers: the front desk, unless typed in its topic
  hours: { description: "Office hours", response: "Usually 10 to 18 CET." } # answered by the bot
  roll: { description: "Roll a die", handler: { type: code, dir: tools/roll, run: main.mjs } } # dir: relative to the project; see commands.md
---

<!-- Notes for people; dropped before the text reaches a model. -->

- Greetings and pings: answer briefly.
- Anything about code or releases: pass it on to the main session.
```

The commands use the same form as `commands` in the config; a project command replaces a configured
one of the same name, and [teleclaude's own commands](command-reference.md#in-telegram-the-bots-own-commands)
cannot be redefined: a project file that names one has none of its commands loaded, and
`/teleclaude connect` says why (the session still attaches). Changes take effect on the next
`/teleclaude connect` (or delegate, for the instructions).

A project command without `session:` goes to the front desk like any other command, not
necessarily to this project's session; give it `session: <this session's name>` to send it here.
The text after the frontmatter reaches the helpers only: what a command means for the session
itself belongs in the project's `CLAUDE.md`. See
[Routing: commands](routing.md#commands). This repository's own [`.claude/teleclaude.md`](https://github.com/zmij/teleclaude/blob/master/.claude/teleclaude.md) is an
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
delegation:
  mode: delegate
  delegate:
    instructions-file: agents/helpers.md # relative to this file
tags:
  idea:
    route: delegate
    instructions-file: agents/ideas.md
    chats: [-1001234567890]
```

- The settings file takes any of a bot's keys but `api-key` (and `settings`: no chains). A key may
  be set in `config.yaml` or in the settings file, not both, so nothing is overridden by surprise.
- Relative paths in the settings file resolve against its own folder; in `config.yaml`, paths stay
  absolute or `~/…`, and a relative `settings:` resolves against `config.yaml`'s folder.
- An `instructions-file` (a tag's, a widget handler's, a delegation helper's) is read when the
  switchboard starts. Only `config.yaml` and settings files may name one; a session's `tag_watch`
  request cannot.
- The switchboard reads the files when it starts: after changing them, restart it
  (`/teleclaude restart`). A mistake in them stops the switchboard with an error naming the file, as a
  mistake in `config.yaml` does.
