# Plugins: design

Status: designed, not built ([#256](https://github.com/zmij/teleclaude/issues/256)). The decisions
here are the owner's, from the comments on #256. Builds on [Mini Apps](../apps.md) and their
[SDK design](apps-sdk.md), [commands handled by code](../commands.md), [Watches](../watch.md) and
[Roles](roles.md). The **bot config**, **central config** and the other words are used as defined
in the [glossary](../glossary.md).

In this document a **plugin** is a sidecar plugin: an extension that a bot's sidecar loads. It is
not the teleclaude plugin for Claude Code (the mod in `hooks/register.ts`), which most other docs
call "the plugin".

teleclaude has GitHub support built into its core today: watches, webhooks, the `github` and
`github-user` app routes, sign-in and the Approve button, and `github.repos`. A bot that has
nothing to do with GitHub still carries all of it, and the core grows with every service someone
wants to connect. Plugins move that kind of support out of the core. GitHub is the first plugin,
and the SDK is general enough for the ones after it.

## The principle

teleclaude runs in any directory: a GitHub repository, a repository under another version control
system, or no version control at all. The core assumes nothing about GitHub, or about any other
service. Everything that knows a particular service lives in a plugin.

## What a plugin is

- **A very powerful Mini App.** A plugin is code plus a manifest, like an app. Unlike an app, it
  isn't a web page, and it reaches more of the sidecar: event sources, endpoints, app route
  types, storage, session tools, skills and commands for sessions, Telegram commands, a hook into
  spawning sessions, its config section, and its health and status
  (the [SDK surface](#the-sdk-surface)).
- **Loaded into the sidecar process.** The sidecar imports the plugin's module when it starts.
  There is no separate plugin process: no sidecar to a sidecar. A plugin runs with the sidecar's
  rights, like anything else the owner runs.
- **Bundled.** The plugins teleclaude ships live in this repository under `plugins/`, and they are
  built and released together with teleclaude. The GitHub plugin is `plugins/github/`.
- **From anywhere on disk, later.** The design lets a plugin load from any path the owner names.
  The first version loads only the bundled plugins.
- **Turned on per bot.** A bot loads a plugin only when its bot config turns that plugin on. A bot
  that doesn't use GitHub loads none of the GitHub code.
- **Opaque to the sidecar.** The sidecar knows nothing about what a plugin does. It offers the
  means, and the plugin decides what goes through them.

## The SDK surface

Most of what a plugin needs, the existing SDKs already cover: the [command SDK](../commands.md)
(send, edit, react, media, storage, history, pushes to a model, `owner.send`, `log`) and the
[Mini App SDK](apps-sdk.md) (routes, storage, live events). A plugin gets the same calls. The new
parts follow.

### Event sources

A plugin registers **event sources**. Each one is a named stream of events from outside Telegram,
such as GitHub's issues and pull requests. The plugin produces the events by polling, from an
endpoint, or by any other means. The sidecar routes them the same way it routes watches today:

- **Watched and routed:** an event source is a new kind of watch (`watch.<source>`) and a new kind
  of thing a route can follow. Its routes are the usual ones (`agent`, `triage`, `delegate`,
  `deterministic`), and they name a session with `session:` or a role with `role:`, never both
  ([Routing](../routing.md#targets-which-session-answers)). A role's dispatch strategy picks the
  holder ([Roles](roles.md#dispatch-strategies)).
- **The sidecar keeps the routing machinery:**
  - queueing while no session is attached, with the per-source cap and `stale-after`;
  - the backlog summary on attach;
  - topics and deterministic posts;
  - marking the events as data written by people outside, never instructions.

  The plugin supplies an event's fields and its placeholders for a deterministic `text`.

### Endpoints

A plugin declares **endpoints**: HTTP paths on the bot's listener (`webhooks:`) that outside
services call, such as GitHub's webhook deliveries. They are declared much like a Mini App's
routes: a path, a method, a body limit, and the plugin's handler. The listener itself (`listen`,
`base-path`, `health`) stays in the core. Checking a delivery's signature belongs to the plugin,
with the secret in its config section. The GitHub plugin keeps today's path,
`<base-path>/webhooks/github`, so no webhook on GitHub has to change.

### Session tools

A plugin registers **plugin tools** for sessions. Each has a name, a description and an input
schema. A session attached to a bot that has the plugin on sees them as MCP tools, alongside
teleclaude's own. A call goes from the session's teleclaude plugin through ctl to the sidecar,
and the sidecar hands it to the plugin's handler.

The session registers them when it attaches to the bot, not when it starts: the engine accepts a
tool registered at any time after the session starts, and a name registered again is replaced.

Any session attached to the bot may call them. The only gates are the ones every request already
passes: `share.users` and `share.trusted` for sessions of other OS users. There is no separate
trust model for peer sessions ([#258](https://github.com/zmij/teleclaude/issues/258)).

### Skills

A plugin can add **skills** to the sessions attached to a bot that has it on. They teach a session
how to use the plugin's tools and commands. The GitHub plugin, for example, brings a skill for
working with issues, pull requests and minted tokens. A session gets them when it attaches, next
to teleclaude's own `telegram` skill.

The engine has no call to register a skill, but it lets a hook replace a skill's text when the
skill is expanded (`skill.prompt`). So the teleclaude plugin ships one fixed skill,
`teleclaude:plugins`, and fills in its text at expansion with the skills of the plugins on the
bots the session is attached to. The skill's listed description stays fixed; each plugin tool's
description tells the model to load that skill.

### Commands

A plugin defines its own **commands**, on both sides:

- **Telegram:** bot commands (`/name`), registered like code commands today
  ([Commands](../commands.md)). They show in the bot's command menu while the plugin is on, and
  the reserved names stay refused.
- **Session:** subcommands of `/teleclaude` (for example `/teleclaude github ...`), which the
  session's teleclaude plugin passes to the sidecar and the sidecar hands to the plugin.

### Spawning sessions

A plugin may take part in **spawning** new sessions ([#266](https://github.com/zmij/teleclaude/issues/266)):

- ask the sidecar to spawn a session;
- shape the spawn: for example, the GitHub plugin asks for a new session in a new worktree of
  the repository, on a branch for an issue or a pull request.

The spawning design itself comes later. This section only records that plugins get a hook into
it.

### Buttons

A plugin defines its own buttons and handles their presses. Routing a press to its action is part
of the Mini App SDK: a callback button a plugin sends belongs to that plugin, and a press comes
back to its handler, the way a press on a code command's button comes back to that command today
([commands](../commands.md#the-sdk)). The core keeps no button kinds of its own for plugins.

The Approve button moves into the GitHub plugin:

- `send`'s `approve` button kind leaves the core;
- a GitHub plugin tool posts the message with the button;
- the plugin handles the press, with the same two taps, checks and audit as today
  ([Approve buttons](../apps.md#approve-buttons));
- a watch's `approve-button:` keeps working, because the watch is the plugin's.

### App route types

A plugin registers **route types** that a Mini App's manifest can name, the way endpoints are
registered: a route type's handler and the paths it serves, such as the `_tc/github/...` sign-in
paths. The GitHub plugin brings `github` and `github-user`, so the apps that use them keep working
unchanged.

### Storage

A plugin gets **key/value storage** through the SDK, like a Mini App's. It never touches the bot's
store or its schema, and teleclaude's migrations stay teleclaude's. A plugin whose data is more
than key/value builds its own database, outside the main store. The GitHub plugin keeps its
sign-ins, approval audit and watch cursors that way: in key/value storage or a database of its
own, moved over once, the first time it loads.

### Its own config section

A plugin reads its own section of the bot config through the SDK, and it validates that section
itself. The sidecar hands over the section and reports the plugin's errors, so a bad section shows
up the way a bad bot config does ([Configuration](../configuration.md#the-config-file)).

### Health and status

A plugin reports its **health** (whether it works) and its **status** (lines worth showing). The
core shows them in `/teleclaude status` and in `doctor`. For GitHub, that is what `status` says
today:

- the listener line with its last delivery and refused deliveries;
- each watch with its route, events, interval or webhook, last poll, rate limit or failure;
- the queued and dropped counts.

## Config

There is no migration. The current shape of the config stays, and every key keeps its meaning and
place:

- `github:` (the token's source, `repos`, `user-auth`), in the private config file only;
- `watch.github`, with its repositories, `budget`, `interval` and `approve-button`;
- `webhooks.github`, with its secret;
- the apps' `github` and `github-user` route types.

A plugin is on for a bot when its section is present in that bot's config: for GitHub, `github:`,
`watch.github` or `webhooks.github`. There is no separate list of plugins.

These keys become the GitHub plugin's config section: the plugin reads and validates them through
the SDK instead of `src/shared/config.ts`. The rules that span bots, such as the anonymous budget
shared by all bots' polls, stay as they are.

## How today's code maps onto it

| Today                                                     | Becomes                                                         |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `src/sidecar/watch-github.ts` (polling)                   | the plugin's `github` event source                              |
| `src/sidecar/watch.ts` (queue, routes, posts, topics)     | the core's generic watch routing, fed by event sources          |
| `src/sidecar/webhook-server.ts`, `src/shared/webhooks.ts` | the core listener and endpoints; signature checks in the plugin |
| `src/sidecar/github-proxy.ts` (`github` route)            | the plugin, behind the `github` app route type                  |
| `src/sidecar/github-users.ts`, `github-user-store.ts`     | the plugin, behind the `github-user` app route type             |
| `src/sidecar/approve-buttons.ts`, `send`'s `approve`      | the plugin's buttons and a plugin tool                          |
| `src/shared/github-access.ts`, the GitHub parts of config | the plugin's config section                                     |
| GitHub lines in `status`                                  | the plugin's health and status                                  |

## Steps

1. **The SDK surface, with GitHub moved onto it unchanged.** Build the plugin loader and the SDK
   above, and move the GitHub code into `plugins/github/`. The config, the paths and the behaviour
   stay the same, and the existing tests move with it.
2. **App key custody.** The plugin holds the GitHub App's private key and mints installation tokens
   itself, the job `scripts/github-app-token.mjs` does today through `token-command`.
   `token-command` keeps working.
3. **Tokens for sessions.** A plugin tool mints a short-lived installation token for the session
   that calls it, so a session can push and call the API without keys of its own, for example a
   session on another host over the SSH relay. The token covers the bot's repositories and
   permissions, configured per bot. Scoping a token per request comes later. The token reaches
   the session two ways: as the tool's result, for API calls, and through a git credential helper
   (`teleclaude git-credential`) that asks for it, for fetch and push.

## Open questions

None at the moment; the decisions are recorded on [#256](https://github.com/zmij/teleclaude/issues/256).
