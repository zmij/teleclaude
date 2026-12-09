# Hashtag watch

A bot can watch hashtags: a message tagged `#bug` in a team group reaches the attached session even
when nobody addressed the bot, and tagged messages can be kept longer than the bot's retention.

## Setting it up

Watched tags are configured per bot, under `tags:` in `~/.config/teleclaude/config.yaml`:

```yaml
telegram:
  my_bot:
    api-key: "..."
    owner-id: 123456789
    tags:
      bug:
        to: session # deliver tagged messages to the attached session
        chats: [-1001234567890] # only in this group
        retention: 3m # keep them for three months
      urgent:
        to: session
        from: allowed # only from people with access
        priority: 10 # beats #bug when a message has both
      release:
        retention: forever # not delivered; only kept, and findable by tag
```

| Key         | Meaning                                                                                                 | Default             |
| ----------- | ------------------------------------------------------------------------------------------------------- | ------------------- |
| `to`        | Where tagged messages go: `session` (the attached session). Without it, tagged messages are only kept.  | none                |
| `from`      | `all`: everyone's messages, as data unless the sender has access. `allowed`: only people with access.   | `all`               |
| `chats`     | Only messages in these chats (numeric ids; see `contacts` or `/teleclaude info`).                       | every chat          |
| `retention` | How long tagged messages are kept: `12h`, `30d`, `2w`, `3m` (months), `1y`, or `forever`.               | the bot's retention |
| `priority`  | Which tag decides when a message carries several: the highest priority, then the first in config order. | `0`                 |

The tag is written with or without `#`, in any case: tags match exactly and case-insensitively
(`#Bug` and `#bug` are the same tag, `#bugs` is another). An invalid entry is a configuration
error that names the key.

Targets other than `session` (`triage` and `agent`, handled by cheaper helpers) and changing the
watched tags from a session come in a later version.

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
- **Forwarded messages stay data.** A forwarded tagged message is delivered as someone else's words,
  with who it came from, whoever forwarded it.
- **One message, one delivery.** A message that addresses the bot (a mention or a reply) and also
  carries a watched tag is delivered once, as a normal message, with a note naming its tags.
- **Several watched tags:** the one with the highest priority decides (then the first in config
  order); the others are listed.
- Late messages (kept by Telegram while the bot was offline) are only stored, as always.

The session can answer in the chat only where sessions may send: your private chat and chats where
someone with access has addressed the bot. The same holds for reading the chat's history.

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
deciding tag and its target (`session`, or `none` when it was only kept or left out by
`from: allowed`), and logs a `tag.matched` record with the chat and message ids and the tags. Only
watched tags appear in labels, and never message text. See [Observability](observability.md).
