# Extensions: design

Status: built: steps 1 to 3 ([Steps](#steps)), and loading from any path the owner names
([#420](https://github.com/zmij/teleclaude/issues/420)), and Mini Apps calling an extension's
methods and following its event sources
([#419](https://github.com/zmij/teleclaude/issues/419)). The decisions here are the owner's, from
the comments on [#256](https://github.com/zmij/teleclaude/issues/256). Builds on
[Mini Apps](../apps.md) and their
[SDK design](apps-sdk.md), [commands handled by code](../commands.md), [Watches](../watch.md) and
[Roles](roles.md). The **bot config**, **central config** and the other words are used as defined in
the [glossary](../glossary.md).

An **extension** is code a bot's switchboard loads to add support for an outside service. The name keeps
it apart from the teleclaude plugin for Claude Code (the mod in `hooks/register.ts`), which the docs
call "the plugin".

teleclaude has GitHub support built into its core today: watches, webhooks, the `github` and
`github-user` app routes, sign-in and the Approve button, and `github.repos`. A bot that has nothing
to do with GitHub still carries all of it, and the core grows with every service someone wants to
connect. Extensions move that kind of support out of the core. GitHub is the first extension, and
the SDK is general enough for the ones after it.

## The principle

teleclaude runs in any directory: a GitHub repository, a repository under another version control
system, or no version control at all. The core assumes nothing about GitHub, or about any other
service. Everything that knows a particular service lives in an extension.

## What an extension is

- **A very powerful Mini App.** An extension is code plus a manifest, like an app. Unlike an app, it
  isn't a web page, and it reaches more of the switchboard: event sources, endpoints, app route types,
  storage, session tools, skills and commands for sessions, Telegram commands, a hook into spawning
  sessions, its config section, and its health and status (the [SDK surface](#the-sdk-surface)).
- **Loaded into the switchboard process.** The switchboard imports the extension's module when it starts.
  There is no separate extension process: no switchboard to a switchboard. An extension runs with the
  switchboard's rights, like anything else the owner runs.
- **Bundled.** The extensions teleclaude ships live in this repository under `extensions/`, and they
  are built and released together with teleclaude. The GitHub extension is `extensions/github/`.
- **From anywhere on disk.** An extension can load from any folder the owner names, in the
  private config file only ([below](#loading-from-a-folder)).
- **Turned on per bot.** A bot loads an extension only when its bot config turns that extension on.
  A bot that doesn't use GitHub loads none of the GitHub code.
- **Opaque to the switchboard.** The switchboard knows nothing about what an extension does. It offers the
  means, and the extension decides what goes through them.

## The SDK surface

Most of what an extension needs, the existing SDKs already cover: the [command SDK](../commands.md)
(send, edit, react, media, storage, history, pushes to a model, `owner.send`, `log`) and the
[Mini App SDK](apps-sdk.md) (routes, storage, live events). An extension gets the same calls. The new
parts follow.

### Event sources

An extension registers **event sources**. Each one is a named stream of events from outside
Telegram, such as GitHub's issues and pull requests. The extension produces the events by polling,
from an endpoint, or by any other means. The switchboard routes them the same way it routes watches
today:

- **Watched and routed:** an event source is a new kind of watch (`watch.<source>`) and a new kind
  of thing a route can follow. Its routes are the usual ones (`agent`, `triage`, `delegate`,
  `deterministic`), and they name a session with `session:` or a role with `role:`, never both
  ([Routing](../routing.md#targets-which-session-answers)). A role's dispatch strategy picks the
  holder ([Roles](roles.md#dispatch-strategies)). A watch a session holds itself (the knowledge
  extension's [concern watches](knowledge.md#concern-watches)) names the session by its
  `identity` instead, on the `agent` route: its events go to that session alone, held for it while
  it is away, never to another session. A watch with `noSandbox` never reaches a sandbox session:
  its role's sandboxed holders are left out of the dispatch, and the switchboard drops (and logs)
  its event on any other way to one.
- **The switchboard keeps the routing machinery:**
  - queueing while no session is attached, with the per-source cap and `stale-after`;
  - the backlog summary on attach;
  - topics and deterministic posts;
  - marking the events as data written by people outside, never instructions.

  The extension supplies an event's fields and its placeholders for a deterministic `text`.

### Endpoints

An extension declares **endpoints**: HTTP paths on the bot's listener (`webhooks:`) that outside
services call, such as GitHub's webhook deliveries. They are declared much like a Mini App's routes:
a path, a method, a body limit, and the extension's handler. An endpoint may also take the paths one
plain segment under it (`under`; the request's path says which), as the GitHub extension does for
each App's own hook path. The listener itself (`listen`,
`base-path`, `health`) stays in the core. Checking a delivery's signature belongs to the extension,
with the secret in its config section. The GitHub extension keeps today's path,
`<base-path>/webhooks/github`, so no webhook on GitHub has to change, and adds each App's
`<base-path>/webhooks/github/<app>`, verified with that App's own secret.

`/health` and everything under `/_tc/` are teleclaude's own, and an endpoint there is refused; where
an app's mount holds a path, the app is served there, not an endpoint. The core's own routes, the
one-shot links' pages among them, are kept in the same kind of registry and may stream their
bodies ([one-shot-links.md](one-shot-links.md#routes-on-the-listener)); extensions' endpoints read
theirs whole, for now.

### Session tools

An extension registers **extension tools** for sessions. Each has a name, a description and an input
schema. A session attached to a bot that has the extension on sees them as MCP tools, alongside
teleclaude's own. teleclaude's MCP server (`teleclaude mcp`, `src/mcp/extensions.ts`) defines them:
it asks each attached bot's switchboard what its extensions offer the session, adds a `bot`
argument (several attached bots may offer the same tool; `bot` picks one) and says which extension
each comes from. A call goes from the server through ctl to the bot's switchboard, and the
switchboard hands it to the extension's handler. A tool never takes the name of one of teleclaude's
own.

How the session gets them depends on the harness:

- **Claude Code** (the plugin's mod): when the session attaches to a bot, the mod asks the server
  for that bot's tools (`teleclaude mcp extensions`) and registers them under their usual names; a
  call goes to the server (`teleclaude mcp call`) with the bots that offer the tool. The engine
  accepts a tool registered at any time after the session starts, and a name registered again is
  replaced.
- **Other harnesses** (Codex): the server lists them in `tools/list`. Their list changes with the
  attached bots, and a headless session may attach after its server started, so the server asks the
  bots again at each `tools/list`, for a call of a name it doesn't know, and after each call until
  some bot answers for the session; a change found then is told with
  `notifications/tools/list_changed`.

Any session attached to the bot may call them. The only gates are the ones every request already
passes: `share.users` and `share.trusted` for sessions of other OS users. There is no separate trust
model for peer sessions ([#258](https://github.com/zmij/teleclaude/issues/258)).

There are two exceptions, each a flag on the tool:

- **Settings tools** (`settings: true`) are offered and served only to sessions holding a role
  with `settings: true` ([below](#editing-settings)).
- **Owner-only tools** (`owner: true`), the ones that act for the owner, are offered and served
  only to the owner's own sessions: those of the switchboard's OS user, and of a user in
  `share.trusted`. Other OS users' sessions and sandbox sessions don't see them in what the
  switchboard lists for the session, and a call from one is refused before the handler runs. The
  GitHub extension's `github_app_create`, `github_app_use` and `github_token_link` are such tools.

The caller the handler gets says what it is: the session's roles (`caller.roles`), whether it has
settings rights (`caller.settings`), whether it is a sandbox's (`caller.sandbox`) or the owner's
(`caller.owner`), and, for a GitHub token asked from a shell outside any session,
`caller.outside`. A tool that only needs to tell the owner apart in part of what it does (the
GitHub token naming an App, say) reads `caller.owner` itself; one that is the owner's as a whole
says `owner: true`.

**Sandbox sessions** ([Sandboxes](sandboxes.md)) get no extension tool but the GitHub token (and
settings tools through a settings role) unless the tool says `sandbox: true`. Such a tool is
offered to them and their calls reach the handler; the rest are refused by the switchboard and
hidden from their models: the switchboard leaves them out of what it lists for the session, and
its guidance denies them. With `sandbox: true` the extension takes on gating the tool for
sandboxes itself: `caller.sandbox` says a sandbox session is calling, and its files always travel
as contents (`caller.files` is `contents`: inputs through `caller.readFile`, results handed over,
never written into its folders). The images extension's `images_generate` is one.

### Skills

An extension can add **skills** to the sessions attached to a bot that has it on. They teach a
session how to use the extension's tools and commands. The GitHub extension, for example, brings a
skill for working with issues, pull requests and minted tokens. A session gets them when it
attaches, next to teleclaude's own `telegram` skill.

The engine has no call to register a skill, but it lets a hook replace a skill's text when the skill
is expanded (`skill.prompt`). So the teleclaude plugin ships one fixed skill,
`teleclaude:extensions`, and fills in its text at expansion with the skills of the extensions on the
bots the session is attached to. The skill's listed description stays fixed; each extension tool's
description tells the model to load that skill.

### Commands

An extension defines its own **commands**, on both sides:

- **Telegram:** bot commands (`/name`), registered like code commands today
  ([Commands](../commands.md)). They show in the bot's command menu while the extension is on, and
  the reserved names stay refused.
- **Session:** subcommands of `/teleclaude` (for example `/teleclaude github ...`), which the
  session's teleclaude plugin passes to the switchboard and the switchboard hands to the extension.
  A session command with `owner: true` is the owner's own sessions' only, as an owner-only tool:
  the switchboard refuses it to the others before the handler runs, and leaves it out of the help
  it gives them.

A Telegram command says who may run it with `access` (`access`, the chat's usual rules, or `owner`),
as a code command does.

### Spawning sessions

An extension may take part in **spawning** new sessions
([#266](https://github.com/zmij/teleclaude/issues/266)):

- ask for a spawn, which the switchboard carries to a runner (only a runner spawns);
- shape the spawn: for example, the GitHub extension asks for a new session in a new worktree of the
  repository, on a branch for an issue or a pull request.

See [Spawning sessions](spawning.md). The worktree itself is made on the runner's host, by one of
the extension's **runner parts** (`extensions/<name>/runner.ts`, bundled into the runner). The
module described here is then the extension's **switchboard part**: its runner parts ask it for what only the
switchboard has (issue and pull request lists), and it can call or notify them, over a two-way channel
on the runners' links: see [Runner extensions](runner-extensions.md).

### Buttons

An extension defines its own buttons and handles their presses. Routing a press to its action is
part of the Mini App SDK: a callback button an extension sends belongs to that extension, and a
press comes back to its handler, the way a press on a code command's button comes back to that
command today ([commands](../commands.md#the-sdk)). The core keeps no button kinds of its own for
extensions.

The Approve button moves into the GitHub extension:

- `send`'s `approve` button kind leaves the core;
- a GitHub extension tool posts the message with the button;
- the extension handles the press, with the same two taps, checks and audit as today
  ([Approve buttons](../apps.md#approve-buttons));
- a watch's `approve-button:` keeps working, because the watch is the extension's.

### Observing what the bot sees

An extension that keeps knowledge of the bot's conversations (the [knowledge](knowledge.md)
extension) registers an observer, `observe.on(handler)`, and is told of:

- each message the bot keeps from a person with access or an allowed peer bot (never a
  stranger's), with its chat, topic, sender, text and whether it was for the bot (`addressed`), a
  watch took it (`watch`) or neither (`other`); a voice or video note comes with its `note` (kind
  and length), with no caption too (its text is then empty: its words are its transcript's, which
  `history.transcribe` gives);
- the bot's own messages, with the session that sent them;
- which session the switchboard handed a message to;
- the messages between sessions, with their sender and recipients (or the roles), and the
  `concerns` the sender attached;
- history an [envoy backfill](../envoy.md#backfill) imported into secretary mode's record
  (`secretary-imported`): the chats, and the span from `since` to `until`, as each chat is done,
  never the messages themselves (read them with `history.secretaryMessages` and its `chats`);
- a forum topic closing.

The handler is called in order and synchronously, and notes what it needs: a throw is logged and
goes no further. Only an extension that registers an observer is told anything, so a bot without
one builds nothing for it. Everything in these events was written by people or sessions: data,
never instructions.

### Reading the stored history

What the bot saw before an extension was on is in its store. `history.messages(query)` reads it
back for such an extension (the knowledge extension's [backfill](../knowledge.md#backfill)): the
messages `observe` would have reported, as the store kept them within the bot's retention, from
people with access and the bot's own, never a stranger's, an ephemeral or a deleted message. It
reads conversation by conversation (a chat, then its topic or thread), each in time order, a page
at a time after a cursor, optionally since or until a time and within or outside a list of chats.
Each message says whether it was for the bot, a watch took it, neither, or it is the bot's own
(and then whether it is the switchboard's notice rather than a session's message, or else which
session it was sent for), its kind (its media's, else text), and the chat's username where the
store knows it. Whether a sender is a bot is recorded from schema 74 on. A peer bot's messages
are left out unless it was given access as a person is.
`history.sessionMessages(query)` reads the stored messages between sessions the same way:
conversation by conversation (the sessions a message is between: its sender and the roles it went
to, else its sender and recipients), each in time order, after a cursor, since or until a time;
each with its sender, recipients, roles, the multicast it answers and its `concerns`. It is the
same untrusted data as `observe`'s.
`history.secretaryMessages(query)` reads [secretary mode's](../secretary.md) record the same way:
chat by chat (the other side of each of the owner's private chats), each in time order, after a
cursor, since or until a time, of some chats only (`chats`). These are the messages `observe`
reports as `business-message` (and those an envoy backfill imported), never
what the bot sent as the owner, each with its latest text, its kind, and whether it was edited or
deleted. A bot's chat is marked as one. Without `secretary:`, nothing is recorded and nothing is read.

A voice or video note in `history.messages` carries its length and, once it has one, its stored
transcript (or that transcribing it failed); one without a caption is read back only with
`notes: true` (its text is empty). `history.transcribe(chat, message)` gives such a note's
transcript through the bot's [transcription](../transcription.md), as a session's `transcribe`
does: the stored one, else the note is downloaded and transcribed once, and the transcript is
stored for later reads, with the transcriber's own checks and limits; it rejects with why it
could not be, and it takes only a stored message from the owner or someone with access.
`history.transcription()` says whether transcription is `ready` (or `not-configured`, or why not).
A voice or video note in `history.secretaryMessages` carries the same `note` (its text stays its
caption, else its kind), marked `noFile` when the record keeps no file for it (it was recorded
before schema 75); `history.transcribeSecretary(chat, message)` transcribes one that has a file the
same way, the transcript stored in secretary mode's record. It refuses a note `secretary.exclude`
now names. A transcript is the sender's words: the same untrusted data.

An extension that reports progress edits its own message: `telegram.edit(chat, message, text)`,
with its buttons (none removes them).

A press's answer (`buttons.onPress`) can edit the message whose button was pressed, and only that
one: `edit: { text, format, buttons }`, done before the toast. No text keeps the message's text;
no buttons removes them all. A one-shot question uses it to say its outcome in place of the
question, so it is plain that the press was handled, and a stale press (`edit: {}`) takes the dead
buttons away. An edit that fails (the message is gone, or is one only the presser sees) is logged
as `extension.press_edit_failed`, and the toast still answers.

### App route types

An extension registers **route types** that a Mini App's manifest can name, the way endpoints are
registered: a route type's handler and the paths it serves, such as the `_tc/github/...` sign-in
paths. The GitHub extension brings `github` and `github-user`, so the apps that use them keep
working unchanged.

A bundled extension declares its route types beside its module (`extensions/<name>/extension.json`),
so they are known without loading it. An app naming the route type of a bundled extension that is
off on its bot still loads, and those routes answer 503; a name no extension declares is refused,
so typos are still caught.

### Mini Apps using extensions

On top of route types, a Mini App can use what an extension provides. Step 1 brings what the
GitHub sign-in needs:

- **The app and the person.** A route or page request names the app (its mount, public URL and
  isolation) and the person, with their app session, so a flow started in one request is tied to
  the same session in the next.
- **Pages.** An extension serves pages under every app's `<mount>_tc/<extension>/<path>`: open ones
  that a third party redirects to (a sign-in callback, no session), and ones that need the app's
  session (the sign-in's `finish`).
- **Live channels.** An extension pushes events to an app's live channels (a person's `user`
  channel, say, when they sign in or out).
- **Notices.** An extension tells the owner, or a chat the bot may post in, of what an app did (a
  route's `notify`).
- **Apps from outside a request.** For a button under a message (GitHub's Approve), an extension
  looks up an app and its routes, asks whether a person may open it, and gets its direct link. A
  press can answer with a message only the presser sees, and a tool asks whether the bot may post
  in a chat for its caller, as `send` checks.

A later step ([#419](https://github.com/zmij/teleclaude/issues/419)) added:

- **Calling an extension's methods.** An app's server-side handlers call methods an extension
  exposes. The board, for example, asks the GitHub extension for a list of pull requests instead
  of carrying GitHub code of its own. The extension's runner parts were the first callers, through
  a two-way channel with the switchboard part
  ([Runner extensions](runner-extensions.md#the-switchboard-part-and-its-runner-parts)); apps get
  their own list, so a method written for runner parts never reaches a page by accident. An
  extension registers a method for apps with `sdk.apps.methods.register(name, handler)`; the
  handler gets the route's input and the app and person calling. The core's route type `method`
  calls it (`{"type": "method", "extension": "github", "method": "open-items"}`): its input is
  the POST's body or the GET's query, and its answer is what the method returns. The route's own
  `access` and `limits` apply as to any route; public visitors are refused, as on every route but
  `static-json`. A method that throws answers 500, with the error in the switchboard's log only,
  and an extension that is off answers 503. Tokens are never a method's answer: they would reach
  the page.
- **Following an extension's event sources.** An app's live events can follow an extension's event
  sources, so a page updates when, say, a pull request changes. The manifest's `follow` names the
  sources (`{"follow": {"github": {"targets": ["zmij/teleclaude"]}}}`, or `true` for every
  target); each event a source emits goes, besides its routing to sessions, to the `app` channel
  of the live apps that follow it, typed `source.<name>`, with the event's target, time, summary,
  link, fields and data. A public app can't follow: its visitors are unidentified. The events
  carry what people outside wrote: pages show them as text.

### Storage

An extension gets **key/value storage** through the SDK. It never touches the
bot's store or its schema, and teleclaude's migrations stay teleclaude's. An extension whose data is
more than key/value builds its own database, outside the main store. The GitHub extension keeps its
sign-ins, approval audit and watch cursors that way: in key/value storage or a database of its own,
moved over once, the first time it loads.

### Its own config section

An extension reads its own section of the bot config through the SDK, and it validates that section
itself. The switchboard hands over the section and reports the extension's errors, so a bad section
shows up the way a bad bot config does ([Configuration](../configuration.md#the-config-file)).

When the bot's config is reloaded while the switchboard runs
([Configuration](../configuration.md#reloading-the-config)), an extension whose section changed
is told through `onConfigChanged(handler)`: the handler gets the newly parsed section and applies
what it can. It answers with `{restart: [...]}` for what it can only take at a restart (each a
short reason), or nothing when all of it applied. Before any part applies anything, each changed
section is parsed again: one that doesn't parse refuses the whole reload, and the old config stays.
An extension without a handler, or one turned on or off, needs a restart. `sdk.config` is always
the latest section. An extension asks for a reload itself with `bot.reloadConfig()`, for example
after writing its own section; it answers what was applied (`applied`, the config keys) and what
still needs a restart (`restart`), and the extension can then offer the restart below.

### Editing settings

An extension may edit the bot's settings through `sdk.settings.edit(by, edits)`, where `by` is the
calling session (a `Caller`) or `"owner"` for the owner's own action (a form):

- **Who:** a caller is refused unless it holds a role with `settings: true`
  ([Roles](roles.md#settings-rights-and-github-apps)). There is no confirmation from the owner yet
  ([#255](https://github.com/zmij/teleclaude/issues/255) holds the trust discussion): the role is
  the owner's word.
- **What:** each edit is `{scope, path, value, ifAbsent}`. `own` (the default) is a path in the
  extension's own section (`extensions.<name>`); `core` is a path in the bot's section that the
  extension's definition allows in `coreSettings` (patterns, `*` for one key: the GitHub extension
  has `roles.*.github-app` and `roles.*.dispatch`). A value left out removes the key; `ifAbsent`
  writes only where the key isn't set.
- **How:** each key is written to the file that holds it: the bot's section of `config.yaml`, or
  the bot's settings file when that has the key's top-level name (a new top-level key goes to
  `config.yaml`). The files are edited as YAML documents, so comments and layout stay. The new
  texts are checked together, by the config's parser and by the extension's own parser of its new
  section, before anything is written: a refusal leaves every file alone. A backup of each file is
  written first, the new text goes in through a private temporary file and a rename, and the file
  is read back and checked; when one doesn't load, every file is put back. Edits run one at a time
  (`src/switchboard/settings-edit.ts`).
- **Then** the core reloads the config, as `bot.reloadConfig()` does, and the outcome says which
  files were written, their backups, and what the reload applied or needs a restart for. A
  refusal is a `SettingsRefusal`, whose message is safe to show the session.

`sdk.bot.roles()` lists the bot's roles with their `settings` and `github-app`, as the running
config has them.

### A restart that reports back

`bot.restart(reason, notice)` restarts the switchboard, as `/teleclaude restart` does, and reports
back after it. The core records the notice in the bot's store before it stops the switchboard; the
new switchboard, once it has started and loaded its extensions, delivers it:

- `notice.messageId` (with `chatId` and `threadId`): that message, which the bot sent, is edited to
  `notice.html` followed by "✅ Restarted ✓ (teleclaude <version>)".
- `bot.onRestarted(handler)`: the extension that asked is called with `{data, version, reason,
  chatId, threadId, messageId}`, `data` being the JSON it passed in `notice.data` (up to 16 KiB).
- When the message couldn't be edited and no handler ran (the extension is gone, say), a plain
  "Restarted (teleclaude <version>)." goes to `chatId` (the owner's chat by default).

A note is delivered once, and expires 15 minutes after it was made: a restart that failed or never
came back leaves nothing behind for a later one. A form's action asks for the same with
`c.restart(reason, html, data)`: its message shows "Restarting the switchboard…" and then the
restarted line. Command programs have it as `tc.restart` ([Commands](../commands.md#restarting-and-reloading)),
and the owner as `/restart_switchboard` in their private chat, whose "Restarting the switchboard…"
answer is the message edited.

### Health and status

An extension reports its **health** (whether it works) and its **status** (lines worth showing). The
core shows them in `/teleclaude status` and in `doctor`. A status may also say what the extension
does with history imported into secretary mode's record (`imports`: what follows an import, and how
that work stands), which the owner's `/backfill` shows. For GitHub, that is what `status` says
today:

- the listener line with its last delivery and refused deliveries;
- each watch with its route, events, interval or webhook, last poll, rate limit or failure;
- the queued and dropped counts.

## Config

An extension is on for a bot when its section is present in that bot's config, under
`extensions: { <name>: <section> }`. There is no separate list of extensions. GitHub's keys stay
where they are today, with no migration: see [its README](../../extensions/github/README.md#config).

### Loading from a folder

The owner names an extension's folder under the bot's `extension-paths:`, in the private config
file (`config.yaml`); the extension is still turned on by its section under `extensions:`:

```yaml
telegram:
  my_bot:
    extension-paths:
      jira: ~/teleclaude-extensions/jira # a folder holding the built extension
    extensions:
      jira: { url: https://jira.example.com }
```

- **What the folder holds:** `index.mjs`, the built switchboard part, whose default export is the
  extension's definition (as the bundled `extensions/<name>/index.ts` builds to); `extension.json`
  beside it when the extension declares app route types; `runner.mjs`, its runner part, for runners
  ([Runner extensions](runner-extensions.md#what-a-runner-extension-is)). The SDK's types are in
  `src/extension-sdk/` and `src/runner-sdk/`; a module needs nothing from them at run time.
- **The path is the owner's alone** (it names code the switchboard runs, with the switchboard's
  rights): absolute or starting with `~/`; refused in a settings file (which may sit in a
  repository sessions push to), as GitHub's token source is; and never written through the
  settings API, whatever an extension's `coreSettings` allow. A runner reads its own from its
  runner config, as it reads `harness.plugins`.
- **A named folder wins** over a bundled extension of the same name. A folder without its module,
  or a module that exports no extension or one by another name, turns that extension off, shown in
  status and doctor as any extension that fails to start; the bot carries on.
- **A change takes a restart,** as turning an extension on or off does.

## How today's code maps onto it

| Today                                                         | Becomes                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/switchboard/watch-github.ts` (polling)                   | the extension's `github` event source                              |
| `src/switchboard/watch.ts` (queue, routes, posts, topics)     | the core's generic watch routing, fed by event sources             |
| `src/switchboard/webhook-server.ts`, `src/shared/webhooks.ts` | the core listener and endpoints; signature checks in the extension |
| `src/switchboard/github-proxy.ts` (`github` route)            | the extension, behind the `github` app route type                  |
| `src/switchboard/github-users.ts`, `github-user-store.ts`     | the extension, behind the `github-user` app route type             |
| `src/switchboard/approve-buttons.ts`, `send`'s `approve`      | the extension's buttons and an extension tool                      |
| `src/shared/github-access.ts`, the GitHub parts of config     | the extension's config section                                     |
| GitHub lines in `status`                                      | the extension's health and status                                  |

## GitHub: Apps and identity

How the GitHub extension ties bots to GitHub Apps, and whom the sessions act as on GitHub, is in
[its README](../../extensions/github/README.md#apps-and-identity).

## Steps

1. **The SDK surface, with GitHub moved onto it unchanged.** Build the extension loader and the SDK
   above, and move the GitHub code into `extensions/github/`. The config, the paths and the
   behaviour stay the same, and the existing tests move with it. The GitHub specifics of this
   document move to `extensions/github/README.md`. The part of
   [Mini Apps using extensions](#mini-apps-using-extensions) the GitHub sign-in needs comes with
   it: the app and the person in requests, pages, live channels and notices. The rest of the SDK
   waits for later steps: the hook into spawning (built since, with the
   [runner parts](runner-extensions.md)), and Mini Apps calling an extension's methods or following
   its event sources (built since, [#419](https://github.com/zmij/teleclaude/issues/419)).
2. **App key custody.** The extension holds the GitHub App's private key and mints installation
   tokens itself, from the bot's `extensions.github.apps` (built). `token-command` stays only for
   a token of the owner's choosing on a bot without Apps. This step also brings
   [creating an App](../../extensions/github/README.md#creating-an-app) through the manifest flow, the install link and the gap
   detection (built). For it the SDK gained: the bot's public URL and where its section is written
   (`bot.publicUrl`, `bot.config`), whether a calling session has the owner's rights
   (`Caller.owner`), an app's public URL (`AppInfo.url`), a file to the owner
   (`telegram.ownerFile`), and a document taken from the owner (`telegram.takeOwnerDocument`: the
   switchboard deletes the owner's message at once, never stores it and never routes it to a session).
   The [`/github_app` form](github-app-form.md) added forms on the switchboard's form engine
   (`forms.register`, as `/spawn` is), the bot's live apps (`apps.list`), the owner's restart
   (`bot.restart`, for a button the owner pressed, which [reports back](#a-restart-that-reports-back))
   and the core's config reload (`bot.reloadConfig`, `onConfigChanged`), so a new App is loaded
   without a restart. The extension also starts with no access at all (no App, no token), so it
   can create the bot's first App; a reload that adds Apps or a token gives it access at once. The
   bot's token can come through a one-shot secret link (`links.secret`, the core's
   [secret links](../one-shot-links.md#secret-links)): the extension gets only the file's path, and
   sets `token-file` to it.
3. **Tokens for sessions.** An extension tool mints a short-lived installation token for the session
   that calls it, so a session can push and call the API without keys of its own, for example a
   session on another host over the SSH relay. The token covers the bot's repositories and
   permissions, configured per bot. Scoping a token per request comes later. The token reaches the
   session two ways: as the tool's result, for API calls, and through a git credential helper
   (`teleclaude git-credential`) that asks for it, for fetch and push. The same tool and helper
   serve every [identity mode](../../extensions/github/README.md#whom-sessions-act-as): the user's own token, an App's installation
   token, or the user's short-lived token from the App.

## Open questions

None at the moment. The decisions are recorded on [#256](https://github.com/zmij/teleclaude/issues/256).
