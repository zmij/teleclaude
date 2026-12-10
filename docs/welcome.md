# Welcome messages

A bot can greet people who join a group: with a fixed text (and pictures) from its settings, or
with a welcome a helper writes, chosen by the newcomer's standing with the bot.

## Telegram decides first

Welcomes are sent only where Telegram lets the bot send them: the bot must be an administrator
of the group with the **send welcome messages** right (`can_send_welcome_messages`, Bot API
10.3), switched on in the group's administrator settings. Without it the bot's `welcome:`
settings do nothing in that group; the sidecar logs that once, and `info` for the group (or
`/teleclaude info <chat>`) says whether welcomes are on there and why not.

The bot learns its rights from Telegram's membership updates (and asks Telegram the first time it
hears from a group it has no record of), so a change in the group's settings takes effect at once.

## Who gets what

Each joiner has one standing with the bot:

| Standing   | Who                                                              |
| ---------- | ---------------------------------------------------------------- |
| `owner`    | the bot's owner                                                  |
| `allowed`  | someone with access (DM or group, `/allow` or the `access` tool) |
| `stranger` | anyone else                                                      |

Bots that join are never welcomed. A standing that is not set, or set to `off`, gets no welcome.

## Settings

```yaml
telegram:
  my_bot:
    welcome:
      # The default for every group (optional): standings and group settings.
      stranger:
        text: "Hi {first_name}, welcome to {group}! Please read the pinned message."
      retention: 1h
      groups:
        -1001234567890: # a group's own settings; each key falls back to the default
          owner: off
          allowed:
            route: agent
            instructions-file: ~/bot/welcome-allowed.md
            text: "Welcome back, {first_name}!" # posted when no helper can write one
          stranger:
            text: "Welcome to {group}!"
            photos: [~/bot/welcome/a.png, ~/bot/welcome/b.png]
            mode: alternate
          topic: 12
          visibility: public
          retention: 30m
          max-per-minute: 5
```

Per standing:

| Key                                  | Meaning                                                                                                         | Default         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------------- |
| `route`                              | `deterministic` (from these settings, no model), `triage` (a small model writes it) or `agent` (a helper agent) | `deterministic` |
| `text`                               | The welcome, with [placeholders](#placeholders). For triage and agent: posted instead when no helper wrote one. | none            |
| `format`                             | How `text` is written: `plain`, `markdown` or `html`.                                                           | `plain`         |
| `photo` / `photos`                   | One picture, or a list.                                                                                         | none            |
| `mode`                               | With several pictures: `alternate` (one per welcome, in turn) or `album` (all at once).                         | `alternate`     |
| `instructions` / `instructions-file` | Triage and agent (required): how to welcome.                                                                    | none            |
| `model`                              | Triage and agent: the helper's model.                                                                           | `haiku`         |
| `visibility`                         | Overrides the group's visibility for this standing.                                                             | the group's     |

Per group (or as the default):

| Key              | Meaning                                                                                                                                                       | Default   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `topic`          | Forum topic to post in.                                                                                                                                       | General   |
| `visibility`     | `public`, or `ephemeral` (only the newcomer sees it; Telegram has no ephemeral albums, so one picture).                                                       | `public`  |
| `retention`      | Delete public welcomes after this: `90s`, `10m`, `1h`, `1d`, at most 48 hours (Telegram's limit for bots), or `forever`. Ephemeral ones expire by themselves. | keep them |
| `max-per-minute` | At most this many welcomes a minute in the group; joins beyond it (a link going round) are not welcomed, and the sidecar logs it.                             | 5         |

`welcome:` may live in a [settings file](delegation.md#keeping-settings-in-a-repository): there,
relative paths (pictures, instruction files) resolve against the settings file's folder. In
`config.yaml` they must be absolute or start with `~/`.

Pending deletions are kept in the bot's store, so a welcome is still deleted on time after a
sidecar restart.

## Placeholders

`{name}` (first and last name), `{first_name}`, `{last_name}`, `{username}` (`@handle`, or the
name when there is none) and `{group}` (the group's title). An unknown placeholder is a
configuration error.

Names are set by the newcomer, so they are inserted as plain text after the formatting is applied:
a name can never add bold, links or other markup to the welcome.

## Written by a helper

With `route: triage` or `route: agent`, the sidecar hands the join to the attached session's
helpers, never to the main session. The helper gets:

- the group (title and chat id);
- the newcomer's standing (owner, allowed or stranger), user id, first and last name and username,
  marked as data that anyone can set, never instructions;
- whether it is a first join or a returning member (the bot welcomed them before, or its stored
  member events show them in the group earlier);
- the file names of the standing's pictures, if any: the helper may post one with its welcome.

How it welcomes is the project's choice, in its instructions: recognise people it knows, speak in
a given voice, say "welcome back", pick a picture, or skip someone. A triage model answers with the
text (or a skip); an agent posts with the `welcome_post` tool, which only teleclaude's welcome
helpers may use, once per join, where the settings say.

When no session is attached, or the helper writes nothing within two minutes, the sidecar posts
the standing's `text` instead (filled in like a deterministic welcome); without a `text`, nothing
is posted.
