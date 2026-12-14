# Extensions: design

Status: designed, not built ([#256](https://github.com/zmij/teleclaude/issues/256)). The decisions
here are the owner's, from the comments on #256. Builds on [Mini Apps](../apps.md) and their
[SDK design](apps-sdk.md), [commands handled by code](../commands.md), [Watches](../watch.md) and
[Roles](roles.md). The **bot config**, **central config** and the other words are used as defined in
the [glossary](../glossary.md).

An **extension** is code a bot's sidecar loads to add support for an outside service. The name keeps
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
  isn't a web page, and it reaches more of the sidecar: event sources, endpoints, app route types,
  storage, session tools, skills and commands for sessions, Telegram commands, a hook into spawning
  sessions, its config section, and its health and status (the [SDK surface](#the-sdk-surface)).
- **Loaded into the sidecar process.** The sidecar imports the extension's module when it starts.
  There is no separate extension process: no sidecar to a sidecar. An extension runs with the
  sidecar's rights, like anything else the owner runs.
- **Bundled.** The extensions teleclaude ships live in this repository under `extensions/`, and they
  are built and released together with teleclaude. The GitHub extension is `extensions/github/`.
- **From anywhere on disk, later.** The design lets an extension load from any path the owner names.
  The first version loads only the bundled extensions.
- **Turned on per bot.** A bot loads an extension only when its bot config turns that extension on.
  A bot that doesn't use GitHub loads none of the GitHub code.
- **Opaque to the sidecar.** The sidecar knows nothing about what an extension does. It offers the
  means, and the extension decides what goes through them.

## The SDK surface

Most of what an extension needs, the existing SDKs already cover: the [command SDK](../commands.md)
(send, edit, react, media, storage, history, pushes to a model, `owner.send`, `log`) and the
[Mini App SDK](apps-sdk.md) (routes, storage, live events). An extension gets the same calls. The new
parts follow.

### Event sources

An extension registers **event sources**. Each one is a named stream of events from outside
Telegram, such as GitHub's issues and pull requests. The extension produces the events by polling,
from an endpoint, or by any other means. The sidecar routes them the same way it routes watches
today:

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

  The extension supplies an event's fields and its placeholders for a deterministic `text`.

### Endpoints

An extension declares **endpoints**: HTTP paths on the bot's listener (`webhooks:`) that outside
services call, such as GitHub's webhook deliveries. They are declared much like a Mini App's routes:
a path, a method, a body limit, and the extension's handler. The listener itself (`listen`,
`base-path`, `health`) stays in the core. Checking a delivery's signature belongs to the extension,
with the secret in its config section. The GitHub extension keeps today's path,
`<base-path>/webhooks/github`, so no webhook on GitHub has to change.

### Session tools

An extension registers **extension tools** for sessions. Each has a name, a description and an input
schema. A session attached to a bot that has the extension on sees them as MCP tools, alongside
teleclaude's own. A call goes from the session's teleclaude plugin through ctl to the sidecar, and
the sidecar hands it to the extension's handler.

The session registers them when it attaches to the bot, not when it starts: the engine accepts a
tool registered at any time after the session starts, and a name registered again is replaced.

Any session attached to the bot may call them. The only gates are the ones every request already
passes: `share.users` and `share.trusted` for sessions of other OS users. There is no separate trust
model for peer sessions ([#258](https://github.com/zmij/teleclaude/issues/258)).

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
  session's teleclaude plugin passes to the sidecar and the sidecar hands to the extension.

### Spawning sessions

An extension may take part in **spawning** new sessions
([#266](https://github.com/zmij/teleclaude/issues/266)):

- ask the sidecar to spawn a session;
- shape the spawn: for example, the GitHub extension asks for a new session in a new worktree of the
  repository, on a branch for an issue or a pull request.

The spawning design itself comes later. This section only records that extensions get a hook into
it.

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

### App route types

An extension registers **route types** that a Mini App's manifest can name, the way endpoints are
registered: a route type's handler and the paths it serves, such as the `_tc/github/...` sign-in
paths. The GitHub extension brings `github` and `github-user`, so the apps that use them keep
working unchanged.

### Mini Apps using extensions

On top of route types, a Mini App can use what an extension provides:

- **Calling an extension's methods.** An app's server-side handlers call methods an extension
  exposes. The board, for example, asks the GitHub extension for a token or a list of pull requests
  instead of carrying GitHub code of its own.
- **Following an extension's event sources.** An app's live events can follow an extension's event
  sources, so a page updates when, say, a pull request changes.

### Storage

An extension gets **key/value storage** through the SDK, like a Mini App's. It never touches the
bot's store or its schema, and teleclaude's migrations stay teleclaude's. An extension whose data is
more than key/value builds its own database, outside the main store. The GitHub extension keeps its
sign-ins, approval audit and watch cursors that way: in key/value storage or a database of its own,
moved over once, the first time it loads.

### Its own config section

An extension reads its own section of the bot config through the SDK, and it validates that section
itself. The sidecar hands over the section and reports the extension's errors, so a bad section
shows up the way a bad bot config does ([Configuration](../configuration.md#the-config-file)).

### Health and status

An extension reports its **health** (whether it works) and its **status** (lines worth showing). The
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

An extension is on for a bot when its section is present in that bot's config: for GitHub,
`github:`, `watch.github` or `webhooks.github`. There is no separate list of extensions.

These keys become the GitHub extension's config section: the extension reads and validates them
through the SDK instead of `src/shared/config.ts`. The rules that span bots, such as the anonymous
budget shared by all bots' polls, stay as they are.

## How today's code maps onto it

| Today                                                     | Becomes                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/sidecar/watch-github.ts` (polling)                   | the extension's `github` event source                              |
| `src/sidecar/watch.ts` (queue, routes, posts, topics)     | the core's generic watch routing, fed by event sources             |
| `src/sidecar/webhook-server.ts`, `src/shared/webhooks.ts` | the core listener and endpoints; signature checks in the extension |
| `src/sidecar/github-proxy.ts` (`github` route)            | the extension, behind the `github` app route type                  |
| `src/sidecar/github-users.ts`, `github-user-store.ts`     | the extension, behind the `github-user` app route type             |
| `src/sidecar/approve-buttons.ts`, `send`'s `approve`      | the extension's buttons and an extension tool                      |
| `src/shared/github-access.ts`, the GitHub parts of config | the extension's config section                                     |
| GitHub lines in `status`                                  | the extension's health and status                                  |

## GitHub: Apps and identity

How the GitHub extension ties bots to GitHub Apps, and whom the sessions act as on GitHub.

This section, and the other GitHub specifics in this document, move to the extension's own README
(`extensions/github/README.md`) once the extension is built. This document then keeps only the
general design of extensions.

### Apps and bots

- **Many to many.** One GitHub App can serve several bots, and one bot can use several Apps.
- **The App's private key** is a path in the config file.
- **Installations** are found automatically: the extension looks up where each App is installed, so
  the config names no installation ids.
- **The config:** the Apps are defined once in the private central config, under
  `github.apps: { <name>: { app-id, key: <path>, client-id, ... } }`. A bot names the ones it uses,
  in order, with `github.app: <name>` or a list. Today's single-App `github:` shape keeps working.
- **Two Apps on one repository:** when several of a bot's Apps are installed on the same
  repository, the first in the bot's list wins, unless the session asks for a specific App. A
  session can list the Apps bound to its bot and ask for a token from a specific one.
- **Identity per role** comes later: an App bound to a role, through the extension's own config
  keyed by role (deterministic, unlike a role instruction). The SDK tells the extension the roles
  of the session that calls it. Once a binding is in place, a session's request that names no App
  uses the App bound to the session's role. For now, all the sessions on a bot share its identity.
- **Sign-in** for people (the board, the Approve button) uses the App the user chooses. The board
  app is an optional example; a user may build an app of their own instead.

### Creating an App

The extension helps create an App through GitHub's
[manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest):

1. The extension builds the App's manifest: name, permissions, webhook URL and events.
2. The user opens the link and creates the App on GitHub, for their account or an organization.
3. GitHub redirects back with a code. The redirect goes to localhost when teleclaude runs on the
   user's own computer, or straight to the extension's endpoint when the bot is tunnelled.
4. The extension exchanges the code for the App's id, private key, webhook secret and client
   credentials, saves the key to a file and writes its path into the config.

- **Where it starts:** from Telegram (the owner), from the session or from the CLI, all as the
  extension's commands.
- **Permissions:** presets, kept as an extensible list. The user can change them on GitHub before
  creating the App.
- **Installing:** after creation, the extension sends the App's install link, and it points out the
  gaps between `github.repos` and the App's installations.

### Whom sessions act as

- **No App (a personal token):** sessions get the user's own token as it is, through the tool
  result and `teleclaude git-credential`. `doctor` and status say plainly that sessions get the
  user's own token.
- **With an App:** sessions get installation tokens the extension mints, and act as the App's bot.
- **With an App, acting for the user (opt-in):** when the user signed in through the App, the App
  can act on the user's behalf. The extension gets the user's short-lived tokens from the App,
  refreshes them, and hands them to sessions the same way.

## Steps

1. **The SDK surface, with GitHub moved onto it unchanged.** Build the extension loader and the SDK
   above, and move the GitHub code into `extensions/github/`. The config, the paths and the
   behaviour stay the same, and the existing tests move with it. The GitHub specifics of this
   document move to `extensions/github/README.md`. Two parts of the SDK wait for later steps: the
   hook into spawning (spawning is not designed yet), and Mini Apps calling an extension's methods
   (app route types cover what apps need from extensions until then).
2. **App key custody.** The extension holds the GitHub App's private key and mints installation
   tokens itself, the job `scripts/github-app-token.mjs` does today through `token-command`.
   `token-command` keeps working. This step also brings
   [creating an App](#creating-an-app) through the manifest flow, the install link and the gap
   detection.
3. **Tokens for sessions.** An extension tool mints a short-lived installation token for the session
   that calls it, so a session can push and call the API without keys of its own, for example a
   session on another host over the SSH relay. The token covers the bot's repositories and
   permissions, configured per bot. Scoping a token per request comes later. The token reaches the
   session two ways: as the tool's result, for API calls, and through a git credential helper
   (`teleclaude git-credential`) that asks for it, for fetch and push. The same tool and helper
   serve every [identity mode](#whom-sessions-act-as): the user's own token, an App's installation
   token, or the user's short-lived token from the App.

## Open questions

None at the moment. The decisions are recorded on [#256](https://github.com/zmij/teleclaude/issues/256).
