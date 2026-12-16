# Widgets

Telegram widgets (Bot API 10.4) are small HTML pages shown inside a message. A widget has no
network access and can't navigate. It draws itself from two strings the bot writes, and it can
send the bot short requests when someone taps it. teleclaude lets a session create and drive
widgets. The switchboard sends them, checks them against Telegram's limits and routes their requests,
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
  optional initial data, size, caption, topic, `type`, `interactive` and `inert_data` (see below).
  The switchboard refuses a layout or data over the limits and says why. Returns the widget's id.
- **`widget_update`:** changes `public_data` and/or `chat_data`. At most one change a second per
  widget is sent; faster changes are queued and the latest one wins.
- **`widget_answer`:** answers a request by its query id. The answer goes to that widget only and
  doesn't change its data.
- **`widgets`:** lists the bot's widgets, or removes one (deletes its message), sends one again,
  stops one or resumes it.
- **`widget_handler`:** chooses who answers the requests of a widget type in this session (see
  below).

## Types and interactive widgets

Every widget has a **type**: the name `widget_create` gave it, or by default its layout file's name
without the extension (`dashboard.html` → `dashboard`). A type is 1-64 letters, digits, `-`, `_`
or `.`. The type picks who handles the widget's requests, so several kinds of widget can be in
flight with different handling.

A widget is **interactive** unless `widget_create` says `interactive: false`. A display-only widget
is sent with `allow_queries` off, so Telegram doesn't let it send requests at all; that can't be
changed after sending (neither can the HTML). Its data can still be updated.

## Requests come by themselves

Requests of interactive widgets are pushed to the attached session, like messages: there is
nothing to subscribe to. The plugin passes each to its type's handler, and what no handler takes
reaches the session as a message marked as data, with the viewer's id and access, the widget and
its type, the request's data and a query id. When nobody answers within about 12 seconds, the
switchboard answers empty, so a widget never hangs. It also answers empty at once for viewers without
access to the bot, for stopped widgets and when no session is attached.

Requests reach a session only between its turns. A session in the middle of a long turn misses
Telegram's 15 seconds, which is why handlers exist.

## Ownership and the attach report

Widgets belong to the session that created them, and are kept in the store, so they survive a
switchboard restart. When a session attaches, it owns every widget in flight from then on (it _takes
over_ the ones another session created) and gets one message listing them: id, chat, type,
interactive or display-only, live or stopped, when its data last changed, and whom it was taken
over from. Nothing is sent when there are none. The session decides what to do with them: keep
driving them, stop them or remove them.

## When nobody drives a widget

A widget is _live_ while a session is attached and the widget isn't stopped. It goes **inert**
when nobody drives it: when the attached session detaches and nobody takes over (after a 30-second
grace period, so a restart or a quick reattach changes nothing), or at once when the session stops
it with `widgets` (`stop`). Stopping is the only opt-out, and it is explicit: there is no
unsubscribing. It is how a session ends a widget it can no longer delete. An inert widget:

- shows its `inert_data`, if `widget_create` was given one: the switchboard writes it once as the
  widget's `public_data`, so the layout can draw a "closed" state from it (otherwise the last state
  stays);
- has its requests answered empty, within Telegram's 15 seconds (they are still recorded);
- doesn't send updates: `widget_update` keeps the data and shows it when the widget is live again.

A session that attaches makes the widgets that aren't stopped live again, and `resume` does it for
a stopped one: the switchboard writes back its kept `public_data` and `chat_data`.

Removing a widget deletes its message, which Telegram allows only within 48 hours of sending it;
after that `remove` refuses and says so (stop it instead).

## Handlers: who answers requests

A busy session doesn't have to answer every tap. A widget type's requests go to a `route`, in the
[shared vocabulary](delegation.md#answer-modes):

- `agent`: the main session itself (the default);
- `triage`: a small model answers from instructions, and the ones it can't answer come to the
  session;
- `delegate`: a helper agent with only the widget tools (answer, update, list) answers and updates
  the widgets; the session stays their owner.

The bot's config sets a default and handlers per type. Each takes `route`, and the definition of
its helper: the flat `instructions` (or `instructions-file`) and `model` for the chosen route, or a
`triage:` and a `delegate:` block each, so that switching the route picks the right one. A type's
missing definition comes from the default's for the same route:

```yaml
telegram:
  my_bot:
    widgets:
      default:
        route: agent # agent | triage | delegate
        triage: { model: haiku, instructions: Answer "ping" with {"pong":true}. }
      types:
        dashboard:
          route: triage
          instructions: |
            The dashboard sends "refresh": answer {"ok":true} and nothing else.
        quiz:
          route: delegate
          model: sonnet
          instructions: Check the answer against the quiz in chat_data and update the score.
```

`handler:` (`session`, `triage`, `agent`) is the old name of `route:` and a configuration error that
names the new value (`handler: session is now route: agent`, `handler: agent is now route:
delegate`); so are `handler`, `model` and `instructions` directly under `widgets:` (they go under
`default:`).

The session can change any of it at any time with `widget_handler` (`route`, and `type`, or no type
for the default; `route: config` goes back to the config). Its choice wins over the config: for a type, the
session's choice for that type, then the config's, then the session's default, then the config's
default. The choice is remembered in the session's state, so it survives a plugin reload, and in
the bot's store, so it comes back when the session resumes its attachment after it restarted (a
disconnect or a take-over drops it).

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
Nothing about the dashboard is special to the switchboard: it uses the same tools as any widget.

## Not enabled yet

Telegram is rolling widgets out in steps. Until it reaches your bot, every `sendWidget` is refused
with `INPUT_MEDIA_WIDGET_NOT_ALLOWED`, even in a private chat and even for `<p>hi</p>`. There is no
setting to turn them on; teleclaude reports it as "Telegram hasn't enabled widgets for this bot
yet", and sessions fall back to ordinary messages. Everything works on Telegram's test server.
