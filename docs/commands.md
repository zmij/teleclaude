# Commands handled by code

A bot command can be answered by a program of yours, not just by a fixed `response` or by the
session. The switchboard runs that program for each use of the command. The program gets an SDK to
send messages, react, put buttons under its messages and hear their presses, keep data, and hand
tasks to a model (triage, the delegate or the session).

Use it for commands that should work the same way every time, and when no session is attached:
a dice roll, a lookup, a counter, a sticker of the day.

## Your code, your dependencies

A command's code (like a [Mini App](apps.md)'s) is yours. It may use any packages, native ones
included, installed in its own folder by you. **Installing, updating and securing those
dependencies is your job, not teleclaude's.** teleclaude doesn't install, audit or update anything
in a handler's folder. It only runs the file you name, with the limits below.

## Declaring one

In the config, under a bot's `commands`:

```yaml
commands:
  dice:
    description: "Roll a die"
    handler: { type: code, dir: ~/bots/dice, run: main.mjs } # args: [--fast], env: [DICE_SIDES] (optional)
    access: access # optional: access (default), owner, any (anyone, see A public bot), or a list of Telegram user ids
    limits: { rate: 6/min, timeout: 30s } # optional
    inline: true # optional: also answer @your_bot dice (or a keyword), see Answering inline
    dialog: restart # optional: restart (default) or concurrent, see Dialogues
    where: all # optional: private, groups, or all ([private, groups]); default where the chat's rules let people in
```

