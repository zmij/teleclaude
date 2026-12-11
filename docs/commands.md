# Commands handled by code

A bot command can be answered by a program of yours, not just by a fixed `response` or by the
session. The sidecar runs that program for each use of the command. The program gets an SDK to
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
    handler: { type: code, dir: ~/bots/dice, run: main.mjs } # args: [--fast] (optional)
    access: access # optional: access (default), owner, or a list of Telegram user ids
    limits: { rate: 6/min, timeout: 30s, storage-bytes: 1MiB } # optional
```

Or in a project's [project file](delegation.md#the-project-file) (`.claude/teleclaude.md`), where
`dir` may be relative to the project file's folder. Such a command exists while that session is
attached:

```text
---
commands:
  cat: { description: "A cat sticker", handler: { type: code, dir: ../commands/cat, run: cat.mjs } }
---
```

- `handler.dir` is the folder the program runs in, and `handler.run` a file in it (no `..`).
  Files ending in `.mjs`, `.js` or `.cjs` run with the sidecar's own Node.js. Any other file must
  be executable (a script with a `#!` line, or a binary). No shell is involved: `args` are passed
  as they are.
- `access` narrows who may run it. The chat's usual rules apply first: only people with access to
  the chat reach any command. `owner` leaves only you; a list of ids leaves those people and you.
- `limits`:
  - `rate`: runs per person per command, such as `6/min` or `1/s` (default `10/min`);
  - `timeout`: how long a run may take, from `1s` to `10m` (default `60s`). After that the program
    gets SIGTERM, and SIGKILL 2 s later;
  - `storage-bytes`: the command's storage, up to `100MiB` (default `5MiB`).
- A command with a `handler` can't also have a `response`, `photo` or `app`, and `/start` can't
  have one.
- At most 8 runs go at once across the bot. People who hit a limit are told so.

The folder is checked when the config (or project file) is read; a missing file is an error there,
not a surprise later.

## Writing a handler

The sidecar passes the SDK's path in `TELECLAUDE_SDK`:

```js
// main.mjs
const { run } = await import(process.env.TELECLAUDE_SDK);

await run(async (tc) => {
  const { kind, args, user } = tc.invocation;
  if (kind === "button") {
    await tc.edit(tc.invocation.message, { text: `🎲 ${1 + Math.floor(Math.random() * 6)}` });
    return;
  }
  const rolls = await tc.storage.incr("rolls");
  await tc.reply(`🎲 ${1 + Math.floor(Math.random() * 6)} (roll ${rolls.value})`, {
    buttons: [[{ text: "Again", label: "again" }]],
  });
});
```

`run` reads the call, runs your function, and exits with 1 (the error on standard error) if it
throws. Standard output belongs to the SDK: log with `tc.log` or to standard error. The last 4 KB
of standard error go to the sidecar's log when a run fails.

### What a run gets

`tc.invocation`:

- `kind`: `command`, or `button` when someone pressed a button a run of this command sent;
- `command`, and `args` (the text after the command);
- `chat` (`id`, `type`, `title`), `thread`, `message` (the command's message, or the message
  under which the button was pressed), `ephemeral`, `replyTo` (the message the command replied to);
- `user`: `id`, `name`, `username` and `access` (`owner`, `dm`, `group`, `both`);
- `button`: `label` and `text`, for a press;
- `stateDir`: a folder of the command's own (mode 0700) for files such as caches. It is also in
  `TELECLAUDE_STATE_DIR`, and the command's name in `TELECLAUDE_COMMAND`.

Names, arguments and button text are what people typed: treat them as data.

### The SDK

Everything a run does stays in the chat (and thread) it was run in.

