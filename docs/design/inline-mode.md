# Inline mode: design

Status: **design**, not implemented. Issue [#184](https://github.com/zmij/teleclaude/issues/184).

In inline mode, a person types `@<bot> <query>` in **any** chat (a DM with a friend, a group the bot
isn't in, a channel they post to). Telegram sends the bot an `inline_query`, the bot answers with a
list of results, and the result the person taps is sent into that chat **by the person**, "via
@bot". Today the sidecar recognises `inline_query` updates and files them as unhandled.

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
5. **Default deny.** Only people with access get results; everyone else gets nothing.
6. **Quiet.** Ordinary `@bot please look` mentions in groups aren't disturbed.

Non-goals (for now): games, payments and paid media, location-based results, widgets in inline
results (Bot API 10.4 adds them, but not in production yet), guest queries (see "Related: guest
queries"), and a model answering synchronously in the results list.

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

**Decision: the bot's inline settings are set by the sidecar**, through `setMySettings`, not by
hand in BotFather. Rejected: requiring BotFather (it was the only way before 10.5, and it drifts
from what teleclaude believes). Two places set them:

- **Phase 0, the `/inline` command** (owner-only, a separate small PR, built first so the owner
  can try inline mode on a live bot before anything else):
  - `/inline on` / `/inline off`: `supports_inline_queries`;
  - `/inline placeholder <text>`: `inline_query_placeholder` (`/inline placeholder` alone clears it);
  - `/inline feedback 1|10|100|1000|off`: `inline_feedback_share_denominator`;
  - `/inline status`: reads the state back through `getMe`, which now returns `BotFullInfo` with
    `supports_inline_queries` and the rest.

  With no handlers yet, an inline query in phase 0 gets an empty answer (and is counted), so turning
  it on is harmless.
- **From phase 1, the `inline:` block** holds the handlers; its `placeholder` and `feedback`, when
  given, are applied at start-up and win over what `/inline` set. `/inline on|off` stays the switch.

The sidecar also adds `inline_query` and `chosen_inline_result` to `allowed_updates` when `inline:`
is configured.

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
  bot's allowlist (as for apps and commands).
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
  button: { text: "Open apps", app-list: true } # optional, above every non-empty answer
  handlers:
    cat: { type: command, command: cat } # the regular /cat, see section 3.3
    stickers: { type: stickers, pack: ai_to_roman_with_love, limit: 20 } # browse a pack
    app: { type: apps } # apps the person may open; "app dice" filters by id or title
    link:
      type: static
      results:
        - title: "teleclaude on GitHub"
          text: "https://github.com/zmij/teleclaude"
          description: "The repository"
    roll: { type: command, command: dice } # a code command declared under commands:
    ask: { type: model, route: triage, deadline: 20s } # deferred, see section 6
  default: none # or the name of a handler, for queries that match no keyword
```

- **Matching:** the first word of the query (case-insensitive) selects the handler; the rest is the
  handler's argument. The empty query (just `@bot `) is section 3.1.
- **`default: none`** (the default): a query whose first word matches no handler gets an empty
  answer. This is what keeps mentions quiet (section 5).
- **Handler kinds:**
  - **`static`**: fixed `article` results (title, description, text with `format`, optional
    `url` button, thumbnail URL) and links. Deterministic.
  - **`apps`**: the apps the person may open, as results that post a card with a link; plus the
    results button that opens the app list. Section 3.2.
  - **`stickers`**: `InlineQueryResultCachedSticker` from a pack the bot owns (the sidecar already
    knows its packs through the stickers service), optionally filtered by the argument against the
    stickers' emoji and keywords. Paginated with `next_offset` (50 per page).
  - **`command`**: a code command from `commands:` runs with a new invocation kind `inline`
    (section 7). Deadline **2.5 s**; on timeout the answer is empty with a 5 s cache, and the run is
    killed.
  - **`model`**: `triage`, `delegate` or `agent`. **Not synchronous** (section 6).
- **The project file** (`.claude/teleclaude.md`) **may not declare inline handlers.** Inline mode is
  bot-wide and reaches chats the bot can't see; a session-scoped handler that appears and disappears
  with attachment would change what strangers' chats receive. Rejected for now; a session can still
  answer through a `model` handler with `route: agent` configured by the owner.
- Settings files are read by every sidecar version on the machine, so `inline:` must only be added
  after every sidecar reading that file runs a version that knows the key (the `direct-link` lesson).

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
keywords, people new to them).

### 3.2 Apps: the results button and app results

These are two different things.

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

`@bot cat` should do what `/cat` does: a **fresh** cat, added to the pack, posted as a sticker,
with /cat's rate limit and its jokes. The difficulty is that results must exist **before** the
person picks one, and a query fires on every keystroke pause: making a sticker per query (search,
download, convert, `addStickerToSet`) would add stickers nobody posts and take longer than the
deadline.

What Telegram allows here:

- a sticker result (`InlineQueryResultCachedSticker`) needs a sticker that already exists (its
  `file_id`);
- a posted inline sticker can't become something else: `editMessageMedia` can't produce a sticker,
  so the only edit is its `reply_markup`, and only through `inline_message_id`;
- `inline_message_id` exists only if the message has an inline keyboard, and arrives only with
  `chosen_inline_result`, which needs feedback on.

**Decision: a prefetched "next cat".** /cat keeps one candidate ready: a cat already found,
converted and added to the pack, with its `file_id`, but not yet "used".

1. `@bot cat` runs the command with invocation kind `inline` (deadline 2.5 s). It only reads its
   state: if the person is within /cat's rate limit and a candidate is ready, it answers with one
   cached sticker result, the candidate. The answer is cached per person, so typing doesn't change
   it.
2. The sticker carries one button, "🐱 Another" (`switch_inline_query_current_chat: "cat"`), so
   the posted message has an `inline_message_id` and the next cat is a tap away.
3. When the person posts it, `chosen_inline_result` runs the command again with kind
   `inline-chosen` (the result id, the query, `inline_message_id`; normal command timeout). That
   does what a /cat run does after sending: counts the use against the rate limit, marks the
   candidate used, and prepares the next candidate (search, convert, add to the pack). A newer
   query in the meantime finds no candidate until it is ready.
4. **Jokes:** /cat's on-purpose failures are decided at query time, not after posting: instead of
   the sticker the answer is one `article` with the joke ("The cat is busy. Try again in a
   minute."), cached per person for the cache time so the joke doesn't flicker while typing. Over
   the rate limit, the same, with /cat's rate-limit joke.
5. **No candidate yet** (first use, or still preparing): an `article` "🐾 A cat is on its way…"
   that, if posted anyway, says so; the `inline` run starts preparing one in the background if
   nothing is preparing.
6. **Pack full:** as /cat does, the candidate is the pack's next sticker in turn, with nothing to
   prepare.

This needs feedback set to 1 (otherwise most choices never come back, and the candidate never
advances); the config check refuses a handler that needs `chosen` with a lower share. The
pack gains a sticker only when the previous one was posted, so at most one unused cat sits in the
pack.

Rejected: **a placeholder that becomes the cat.** Post an article "🐱 fetching…" with a button,
then run /cat on `chosen_inline_result` and edit the message. The edit can't turn a text message
into a sticker (`editMessageMedia` only works on media messages and has no sticker type), so the
best it could give is a photo of the cat, not a sticker, and the person waits seconds in a chat
that already shows "fetching…". Rejected: **browsing old stickers** as `@bot cat` (that is the
`stickers` handler, under its own keyword).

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

## 6. Feedback, deferred answers and editing (phase 3)

**What phase 3 is, plainly:** asking a model from any chat. Alice types `@bot ask what is
teleclaude?` in a chat with Bob and taps the one result; a message "🤔 Asking…" is posted into
the chat; a few seconds later the bot edits that message into the answer. Bob sees Alice's message
"via @bot" turn into the answer.

**Is it worth it?** Probably not yet. It is the most moving parts (feedback, a route, edits of a
message in someone else's chat, timeouts), the answers come from a triage model or a helper rather
than the session, and guest queries (section 9) may offer the same with less machinery. Proposed:
design it here, build phases 0-2, and decide about phase 3 after using them.

How it would work:

`chosen_inline_result` is only delivered when feedback is on, and `inline_message_id` only when the
sent message has an inline keyboard. That is enough for a **deferred answer**:

1. A `model` handler answers at once with one `article`: "🤔 Asking…" plus the question, with an
   inline keyboard (one button, e.g. "⏳ working", so the message gets an `inline_message_id`).
2. The person taps it; the message appears in their chat. With `feedback: 1`, the bot receives
   `chosen_inline_result` with the `inline_message_id`.
3. The sidecar sends the question to the configured route (triage, a helper, or the session for
   `agent`) as untrusted data, marked as an inline question from that user, with the handler's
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

- `inline` tool, read-only: the configured handlers, whether inline mode is on (read back from the
  bot), and recent **counts** per handler and per user (no query text). Useful for `doctor` and for
  the session that edits the config.
- `route: agent` model handlers deliver the **chosen** question (step 3 above) to the attached
  session as an `inline-question` event, answered with a tool (`inline_answer { id, text }`), like
  `app_answer`.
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
    runs; `storage`, `log` and `owner.send` work.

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
dance. It is out of scope here; a separate issue if wanted.

## 10. Phasing

| Part                 | Contents                                                                                                                                                                                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. The switch        | The owner-only `/inline on                                                                                                                                                                                                                                                                                        | off | status | placeholder | feedback`command over`setMySettings`and`getMe`(section 1);`inline_query`and`chosen_inline_result`in`allowed_updates`; empty answers to every query. A separate small PR, built first so inline mode can be tried live. |
| 1. Config and access | `inline:` parsing and validation; start-up settings from the config; access rules and the stranger answer; our cache; keyword matching and the optional menu; `static`, `apps`, `stickers` handlers; live test of the results button outside private chats; the `inline` tool (read-only); docs `docs/inline.md`. |
| 2. Code commands     | Invocation kinds `inline` and `inline-chosen`, `tc.inline.answer` and the edits, the 2.5 s deadline and cancellation, per-user run limits, the result types in section 7; /cat inline with a prefetched next cat (section 3.3, examples repo).                                                                    |
| 3. Deferred models   | Maybe (section 6): `model` handlers, the "Asking…" result, `editMessageText(inline_message_id)`, the `inline-question` event and `inline_answer` tool for `route: agent`.                                                                                                                                         |
| later                | `switch_inline_query*` buttons in our own messages, guest queries, location, paid media.                                                                                                                                                                                                                          |

## Decisions (from the owner's review)

1. **Group-only users** are out by default (`group-users: false`).
2. **Strangers** get empty results.
3. **The keyword menu** is optional and off by default (section 3.1).
4. **Apps:** the results button opens the app list in place; app results post a card with a direct
   link (section 3.2). The results button outside private chats is to be tested live.
5. **`@bot cat`** is the regular /cat, with a prefetched next cat (section 3.3).
6. **Phase 3** is explained in section 6, to be decided after phases 0-2.
7. **The switch** is the owner-only `/inline` command, phase 0, built first.

## Open questions

1. Phase 3 (deferred model answers) or guest queries for "ask the bot from any chat", once phases
   0-2 are in use?
