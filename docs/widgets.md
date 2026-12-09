# Widgets

Telegram widgets (Bot API 10.4) are small HTML pages shown inside a message. A widget has no
network access and can't navigate. It draws itself from two strings the bot writes, and it can
send the bot short requests when someone taps it. teleclaude lets a session create and drive
widgets. The sidecar sends them, checks them against Telegram's limits and routes their requests,
but never interprets a layout or its data.

## Limits

| What                       | Limit                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| Layout                     | one HTML document, at most 32768 bytes of UTF-8, at most 4096 bytes after zlib compression at level 9 |
| `public_data`, `chat_data` | at most 1024 bytes each (often JSON)                                                                  |
| Request from the widget    | 1-64 bytes; at most 5 requests per 5 s per user                                                       |
| Answer to a request        | at most 1024 bytes, within 15 s                                                                       |
| Size                       | width 200 px and up (or the bubble's width), height 50-600 px                                         |
| Where                      | in production, only in private chats with the bot                                                     |

Inside the widget, `TelegramWidget.publicData` and `TelegramWidget.chatData` hold the data, the
`publicDataChanged` and `chatDataChanged` events say when it changes, and
`TelegramWidget.request(data)` sends the bot a request. Telegram's guide:
<https://core.telegram.org/bots/widgets>.

## Session tools

- **`widget_create`:** sends a widget from a layout file the session wrote (an absolute path), with
  optional initial data, size, caption, topic and `inert_data` (see below). The sidecar refuses a layout or data over the
  limits and says why. Returns the widget's id. Its requests come to the session unless
  `subscribe: false`.
- **`widget_update`:** changes `public_data` and/or `chat_data`. At most one change a second per
  widget is sent; faster changes are queued and the latest one wins.
- **`widget_answer`:** answers a request by its query id. The answer goes to that widget only and
  doesn't change its data.
- **`widgets`:** lists the bot's widgets, or removes one (deletes its message), sends one again,
  subscribes to its requests or unsubscribes.
- **`widget_handler`:** chooses who answers a bot's widget requests in this session (see below).

Requests reach the session as messages marked as data, with the viewer's id and access, the
widget, the request's data and a query id. When the session doesn't answer within about 12
seconds, the sidecar answers empty, so a widget never hangs. It also answers empty at once for
viewers without access to the bot, for widgets nobody subscribes to, and when no session is
attached.

Widgets are kept in the store, so they survive a sidecar restart. Requests go to whichever session
is attached, so they follow a take-over.

## When nobody drives a widget

A widget is _live_ while a session is attached and the widget is subscribed. It goes **inert** when
nobody drives it: when the attached session detaches and nobody takes over (after a 30-second grace
period, so a restart or a quick reattach changes nothing), or at once when it is unsubscribed. An
inert widget:

- shows its `inert_data`, if `widget_create` was given one: the sidecar writes it once as the
  widget's `public_data`, so the layout can draw a "closed" state from it (otherwise the last state
  stays);
- has its requests answered empty, within Telegram's 15 seconds (they are still recorded);
- doesn't send updates: `widget_update` keeps the data and shows it when the widget is live again.

A session that attaches (or subscribes it again) makes it live: the sidecar writes back its kept
`public_data` and `chat_data`.

Telegram fixes two things when a widget is sent: its HTML (no method replaces it; for a new
layout, send a new widget) and whether it may send requests (`allow_queries`, always on for
teleclaude's widgets, so an inert widget's requests are answered empty rather than switched off).
Removing a widget deletes its message, which Telegram allows only within 48 hours of sending it;
after that `remove` refuses and says so.

## Handling requests with a helper

A busy session doesn't have to answer every tap. Requests can go to:

- `off`: the session itself (the default);
- `triage`: a small model answers from instructions, and the ones it can't answer come to the
  session;
- `agent`: a helper agent with only the widget tools answers and updates the widgets.

The defaults come from the bot's config, and the session can change them at any time with
`widget_handler`:

```yaml
telegram:
  my_bot:
    widgets:
      handler: triage # off | triage | agent
      model: haiku
      instructions: |
        The dashboard sends "refresh": answer {"ok":true} and nothing else.
```

## Example: a status dashboard

[`examples/widgets/dashboard.html`](../examples/widgets/dashboard.html) (shipped with the plugin)
shows the attached session, polling, delegation, three counters and a status line, all read from
`public_data`, in the chat's own colours. Its Refresh button sends the request `refresh`.

A session creates it with `widget_create` (`layout_path` pointing at the file, `height` about 200)
and keeps it current with `widget_update`, passing JSON such as:

```json
{
  "session": "teleclaude (687a81c5)",
  "polling": true,
  "delegation": "triage",
  "unread": 2,
  "pending": 1,
  "polls": 0,
  "status": "running the test suite",
  "at": "14:05"
}
```

On a `refresh` request it answers with `widget_answer` and sends fresh data with `widget_update`.
Nothing about the dashboard is special to the sidecar: it uses the same tools as any widget.

## Not enabled yet

Telegram is rolling widgets out in steps. Until it reaches your bot, every `sendWidget` is refused
with `INPUT_MEDIA_WIDGET_NOT_ALLOWED`, even in a private chat and even for `<p>hi</p>`. There is no
setting to turn them on; teleclaude reports it as "Telegram hasn't enabled widgets for this bot
yet", and sessions fall back to ordinary messages. Everything works on Telegram's test server.