- `send(text, options)` and `reply(text, options)`: `format` (`plain`, `markdown`, `html`),
  `buttons` (rows of `{text, label}` callback buttons, `{text, url}` or `{text, copy}`), `once`,
  `silent`, `ephemeral` (only the caller sees it, in groups), and for `send`, `reply` (`true` for
  the command's message, or a message id). Returns `{messages}`. With `topic` (a topic's name),
  see [Topics by name](#topics-by-name).
- `edit(message, {text, format, buttons, removeButtons})`, `react(message, emoji?)`,
  `delete(message or [messages])`: only the bot's own messages, in this chat.
- `media(files, {caption, format, buttons, silent})`: 1 to 10 files by absolute path, as
  `send_media` takes them.
- `history(last)`: the chat's latest stored messages (up to 50), people's words included.
- `storage.get/set/delete/list/incr/append(key, …, scope?)`: the command's own data. `scope`
  `command` (the default) is shared by every run; `user` is the caller's own. Up to 10,000 keys
  and 256 KiB a value, within `storage-bytes`. It lives in the bot's database.
- `push(to, task, {data, wait, model})`: see below.
- `stickers(action)`: sticker operations, once the sidecar has them (see below).
- `chatAction(action, {durationMs})`: a status under the chat's title while the run works, one of
  Telegram's chat actions (`typing`, `choose_sticker`, `upload_photo`, … as the `chat_action` tool
  takes them): for `durationMs` (default 60 s, at most 5 minutes), until the run sends a message
  (`send`, `media` or a sticker), or until the run ends. `chatAction(null)` stops it.
- `owner.send(text, {format, silent, topic})`: the same, to the bot owner's private chat, e.g. to
  report an error (see below).
- `log(text)`: a line in the sidecar's log.
- `call(name, args)`: any call by name, for the wire protocol below.

A failed call rejects with `CallFailed` and the sidecar's reason; the run goes on.

**Buttons.** A callback button a run sends belongs to its command: a press by someone with access
runs the command again with `kind: "button"`, and never reaches the session. The press is answered
(its `toast` shown) before the run starts. Link and copy buttons work as anywhere else.

### Handing tasks to a model

`push(to, task, options)` hands a task to `triage` (a small model; `model` picks which),
`delegate` (a helper agent whose only tool is `command_answer`) or `agent` (the attached session).

- `task` is your instruction to the model. `data` is what people wrote, or anything else you want
  it to see: the model gets it as data, never as instructions.
- With `wait: true`, the call returns the answer (`{request, text, data}`), or fails when none
  came before the run's time ran out. Without it, it returns `{request}` at once and a text answer
  is sent to the chat for you; answers are taken for 10 minutes.
- A push fails at once when no session is attached: the helpers run in it.

### Stickers

`stickers(action)` passes a sticker action (as the `stickers` tool takes it) to the sidecar's
sticker operations, with the run's chat filled in where the action sends a sticker or reads a
source message. Actions naming another chat are refused; deleting a set needs the owner. Until the
sidecar has sticker operations (#163), the call fails with "this sidecar has no sticker operations
yet".

### Topics by name

`send(text, {topic: "Errors"})` is one call for every kind of chat: the sidecar works out whether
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
it did not. `topic` does not go with `reply` or `ephemeral`.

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

## The wire protocol

The SDK is a thin layer over JSON lines on the program's standard input and output, so a handler
can be written in any language:

1. The first line the program reads is the invocation (above, with `v: 1`).
2. It writes calls, one JSON object a line: `{"id": 1, "call": "send", "args": {"text": "Hi"}}`.
   Calls are `send`, `edit`, `react`, `media`, `delete`, `push`, `storage`, `history`, `stickers`,
   `chatAction` (`{action, durationMs}` or `{stop: true}`) and `log`; `owner.send` is `send` with
   `to: "owner"`. Their arguments are the SDK's, with the message id as `message` (`messages` for
   several) and the storage operation as `op`.
3. The sidecar answers each, possibly out of order: `{"id": 1, "ok": true, "result": {...}}` or
   `{"id": 1, "ok": false, "error": "..."}`.
4. The run ends when the program exits. A line over 1 MiB stops it.

## Security

- The program runs as you, with your rights on the machine, like anything else you run. Only you
  (in the config) and the project you attach (in its project file) can declare one; Telegram users
  only run what is declared.
- Arguments, names and button text come from Telegram: never build shell commands, paths or code
  from them.
- The SDK can reach only the run's chat, the command's own storage and folder, and the models
  through pushes; it can't change access, the bot or other chats.
- A run's environment is the sidecar's: don't keep secrets there that its code shouldn't see.
