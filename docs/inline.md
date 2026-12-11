# Inline mode

In inline mode, someone types `@your_bot <query>` in **any** chat: a DM with a friend, a group the
bot isn't in, a channel. Telegram asks the bot for results and shows them above the input field;
the result they tap is posted into that chat by them, "via @your_bot".

teleclaude answers from the bot's `inline:` config, without a model: the first word of the query
is a **keyword** that picks a handler, and the rest of the query is its argument. Queries never
reach the session. The design and what comes later are in
[docs/design/inline-mode.md](design/inline-mode.md).

## Turning it on

Two things, in either order:

1. **Inline mode itself**, a setting of the bot on Telegram: send `/inline on` to the bot in your
   private chat (or have the attached session use the `inline` tool). `/inline off` turns it off;
   `/inline` shows whether it is on, the placeholder, and the configured keywords. BotFather isn't
   needed (Bot API 10.5 `setMySettings`).
2. **The `inline:` block** in the bot's config or settings file, then restart its sidecar
   (`/teleclaude restart`). With it, the sidecar asks Telegram for inline queries; without it,
   `@your_bot` shows nothing even with inline mode on.

```yaml
inline:
  placeholder: "link · app · cat" # the input field's hint after @your_bot
  feedback: 1 # share of chosen results Telegram reports back: 1, 10, 100, 1000; 0 = off
  group-users: false # people with group-only access may use inline mode
  cache: 30s # how long an answer is kept per person and query, here and by Telegram (0s-60m)
  menu: false # answer the empty query (just "@your_bot ") with the keywords
  handlers:
    link:
      type: static
      description: Our links # shown in the menu and the status
      results:
        - title: "teleclaude on GitHub"
          description: "The repository"
          text: "**teleclaude**: https://github.com/zmij/teleclaude"
          format: markdown # plain (default), markdown or html, as for messages
          url: https://github.com/zmij/teleclaude # optional: a link button under the posted message
          button: Open # optional: its text; default Open
          thumbnail: https://example.com/logo.png # optional
    app: { type: apps, offer: both } # needs apps:
    cat: { type: stickers, pack: cats, limit: 20 }
    me: { type: static, access: owner, results: [{ title: "My card", text: "…" }] }
  default: none # or a keyword: the handler for queries whose first word is no keyword
```

`placeholder` and `feedback`, when given, are applied when the sidecar starts and win over what
`/inline on <placeholder>` set; `/inline on|off` stays the switch.

Every sidecar that reads a settings file must know `inline:` before you add it there: an older
version refuses the whole file.

## Who gets results

A query names the person, never the chat, so access is by person:

| Who                                      | Gets                                                                |
| ---------------------------------------- | ------------------------------------------------------------------- |
| you (the owner)                          | every handler                                                       |
| people with **DM** access (`dm`, `both`) | the handlers whose `access` lets them in                            |
| people with **group-only** access        | nothing, unless `group-users: true` (then as DM access)             |
| everyone else, and bots                  | an empty answer, cached 300 s; nothing hints that the bot does more |

A handler's `access` is `access` (default: everyone above), `owner`, or a list of user ids, which
narrows it further (a listed person still needs access to the bot).

Answers are always **personal**: Telegram never shows one person's results to another.

## Handlers

- **`static`**: fixed results (up to 50). With an argument, only results whose title or
  description contains it (`@your_bot link repo`).
- **`apps`**: the bot's [Mini Apps](apps.md) the person may open. `offer` picks what it shows:
  - `open`: a button above the results, "Open apps", that opens the launcher (the list of apps
    they may open) as a Mini App right where they are. Needs Mini App launches set up (the
    bot's main Mini App, see [Mini Apps](apps.md)). Whether Telegram opens it outside your
    private chat with the bot is still to be confirmed live; if it doesn't, use `share`.
  - `share`: one result per app (filtered by the argument, by id or title); tapping one posts a
    card with an "Open" button: the app's direct link (`t.me/your_bot?startapp=<app>`), so it
    needs `apps.direct-link` or the app's own `/newapp` link. Whoever taps the button is checked
    against the app's access when it opens.
  - `both` (default).
- **`stickers`**: the stickers of a set the bot made (`pack`: its short name, without
  `_by_your_bot`), `limit` per page (up to 50; scrolling loads more). When the argument contains
  emoji that stickers carry, only those stickers (`@your_bot cat 😺`); otherwise the whole set.
  The set's list is read again after five minutes.

Code commands answering inline, `discovery: triage` (a small model mapping unmatched queries to a
keyword) and model answers are not available yet; their types are refused with a note.

## Mentions in groups

With inline mode on, typing `@your_bot ` in a group switches the input into inline mode, but
sending the text as typed still sends an ordinary message with a mention. With `default: none`,
`@your_bot please look at this` matches no keyword and gets an empty answer, so the results panel
stays empty and typing feels like a mention. The placeholder hints at the keywords.

## Privacy and logs

- The query is untrusted text typed by someone; it never reaches the session or a model.
- Logs at the default level carry the handler, the person's id, the chat type, the outcome and the
  time taken, never the query; at `debug` its first 32 characters. Queries from people without
  access are only counted.
- Nothing is stored per query. `/inline` lists the keywords; the `inline` tool's `status` shows the
  handlers and counts since the sidecar started: answers and chosen results per handler (chosen only with
  `feedback`), how many people queried, and how many queries came from people without access.
