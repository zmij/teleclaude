# Inline mode

In inline mode, someone types `@your_bot <query>` in **any** chat: a DM with a friend, a group the
bot isn't in, a channel. Telegram asks the bot for results and shows them above the input field;
the result they tap is posted into that chat by them, "via @your_bot".

teleclaude answers from the bot's `inline:` config, without a model: the first word of the query
is a **keyword** that picks a handler, and the rest of the query is its argument. With
`discovery: triage`, a small model maps a query whose first word is no keyword to one
([below](#discovery-by-triage)). Queries never reach the session. The design and what comes later
are in
[docs/design/inline-mode.md](design/inline-mode.md).

## Turning it on

Two things, in either order:

1. **Inline mode itself**, a setting of the bot on Telegram: send `/inline on` to the bot in your
   private chat (or have the attached session use the `inline` tool). `/inline off` turns it off;
   `/inline` shows whether it is on, the placeholder, and the configured keywords. BotFather isn't
   needed (Bot API 10.5 `setMySettings`). Only you switch it: every `setMySettings` call the
   switchboard makes (the config's placeholder and feedback, turning private-chat topics on) sends
   the bot's other settings as they are, so none of them turns inline mode off. Off with handlers
   configured may be on purpose: `/inline`, the `inline` tool, `doctor` and the start-up log say
   so plainly, and nothing turns it back on by itself.
2. **The `inline:` block** in the bot's config or settings file, then restart its switchboard
   (`/teleclaude restart`). With it, the switchboard asks Telegram for inline queries; without it,
   `@your_bot` shows nothing even with inline mode on.

```yaml
inline:
  placeholder: "link · app · cat" # the input field's hint after @your_bot
  feedback: 1 # share of chosen results Telegram reports back: 1, 10, 100, 1000; 0 = off
  group-users: false # people with group-only access may use inline mode
  cache: 30s # how long an answer is kept per person and query, here and by Telegram (0s-60m)
  menu: false # the empty query (just "@your_bot "): true lists the keywords; a keyword runs that handler
  discovery: keywords # or triage: a small model maps a query whose first word is no keyword to one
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
    dice: { type: command, command: dice } # a command handled by code; or `inline:` on the command
    me: { type: static, access: owner, results: [{ title: "My card", text: "…" }] }
  default: none # or a keyword: the handler for queries whose first word is no keyword
  sticker-stash: owner # or a chat id: where code commands' stashed stickers and photos are posted for file ids
```

The empty query, just `@your_bot ` with nothing typed, gets an empty answer by default. `menu: true`
answers it with the keywords the person may use, each a button that types it; `menu: <keyword>`
runs that handler with an empty argument, exactly as if the person had typed the keyword, so
results show up at once (`menu: cat` shows the stickers). Its access applies as usual: someone it
isn't open to gets the empty answer. `default` never answers the empty query.

`placeholder` and `feedback`, when given, are applied when the switchboard starts and win over what
`/inline on <placeholder>` set; `/inline on|off` stays the switch.

Every switchboard that reads a settings file must know `inline:` before you add it there: an older
version refuses the whole file.

## Who gets results

A query names the person, never the chat, so access is by person:

| Who                                      | Gets                                                                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| you (the owner)                          | every handler                                                                                                                                                                          |
| people with **DM** access (`dm`, `both`) | the handlers whose `access` lets them in                                                                                                                                               |
| people with **group-only** access        | as everyone else, unless `group-users: true` (then as DM access)                                                                                                                       |
| everyone else                            | the handlers with `access: any`, by keyword, `default` or `menu`, never by triage; otherwise an empty answer, cached 300 s. With no such handler, nothing hints that the bot does more |
| bots                                     | an empty answer, cached 300 s                                                                                                                                                          |

A handler's `access` is `access` (default: everyone above), `owner`, a list of user ids, which
narrows it further (a listed person still needs access to the bot), or `any`, which opens it to
anyone with a Telegram account.

`any` is only for handlers answered without a session or a model: `static`, `command` (whose
command must have `access: any` too) and `apps`; any other type with it is refused when the config
loads. An `apps` handler offers people without access only the apps whose own `access` is `any`. A
command declared with `access: any` and `inline:` answers its keyword for anyone. See
[A public bot](#a-public-bot).

Answers are always **personal**: Telegram never shows one person's results to another. Answers to
people without access by an `any` handler are cached as anyone's (`cache`, or the command's
`cacheTime`).

### A public bot

With `access: any`, a bot answers anyone's `@your_bot` queries: a games bot's dice, its rules, its
apps. What strangers can reach is exactly those handlers; a `command` handler runs your code for
every query they type (as data: the person's id and name, the query), within the usual limits (60
inline runs a minute per person and command, the bot's 8 runs at once). No session and no model
ever sees their queries. A command's result may be an [interactive card](#interactive-cards),
which the friend it is posted to can press too, with `presses: any`. The rest of a public bot,
commands and Mini Apps, is in
[Commands: A public bot](commands.md#a-public-bot).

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

- **`command`**: a [command handled by code](commands.md) answers, see below.

Model answers (`type: model`) are not available yet; the type is refused with a note.

### Discovery by triage

`discovery: triage` helps people who don't know the keywords: a query whose first word is no
keyword (`@your_bot kitty`) goes to the small triage model, which may pick one of the keywords the
person may use, by the keywords and their `description`s, or none. The query is then answered as
if it began with that keyword, the whole query as the argument (`cat kitty`); with none, as before
(`default`, else an empty answer).

- It runs once the person stops typing: the same query unchanged for a second. A query typed over
  in that second answers empty.
- The model has the inline time limit (2.5 s) to pick; without a pick in time it is as if it picked
  none, and that answer isn't cached, so the next query asks again.
- At most three times a minute per person; over that, queries answer as unmatched (not cached).
- The pick is kept per person and query for `cache`.
- An attached session's plugin runs the model (`haiku`), as it does for triage elsewhere; the
  session's own model never sees the query, not even when the triage fails. Only the owner's own
  sessions are asked, never a sandbox session or another OS user's untrusted one. With no such
  session attached, queries answer as unmatched. The model's answer is checked: a keyword that
  wasn't offered is taken as none.

## Code commands answering inline

A command handled by code can answer `@your_bot <keyword> …` itself. Declare the keyword on the
command:

```yaml
commands:
  cat:
    description: "A cat sticker"
    handler: { type: code, dir: ~/bots/cat, run: main.mjs }
    inline: true # answer under its own name (@your_bot cat); or a keyword: inline: kitty
inline: # optional for this: feedback, placeholder, sticker-stash, …
  feedback: 1 # needed for inline-chosen runs
```

or as a handler, `handlers: { kitty: { type: command, command: cat } }` (the two are the same;
a keyword can't be both). Who may use it: the handler's `access` (people with inline access, as
above), then the command's own `access`. A handler open to anyone needs a command open to anyone;
a command keyword (`inline:` on the command) takes the command's `any`.

Each query runs the handler with `kind: "inline"`; it answers with `tc.inline.answer(results)`
(see [the SDK](commands.md#answering-inline)):

- **within 2.5 s** of the run starting, else the query gets an empty answer. The run may go on
  after answering (until its `timeout`), e.g. to refill a cache for the next query;
- **once**; a person's newer query stops their older run that has not answered yet;
- inline runs **don't count** against the command's `rate` (there is one per keystroke); they are
  limited to 60 a minute per person, and share the bot's 8 runs at once;
- they name **no chat**: `send` (but `owner.send`), `media`, `edit`, `react`, `delete`, `history`,
  `push`, `chatAction` and sticker sends are refused. Its own data, the sticker stash, `log` and
  `owner.send` work;
- the answer is cached for `cacheTime` seconds (default 0: every query runs the handler).

Results are articles (a text to post), or stickers or photos the command stashed. Each has an `id` of the
handler's; Telegram shows "via @your_bot" on what is posted. When someone posts one (and
`feedback` is on, `feedback: 1` for every one), the handler runs again with
`kind: "inline-chosen"` and the result's id in `invocation.inline.result`: e.g. to drop what was
posted from a cache. Those runs count against the command's `rate`, and name no chat either.

An article may show a picture beside it in the list: `thumbnail`, an https URL.

### Interactive cards

A result with **callback buttons** (`{text, label?, toast?}`, as `tc.send` takes them, mixed with
`url` and `switchInline` buttons as you like) posts a **card**: a message people can press, in
whatever chat it was posted to, the bot a member of it or not. A two-player game on a public bot,
say: someone posts the board into a private chat with a friend through `@your_bot`, and the friend
plays by pressing its buttons.

- **A press runs the command again**, as kind `button`: `invocation.button.label` is the
  button's label, `invocation.user` the presser (with their own `access`, `none` for someone without
  it), and `invocation.inline.inlineMessageId` names the card: a program keeps a card's state
  under it, made on its first press. `invocation.inline.result` is the `id` the handler gave the
  result the card was posted from, exactly as given (as `inline-chosen` runs get it), so what the
  inline run knew (its `chatType`, say) can travel in it. The run names **no chat**: `send` (but `owner.send`), `reply`,
  `media`, `edit`, `history` and `chatAction` are refused as in inline runs; its own data, `log`
  and `owner.send` work.
- **The button's `toast`** is shown to whoever pressed it.
- **`icon` and `style`** work on a card's buttons as on [any button](messages.md#buttons) (a custom
  emoji's id; `danger`, `success` or `primary`), on links and `switchInline` buttons too, and so
  do custom emoji in its text. They go with the markup Telegram keeps, not with the button's
  token, so `tc.inline.editText` and `editMarkup` give them again with the new buttons. An inline
  card is the poster's message sent through the bot, not the bot's own: Telegram shows the icon
  and custom emoji there only for a bot that bought an extra username on Fragment.
- **The run edits the card**: `tc.inline.editText(text, {format, buttons, removeButtons})` and
  `tc.inline.editMarkup(buttons)` (`null` takes the buttons off). Only that card, never another:
  there is no message to name. New callback buttons are pressable as the first ones. Telegram drops
  a card's buttons on a text edit unless it is given `buttons` again; once the buttons are off,
  nobody can press the card any more.
- **Cards work with `feedback` off**: a press, its `inlineMessageId` and its `result` come from
  the button itself, never from `chosen_inline_result`. With `feedback` on, an `inline-chosen`
  run of a posted card may also edit it, the same way.
- **Who may press:** the person who posted the card and people with access to the bot; with
  [`presses: any`](commands.md#a-public-bot) on the command (one open to anyone), anyone with a
  Telegram account. Never other bots. Everyone else is told the buttons aren't theirs.
- **Limits** are the presser's own: the command's `rate` (each press is a run), and the bot's 8
  runs at once.
- A card nobody pressed or answered with for the bot's `retention` (default a week) stops
  answering its presses.

The callback data under a card's buttons is an opaque random token: the switchboard keeps what it
stands for (the command, the label, the poster), so a press can't be made up into running another
command or another label. A card is tied to its command and poster on its first press (or its
`inline-chosen` run); a token of another command's or another person's card is refused on it.

**Stickers and photos** need a Telegram file id before a query comes, so a command stashes them
ahead: `tc.stickers({kind: "stash", op: "add", source: {path}})` makes the picture a sticker (as
for a pack: PNG/JPEG to 512 px, GIF/video to WebM, which needs ffmpeg), hands it to Telegram and
returns an opaque `id`; the file id stays in the switchboard. Answer with `{type: "sticker", stash:
id}`. With `as: "photo"` the file (JPEG, PNG or WebP, up to 10 MB) is kept as it is, as a photo:
answer with `{type: "photo", stash: id, caption?, format?, title?, description?}`. `op: "drop"`
forgets one, `op: "list"` lists them (a photo's `format` is `photo`); a command keeps up to 50 of
both together.

To get the file id, the switchboard posts the sticker or photo to a chat, silently, and deletes it at
once: by default the owner's chat with the bot, or the chat `sticker-stash` names (a private group
or channel of yours with the bot in it). An `uploadStickerFile` id does not do here: Telegram
takes it for sticker sets only and refuses it in inline answers (`STICKER_DOCUMENT_INVALID`), so
the old `sticker-stash: upload` is ignored with a warning, and stickers an older version stashed are
forgotten on upgrade: a command stashes them again (`op: "list"` comes back empty).

### Timers on a card

A card's runs (a press, or its `inline-chosen` run) may set [timers](timers.md#timers-in-code)
with `tc.timers.set({name, in | at, data, note})`, so the card changes by itself: a countdown, a
result revealed when time is up. When one fires, the command runs again as kind `timer`, as you,
for that card: no chat, `invocation.inline.inlineMessageId` and `result` the card's,
`invocation.timer` the timer (with its `data`). It edits that card with `tc.inline.editText` /
`editMarkup`, and no other; new buttons on it are the poster's, as the first ones. Chat calls
are refused, as in a press. It may set the next timer.

- Such a timer fires once (`in` or `at`); `cron` and `route` are refused.
- The command's timers are shared by its runs, as always: put the card in the name
  (`tick:<inlineMessageId>`) so each card has its own, and setting it again replaces it. A later
  press can `tc.timers.cancel({name})` it, or list the command's timers.
- Timers are kept in the bot's store, so a countdown goes on after a switchboard restart; a tick
  that came due while it was down fires once when it is back, marked `late`.
- Each fire is a run: a process of its own (starting Node.js with the SDK took about 20 ms and
  50 MB on a Linux host), one of the bot's 8 runs at once, and a Telegram edit. A fire that comes while 8 runs are
  going is not run, and a countdown that re-arms itself stops there. A tick every few seconds is
  kinder to the bot and to Telegram's limits than one every second.

```js
const tick = (id) => `tick:${id}`;
await run({
  inline: async (tc) => {
    await tc.inline.answer([
      {
        type: "article",
        id: "duel",
        title: "Duel",
        text: "Ready?",
        buttons: [[{ text: "Start", label: "start" }]],
      },
    ]);
  },
  button: async (tc) => {
    const id = tc.invocation.inline.inlineMessageId;
    if (tc.invocation.button.label === "stop") {
      await tc.timers.cancel({ name: tick(id) }).catch(() => {}); // it may have fired already
      await tc.inline.editText("Stopped.");
      return;
    }
    await tc.inline.editText("⏳ 0:25", { buttons: [[{ text: "Stop", label: "stop" }]] });
    await tc.timers.set({ name: tick(id), in: "5s", data: { left: 20 } });
  },
  timer: async (tc) => {
    const { left } = tc.invocation.timer.data;
    if (left > 0) {
      await tc.inline.editText(`⏳ 0:${String(left).padStart(2, "0")}`, {
        buttons: [[{ text: "Stop", label: "stop" }]],
      });
      await tc.timers.set({ name: tc.invocation.timer.name, in: "5s", data: { left: left - 5 } });
    } else {
      await tc.inline.editText("Time! 🎲 4");
    }
  },
});
```

## Mentions in groups

With inline mode on, any message that starts with `@your_bot ` switches the input into inline
mode, in every chat; Telegram has no way to turn that off per chat, and an inline query tells the
bot only the chat's type, not which chat it is. Sending the text as typed still sends an ordinary
message with a mention, but the input stays in inline mode while it is typed, whatever the bot
answers (an empty answer included). To mention the bot without it, start the message with a space
(` @your_bot …`), put the mention later in the text, or reply to one of the bot's messages.

## Privacy and logs

- The query is untrusted text typed by someone; it never reaches the session's model. A
  `command` handler's code gets it, as data, like a command's arguments; with
  `discovery: triage`, the triage model gets a query whose first word is no keyword, as data
  (never one from someone without access).
- Logs at the default level carry the handler, the person's id, the chat type, the outcome and the
  time taken, never the query; at `debug` its first 32 characters. An answer to someone without
  access by an `any` handler is logged the same way, marked `stranger`; their refused queries are
  only counted.
- Nothing is stored per query. `/inline` lists the keywords; the `inline` tool's `status` shows the
  handlers and counts since the switchboard started: answers and chosen results per handler (chosen only with
  `feedback`), how many people with access queried, and how many queries from people without
  access were refused (answered empty) and how many were answered by `any` handlers.
