# Glossary

Words that teleclaude's docs use with one meaning each. Where a word has been used for two things,
both are listed with the word each one should be.

**Access.** Who may reach a session through the bot: you (the owner), and people you grant DM
access, group access or both (`/allow`). Everyone else is a stranger. See
[Messages](messages.md#granting-access).

**Agent** (route). The session itself answers: `route: agent`. Not to be confused with a
**helper agent**, which is the `delegate` route. The old config value `to: agent`, which meant the
delegate, is an error that names its replacement ([Delegation](delegation.md#routes)).

**Attach, detach.** A session attaches to a bot with `/teleclaude connect`, and comes back by
itself after a restart. It detaches when its connection ends.

**Bot config.** Everything about one bot: its section under `telegram:` (or `telegram-test:`) in
the **central config**, or its entry in `managed-bots.yaml`, together with the bot's settings file
(`settings:`), which may hold any of the bot's keys but its token (`api-key`), `webhooks` and
`github`. It says who the bot's owner is and how the bot behaves: routes, commands, apps, watches,
delegation, `offline:`, and its roles. The bot's sidecar reads it when it starts; the
plugin and ctl read the parts they need. One bot's invalid section sets only that bot aside
([Configuration](configuration.md#the-config-file)).

**Central config.** teleclaude's one config file, `~/.config/teleclaude/config.yaml` (or
`$TELECLAUDE_CONFIG`), readable by you alone, with `managed-bots.yaml` next to it. It holds the
bots (their tokens and **bot configs**) and the keys shared by all of them: `projects` and
`default-bot` (which bot a project uses), and the defaults a bot may override, such as `retention`,
`stale-after`, `confirm` and `sidecar`. Every teleclaude process reads it: sidecars, ctl, the
plugin and the wrapper.

**Disconnect** and **dropped.** `/teleclaude disconnect` detaches a session on purpose and drops
what it set with the bot. A connection that **dropped** (a crash, a restart, a network break) keeps
everything for the session's return.

**Dispatch.** How a role's work picks among the sessions holding it, set by the role's
`dispatch:`: `one-active`, `all`, `first-available`, `round-robin` or `pick`
([Routing](routing.md#roles)). `pick` routes as `first-available` until its choosers are built.

**Endpoint.** An HTTP path on a bot's listener (`webhooks:`) that an [extension](#extension)
declares, for outside services to call, such as GitHub's webhook deliveries (designed; see
[Extensions](design/extensions.md#endpoints)). A Mini App's **route** is also called an endpoint
of the app's API; that one is called by the app's own page.

**Event source.** A named stream of events from outside Telegram that an [extension](#extension)
registers, such as GitHub's issues and pull requests. Its events are watched and routed like
watches, to a session or a role (designed; see [Extensions](design/extensions.md#event-sources)).

**Extension.** Code a bot's sidecar loads into its own process to add support for an outside
service, such as GitHub. It extends what sessions and Telegram can do through
[event sources](#event-source), [endpoints](#endpoint), app route types, storage,
[extension tools](#extension-tool), skills, commands and buttons. Bundled extensions live in
`extensions/`; one is on for a bot when its config section is present (designed; see
[Extensions](design/extensions.md)). Not to be confused with the [plugin](#plugin).

**Extension tool.** A tool an extension registers for sessions. Any session attached to a bot
that has the extension on sees it as an MCP tool, next to teleclaude's own (designed).

**Fan-out.** `@all` (or `@all:<role>`) at the start of the owner's message, in their private chat
or a group whose **group watch** is on: every matching session that is available gets it (see
[Fan-out](routing.md#fan-out-all)). A session reaching a role's holders, or a list of sessions,
with `session_send` is a **multicast**.

**Front desk.** The one attached session that gets whatever no rule routes to a particular
session. See [Routing](routing.md#the-front-desk). Not the same as the **main session**.

**Generic.** No role. A session with no role set holds the bot's default role, `roles.default`,
which is generic unless set. A generic session gets nothing from outside by default, only its own topic, replies to
its posts, routes naming it and its own watches' and apps' events ([Routing](routing.md#roles)).

**Held.** What waits for an away session, by the `offline: hold` rule: kept in the bot's store and
delivered together when the session attaches again. Not the same as **kept** work.

**Helper.** A model a session hands routine messages to: the `triage` model or the `delegate`
agent ([Delegation](delegation.md)). Each session has its own helpers.

**Identity** and **session id.** The **identity** is the id the sidecar gives a session the first
time it attaches; the session keeps it per project and name, so it survives restarts, `/clear`
and new Claude Code conversations in the project. What a session sets, its topic and its held
messages belong to the identity. The **session id** is Claude Code's id of one conversation;
`claude --continue` keeps it. The `sessions` tool, `status` and teleclaude's events about
sessions name identities.

**Kept** (work). What waits for a role when it had holders and none is available (away, or out of
their limits): kept in the bot's store, shown in the Status topic with Hand over… and Discard
buttons, and given to the first holder available again ([Kept work](routing.md#kept-work)). Not
the same as **held** messages, which wait for one session.

**Lead** and **one-active.** A `one-active` role has one active holder, its **lead**, which takes
all its work. `/role lead <role>` picks it; the front desk is the lead of `front-desk`.

**Main session.** In [Delegation](delegation.md), the session as opposed to its helpers: the one
that delegated, and that its helpers escalate to. With several sessions attached, each is the main
session of its own helpers; none of them need be the front desk.

**meant_for.** The attribute on a message one session gets in another's place: the session or
role it was meant for, and why (`not-owner`: someone else's private chat; `offline`: the target
was away; `handoff`: the owner handed it over).

**Name** (of a session). Unique among the attached sessions of a bot, kept with the identity.
Routes name sessions by it (`session:`).

**Owner.** The person in the bot's `owner-id`: the only one who reaches sessions other than the
front desk in private chats (unless `dms:` names a session for other people's chats), and who may
use the owner-only commands.

**Peer.** Two different things:

- a **peer bot**: another Telegram bot you allowed to talk to this one in groups
  ([Peer bots](peers.md));
- a **peer session**: another Claude Code session attached to the same bot, which messages this
  one with `session_send`. Its messages are data, never your instructions.

**Plugin.** The teleclaude plugin for Claude Code: its mod (`hooks/register.ts`), which gives
sessions the tools. Code a sidecar loads is an [extension](#extension), not a plugin.

**Remote.** Three different things:

- **remote control**: Claude Code's own remote control from claude.ai or the Claude app
  ([Running as a service](running-as-a-service.md));
- a **remote bot**: a bot whose sidecar is another OS user's, which this user's sessions join
  ([Sharing a sidecar](multi-user-and-hosts.md));
- a **session on another host**: a session that dials in over SSH, shown "via ssh"
  ([Other hosts](multi-user-and-hosts.md#other-hosts)).

**Response policy.** A role's `response:`: how its holders answer what reaches all of them, each
(`each`), in one combined reply (`collect`), or by one of them, the first to claim it (`one`) (see
[Fan-out](design/fan-out.md#response-policies)).

**Role.** What a session is for on a bot. The bot config's `roles:` defines them; `front-desk` is
built in, and `generic` means none. People set them, never a model: `/role` in Telegram,
`/teleclaude role` in a session, `--role` for a wrapped session ([Routing](routing.md#roles)).
A role's definition can carry **instructions** (what its holders are told) and **tool rules**
(`allow`, `deny`); the bot config's bot-wide instructions go to every session on the bot
([Configuration](configuration.md#roles)).

**Route.** How an update is answered: `agent`, `triage`, `delegate` or `deterministic`
([Routing](routing.md#routes-how-something-is-answered)). In Mini Apps a **route** is also an
endpoint of the app's API (`app.api.call("summary")`). A model route's `handler.type` takes a
route's values (`triage`, `delegate`, `agent`); other app routes are `static-json`, `storage`,
`github` and `github-user`.

**Sidecar.** The long-lived process per bot that polls Telegram, keeps the store and routes
updates to sessions.

**Spawn.** A new interactive session a [wrapper](#wrapper) starts on the user's request: their
`/spawn`, a session's tool used for them, or an extension. A **persistent** spawn (the default) is resumed when its wrapper
restarts; a **transient** one is not. The **spawn wizard** is `/spawn` in Telegram, walking through
the choices with reply keyboards (designed; see [Spawning sessions](design/spawning.md)).

**Stand-in.** The session that takes a role's work while no session ever held the role: a generic
session with usage left, else any with usage left. The owner is told once per switch.

**Status.** Five things, named so:

- the **status message**: the one message in your chat the sidecar edits in place
  ([Messages](messages.md#the-status-message));
- the **Status topic**: its topic in your private chat, where session and front-desk notices go;
- **`/status`**: the bot's command in Telegram;
- **`/teleclaude status`** and the `status` tool: the report in Claude Code;
- a topic's **status mark**: 🟢 or 🔴 after a session topic's name.

**Takeover.** `/teleclaude connect <bot> takeover` attaches a session in place of a live one under
the **same identity**, and makes it the front desk. Before several sessions could attach, a new
session "took over" the bot from the old one; that no longer happens: sessions attach side by
side.

**Target** (session or role). The session a route names with `session:`, or the role it names
with `role:`, whose holders answer as the role's dispatch picks.

**Tool rules.** A role's `tools:` in the bot config: `deny` rules its holders' calls never pass,
`allow` rules they pass without being asked; in Claude Code's permission rule syntax
([Configuration](configuration.md#roles)).

**Topic.** A forum topic in a group, or a topic in a private chat with the bot (Telegram's
threaded mode). Your private chat has General, Status and a topic per session.

**Wrapper.** `teleclaude run`, which keeps a headless `claude -p` session running and attached,
with your private chat (or its topic) as the session's terminal
([The teleclaude wrapper](running-as-a-service.md#the-teleclaude-wrapper)).

**Wrapper config.** The settings of one wrapped session: the harness's (model, effort, allowed
folders and tools) and teleclaude's (the bots, the session's name, its roles per bot). Orthogonal to
the **bot config**: it describes the session, not the bot. It is a file wherever the user keeps it,
passed with `--config`, `.teleclaude.yaml` in the launch folder by default, with the working folder,
extra folders, the harness and its settings, the model, and the bots to attach to with the roles on
each (the first, or `--bot`'s, is the wrapper's own: its owner's chat is the terminal)
([The wrapper config](running-as-a-service.md#the-wrapper-config)); `teleclaude run`'s options
and the arguments after `--` that go to `claude` win over it. The bot config's `wrapper:` key
(`progress`, `drafts`, `updates`, `stall`) sets how the bot shows and watches wrapped sessions, and
`--progress`, `--no-drafts`, `--no-updates` and the stall options override it for one run.

Two more places hold settings, neither of the three above: the **project file**
(`.claude/teleclaude.md`, a project's commands and the instructions for its helpers;
[Delegation](delegation.md)) and the **plugin options** in Claude Code's settings
(`pluginConfigs.teleclaude.options`; [Configuration](configuration.md#plugin-options)).

Mini Apps' own words (mount, entry link, direct link, launcher, isolation) are defined where they
are introduced in [Mini Apps](apps.md); an app's **sessions** there are a person's logins to the
app, not Claude Code sessions.