Or in a project's [project file](delegation.md#the-project-file) (`.claude/teleclaude.md`), where
`dir` may be relative to the project (the session's folder). Such a command exists while that session is
attached:

```text
---
commands:
  cat: { description: "A cat sticker", handler: { type: code, dir: commands/cat, run: cat.mjs } }
---
```

- `handler.dir` is the folder the program runs in, and `handler.run` a file in it (no `..`). In
  `config.yaml`, `dir` is an absolute path or starts with `~/`; in a bot's settings file it may
  also be relative to that file's folder; in a project file, relative to the project.
  Files ending in `.mjs`, `.js` or `.cjs` run with the switchboard's own Node.js. Any other file must
  be executable (a script with a `#!` line, or a binary). No shell is involved: `args` are passed
  as they are.
- `handler.env`: names of the switchboard's environment variables the program also gets, such as
  `[DICE_SIDES, GITHUB_TOKEN]`; see [Its environment](#its-environment). Only names: the values
  come from the switchboard's environment when the program runs.
- `access` narrows who may run it. The chat's usual rules apply first: only people with access to
  the chat reach any command. `owner` leaves only you; a list of ids leaves those people and you.
  `any` is the one value that widens it: anyone may run it where it may be used (`where`, by
  default private chats with the bot; see [A public bot](#a-public-bot)).
  `limits`, `inline` and `dialog` are read only on a command with a `handler`; other commands
  (`response`, `photo`, `app`, or one a session answers) follow the chat's usual rules alone, but
  `response`, `photo` and `app` commands may take `access: any`.
- `limits`:
  - `rate`: runs per person per command, such as `6/min` or `1/s` (default `10/min`);
  - `timeout`: how long a run may take, from `1s` to `10m` (default `60s`). After that the program
    gets SIGTERM, and SIGKILL 2 s later. (`storage-bytes` is no longer used: a program keeps its
    own data, see [Its own data](#its-own-data); a config that still has it loads, with a warning.)
- `where`: the kinds of chat it may be used in: `private`, `groups` (groups and supergroups), or
  both (`all`, or the list `[private, groups]`). For any command the switchboard answers
  (`handler`, `response`, `photo`, `app`; refused on one a session answers). Without it, a command
  works wherever the chat's rules let people in, as before. Elsewhere it is not run: in a private
  chat, or a group when it names the bot (`/name@your_bot`), people with access are told it
  isn't available there; otherwise it is ignored, and people without access get the usual
  refusal. Its menu entry follows it: the private chats' menu, the groups' menu, or both.
- `dialog`: what a second `dialog.start` does where the command already has one open
  for the same person, chat and topic: `restart` (the default) replaces it silently, `concurrent`
  opens another beside it. See [Dialogues](#dialogues).
- A command with a `handler` can't also have a `response`, `photo` or `app`, and `/start` can't
  have one.
- At most 8 runs go at once across the bot. People who hit a limit are told so.

The folder is checked when the config (or project file) is read; a missing file is an error there,
not a surprise later.

## A public bot

A bot for anyone, a games bot say, answers people without access with what is **answered without
AI**: by the config or by your code. Sessions and models stay behind access. `access: any` opens
one thing to anyone with a Telegram account (never to bots):

```yaml
commands:
  start: { description: "Start", response: "Hi! Try /roll.", access: any }
  roll:
    description: "Roll the dice"
    handler: { type: code, dir: ~/bots/dice, run: main.mjs }
    access: any
    where: all # in private chats and in every group the bot is in; default private only
    inline: true # @your_bot roll answers anyone too
  rps:
    description: "Rock, paper, scissors"
    handler: { type: code, dir: ~/bots/rps, run: main.mjs }
    access: any
    where: groups
    presses: any # anyone in the group may press its buttons; default starter
  play: { description: "Play", app: dice, access: any } # only if the app's own access is any
inline:
  handlers:
    rules: { type: static, access: any, results: [{ title: "Rules", text: "…" }] }
    apps: { type: apps, access: any } # offers people without access only apps with access any
```

What may be open to anyone:

| What                                                | Where                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| commands with a `response` or `photo`               | where `where` says; by default private chats with the bot                 |
| commands handled by code (`handler`)                | the same; with their buttons and dialogues, and inline                    |
| `app` commands                                      | the same, when the app's own `access` is `any`; else refused as anyone's  |
| inline handlers: `static`, `command`, `apps`        | anywhere `@your_bot` is typed ([Inline mode](inline.md#who-gets-results)) |
| [Mini Apps](apps.md#who-may-open-an-app) with `any` | as before: anyone Telegram signs in                                       |

What never is, whatever the config says:

- **Sessions.** Their messages, and commands a session answers, are refused as today (the
  `strangers:` refusal, the access request to you). `access: any` on a command a session answers,
  on an inline `stickers` handler or on anything not listed above is refused when the config loads.
- **Models.** A run for someone without access may not `push` (it fails with a reason), nor may
  one for anyone whose message in that chat wouldn't reach a session; Mini
  Apps' model routes answer them `ai_not_allowed` ([No AI](apps.md#no-ai-for-app-level-people));
  inline `discovery: triage` never runs for them, and `default` and `menu` answer them only with
  handlers open to anyone.
- **Anything else in groups.** An `any` command with `where: groups` or `all` answers people
  without access in any group the bot is in; everything else they write there is ignored, as
  before.

A public bot needs no session, but it needs its switchboard running: once started, it stays up
with no session attached, and [run as a service](running-as-a-service.md#a-bot-without-sessions)
(`teleclaude service install --switchboard --bot <bot>`) it is also back after a reboot.

How it works for them:

- A run gets them as `tc.invocation.user`, with `access: none`: their id and name are data, as
  anyone's. Their message is stored like any other, but never reaches a session, the knowledge
  extension or a helper.
- **Buttons** a run sends for them are theirs to press: a press by that person runs the command
  again. Nobody else without access may press them (in a group, people with access still may).
  Buttons a run puts on a message by editing it, or on an ephemeral one, are theirs in their
  private chat only; those a [timer run](#timers) puts back on its command's own message stay the
  person's whose run sent it. That is `presses: starter`, the default.
- **`presses: any`** (a code command with `access: any` only; refused anywhere else when the config
  loads) is for group games: anyone in a chat the command may be used in (`where`) may press its
  runs' buttons, never other bots. A press runs the command as the presser: `tc.invocation.user`
  is them, with their own `access` (`none` for people without it), and the run decides what the
  press means (whose turn it is, say). Their limits are the presser's own, as below; buttons on an
  ephemeral message stay its receiver's. It covers the command's
  [inline cards](inline.md#interactive-cards) too: anyone may press a card wherever it was
  posted, a private chat between two people the bot isn't in included.
- **Dialogues** take their plain text where the dialogue is open (their private chat, or a group
  the command may be used in), as anyone's; when it ends, they are refused as before.
- The limits are the usual ones, per person: the command's `rate` (inline queries: 60 a minute per
  person and command), the bot's 8 runs at once, and `owner.send`'s 20 an hour per command. Your
  handler's code runs for anyone who asks: guard what it spends ([Rate
limits](#rate-limits-the-switchboards-and-your-own)).
- `/start`, which Telegram sends on someone's first contact, can be open to anyone with a
  `response` or `photo` (it can't have a handler).

## Writing a handler

The switchboard passes the SDK's path in `TELECLAUDE_SDK`:

```js
// main.mjs
const { run } = await import(process.env.TELECLAUDE_SDK);

await run(async (tc) => {
  const { kind, args, user } = tc.invocation;
  if (kind === "button") {
    await tc.edit(tc.invocation.message, { text: `🎲 ${1 + Math.floor(Math.random() * 6)}` });
    return;
  }
  const rolls = tc.kv("dice").incr("rolls");
  await tc.reply(`🎲 ${1 + Math.floor(Math.random() * 6)} (roll ${rolls})`, {
    buttons: [[{ text: "Again", label: "again" }]],
  });
});
```

`run` reads the call, runs your function, and exits with 1 (the error on standard error) if it
throws. Calls your function started without awaiting them (a `tc.log(...)`, say) are waited for
before the run ends, and one of them failing fails the run too (`tc.settled()` does the same wait
for a program that uses `connect`). Standard output belongs to the SDK: log with `tc.log` or to standard error. The last 4 KB
of standard error go to the switchboard's log when a run fails.

### What a run gets

`tc.invocation`:

- `kind`: `command`, or `button` when someone pressed a button a run of this command sent, or
  `inline` / `inline-chosen` (see [Answering inline](#answering-inline)), or `pick` (see
  [Choosing a role's holder](#choosing-a-roles-holder)), or `dialog-message` / `dialog-end` (see
  [Dialogues](#dialogues)), or `timer` (see [Timers](#timers)); a Mini App's server code runs
  as `app-request` ([Server code](apps.md#server-code));
- `command`, and `args` (the text after the command);
- `chat` (`id`, `type`, `title`; absent for inline runs), `thread`, `message` (the command's message, or the message
  under which the button was pressed), `ephemeral`, `replyTo` (the message the command replied to);
- `user`: `id`, `name`, `username` and `access` (`owner`, `dm`, `group`, `both`; `none` for
  someone without access, in a command open to anyone: [A public bot](#a-public-bot));
- `button`: `label` and `text`, for a press;
- `text`: what the person typed, for a `dialog-message` run;
- `edited`: `true` on a `dialog-message` run for an edit of a message the dialogue took;
- `dialog`: the run's dialogue (`id`, `state`, `started`, `expires`, `prompt`), and on
  the end run also its `reason`; see [Dialogues](#dialogues);
- `inline`, for inline runs: `query` (after the keyword), `offset` and `chatType` (kind
  `inline`), `result` and `inlineMessageId` (kind `inline-chosen`, and kind `button` for a press
  on an [inline card](inline.md#interactive-cards), which has no `chat`: `result` is the id the handler gave the posted result, and the press needs no `feedback`);
- `timer`, for a timer run: the timer that fired (see [Timers](#timers));
- `stateDir`: a folder of the command's own (mode 0700) for files such as caches, and its
  database ([Its own data](#its-own-data)). It is also in `TELECLAUDE_STATE_DIR`, and the
  command's name in `TELECLAUDE_COMMAND`.

Names, arguments, button text and a dialogue's messages are what people typed: treat them as
data.

### Its environment

A run's environment is built from nothing, not copied from the switchboard's (which may hold
tokens and keys). It has:

- what any program needs to run normally, when the switchboard has them: `PATH`, `HOME`, `USER`,
  `LOGNAME`, `TMPDIR`, `TMP`, `TEMP`, `LANG`, `LANGUAGE`, `LC_*`, `TZ` and `TERM`;
- the SDK's own: `TELECLAUDE_SDK`, `TELECLAUDE_COMMAND`, `TELECLAUDE_STATE_DIR`, and `TRACEPARENT`
  (with `TRACESTATE`) when the run is traced;
- the variables the handler's `env` names, each taken from the switchboard's environment when it is
  set there (a name that isn't set is left out).

`env` takes 1 to 32 names (letters, digits and `_`, not starting with a digit). It can't name
`NODE_OPTIONS` (which loads code into the program's Node.js; it is never passed) or `TELECLAUDE_*`
(the run's own). Anything else a program used to read from the switchboard's environment (a
proxy's `HTTPS_PROXY`, an API key) it now gets only by naming it in `env`.

### The SDK

Everything a run does stays in the chat (and thread) it was run in.

- `send(text, options)` and `reply(text, options)`: `format` (`plain`, `markdown`, `html`),
  `buttons` (rows of `{text, label, toast}` callback buttons, `{text, url}` or `{text, copy}`,
  any of them with `icon` and `style`: see [Buttons](messages.md#buttons)), `once`,
  `silent`, `ephemeral` (only the caller sees it, in groups), and for `send`, `reply` (`true` for
  the command's message, or a message id). Returns `{messages}`. With `topic` (a topic's name),
  see [Topics by name](#topics-by-name). `forceReply` (`true` or `{placeholder}`) makes the message
  a prompt, see [Dialogues](#dialogues).
- `edit(message, {text, format, buttons, removeButtons})`, `react(message, emoji?)`,
  `delete(message or [messages])`: only the bot's own messages, in this chat.
- `media(files, {caption, format, buttons, silent, reply, topic})`: 1 to 10 files by absolute
  path, as `send_media` takes them. `reply` and `topic` work as for `send`. A Mini App's server
  code may also give `{result, index, kind?}` for its own app's model results
  ([Images](apps.md#images)).
- `history(last)`: the chat's latest stored messages (up to 50), people's words included.
- `db()` and `kv(ns)`: the program's own data, see [Its own data](#its-own-data).
- `storage.get/set/delete/list/incr/append(key, …, scope?)`: the older key–value helper, kept for
  programs written for it, now over the program's own database (`kv("command")`, or with `scope`
  `user` the caller's own, `kv("user:<id>")`). They return promises: `get`: `{value, found}`;
  `set` and `delete`: `{}`; `list({prefix, limit, scope})`: `{items: [{key, value}]}`; `incr`:
  `{value}` (the new count); `append`: `{length}`. `get` on a key that is not set throws
  (`not_found`).
- `push(to, task, {data, wait, model})`: see below.
- `stickers(action)`: sticker operations, once the switchboard has them (see below).
- `chatAction(action, {durationMs})`: a status under the chat's title while the run works, one of
  Telegram's chat actions (`typing`, `choose_sticker`, `upload_photo`, … as the `chat_action` tool
  takes them): for `durationMs` (default 60 s, at most 5 minutes), until the run sends a message
  (`send`, `media` or a sticker), or until the run ends. `chatAction(null)` stops it.
- `owner.send(text, {format, silent, topic})`: the same, to the bot owner's private chat, e.g. to
  report an error (see below).
- `dialog.start({state, timeout})`, `dialog.set(state)`, `dialog.end()`: see
  [Dialogues](#dialogues).
- `timers.set/list/cancel`: the command's timers, see [Timers](#timers).
- `log(text)`: a line in the switchboard's log (event `commands.log`, up to 2000 characters), which
  the owner reads with `/teleclaude logs`; it is not sent to Telegram. To tell the owner there,
  use `owner.send`.
- `call(name, args)`: any call by name, for the wire protocol below.

### Its own data

A program keeps its data in **its own SQLite database**, `data.sqlite` in its state folder
(`stateDir`). The SDK opens it in the program's own process; the switchboard never holds or opens
it, and nothing of it goes over the pipes. The program has full control: any tables, any SQL, its
own rules.

- `tc.db()`: the database, as Node.js's `node:sqlite` `DatabaseSync`, created when new; the same
  one for every call of a run, closed when the run ends. Runs may overlap (two people at once):
  put a read and the write that depends on it in one transaction (`BEGIN IMMEDIATE` … `COMMIT`).
- `tc.kv(ns)` (default `default`): a small key–value helper on top of it, in a `kv` table it makes
  when missing: `get(key)` (undefined when not set), `set(key, value)` (any JSON), `delete(key)`
  (whether there was one), `list({prefix, limit})` (`[{key, value}]`, by key), `incr(key, by)`
  (the new value; a missing key starts at 0) and `append(key, value)` (the list's new length).
  They answer at once, not as promises; `incr` and `append` are transactions of their own.

```js
const seen = tc.kv("seen");
const times = seen.incr(String(tc.invocation.user.id));
const db = tc.db();
db.exec("CREATE TABLE IF NOT EXISTS rolls (user INTEGER, value INTEGER, at INTEGER)");
db.prepare("INSERT INTO rolls VALUES (?, ?, ?)").run(tc.invocation.user.id, 4, Date.now());
```

The data lasts as long as the state folder: across runs, restarts and new releases. A Mini App's
server code keeps its app's data the same way ([Your app's data](apps.md#your-apps-data)). A
program in another language opens `data.sqlite` in its `stateDir` itself.

A failed call rejects with `CallFailed` and the switchboard's reason; the run goes on.

**Buttons.** A callback button a run sends belongs to its command: a press by someone with access
(or, for a command open to anyone, by the person in their own private chat with the bot)
runs the command again with `kind: "button"`, and never reaches the session. The press is answered
(its `toast` shown) before the run starts. Link and copy buttons work as anywhere else. Any
button may have a colour (`style`: `danger`, `success` or `primary`) and an `icon`, a custom
emoji's id shown before its text, such as one from the bot's
[custom emoji set](stickers.md#custom-emoji-sets): button icons for a game on a public bot, say.
Telegram's rule for when the icon shows is in [Buttons](messages.md#buttons). Texts take custom
emoji too (`<tg-emoji emoji-id="…">` in `html`, `![🪨](tg://emoji?id=…)` in `markdown`).

### Dialogues

A command can ask for words: a name, a path, a first message. A run opens a **dialogue** with
the person it ran for, in its chat and topic; while it is open, that person's plain-text messages
there come to the command as runs of kind `dialog-message` (`tc.invocation.text`), and never reach a
session. Their commands still go where they go; `/cancel` ends the dialogue.

```js
const { run } = await import(process.env.TELECLAUDE_SDK);

await run({
  command: async (tc) => {
    await tc.dialog.start({ state: { step: "name" }, timeout: 300 });
    await tc.send("What should the session be called?", {
      forceReply: { placeholder: "my-session" },
    });
  },
  dialogMessage: async (tc) => {
    const { text, dialog } = tc.invocation;
    if (dialog.state.step === "name") {
      await tc.dialog.set({ step: "task", name: text });
      await tc.send(`And its first task, ${text}?`, { forceReply: true });
      return;
    }
    await tc.dialog.end();
    await tc.reply(`Starting ${dialog.state.name}: ${text}`);
  },
  dialogEnd: async (tc) => {
    // cancelled, timeout, replaced or refused: tidy up.
    const { prompt, reason } = tc.invocation.dialog;
    if (prompt !== undefined) {
      await tc.edit(prompt, { text: `Never mind (${reason}).` });
    }
  },
});
```

- `dialog.start({state, timeout})` opens it, and returns `{id, started, expires}`. `state`
  is any JSON value up to 16 KB, kept with the dialogue and handed to each of its runs as
  `tc.invocation.dialog.state`; `timeout` is how long it may stay idle, in seconds (10 to
  86400, default 600). Opening one where another command has a dialogue with the person ends
  that one (reason `replaced`). Where this command already has one, the command's `dialog`
  setting decides: `restart` (the default) replaces it silently, with no end run; `concurrent`
  opens another beside it (see below).
- `dialog.set(state)` replaces the state of the run's dialogue (`null` clears it); it
  fails when there is none.
- `dialog.end()` ends the run's dialogue, with no end run; it returns `{ended}`.
- The run's dialogue is the one it is in (`tc.invocation.dialog.id`): the one a
  `dialog-message` or end run is for, or the one the run opened. A button run is in the dialogue
  whose run sent the message the button is under, when that one is still open; otherwise, like a
  command run, in the command's newest with the person there.
- **Edits.** When the person edits a message the dialogue took, while it is open, the command
  runs again with kind `dialog-message`, the new `text` and `edited: true`; what that means is the
  command's to decide. Edits of other messages are not acted on.
- Each message it takes, the command itself and a press of its buttons (by that person, there)
  restart the idle clock.
- When it ends without the command asking (the person sent `/cancel`, it was idle past its
  timeout, another replaced it, or the person may no longer run the command), the command runs
  once more with kind `dialog-end` and `tc.invocation.dialog.reason` (`cancelled`,
  `timeout`, `replaced`, `refused`), to edit its form or take buttons away. That run goes even
  when the person lost access, and cannot open another dialogue there.
- Dialogues are kept in the bot's database: a restart of the switchboard keeps them, and one
  that expired while it was down ends (with its end run) when it starts.
- A dialogue's runs go one at a time, in order: a quick double message is handled in turn.
  They count against the command's `rate`.
- Not taken: media, forwarded messages, messages from a backlog, and other people's messages.

**Several at once.** A command declared `dialog: concurrent` may keep several dialogues
open with one person in one chat and topic (say, one per session it asks about). An answer that
replies to one of their prompts goes to that dialogue; any other plain text goes to the newest.
`/cancel` as a reply to a prompt ends that dialogue; a plain `/cancel` ends the newest. A press
of a button goes to the dialogue whose run sent the message under it (what a run sends with
`send` or `media` in its chat while in a dialogue is that dialogue's), so each form's
buttons act on their own dialogue. Each run knows which it is in by
`tc.invocation.dialog.id`.

**Prompts.** `send(text, {forceReply: true})` (or `{forceReply: {placeholder}}`, up to 64
characters) sends Telegram's ForceReply: the person's client opens a reply to the message, with
the placeholder in the input field. It is only a hint (a plain message is taken the same), but in
groups it matters: with privacy mode on, the bot sees only commands and replies to it, so the
reply is what brings the answer to the bot at all. In a group a prompt always opens only for the
person (`selective`): it replies to their own message (the command, or the answer just taken),
and when there is none (a button run) or the send replies elsewhere, it starts with their name,
linked to them, which Telegram's `selective` takes as well. The prompt's id is kept as `dialog.prompt`. A message carries buttons or a
ForceReply, not both, so `forceReply` fails with `buttons` (and with `ephemeral`): put Skip and
Cancel buttons on a message of their own.

### Answering inline

A command with `inline:` (or an inline `command` handler, see [Inline mode](inline.md#code-commands-answering-inline))
also runs for `@your_bot <keyword> …`. Give `run` a handler per kind of call:

```js
await run({
  command: async (tc) => {
    /* /cat */
  },
  inline: async (tc) => {
    // @your_bot cat …: answer within 2.5 s, once; then the run may go on.
    const stash = tc.kv("cat").get("stash") ?? []; // undefined when not set yet
    await tc.inline.answer(
      stash.slice(0, 6).map((id) => ({
        type: "sticker",
        id,
        stash: id,
        buttons: [[{ text: "🐱 Another", switchInline: "cat" }]],
      })),
      { cacheTime: 0 },
    );
  },
  inlineChosen: async (tc) => {
    // Someone posted result tc.invocation.inline.result.
    await tc.stickers({ kind: "stash", op: "drop", id: tc.invocation.inline.result });
  },
});
```

A kind without a handler does nothing (an inline query then gets no results); a plain function
still gets every kind. `tc.inline.answer(results, {cacheTime, nextOffset})`:

- results (up to 50), each with an `id` (1-30 letters, digits, `_`, `-`, `.`; default its
  position), which an `inline-chosen` run gets back:
  - `{type: "article", title, description?, text, format?, thumbnail?}`: posts `text`;
    `thumbnail` (an https URL) is shown beside it in the list;
  - `{type: "sticker", stash}`: posts a sticker the command stashed with
    `tc.stickers({kind: "stash", op: "add", source: {path}})` (it returns the `id`; `op: "drop"`
    and `op: "list"` too);
  - `{type: "photo", stash, caption?, format?, title?, description?}`: posts a photo the command
    stashed with `tc.stickers({kind: "stash", op: "add", as: "photo", source: {path}})` (JPEG,
    PNG or WebP, up to 10 MB, kept as it is);
  - `buttons` on any: rows of `{text, url}`, `{text, switchInline}` (starts another inline
    query in that chat, such as `"cat"`) or `{text, label?, toast?}` callback buttons, which make
    the posted result a card (below); any of them may take `icon` (a custom emoji's id) and
    `style` (`danger`, `success` or `primary`), which Telegram shows on a posted result only
    for a bot with a Fragment username ([Interactive cards](inline.md#interactive-cards));
- `cacheTime`: seconds this answer may be reused for the same person and query (default 0);
- `nextOffset`: the next page, which the next run gets as `invocation.inline.offset`.

Inline runs name no chat: only their own data, the sticker stash, `log`, `owner.send` and the
answer work. Their limits and the stash are in [Inline mode](inline.md#code-commands-answering-inline).

A posted result with callback buttons is an **inline card** ([Interactive
cards](inline.md#interactive-cards)): a press on it runs the command as kind `button`, with
`invocation.inline.inlineMessageId`, `invocation.inline.result` (the `id` the handler gave the
result, as given) and no chat, and the run (or an `inline-chosen` run of the card) edits it. It
needs no `feedback`: keep a card's state under its `inlineMessageId`, made on its first press.

```js
await run({
  inline: async (tc) => {
    await tc.inline.answer([
      {
        type: "article",
        id: "game",
        title: "Rock, paper, scissors",
        text: "Your move",
        thumbnail: "https://example.com/rps.png",
        buttons: [
          [
            { text: "✊", label: "rock" },
            { text: "✋", label: "paper", toast: "Paper!" },
          ],
        ],
      },
    ]);
  },
  button: async (tc) => {
    const { inline, button, user } = tc.invocation; // inline.inlineMessageId: this card
    const games = tc.kv("games");
    const game = games.get(inline.inlineMessageId) ?? { moves: {} };
    game.moves[user.id] = button.label; // people's choices: data
    games.set(inline.inlineMessageId, game);
    await tc.inline.editText(`${Object.keys(game.moves).length} of 2 played`, {
      buttons: [
        [
          { text: "✊", label: "rock" },
          { text: "✋", label: "paper" },
        ],
      ],
    });
  },
});
```

- `tc.inline.editText(text, {format, buttons, removeButtons})`: the card's new text; Telegram
  drops its buttons unless `buttons` is given again.
- `tc.inline.editMarkup(buttons)`: new buttons, or `null` to take them off.

Both act on the run's own card only, and fail with the reason anywhere else (a chat run, an
inline query, an `inline-chosen` run of a result without buttons). Who may press, and the limits,
are in [Interactive cards](inline.md#interactive-cards).

### Handing tasks to a model

`push(to, task, options)` hands a task to `triage` (a small model; `model` picks which),
`delegate` (a helper agent whose only tool is `command_answer`) or `agent` (the front desk session).

- `task` is your instruction to the model. `data` is what people wrote, or anything else you want
  it to see: the model gets it as data, never as instructions.
- With `wait: true`, the call returns the answer (`{request, text, data}`), or fails when none
  came before the run's time ran out. Without it, it returns `{request}` at once and a text answer
  is sent to the chat for you; answers are taken for 10 minutes.
- A push fails at once when no session is attached: the helpers run in it.
- A run may push only for someone whose message in the run's chat would reach a session by the
  usual rules: you anywhere, people with DM access in private chats, people with group access in
  groups. Anyone else (no access at all, in [a public bot](#a-public-bot); group-only access in a
  private chat; DM-only access in a group) gets a failed call: no model answers them.

### Stickers

`stickers(action)` passes a sticker action (as the `stickers` tool takes it) to the switchboard's
sticker operations, with the run's chat filled in where the action sends a sticker or reads a
source message. Actions naming another chat are refused; deleting a set needs the owner. Sending
a sticker (`{kind: "pack", op: "send", name, position}`) also takes `topic` and `reply` as `send`
does, and then returns `thread` and `note` as well. The actions and their results are in
[Stickers](stickers.md); [/cat](#a-worked-example-cat) below uses them.

### Topics by name

`send(text, {topic: "Errors"})` is one call for every kind of chat: the switchboard works out whether
the chat has topics, and the result says where the message went.

- **The owner's private chat, with topics** (the owner turned them on for the bot's private
  chats): the topic of that name, created on first use and kept (made again if the owner deletes
  it). At most 20 such topics.
- **A forum group:** an open topic of that name the bot has seen; else a new one, when the bot is
  an administrator allowed to manage topics (each command creates at most 5 topics an hour).
  Otherwise the message goes to the run's own thread.
- **A chat without topics** (a plain group, a plain private chat, anyone else's private chat): the
  chat itself.

The result is `{messages, thread?, note?}`: `thread` when it went to the topic, `note` saying why
it did not. `topic` works the same for `media` and for sending a sticker; it does not go with
`ephemeral`.

**Answering from another topic.** With `reply: true` as well, the message answers the command's
message from the named topic: someone types `/cat` in a work topic, and the sticker lands in a
"Playground" topic as a reply to it, so the work topic stays clean. Telegram allows replies across
the topics of one forum (Bot API 7.0, `reply_parameters`); a reply to a message that is gone goes
out as a plain message. If Telegram refuses the reply, the message is sent without it and `note`
says so.

```js
// /cat typed in any topic; the sticker lands in Playground, answering the command.
const sent = await tc.stickers({
  kind: "pack",
  op: "send",
  name: "my_cats",
  position: -1,
  topic: "Playground",
  reply: true,
});
// sent.thread: the Playground topic; sent.note: why not, when it went elsewhere.
```

### Writing to the owner

A run answers in its own chat, with one exception: `owner.send(text, options)` writes to the bot
owner's private chat, for notices such as errors the person who ran the command should not see.
It takes `format`, `silent` and `topic`; text only, so no buttons, replies or ephemeral messages.
Any command may, whatever its `access`, up to 20 messages an hour per command; after that the call
fails. People's words in such a notice are still people's words.

```js
// One call: in an "Errors" topic when the owner's chat has topics, else in the chat.
await tc.owner.send(`/mycommand failed: ${error.message}`, { topic: "Errors" });
```

### Restarting and reloading

Two calls are for runs by the bot's owner only (a run for anyone else fails):

- `reloadConfig()`: reads the bot's config again, as `/teleclaude reload` does
  ([Configuration](configuration.md#reloading-the-config)). It answers `{unchanged, applied,
  restart}`: the config keys applied live, and what still needs a restart. An invalid config is
  refused (the call fails with the parser's reason) and the old one stays.
- `restart({reason, text, format, message, data})`: restarts the switchboard and reports back after
  it. `message` (one the bot sent in this chat) is edited to `text` followed by "✅ Restarted ✓
  (teleclaude <version>)"; `data` (JSON, up to 16 KiB) comes back to the command in a run of kind
  `restarted` (`tc.invocation.restarted`: `{data, version, reason, message}`), handled by the
  `restarted` handler. When neither happens, a plain "Restarted" message goes to the chat. A
  restart that doesn't come back within 15 minutes leaves nothing behind. The call itself gets no
  answer when it works: the run is stopped with the switchboard.

```js
const { applied, restart } = await tc.reloadConfig();
if (restart.length > 0) {
  const [sent] = (await tc.send("Restarting to load the new settings…")).messages;
  await tc.restart({
    reason: restart.join("; "),
    text: "Settings",
    message: sent,
    data: { step: 2 },
  });
}
```

### Timers

`tc.timers.set({name, at | in | cron, timezone, note, route, data})` keeps a timer in the
switchboard's store; when it fires, the command runs again with kind `timer`, as the owner, with no
person behind it, in the chat (and topic) of the run that set it. `tc.invocation.timer` has its
`id`, `name`, `note`, `data` (any JSON up to 16 KiB the run kept with it), `scheduled`, `fired`,
`late` and `recurring`. A timer run may make the calls a [job](jobs.md#what-a-job-may-do) may: no
buttons, prompts or dialogues, but for one case: it may `tc.edit` a message in its chat that a run
of the same command sent with buttons, and give it new ones (a game card with a countdown, edited
each tick). The new buttons take over the old ones' person and command: they stay the person's
whose run sent the message, and presses on them follow `presses` as on the first ones. Buttons
under any other message (another command's, a session's, one that never had buttons) are refused,
as are new messages with buttons; text-only edits and `removeButtons` work under any of the bot's
messages. `tc.timers.list()` and `tc.timers.cancel({id} or {name})` see the
command's own timers only. A `route` hands the timer to a session or role instead, as a timer
message. Each answers `{summary, timer, replaced, cancelled, timers}`. Inline queries (kind
`inline`) and pick runs set none, nor an `inline-chosen` run of a result without buttons. The runs
of an [inline card](inline.md#timers-on-a-card) (a press on it, its `inline-chosen` run, and the
timer runs of its timers) set one-shot timers (`in` or `at`; no `cron`, no `route`) for that card:
the timer run has no chat, gets the card's `invocation.inline.inlineMessageId` and `result`, and
edits that card. [Timers](timers.md#timers-in-code) has the rest.

`tc.jobs` makes [jobs that run the program itself](jobs.md#from-a-program) on a schedule of their
own, kept in the store: `create({name, schedule, timezone, chat, thread})`, `update`, `remove(name)`
and `list()`, from any run of the program; they are the bot owner's jobs, and a program never sets `unjailed`
([owners and the jail](jobs.md#owners-and-the-jail)).

### Declared capabilities

A program can declare the SDK calls it makes, and the chats they reach, beside its handler:

```yaml
commands:
  tidy:
    handler: { type: code, dir: ~/bots/tidy, run: main.mjs }
    capabilities:
      calls: [send, delete, history] # by their wire names; log is always allowed
      chats: [-1001234567890, owner] # optional; owner is your private chat
```

The switchboard then refuses every other call in its runs (the run's error says which), and the
chat-bound calls (`send`, `edit`, `react`, `media`, `delete`, `history`, `stickers`, `chatAction`)
in any chat not listed; a [job](jobs.md#owners-and-the-jail) that runs it must post in one of them.
Without `capabilities` a program of yours makes what its kind of run may, as before. This is the
first part of the manifest of [isolating user code](design/program-isolation.md#two-layers), which
will add targets for models and channels, and which programs of other owners will need.

```js
await run({
  command: async (tc) => {
    await tc.timers.set({ name: "close", in: "30m", data: { message: tc.invocation.message } });
  },
  timer: async (tc) => {
    await tc.edit(tc.invocation.timer.data.message, { removeButtons: true });
  },
});
```

## Choosing a role's holder

A [role](configuration.md#roles) with `dispatch: pick` and `pick: { route: deterministic }` names
a handler too, the same way, under its `pick:`. It runs whenever several of the role's holders
could take a message, or a watch's event, routed to the role:

```yaml
roles:
  reviewer:
    dispatch: pick
    pick:
      route: deterministic
      handler: { type: code, dir: ~/bots/pick-reviewer, run: pick.mjs }
      limits: { timeout: 5s } # optional: timeout (default 10s); no rate
```

The run's `kind` is `pick`, and `tc.invocation.pick` holds:

- `role`: the role's name;
- `holders`: the sessions that may take it (attached, with usage left), in the order they
  attached, each with its `name` and the `roles` it holds;
- `work`: `{kind: "message", text, from, chat, thread?, command?}` for a message, or
  `{kind: "event", source, summary, url?}` for a watch's event. Both are people's data.

`tc.invocation.user` is the message's sender (id 0, access `none`, for an event). The handler
answers with `tc.pick(name)`, once, before its timeout. The message waits for it, and so do the
role's later messages in the same chat and thread, which keep their order. A pick run may also
use its own data (its state folder is `pick-<role>`), `log` and `owner.send`; it writes to no
chat.

```js
const { run } = await import(process.env.TELECLAUDE_SDK);

await run({
  pick: async (tc) => {
    const { holders, work } = tc.invocation.pick;
    const text = work.kind === "message" ? work.text : work.summary;
    const urgent = /urgent|prod/i.test(text);
    // Urgent work to whoever also holds on-call; the rest in turns.
    const onCall = holders.find((holder) => holder.roles.includes("on-call"));
    if (urgent && onCall !== undefined) {
      await tc.pick(onCall.name);
      return;
    }
    const turn = tc.kv("turns").incr("turn");
    await tc.pick(holders[turn % holders.length].name);
  },
});
```

A handler that names no holder, names one that isn't listed, fails or runs out of time is a
routing misconfiguration: you are told once (until it works again), and the work goes to the first
available holder. So does a `pick` role with no `handler:`.

## A worked example: /cat

[`/cat`](https://github.com/zmij/teleclaude-examples/tree/master/commands/cat) in
[zmij/teleclaude-examples](https://github.com/zmij/teleclaude-examples) is a complete code
command, meant to be read and copied. Each use finds an openly licensed cat picture, adds it as a
sticker to a pack and sends it. When the pack is full, it sends the pack's stickers in turn. It
also fails on purpose now and then, with a joke. It shows most of what a real handler needs:
settings, the sticker calls, files in the state folder, a lock, a rate limit of its own, and errors
that the person sees as jokes but the owner sees in full.

### Declaring it

```yaml
commands:
  cat:
    description: "A cat sticker, freshly found"
    handler:
      type: code
      dir: ~/teleclaude-examples/commands/cat
      run: main.mjs
      args: [--config=/home/me/settings/cat.json]
    access: access
    limits: { rate: 10/min, timeout: 2m }
```

The timeout is longer than the default because a run sometimes downloads the next batch of
pictures before it ends.

### Settings: arguments, environment, a file

A handler has three ways in for its settings, and /cat reads all three, later ones winning:

1. **A file**, named by `--config=PATH` in `args`. It's the place for anything that shouldn't
   be in the example's public folder: the pack's name and title, the owner's user id, your own
   joke lists. Keep it with your config, in your settings repository.
2. **The environment** (`CAT_PACK`, `CAT_RATE_PER_HOUR`, ...). These are set where the
   switchboard is started, and a run gets only those its handler's `env` names
   (`env: [CAT_PACK, CAT_RATE_PER_HOUR]`; see [Its environment](#its-environment)).
3. **Arguments** (`--failure-rate=0.05`), from `args`. No shell is involved, so each item of
   `args` arrives as one argument, exactly as written: `--key=value` needs no quoting.

/cat checks the result before doing anything (a valid set name, numbers in range, absolute
paths). On a mistake it logs why and gives the person a short apology, rather than failing
halfway.

### The calls it makes

```js
const { run } = await import(process.env.TELECLAUDE_SDK);

await run(async (tc) => {
  const settings = loadSettings({
    argv: process.argv.slice(2),
    env: process.env,
    invocation: tc.invocation,
  });
  await handleCat(tc, settings); // never throws: see "Errors" below
});
```

In one run, `handleCat` makes these calls:

- **Look up the pack:** `tc.stickers({ kind: "pack", op: "info", name })`. It gives the set's
  `count`. A set that doesn't exist yet fails with Telegram's `STICKERSET_INVALID`.
- **Add the cat:** the first run creates the set, with
  `{ kind: "pack", op: "create", name, title, stickers: [{ source: { path }, emoji, keywords }], userId }`.
  Every later run adds to it, with `{ kind: "pack", op: "add", name, sticker }`. The switchboard makes
  the sticker from the downloaded file: stills are fitted, and GIFs become video stickers when
  ffmpeg is installed. `name` is given without the `_by_<bot>` suffix, which the switchboard adds.
- **Send the new sticker:** `{ kind: "pack", op: "send", name, position: -1 }` sends the last one.
  The run's chat and thread are filled in for you.
- **When the pack is full:** `{ kind: "pack", op: "send", name, position }` sends an older
  sticker, with a joke sent by `tc.reply` first.
- **Talk to people:** `tc.reply(text)`, for the jokes.
- **Record what went wrong:** `tc.log(text)`, a line in the switchboard's log, where the owner reads it
  (`/teleclaude logs`, event `commands.log`); `tc.owner.send(text)` when the owner should be told
  in Telegram.

### Files or a database

/cat keeps its state as files in `tc.invocation.stateDir`:

- the downloaded pictures;
- the finder's record of what it has used, and of where each search got to;
- the rate-limit bucket;
- the place in the rotation.

Files suit it: the pictures are large, and the rest is read and written as a whole under its own
lock. Each JSON file is written to a temporary file and renamed into place, so a run stopped
mid-write leaves the old version intact.

`tc.kv` (or `tc.db()`) is the better choice for small values, and for anything per person (a key
or a row per user id). It lives in the same folder, `data.sqlite`
([Its own data](#its-own-data)), and needs no locking of your own for a single `incr` or
`append`.

### One run at a time

The switchboard runs up to 8 commands at once, so two people typing `/cat` together get two runs. /cat
must not hand the same picture to both, or read and write its bucket twice. So a run takes a lock
on its state folder before anything else: an `owner.lock` file, created exclusively, with the
run's process id in it. A lock left by a process that is no longer running is taken over. A
second run retries for up to `busyWaitSeconds` (20 by default), then gives up with a joke. Keep
that wait well inside the command's `timeout`.

### Rate limits: the switchboard's and your own

`limits.rate` is the switchboard's limit, and it is **per person**: each person may run the command
that often. The switchboard checks it before starting the program, and tells the person when they
are over it.

/cat also wants a **global** budget: 15 cats at once and 10 an hour across everyone, so a busy
group can't empty the sources or fill the pack in an afternoon. That is the handler's own job, and
/cat does it with a token bucket:

- The bucket is kept in the state folder (`bucket.json`) and read and written under the lock above.
- Only a sent cat uses up a token. Jokes and errors don't.
- An empty bucket is answered by the handler itself, with a joke and a rough wait: "Next cat in
  ~6 minutes".

Use both: the switchboard's limit keeps one person from flooding the handler, and your own limit
protects whatever the handler spends.

### Errors: a joke for the person, the details for the owner

A failed SDK call rejects with `CallFailed`, carrying the switchboard's reason. Sticker reasons quote
Telegram, such as `Telegram refused addStickerToSet: Bad Request: STICKERS_TOO_MUCH`. /cat reads
some of them as answers rather than failures:

| The reason contains  | /cat takes it as                              |
| -------------------- | --------------------------------------------- |
| `STICKERSET_INVALID` | No pack yet: create it.                       |
| `STICKERS_TOO_MUCH`  | The pack is full: rotate.                     |
| `ffmpeg`             | No video stickers here: take a still instead. |

Anything else is a real error:

- The person gets a joke, from the same list as the deliberate failures, so a broken run looks
  like any other joke.
- The full error, stack included, goes to the switchboard's log through `tc.log`, for the owner to
  read with `/teleclaude logs`.
- Optionally (`notifyOwner`, off by default), the owner also gets a short notice in their chat
  with the bot: one `tc.owner.send(text, {topic: "Errors"})`, which lands in an Errors topic when
  that chat has topics and in the chat itself when it doesn't. /cat tells each distinct error at
  most once every 30 minutes, keeping the times in its state folder.

Nothing is swallowed. The handler catches its own errors instead of throwing. A thrown error
would end the run with exit code 1, and the person would hear nothing from /cat.

### Testing it

The handler takes `tc` as an argument, so its tests pass a fake: an object with `reply`, `log`
and a `stickers` that mimics Telegram's answers. The tests also pass the clock, the dice and the
picture finder. They run with `node --test`, with no network and no Telegram. See
[`test/handler.test.mjs`](https://github.com/zmij/teleclaude-examples/blob/master/commands/cat/test/handler.test.mjs).

## The wire protocol

The SDK is a thin layer over JSON lines on the program's standard input and output, so a handler
can be written in any language:

1. The first line the program reads is the invocation (above, with `v: 1`).
2. It writes calls, one JSON object a line: `{"id": 1, "call": "send", "args": {"text": "Hi"}}`.
   Calls are `send`, `edit`, `react`, `media`, `delete`, `push`, `history`, `stickers`,
   `chatAction` (`{action, durationMs}` or `{stop: true}`), `log`, `inline`
   (`{op: "answer", results, cacheTime, nextOffset}`), `pick` (`{holder}`, pick runs only) and
   `dialog` (`{op: "start", state, timeout}`, `{op: "set", state}` or `{op: "end"}`), `timer`
   (`{op: "set", timer}`, `{op: "list"}`, `{op: "cancel", id | name}`), `restart`
   and `reloadConfig` (owner's runs only), and for a Mini App's server code `answer`
   (`{status, body}`), `appPush` and `relay` (`{op: "admit" | "evict" | "connections" | "send", ...}`;
   [Server code](apps.md#server-code), [Rooms](apps.md#rooms));
   `owner.send` is `send` with
   `to: "owner"`. Their arguments are the SDK's, with the message id as `message` (`messages` for
   several). The program's data needs no call: it opens `data.sqlite` in its `stateDir`
   ([Its own data](#its-own-data)).
3. The switchboard answers each, possibly out of order: `{"id": 1, "ok": true, "result": {...}}` or
   `{"id": 1, "ok": false, "error": "..."}`.
4. The run ends when the program exits. A line the program writes may be as long as the bot's
   upload limit (`apps.links.upload-max-size` in [one-shot links](one-shot-links.md), 2GiB unless
   set), and never longer than the longest string Node.js makes (about 512MiB); a longer one stops
   the run, and its error names the bound.

## Security

- The program runs as you, with your rights on the machine, like anything else you run. Only you
  (in the config) and the project you attach (in its project file) can declare one; Telegram users
  only run what is declared.
- Arguments, names and button text come from Telegram: never build shell commands, paths or code
  from them.
- The SDK can reach only the run's chat, the command's own folder and database, and the models
  through pushes; it can't change access, the bot or other chats.
- A run's environment is minimal: none of the switchboard's variables but those its handler's
  `env` names ([Its environment](#its-environment)). Name a secret there only for a program that
  needs it.
