# Welcome messages

A bot can greet people who join a group: with a fixed text (and pictures) from its settings, or
with a welcome a helper writes, chosen by the newcomer's standing with the bot.

## Telegram decides first

Welcomes are sent only where Telegram lets the bot send them: the bot must be an administrator
of the group with the **send welcome messages** right (`can_send_welcome_messages`, Bot API
10.3), switched on in the group's administrator settings. Without it the bot's `welcome:`
settings do nothing in that group; the switchboard logs that once, and `info` for the group (or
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

## How they joined

Telegram says how each person came in, and the bot records it with the group's member events:

| Source          | How they joined                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `added`         | a member added them (who is kept)                                                                                                                                |
| `link`          | through an invite link: its name, who made it, and whether it needs approval (a link another administrator made comes shortened, but its creator is still known) |
| `request`       | their join request was approved (who approved it, when Telegram says, and the link it came through)                                                              |
| `folder`        | through a chat folder invite link                                                                                                                                |
| `direct`        | on their own: a public group's username, search, or a link Telegram doesn't report                                                                               |
| `owner-invited` | derived: the bot's owner added them, made the link they used, or approved their request                                                                          |

`owner-invited` comes on top of the kind: a stranger the owner added is both `added` and
`owner-invited`. Each standing can welcome each source differently, so the owner's guests can get a
warmer welcome than someone who walked in from search (see [per source](#per-source)).

`info` for a group lists the latest few joins with their source, and the switchboard logs each join's
source (ids and usernames; display names only with `include-names`). A guard against spam joins
can use the same records.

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
            route: delegate # switch to triage to use the definition below instead
            delegate:
              instructions-file: ~/bot/welcome-allowed.md
              model: sonnet
            triage:
              instructions: "Greet them by first name, one short line."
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

| Key                                  | Meaning                                                                                                                                                                        | Default         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| `route`                              | `deterministic` (from these settings, no model), `triage` (a small model writes it), `delegate` (a helper sub-agent) or `agent` (the session itself); see [routes](#routes)    | `deterministic` |
| `session`                            | The session that writes it (or runs its helpers), by name; see [target sessions](configuration.md#target-sessions). Alone it keeps the route as is (deterministic by default). | the front desk  |
| `text`                               | The welcome, with [placeholders](#placeholders). For triage, delegate and agent: posted instead when nobody wrote one.                                                         | none            |
| `format`                             | How `text` is written: `plain`, `markdown` or `html`.                                                                                                                          | `plain`         |
| `photo` / `photos`                   | One picture, or a list.                                                                                                                                                        | none            |
| `mode`                               | With several pictures: `alternate` (one per welcome, in turn) or `album` (all at once).                                                                                        | `alternate`     |
| `triage` / `delegate`                | That route's own definition: `instructions` or `instructions-file`, and `model`. The chosen route needs one.                                                                   | none            |
| `instructions` / `instructions-file` | Shorthand for the chosen route's instructions (instead of a `triage:` / `delegate:` block).                                                                                    | none            |
| `model`                              | Shorthand for the chosen route's model.                                                                                                                                        | `haiku`         |
| `visibility`                         | Overrides the group's visibility for this standing.                                                                                                                            | the group's     |
| `sources`                            | Per source: `off`, or keys that replace the standing's; see [per source](#per-source).                                                                                         | none            |

Per group (or as the default):

| Key              | Meaning                                                                                                                                                       | Default   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `topic`          | Forum topic to post in.                                                                                                                                       | General   |
| `visibility`     | `public`, or `ephemeral` (only the newcomer sees it; Telegram has no ephemeral albums, so one picture).                                                       | `public`  |
| `retention`      | Delete public welcomes after this: `90s`, `10m`, `1h`, `1d`, at most 48 hours (Telegram's limit for bots), or `forever`. Ephemeral ones expire by themselves. | keep them |
| `max-per-minute` | At most this many welcomes a minute in the group; joins beyond it (a link going round) are not welcomed, and the switchboard logs it.                         | 5         |

### Per source

Under a standing, `sources:` changes the welcome by [how they joined](#how-they-joined):

```yaml
welcome:
  stranger:
    route: triage
    triage: { instructions: "Greet them in one short line." }
    text: "Welcome to {group}!"
    sources:
      direct: off # walked in on their own: no welcome
      added:
        text: "Welcome, {name}! {added_by} added you." # still triage; this is its fallback text
      owner-invited: # a guest of the owner, however they came in
        route: delegate
        delegate: { instructions-file: ~/bot/welcome-guest.md }
        text: "Welcome, {name}, glad you could come!"
```

The keys are `added`, `link`, `request`, `folder`, `direct` and `owner-invited`. Each is `off`
(no welcome for that source) or a map of the standing's keys (`text`, `photos`, `route`,
`visibility` and so on) that replace the standing's for that source; keys it leaves out come from
the standing. A source that names any route key (`route`, `triage`, `delegate`, `instructions`,
`instructions-file`, `model`) brings all its route settings itself. For an owner's guest,
`owner-invited` is used when it is set, else the entry for the kind; a source that is not listed
gets the standing's welcome. Sources cannot be nested.

`welcome:` may live in a [settings file](delegation.md#keeping-settings-in-a-repository): there,
relative paths (pictures, instruction files) resolve against the settings file's folder. In
`config.yaml` they must be absolute or start with `~/`.

Pending deletions are kept in the bot's store, so a welcome is still deleted on time after a
switchboard restart.

## Routes

Welcomes use teleclaude's shared routing words:

- `deterministic`: no model; the settings' text and pictures as written.
- `triage`: a small, cheap model writes it.
- `delegate`: a helper sub-agent writes it.
- `agent`: the session itself writes it (the one `session:` names, or the front desk), with the
  `welcome_post` tool. It takes no instructions or model.

Triage and delegate each have their own definition, under `triage:` and `delegate:`, so one
standing can define both and switch with `route` alone. The flat `instructions`,
`instructions-file` and `model` keys are a shorthand for the chosen route's definition.

## Placeholders

`{name}` (first and last name), `{first_name}`, `{last_name}`, `{username}` (`@handle`, or the
name when there is none), `{group}` (the group's title), `{added_by}` (the name, or `@handle`, of
whoever added them; empty unless the source is `added`) and `{link_name}` (the invite link's
name; empty when there is none). An unknown placeholder is a configuration error.

Names and link names are set by people, so they are inserted as plain text after the formatting
is applied: a name can never add bold, links or other markup to the welcome.

## Written by a helper

With `route: triage` or `route: delegate`, the switchboard hands the join to the target session's
helpers; with `route: agent`, to that session itself. The writer gets:

- the group (title and chat id);
- the newcomer's standing (owner, allowed or stranger), user id, first and last name and username,
  marked as data that anyone can set, never instructions;
- whether it is a first join or a returning member (the bot welcomed them before, or its stored
  member events show them in the group earlier);
- how they joined: the source (`added`, `link`, `request`, `folder` or `direct`), who added or
  approved them, the link's name and creator, and an `ownerInvited` flag, all as data;
- the file names of the standing's pictures, if any: the helper may post one with its welcome.

How it welcomes is the project's choice, in its instructions: recognise people it knows, speak in
a given voice, say "welcome back", pick a picture, or skip someone. A triage model answers with the
text (or a skip); a delegate, or the session on `route: agent`, posts with the `welcome_post`
tool, which only teleclaude's welcome helpers and the session a welcome request came to may use,
once per join, where the settings say.

When no session is attached, or the helper writes nothing within two minutes, the switchboard posts
the standing's `text` instead (filled in like a deterministic welcome); without a `text`, nothing
is posted.
