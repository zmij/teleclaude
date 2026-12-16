# Group boosts

Telegram Premium users (and gift codes and giveaways) can boost a group. The bot records every
boost it hears about, shows them in `info`, and, if you ask for it, thanks the booster and tells
you.

## What Telegram sends

Telegram reports boosts only to bots that are **administrators** of the group: a `chat_boost`
update when someone boosts it, and `removed_chat_boost` when a boost is taken away (a Premium
user can move a boost to another chat after a cooldown). The switchboard asks for both. The group
also shows a "boosted the group" service message; the bot stores it in history as
`[boosted the group]` (or `×N` for several at once) and never passes it to the session.

A boost ends when it is removed or when it expires (when the booster's Premium ends, or a gift
code's period runs out). Telegram may send nothing when a boost expires, so the bot counts a boost
as active only until its expiry date.

Each boost source is recorded: `premium`, `gift_code` or `giveaway` (a giveaway nobody has
claimed yet has no booster).

## Info and logs

`info` for a group (or `/teleclaude info <chat>`) shows its active boosts and who holds them,
for example `• Boosts: 3 active (@ann ×2, @bob)`. Only boosts the bot has seen since it became an
administrator are counted.

The switchboard logs each boost at `info` as `chat.boost.added` and `chat.boost.removed` (with the
group, the source, the booster's id and username, and the active count) and the service message
as `chat.boost.message`. Display names are logged only with `include-names`.

## Thanks and notices

Both are off by default. Settings go under the bot, in the config or the bot's settings file:

```yaml
telegram:
  my_bot:
    boosts:
      # The default for every group (optional).
      thanks: "Thank you for boosting {group}, {first_name}!"
      groups:
        -1001234567890: # a group's own settings; each key falls back to the default
          thanks:
            text: "**Thanks**, {name}! {group} now has {count} boosts."
            format: markdown
            visibility: public
            topic: 12
          notify-owner: true
        -1009876543210:
          thanks: off
```

`thanks` is a fixed text (or `off`), written by the switchboard: `route: deterministic` in the shared
route vocabulary, the default and for now the only route. `route: agent` is refused, because the
booster's name is someone else's text and thanks never reach the main session; `route: triage`
and `route: delegate` (helper-written thanks) are not supported yet. The text may use these
placeholders, filled in after formatting, so a name cannot add markup:

| Placeholder    | Value                                                      |
| -------------- | ---------------------------------------------------------- |
| `{name}`       | the booster's full name (else `@username`, else `user ID`) |
| `{first_name}` | their first name (else as `{name}`)                        |
| `{username}`   | their `@username` (else as `{name}`)                       |
| `{group}`      | the group's title                                          |
| `{count}`      | the group's active boosts, this one included               |

| Key            | Meaning                                                                  |
| -------------- | ------------------------------------------------------------------------ |
| `route`        | `deterministic` (default; the only route for now)                        |
| `text`         | the thanks (a plain string is the same as `{ text: ... }`)               |
| `format`       | `plain` (default), `markdown` or `html`                                  |
| `visibility`   | `ephemeral` (default: only the booster sees it) or `public`              |
| `topic`        | forum topic to post in; default General                                  |
| `notify-owner` | also send you a silent notice of each boost and removal; default `false` |

Unclaimed giveaways and bots are never thanked. A thanks Telegram refuses (no right to post in the
group, say) is logged as `chat.boost.thanks_failed`; the boost is still recorded.
