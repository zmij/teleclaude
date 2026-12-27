# Inline mode: design

Status: phases 0 to 2 implemented (config, access, `static`, `apps` and `stickers`; code
commands answering inline with kinds `inline` and `inline-chosen`, `tc.inline.answer` and a
sticker and photo stash; see [the guide](../inline.md)), and `discovery: triage`
([#422](https://github.com/zmij/teleclaude/issues/422)). An
`uploadStickerFile` file id turned out not to work in an inline sticker result
(`STICKER_DOCUMENT_INVALID`), so stashed stickers and photos are posted to the owner's chat (or
`sticker-stash: <chat id>`) and deleted at once for their file ids. Issue
[#184](https://github.com/zmij/teleclaude/issues/184).

In inline mode, a person types `@<bot> <query>` in **any** chat (a DM with a friend, a group the bot
isn't in, a channel they post to). Telegram sends the bot an `inline_query`, the bot answers with a
list of results, and the result the person taps is sent into that chat **by the person**, "via
@bot". Today the switchboard recognises `inline_query` updates and files them as unhandled.

This document decides what teleclaude answers, to whom, how it is configured, how fast it must be,
how it stays out of the way of ordinary mentions, what the session and code commands see, and the
order of work. Facts about the Bot API below are checked against
[the Bot API page](https://core.telegram.org/bots/api#inline-mode) as of Bot API 10.5
(November 2026) and [the inline bots introduction](https://core.telegram.org/bots/inline).

## Goals and non-goals

Goals, in order:

1. **Deterministic first.** Most answers come from config or a pack the bot owns, without a model,
   inside Telegram's time limit.
2. **Apps anywhere.** Open a Mini App, or share a link to one, from chats the bot isn't in.
3. **Stickers anywhere.** Offer stickers from a pack the bot owns, e.g. `@tcldbot cat`.
4. **Code commands answer inline** through the command SDK, with a hard deadline.
5. **Default deny.** Only people with access get results; everyone else gets nothing, unless the
   owner opens a handler answered without a session or a model to anyone (`access: any`).
6. **Quiet.** Ordinary `@bot please look` mentions in groups aren't disturbed.

Non-goals (for now): games, payments and paid media, location-based results, widgets in inline
results (Bot API 10.4 adds them, but not in production yet), guest queries (see "Related: guest
queries" and [Guest mode](guest-mode.md)), and a model answering synchronously in the results list.

## 1. What the Bot API offers

| Piece                                     | Facts that shape the design                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InlineQuery`                             | `id`, `from` (the user), `query` (**up to 256 characters**), `offset`, optional `chat_type`: `sender` (the private chat with the bot), `private`, `group`, `supergroup`, `channel`; missing for secret chats. **No chat id.** Optional `location`.                                                                                                   |
| `answerInlineQuery`                       | **At most 50 results.** `cache_time` (server-side cache, **default 300 s**), `is_personal` (cache per user, otherwise any user sending the same query may get the same results), `next_offset` (≤ 64 bytes; empty means no more), `button` (above the results).                                                                                      |
| Time limit                                | **Not documented.** In practice, an answer later than about 10 s fails with "query is too old and response timeout expired"; clients show a spinner meanwhile. We budget **2.5 s** for synchronous handlers.                                                                                                                                         |
| `InlineQueryResultsButton`                | Exactly one of `web_app` (opens a Mini App **for the person typing, from whatever chat they are in**; the app can return with `switchInlineQuery`) or `start_parameter` (opens the private chat with `/start <param>`, 1-64 of `A-Za-z0-9_-`).                                                                                                       |
| Result types                              | 20 types. Useful first: `article` (title, description, thumbnail, `input_message_content` with text), `photo`/`gif` by URL, the `Cached*` types by `file_id` (`sticker`, `photo`, `document`, …).                                                                                                                                                    |
| Buttons on sent results                   | An inline keyboard may be attached to a result. `web_app` buttons are **only allowed in private chats between the user and the bot**, so inline-sent messages can't carry them; `url` buttons can, including our direct link `t.me/<bot>?startapp=<app>` ([#180](https://github.com/zmij/teleclaude/pull/180)), which opens the app inside Telegram. |
| `chosen_inline_result`                    | `result_id`, `from`, `query`, and `inline_message_id` **only if the sent message has an inline keyboard**. Delivered only when feedback is on, as 1 of every 1, 10, 100 or 1000 choices.                                                                                                                                                             |
| Editing sent inline messages              | `editMessageText` / `editMessageReplyMarkup` with `inline_message_id` (from the chosen result or a callback query on its buttons).                                                                                                                                                                                                                   |
| Switch buttons                            | `switch_inline_query`, `switch_inline_query_current_chat`, `switch_inline_query_chosen_chat` on our own messages put `@bot <query>` into an input field.                                                                                                                                                                                             |
| **Setup: `setMySettings` (Bot API 10.5)** | The bot can **turn inline mode on itself**: `supports_inline_queries`, `inline_query_placeholder`, `inline_feedback_share_denominator` (1, 10, 100, 1000; 0 = off), `needs_inline_query_location`. BotFather's `/setinline`, `/setinlinefeedback` and `/setinlinegeo` do the same by hand.                                                           |

**Decision: the bot's inline settings are set by the switchboard**, through `setMySettings`, not by
hand in BotFather. Rejected: requiring BotFather (it was the only way before 10.5, and it drifts
from what teleclaude believes). Two places set them:

- **Phase 0, the switch** ([#189](https://github.com/zmij/teleclaude/pull/189), merged, plus a
  session tool in a follow-up), so the owner can try inline mode on a live bot before anything
  else:
  - the owner-only command `/inline` (or `/inline status`): whether inline mode is on, and the
    placeholder, read back through `getMe` (now `BotFullInfo` with `supports_inline_queries` and
    `inline_query_placeholder`);
  - `/inline on [placeholder…]` and `/inline off`: `supports_inline_queries`, and
    `inline_query_placeholder` when one is given;
  - a **session tool** doing the same (status, on, off, placeholder), so the attached session can
    switch it while it sets inline mode up for the owner. Owner-level like `/inline`: it acts on
    the bot's own settings.

  Phase 0 doesn't answer queries: `inline_query` stays out of `allowed_updates`, so switching it on
  is harmless.
- **From phase 1, the `inline:` block** holds the handlers; its `placeholder` and `feedback`
  (`inline_feedback_share_denominator`), when given, are applied at start-up and win over what
  `/inline` set. `/inline on|off` stays the switch.

From phase 1 the switchboard adds `inline_query` and `chosen_inline_result` to `allowed_updates` when
`inline:` is configured.

## 2. Access

A query names the **user**, not the chat. Inline mode works in chats the bot can't see, so the
chat-based rules (group access, allowed chats) can't apply.

| Who                                      | Gets                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| the owner                                | everything configured                                                                   |
| people with **DM** access (`dm`, `both`) | the handlers whose `access` allows them (default: all but `owner`-only handlers)        |
| people with **group-only** access        | nothing (`group-users: false`, the default); `group-users: true` treats them as DM      |
| strangers (no access)                    | **an empty answer**, `is_personal`, cached for 300 s; no button, no hint the bot exists |

- **Why group-only people are out by default:** group access means "may talk to the bot in this
  group". Inline mode would let them use it in any chat, which is wider. The owner can opt in.
- **A stranger gets empty results, not a refusal** (decided). An answer like "you have no access"
  would be sent into the chat if tapped and would advertise the bot. Rejected: a `start_parameter`
  button asking for access (it invites noise).
- **Per-handler access:** `owner`, `access` (default) or a list of user ids, never wider than the
  bot's allowlist (as for apps and commands); or `any`, the one opt-in wider than it, for `static`,
  `command` and `apps` handlers only (no session, no model, never triage): strangers then get
  those handlers, by keyword, `default` or `menu` (docs/inline.md#a-public-bot).
- **Rate limits per user:** inline queries arrive per keystroke (section 5), so the limit counts
  **handler runs**, not queries: static, apps and stickers answers are cheap and cached; `command`
  handlers default to 30 runs a minute per person, model handlers to 10 an hour per person. Over the
  limit, the answer is empty with a short `cache_time`.
- **Answers are always `is_personal: true`**, so Telegram never serves one person's results (their
  apps, their access) to another. Cost: less server-side caching, which our own cache makes up for.

## 3. Configuration

In the bot's settings file (non-secret, like `commands:`):

```yaml
inline:
  placeholder: "cat · app · link …" # shown after @bot in the input field
  feedback: 1 # share of chosen results reported back: 1, 10, 100, 1000; 0 or absent = off
  group-users: false # people with group-only access may use inline mode
  cache: 30s # how long our own cache keeps an answer per (user, query); Telegram's cache_time too
  menu: false # answer the empty query with the keyword menu (section 3.1); off by default
  discovery: keywords # or triage: a small model maps unmatched queries to a keyword (section 3.1)
  handlers:
    cat: { type: command, command: cat } # the regular /cat, see section 3.3
    stickers: { type: stickers, pack: ai_to_roman_with_love, limit: 20 } # browse a pack
    app: { type: apps, offer: both } # open | share | both (default); section 3.2
    link:
      type: static
      results:
        - title: "teleclaude on GitHub"
          text: "https://github.com/zmij/teleclaude"
          description: "The repository"
    roll: { type: command, command: dice } # a code command declared under commands:
    ask: { type: model, route: triage, deadline: 20s } # deferred, phase 3 (deferred), section 6
  default: none # or the name of a handler, for queries that match no keyword
```

- **Matching:** the first word of the query (case-insensitive) selects the handler; the rest is the
  handler's argument. The empty query (just `@bot `) is section 3.1.
- **`default: none`** (the default): a query whose first word matches no handler gets an empty
  answer. This is what keeps mentions quiet (section 5).
- **Handler kinds:**
  - **`static`**: fixed `article` results (title, description, text with `format`, optional
    `url` button, thumbnail URL) and links. Deterministic.
  - **`apps`**: the results button that opens the app list in place, and/or results that post a
    share card with a link, chosen by `offer`. Section 3.2.
  - **`stickers`**: `InlineQueryResultCachedSticker` from a pack the bot owns (the switchboard already
    knows its packs through the stickers service), optionally filtered by the argument against the
    stickers' emoji and keywords. Paginated with `next_offset` (50 per page).
  - **`command`**: a code command from `commands:` runs with a new invocation kind `inline`
    (section 7). Deadline **2.5 s**; on timeout the answer is empty with a 5 s cache, and the run is
    killed.
  - **`model`**: `triage` or `delegate`, never the main session. **Not synchronous**, and phase 3,
    which is deferred (section 6).
- **The project file** (`.claude/teleclaude.md`) **may not declare inline handlers.** Inline mode is
  bot-wide and reaches chats the bot can't see; a session-scoped handler that appears and disappears
  with attachment would change what strangers' chats receive. Rejected for now.
- Settings files are read by every switchboard version on the machine, so `inline:` must only be added
  after every switchboard reading that file runs a version that knows the key (the `direct-link` lesson).

### 3.1 The empty query and the keyword menu

When someone types `@bot ` and nothing else, Telegram sends a query with an empty `query`. What can
we show?

- Results are things to **post**. A result can't put text into the person's input field; tapping
  one sends its message into the chat at once.
- A posted message can carry a `switch_inline_query_current_chat` button, which, when pressed,
  puts `@bot cat ` into the input field of **whoever presses it**.

So a "keyword menu" would be one `article` per keyword ("🐱 cat — a fresh cat sticker"), and
tapping one would **post** a small message into the chat, say "Try @bot cat", with a button that
puts `@bot cat ` into the input. That is a message in someone else's chat nobody asked for, just
to learn a keyword; the placeholder (`cat · app · link …`) teaches the same without posting.

**Decision: no menu by default.** The empty query gets an empty answer, like an unknown keyword;
the placeholder is the hint. `menu: true` turns the menu above on for bots where it helps (many
keywords, people new to them). `menu: <keyword>` instead runs that handler for the empty query, with
an empty argument, as if its keyword was typed: for bots with one main handler, whose results then
show up without typing anything.

**Discovery is deterministic.** Which handler answers is a fixed mapping from the first word to a
handler; no model is involved by default (`discovery: keywords`). The one option is
`discovery: triage`: a query whose first word matches nothing is given to the small triage model,
which may only pick one of the configured keywords (or none), and the query is then answered as if
it began with that keyword. It runs after the person stops typing (the same query unchanged for
1 s), at most a few times a minute per person, and its pick is cached per query. **Never the main
session**: inline queries are keystrokes from chats the session can't see, and nothing about them
reaches it.

As built ([#422](https://github.com/zmij/teleclaude/issues/422)): the switchboard sends an
`inline-discover` event (the query and the keywords the person may use, with their descriptions)
to the first attached session of the owner's own (never a sandbox's, nor an untrusted OS user's)
within usage limits. Its plugin asks a small model and answers with `inline-discover-answer`: a
keyword, none, or why there is none; unlike a command's triage it never falls back to the
session. The model has the inline time limit (2.5 s); "a few times a minute" is three; the pick is
kept for `cache`. A query typed over during the quiet second answers empty, and an answer without
a settled pick (no answer, over the rate) is not cached.

### 3.2 Apps: the results button and app results

These are two different things, and `offer` on the `apps` handler picks which are offered:
`open` (only the results button), `share` (only app results), or `both` (the default). Without an
`apps` handler there is neither.

**The results button** (`InlineQueryResultsButton` with `web_app`, above the list of results):

> Alice is in a chat with Bob. She types `@bot app`. Above the results is a button "Open apps".
> She taps it, and the launcher (`<public-url>/_tc/launch`, the list of apps she may open) opens as
> a Mini App right there, over the chat with Bob, without leaving it. She uses an app; nothing is
> posted to the chat. If the app wants to share something, it calls `switchInlineQuery("app board")`,
> which puts `@bot app board` back into the input field, and she can post the result.

The launcher checks Alice from the launch data, as it does now. The Bot API page restricts
`InlineKeyboardButton.web_app` (buttons **on messages**) to private chats with the bot, but does
**not** say that about `InlineQueryResultsButton.web_app`; it is described as opening a Web App
for the user. **That needs a live test** in a group and in a chat with another person (phase 1's
first task). If it turns out to be private-chat-only, the button becomes a `start_parameter` button
that opens the DM with the bot, where the app list works.

**App results** (one `article` per app, in the list):

> Alice types `@bot app board` and taps the "📋 Board" result. A card is posted into the chat with
> Bob, "via @bot": the app's title and description and a button "Open". Bob taps the button: it is
> a `url` button to `t.me/<bot>?startapp=board`, which opens the board inside Telegram for him. If
> Bob may open the board, he sees it; if not, he sees the app's refusal page.

The card can't use a `web_app` button (those only work on messages in the private chat with the
bot), hence the direct link (`t.me/<bot>?startapp=<app>`, or the app's own `/newapp` link from
[#181](https://github.com/zmij/teleclaude/pull/181)); requires `apps.direct-link`. The card
reveals only the app's title and link; access is checked when it opens.

### 3.3 /cat inline

`@bot cat` should post a **fresh** cat sticker, as `/cat` does, with /cat's rate limit and its
jokes, but **without adding it to the pack**: a cat posted into someone else's chat needn't grow
the pack. The difficulty is that results must exist **before** the person picks one, within
Telegram's inline window, and a query fires on every keystroke pause.

What Telegram allows here:

- A sticker result (`InlineQueryResultCachedSticker`) needs the `file_id` of a sticker already on
  Telegram's servers. It needn't be in a set, but the bot has to get a `file_id` for it somehow:
  - `uploadStickerFile` returns a `File` with a `file_id`, but is documented only "for later use in
    `createNewStickerSet`, `addStickerToSet` or `replaceStickerInSet`". Whether that `file_id`
    works as `sticker_file_id` is **not documented: test it live** (phase 2's first task).
    Tested: it does not; `answerInlineQuery` refuses it with `STICKER_DOCUMENT_INVALID`.
  - The reliable way: `sendSticker` the file to a stash chat the bot owns (a private channel, set
    in the handler's config), take `sticker.file_id` from the reply and delete the stash message.
    One extra call.
- A posted inline sticker can't become something else: `editMessageMedia` has no sticker type, so
  the only edit is its `reply_markup`, through `inline_message_id`, which exists only if the
  message has an inline keyboard and arrives only with `chosen_inline_result` (feedback on).

**How long /cat takes today** (tcldbot, 11 Dec 2026). The switchboard doesn't log run durations, so
these are from the store and /cat's own state: from the `/cat` message (Telegram's date, whole
seconds) to the time /cat marked that picture used. They include delivery of the update, starting
the process, converting the picture, `addStickerToSet` and `sendSticker`.

| `/cat` at (UTC) | picture used at | elapsed   | note                                                    |
| --------------- | --------------- | --------- | ------------------------------------------------------- |
| 17:34:44        | 17:34:51.450    | 7.5-8.5 s | refilled its queue of ready pictures (three 404s first) |
| 18:03:57        | 18:03:57.931    | 0.9-1.9 s | from the ready queue                                    |
| 18:04:24        | 18:04:24.749    | 0.7-1.7 s | from the ready queue                                    |
| 18:04:31        | (text reply)    | 0.6-1.6 s | a joke or the rate limit; no picture                    |
| 18:04:39        | 18:04:39.537    | 0.5-1.5 s | from the ready queue                                    |
| 18:06:58        | 18:06:58.954    | 1.0-2.0 s | from the ready queue                                    |
| 19:16:10        | 19:16:11.116    | 1.1-2.1 s | from the ready queue                                    |

Six samples, so a rough picture: **about 1-2 s when a downloaded picture is waiting** (/cat keeps a
queue of them, 14 now), **7-9 s when it has to search and download first**. Inline, the sticker
calls change (`addStickerToSet` and `sendSticker` to the chat out, an upload or stash send in), so
the fresh path should cost about the same 1-2 s. That is inside Telegram's ~10 s, but not inside
our 2.5 s budget with any margin, and a refill run is far over it.

**Decision: fresh when ready in time, a random pack sticker otherwise.**

1. `@bot cat` runs the command with invocation kind `inline`. It starts making a fresh sticker
   from the next ready picture (convert, upload or stash, get the `file_id`) and answers with it
   as one cached sticker result **if it is done within 2 s**.
2. If not (no ready picture, slow conversion, slow upload), it answers with a **random sticker
   from the existing pack** instead, and lets the fresh one finish in the background: the next
   query (and the person's next keystrokes, through the per-person cache) gets it. So at most one
   fresh sticker waits unused, and it is never in the pack.
3. The sticker carries one button, "🐱 Another" (`switch_inline_query_current_chat: "cat"`), so the
   next cat is a tap away (and the message has an `inline_message_id`).
4. **Rate limit and use:** with feedback on, `chosen_inline_result` runs the command with kind
   `inline-chosen`, which counts the use against /cat's limit and marks the picture used, as a /cat
   run does after sending. With feedback off, the use is counted when the answer is given (once per
   cache window per person, not per keystroke).
5. **Jokes:** /cat's on-purpose failures are decided at query time: instead of the sticker, the
   answer is one `article` with the joke, cached per person so it doesn't flicker while typing.
   Over the rate limit, the same with /cat's rate-limit joke.
6. A refill (searching and downloading more pictures) never runs inside an `inline` run; it runs
   in the background, like /cat's own refills.
7. Phase 2 also makes the switchboard log each command run's duration at info level, so these numbers
   can be measured properly rather than inferred.

Rejected:

- **Adding the fresh cat to the pack** (the previous draft's prefetched "next cat"): the pack would
  grow with every inline cat.
- **A placeholder that becomes the cat:** post an article "🐱 fetching…" with a button, then make
  the cat on `chosen_inline_result` and edit the message. The edit can't turn a text message into a
  sticker, so the best it could give is a photo, after a visible wait.
- **Only random stickers from the pack:** instant, but not a fresh cat; kept as the fallback.

## 4. Caching and timing

- **Our cache:** answers are cached per `(user id, normalized query, offset)` for `inline.cache`
  (default 30 s), and Telegram's `cache_time` is set to the same, with `is_personal`. Apps answers
  are dropped from our cache on publish, discard and access changes.
- **Synchronous budget 2.5 s:** static, apps and stickers answer in milliseconds; `command` handlers
  get 2.5 s; anything slower answers empty.
- **Debouncing:** Telegram sends a query per keystroke pause. We don't delay answers (the client
  already debounces, and delaying costs the person latency); instead the expensive kinds are
  protected by the per-user run limits and the cache, and a newer query from the same user cancels
  a still-running `command` run for an older one.
- **Load:** a cheap query costs a few lookups and one `answerInlineQuery` call. Telegram's own rate
  limits for answers are generous; we keep one in flight per user.

## 5. The mention clash in groups

With inline mode on, typing `@tcldbot ` in any chat switches the input into inline mode: the
placeholder appears, a results panel opens, and every pause sends an `inline_query`. Sending the
text as typed still sends an ordinary message with a mention, so routing is unaffected.

- **Keyword-only answers:** with `default: none`, `@tcldbot please look at #185` gets an empty
  answer. The panel stays empty and typing feels like a mention. The empty query after `@tcldbot `
  is empty too, unless the menu is on (section 3.1).
- **The placeholder** hints at the keywords, so people learn them without the panel.
- **Cost:** a query per keystroke pause from people with access, answered from cache or empty; from
  strangers, empty answers cached 300 s.
- **Rejected:** turning inline mode off in groups (impossible: the query doesn't say which group,
  only its type) and answering the whole query with the triage model (too slow, and it would make
  every mention a model run).

## 6. Feedback, deferred answers and editing (phase 3, deferred)

**What phase 3 is, plainly:** asking a model from any chat. Alice types `@bot ask what is
teleclaude?` in a chat with Bob and taps the one result; a message "🤔 Asking…" is posted into
the chat; a few seconds later the bot edits that message into the answer. Bob sees Alice's message
"via @bot" turn into the answer.

**Phase 3 is deferred.** It isn't planned: it has the most moving parts (feedback, a route,
edits of a message in someone else's chat, timeouts), and guest queries (section 9) may give the
same with less machinery. What follows is kept as a sketch, so the earlier phases don't close the
door on it. Its route is a small model or the delegate, never the main session.

How it would work:

`chosen_inline_result` is only delivered when feedback is on, and `inline_message_id` only when the
sent message has an inline keyboard. That is enough for a **deferred answer**:

1. A `model` handler answers at once with one `article`: "🤔 Asking…" plus the question, with an
   inline keyboard (one button, e.g. "⏳ working", so the message gets an `inline_message_id`).
2. The person taps it; the message appears in their chat. With `feedback: 1`, the bot receives
   `chosen_inline_result` with the `inline_message_id`.
3. The switchboard sends the question to the configured route (triage or the delegate) as untrusted data, marked as an inline question from that user, with the handler's
   `deadline`.
4. The answer replaces the message text through `editMessageText(inline_message_id)`; the button is
   removed or becomes a link. On timeout or refusal, the text says so.

Decisions:

- **Model answers are only deferred.** Rejected: a synchronous model answer in the results list (a
  model rarely answers in 2.5 s, and each keystroke would start a run).
- **Feedback defaults to off.** It is required (`feedback: 1`) when any `model` handler is
  configured; the config check refuses a `model` handler with feedback below 1, because a deferred
  answer whose choice never arrives would leave "Asking…" forever.
- **Otherwise feedback is only logged** (the handler, the result id, the user id, never the query
  text at default levels), for counting what is used.
- The sent message is the person's own message "via @bot" in someone else's chat. The bot may edit
  it only through `inline_message_id`, and only while it has an inline keyboard; we never edit
  anything else there.

## 7. Session tools and the SDK

**The session sees nothing by default.** Inline queries are typed by people in chats the session
can't see, mostly as keystrokes; delivering them would be noise and a privacy leak.

- The `inline` tool (phase 0: status, on, off, placeholder; section 1). From phase 1 its status also
  lists the configured handlers and recent **counts** per handler and per user (no query text).
  Useful for `doctor` and for the session that edits the config.
- No inline query, chosen result or question is ever delivered to the session.
- **The SDK** (code commands, invocation kind `inline`):

  ```js
  await run(async (tc) => {
    if (tc.invocation.kind === "inline") {
      const q = tc.invocation.query; // the text after the keyword, untrusted
      await tc.inline.answer(
        [{ type: "article", id: "r1", title: `Roll ${q}`, text: "🎲 4" }],
        { cacheTime: 10, nextOffset: "", button: { text: "Open dice", app: "dice" } },
      );
    }
  });
  ```

  - `tc.invocation` for inline runs: `{ kind: "inline", query, offset, chatType, user }`; no chat.
  - When a result is posted (feedback on), the command runs again with
    `{ kind: "inline-chosen", resultId, query, inlineMessageId?, user }`, with the command's normal
    timeout. It can edit the posted message's buttons through `tc.inline.editMarkup(buttons)` (and
    its text, for text messages, with `tc.inline.editText`), and nothing else in that chat.
  - The command's `limits.rate` counts `inline-chosen` runs, not `inline` runs, which arrive per
    keystroke; those have the per-user inline limit (section 2).
  - `tc.inline.answer(results, { cacheTime, nextOffset, button })` may be called once; `personal` is
    always true and not an option. `button` is `{ text, app }` (a `web_app` button to the launcher
    for that app) or `{ text, start }` (a `start_parameter`).
  - Result types first: `article` (text with `format`, `url` buttons, app buttons as direct links),
    `sticker` (cached, by file id or by pack and index), `photo` by URL. More later on request.
  - Calls that need a chat (`send`, `reply`, `media`, `history`, `chatAction`) are refused in inline
    runs; `log` and `owner.send` work, and the program's own data (`tc.db()`, `tc.kv()`) is in its
    state folder.

### 7.1 Interactive cards (implemented)

An `article` result may carry **callback buttons** (`{text, label, toast}`, as `tc.send`'s) besides
`url` and `switchInline` ones, and a `thumbnail` (https, sent as `thumbnail_url`). What it posts
is a **card**: a press on it runs the command as kind `button`, with `invocation.button.label`,
`invocation.user` (the presser, with their access), `invocation.inline.inlineMessageId` and
`result`, and no chat; chat calls are refused as in inline runs. The run, and an `inline-chosen`
run of the card, edit it with `tc.inline.editText(text, {buttons, removeButtons, format})`
(`editMessageText` with `inline_message_id`) and `tc.inline.editMarkup(buttons | null)`
(`editMessageReplyMarkup`); only their own card, as no message id is taken. Neither the edits nor
the presses' answers need the bot in the chat, so a card works in a private chat between two
people (a two-player game on a public bot).

- **Tokens, not labels.** When the answer is given, the result isn't posted and has no
  `inline_message_id`; `chosen_inline_result` would tell it, but only with feedback on, and cards
  must not depend on it. So the callback data names the button by itself: `ic:` and 16 random
  bytes (base64url), looked up in the store's `inline_buttons` (schema 87), which keeps the
  command, the label, the text, the toast, the poster (whose query the answer was: answers are
  personal) and the result's id. The same meaning gets the same token, so an answer given on every
  keystroke adds no rows. A signed stateless token was rejected: a label alone may be 256
  characters, and callback data is 64 bytes.
- **Tying a card.** On its first accepted press, or its `inline-chosen` run, the card's
  `inline_message_id` is tied to its command and poster (`inline_cards`); a token of another
  command or poster is refused on it after that, so tokens copied off one card can't drive
  another. New buttons an edit puts on the card are the poster's, as the first ones.
- **Who may press:** the poster and people with access; with `presses: any`, anyone but bots. Each
  press is a run: the command's `rate` per presser, the bot's concurrent runs.
- **Kept** for the bot's retention after their last use (an answer with them, or a press).
- **Timers on a card.** A card's runs (a press, its `inline-chosen` run) may set one-shot timers
  (`tc.timers.set`, `in` or `at`). The setter kept with the timer (the store's `timers.spec`, JSON)
  names the card (`card`: its `inline_message_id`, poster and result), so no schema change was
  needed and the timer outlives restarts as any other. Its run is kind `timer`, as the owner, with
  no chat and the card's `inline.inlineMessageId` and `result`; it may make the card's calls
  (edits of that card only, its new buttons the poster's) and set the next timer. Before it runs,
  the card is checked to be still tied to the command and poster. Refused: `cron` (a recurring
  timer for a card that may be gone; a run re-arms instead) and `route` (it is for the card, not a
  session). Names stay per command; programs put the card's id in them. Timer runs skip the
  command's `rate` but count toward the 8 runs at once; a fire refused for that is lost, which
  stops a self-re-arming countdown.

## 8. Untrusted data and privacy

- **The query is untrusted** (up to 256 characters typed by the user), and so is everything a model
  handler is asked. It reaches a model only inside the usual data marking, never as instructions.
- **Logs:** default level logs the handler, the user id, the chat type, the outcome and timings,
  **never the query text**; `debug` may include its first 32 characters. Stranger queries are counted,
  not logged per query.
- **Store:** nothing is stored per query. Counts for the `inline` tool live in memory. Deferred
  questions are kept only until answered or timed out.
- **Results are personal** (`is_personal`), so one person's apps list never reaches another.
- **Shared apps:** an apps result sent into a chat carries only the direct link; whoever taps it is
  still checked against the app's access from Telegram's launch data.

## 9. Related: guest queries

The Bot API also has **guest queries**: with `supports_guest_queries` (in `setMySettings`), a
person can summon the bot in a chat it isn't a member of; the bot receives a `guest_message` and
answers once with `answerGuestQuery` and an inline result. That is closer to "mention the bot
anywhere and get an answer" than inline mode, and could carry model answers without the deferred
dance. It is out of scope here; its own design is [Guest mode](guest-mode.md).

## 10. Phasing

| Part                 | Contents                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. The switch        | [#189](https://github.com/zmij/teleclaude/pull/189): the owner-only `/inline` command (status, `on [placeholder]`, `off`) over `setMySettings` and `getMe`; then the same as a session tool. No queries answered yet.                                                                                                                                                                                          |
| 1. Config and access | `inline:` parsing and validation; start-up settings from the config (placeholder, feedback); `inline_query` and `chosen_inline_result` in `allowed_updates`; access rules and the stranger answer; our cache; keyword matching, the optional menu and `discovery: triage`; `static`, `apps` (with `offer`), `stickers` handlers; live test of the results button outside private chats; docs `docs/inline.md`. |
| 2. Code commands     | Invocation kinds `inline` and `inline-chosen`, `tc.inline.answer` and the edits, the 2.5 s deadline and cancellation, per-user run limits, the result types in section 7; /cat inline (section 3.3, examples repo): first a live test of `uploadStickerFile` file ids in sticker results; run durations in the logs.                                                                                           |
| 2b. Cards            | **Done**: callback buttons and `thumbnail` on code commands' `article` results, presses on the posted cards (kind `button`, no chat, `presses: any`), `tc.inline.editText` / `editMarkup` in those runs and in `inline-chosen` runs, and timers set from them that edit the card (section 7.1).                                                                                                                |
| 3. Deferred models   | **Deferred**, not planned (section 6).                                                                                                                                                                                                                                                                                                                                                                         |
| later                | `switch_inline_query*` buttons in our own messages, guest queries ([Guest mode](guest-mode.md)), location, paid media.                                                                                                                                                                                                                                                                                         |

## Decisions (from the owner's review)

1. **Group-only users** are out by default (`group-users: false`).
2. **Strangers** get empty results.
3. **The keyword menu** is optional and off by default (section 3.1).
4. **Discovery** is a fixed keyword mapping; at most an optional triage model
   (`discovery: triage`), never the main session (section 3.1).
5. **Apps:** the results button opens the app list in place; app results post a share card with a
   direct link; `offer: open | share | both` (default `both`) picks them (section 3.2). The results
   button outside private chats is to be tested live.
6. **`@bot cat`** posts a freshly made sticker that is not added to the pack, falling back to a
   random sticker from the pack when that is too slow (section 3.3).
7. **Phase 3** (deferred model answers) is deferred, not planned.
8. **The switch** is phase 0: the `/inline` command ([#189](https://github.com/zmij/teleclaude/pull/189)) and a session tool.
