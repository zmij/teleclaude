# Hashtag watch

A bot can watch hashtags: a message tagged `#bug` in a team group reaches the attached session even
when nobody addressed the bot, and tagged messages can be kept longer than the bot's retention.

To route every message of a forum topic instead, tagged or not, watch the topic: see
[topic watches](watch.md#topics). A routed hashtag wins over a topic watch on the same message.

## Setting it up

Watched tags are configured per bot, under `tags:` in `~/.config/teleclaude/config.yaml`:

```yaml
telegram:
  my_bot:
    api-key: "..."
    owner-id: 123456789
    tags:
      bug:
        route: agent # deliver tagged messages to the attached (main) session
        chats: [-1001234567890] # only in this group
        retention: 3m # keep them for three months
      urgent:
        route: agent
        from: allowed # only from people with access
        priority: 10 # beats #bug when a message has both
      release:
        retention: forever # not delivered; only kept, and findable by tag
```

| Key                  | Meaning                                                                                                                                                                                | Default             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `route`              | Where tagged messages go: `agent`, `delegate` or `triage` ([routes](#routes)). Without it, tagged messages are only kept.                                                              | none                |
| `instructions`       | For `triage` and `delegate`: what the helper may handle for this tag.                                                                                                                  | a generic note      |
| `instructions-file`  | Instead of `instructions`: a file holding them, read when the switchboard starts; relative to a [settings file](delegation.md#keeping-settings-in-a-repository). Not from `tag_watch`. | none                |
| `model`              | For `triage` and `delegate`: the helper's model.                                                                                                                                       | `haiku`             |
| `triage`, `delegate` | Instead of the flat `instructions` and `model`: each helper's own definition (`instructions` or `instructions-file`, `model`), so switching `route` picks the right one. Config only.  | none                |
| `stranger`           | Where tagged messages from [people without access](#people-without-access) go: `off`, or `{ route: triage, ... }`. Config only.                                                        | none (only kept)    |
| `actions`            | What the switchboard itself does with a tagged message: [move it into a topic](#moving-tagged-messages-into-a-topic). Config only; needs `chats`.                                      | none                |
| `from`               | `all`: everyone's messages, as data unless the sender has access. `allowed`: only people with access.                                                                                  | `all`               |
| `chats`              | Only messages in these chats (numeric ids; see `contacts` or `/teleclaude info`).                                                                                                      | every chat          |
| `retention`          | How long tagged messages are kept: `12h`, `30d`, `2w`, `3m` (months), `1y`, or `forever`.                                                                                              | the bot's retention |
| `priority`           | Which tag decides when a message carries several: the highest priority, then the first in config order.                                                                                | `0`                 |

The tag is written with or without `#`, in any case: tags match exactly and case-insensitively
(`#Bug` and `#bug` are the same tag, `#bugs` is another). An invalid entry is a configuration
error that names the key. The answer modes are the [shared vocabulary](delegation.md#answer-modes) every routing
setting uses; the older `to:` (`session`, `agent`, `triage`) is an error that names its route
(`to: session is now route: agent`, `to: agent is now route: delegate`).

## Routes

- `agent`: the attached (main) session gets the message (see [what it receives](#what-the-session-receives)).
- `triage`: a small model reads the message with the tag's `instructions`. A routine one gets the
  answer it drafts, sent to the chat; anything else comes to the session with a note. Messages with
  media, replies or forwards go straight to the session, since triage sees only the text.
- `delegate`: a background helper agent for this bot and tag, on the tag's model, with the same
  tools as the [delegate](delegation.md). It answers what its instructions allow and passes the rest
  to the session. Each tag has its own delegate, started with the first tagged message.

The helpers learn that a tagged message may not have addressed the bot, and answer in the chat
only when their instructions say so. Their answers go out only where sessions may send (see
below); when sending fails, the message comes to the session. History shows them as the helper's,
such as `Bot (triage for #question, session …)`.

**Give a helper instructions.** Without them it has only a generic note to go on, so it answers
almost nothing and passes nearly every message to the session, as if the tag's route were `agent`.
`/teleclaude status` and the `tag_watch` tool point out such tags. Say what it may answer itself,
and what must come to you:

```yaml
tags:
  question:
    route: triage
    instructions: >-
      Answer questions about installing and configuring the project from the README. Anything
      about a bug, a release date or a decision comes to the session.
```

A tag's route applies to unaddressed messages, and also to addressed ones when it is `triage` or
`delegate`: then the tag's helper takes the message instead of the session's delegation. An
addressed message with an `agent` tag (or a keep-only one) follows the usual routing, delegation
included.

## People without access

A tagged message from someone without any access (a person, not a peer bot) never reaches the main
session. By default it is only stored and kept. A tag's `stranger:` (config only) gives such
messages a triage helper of their own:

```yaml
tags:
  idea:
    route: agent # the owner's and allowed people's ideas come to the session
    stranger:
      route: triage # strangers' ideas get a small model's thanks, never the session
      instructions: Thank them for the idea in one short sentence, in their language.
      model: haiku
```

- Only `triage` is allowed (`agent` is refused: strangers never reach the main session; `delegate`
  is not offered yet, since a delegate can pass messages on to the session); `stranger: off` keeps
  their messages only.
- Without `stranger:`, a `triage` tag's own helper takes strangers' messages; an `agent` or
  `delegate` tag keeps them only.
- What triage cannot answer is dropped (it stays in the history), with a notice in Claude Code:
  it is never passed on to the session.
- Their helper answers are rate-limited per person with the bot's [strangers'](messages.md#people-without-access)
  `rate-per-hour` (the group's, when it sets one): over it, the message is still stored, kept and
  moved, but no helper is asked.

## Moving tagged messages into a topic

In a forum group, a tag's `actions:` (config only) can move tagged messages into a topic:

```yaml
tags:
  idea:
    route: agent
    chats: [-1001234567890] # the forum group (required: a topic id belongs to one group)
    actions:
      move-to-topic: 3 # the Ideas topic's thread id (see the topics tool or /teleclaude info)
      moved-note: ephemeral # ephemeral (default) | public | none
```

A message tagged `#idea` posted anywhere else in the group is forwarded into the topic (a forward,
so it keeps its author), the original deleted, and its sender told "Your #idea message was moved to
Ideas: <link>" (only they see it with `ephemeral`; everyone with `public`; nobody with `none`).
Messages already in the topic stay where they are. Routing then goes on with the moved message: the
session (or helper) gets the forward, in the topic, under the original sender; a reply to the
original sent before it was deleted counts as a reply to the forward.

The owner grants this in the config, so it runs without the [admin confirmation](admin.md) other
deletions wait for, and a session's `tag_watch` cannot set it. The bot must be a group
administrator with the _delete messages_ right: without it the move is skipped (the message is
routed where it is), logged once, and `/teleclaude info` (the `info` tool, with the group's chat id)
shows `Tag moves: off` with the reason. Telegram lets bots delete messages only within 48 hours,
which the move always is.

## Changing the watched tags from a session

A session can change the watched tags with the `tag_watch` tool: `list` shows them, `add`
watches a tag (or replaces its settings), `remove` stops watching one, `redirect` sends a watched
tag to another `route` (with new instructions or model), and `reset` goes back to the config. A
session cannot set `stranger`, `actions` or an `instructions-file`: those keep the config's.
Changes override the config, tag by tag, while the session is attached, and the tag's messages
go to that session (or the one its `session` names). They belong to the session's identity: the
plugin sends them again after a switchboard restart, and the bot's store keeps a copy, so the session
gets them back when it attaches again, also after its own restart. When two sessions change the
same tag, the later change wins. `/teleclaude disconnect`, `forget` or `reset` drops them.
`/teleclaude status` lists the watched tags in force and says which session changed them. See
[Routing](routing.md#configured-and-dynamic-routing).

## What counts as a hashtag

Telegram marks hashtags in a message's text or a media caption, and the bot reads those marks: a
`#` inside a word or a link is not a hashtag. `#tag@channel` counts as `#tag`.

## Groups and privacy mode

To see group messages that do not mention it, the bot needs its privacy mode off in BotFather
(`/setprivacy` → _Disable_), or to be a group administrator. With privacy mode on, it sees only
messages that address it, and the watch applies to those alone. `/teleclaude info` shows the bot's
privacy mode.

## What the session receives

A tagged message that did not address the bot comes to the session marked as such:

```
Tagged #bug (also #ui) in the group "Team", from Ann (@ann, id 5551234, no access), seen by @my_bot.
It did not address the bot; it came because the bot watches #bug: ...
```

- It comes quietly: no 👀 reaction, no "typing…", and no "no session" notice in the chat when no
  session is attached (the message is still stored, and history finds it).
- **Trust is unchanged.** The sender's access decides whether the text is an instruction or data,
  exactly as for any message: the owner's words may instruct the session, people with access only
  as far as the instructions allow, and anyone else's text is data. With `from: allowed`, messages
  from people without access are not delivered at all (they are still stored and kept).
- **Strangers never reach the session.** A tagged message from someone without any access (a person,
  not a peer bot) goes at most to a triage helper (the tag's `stranger:` route, else a `triage`
  tag's own), never to the session itself; otherwise it is only stored and kept. See
  [People without access](#people-without-access).
- **Forwarded messages stay data.** A forwarded tagged message is delivered as someone else's words,
  with who it came from, whoever forwarded it.
- **One message, one delivery.** A message that addresses the bot (a mention or a reply) and also
  carries a watched tag is delivered once, as a normal message, with a note naming its tags.
- **Several watched tags:** the one with the highest priority decides (then the first in config
  order); the others are listed.
- Late messages (kept by Telegram while the bot was offline) are only stored, as always.

The session can answer in the chat wherever sessions may send: your private chat, private chats
where someone with access wrote to the bot, and any group the bot is a member of. Telegram's own
rules gate groups (someone had to add the bot, and the group's permissions apply); teleclaude adds
no layer of its own. The same holds for reading the chat's history. Who may _instruct_ the bot is a
separate question: only people with access, whatever the chat.

## Retention

A tag's `retention` keeps its messages past the bot's `retention`, the same way as the
[keep reaction](messages.md#keeping-messages-and-pins): it only ever lengthens how long a message is
kept. When a message carries several watched tags, the longest retention wins. Retention applies to
every message with the tag in the watched chats, whoever sent it and whether or not it was
delivered. History marks such messages as kept, and `history kept=true` lists them.

## Finding tagged messages

`history` and `history_count` take `tag` (with or without `#`) alongside any range, for example
`tag: bug, since: 7d`. It finds messages stored since the hashtag watch arrived from Telegram's
marks, and older ones from their text.

## Telemetry

Each message with a watched tag adds to the `teleclaude.tags.matched` counter, labelled with the
deciding tag and its route (`agent`, `delegate`, `triage`, or `none` when it was only kept or left out by
`from: allowed`), and logs a `tag.matched` record with the chat and message ids and the tags. Only
watched tags appear in labels, and never message text. A move logs a `tag.moved` record with the
chat, the original and new message ids, the topic and the tag. See [Observability](observability.md).
