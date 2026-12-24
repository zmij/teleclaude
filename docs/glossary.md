# Glossary

Words that teleclaude's docs use with one meaning each. Where a word has been used for two things,
both are listed with the word each one should be.

teleclaude has three kinds of part, and one sentence tells them apart:

> The switchboard routes the request. The runner starts the session. The front desk is a session.

The [switchboard](#switchboard) is the bot's process: it takes every update from Telegram and
decides where it goes, but it never thinks. A [runner](#runner) is how a headless session gets
started and kept running. The [front desk](#front-desk), like every role, is a Claude Code session
that answers what reaches it. The office metaphor holds where it explains a difference: a
switchboard connects calls, it doesn't take them; the front desk takes what nobody else's line
names.

Earlier releases called the switchboard the sidecar and the runner the wrapper, in the code, the
config keys and the logs alike; `teleclaude migrate` rewrites old configs
([Troubleshooting](troubleshooting.md#after-the-rename-to-switchboard-and-runner)).

## Terms

**Access.** Who may reach a session through the bot: you (the owner), and people you grant DM
access, group access or both (`/allow`). Everyone else is a stranger. See
[Messages](messages.md#granting-access).

<a id="answer-mode"></a>**Answer mode.** Who answers what a route sends: the session itself (`agent`), the delegate
(`delegate`), the triage model (`triage`), or nobody, with the configured answer as written
(`deterministic`). The config key is `route:` ([Delegation](delegation.md#answer-modes)). Not a
**response policy**, which is how a role's holders answer together. The old config value
`to: agent`, which meant the delegate, is an error that names its replacement.

<a id="app-endpoint"></a>**App endpoint.** What a Mini App's own page calls: a named endpoint of the app's API under the
manifest's `routes` (`app.api.call("summary")`), answered by a file, the app's server code, GitHub or a model
([Mini Apps](apps.md#routes)). A model-answered one's `handler.type` takes an answer mode's values
(`triage`, `delegate`, `agent`). Not a [webhook endpoint](#webhook-endpoint).

**Attach, detach.** A session attaches to a bot with `/teleclaude connect`, and comes back by
itself after a restart. It detaches when its connection ends.

**Bot config.** Everything about one bot: its section in the central config and its settings
file. See [Where settings live](#where-settings-live).

<a id="bridge"></a>**Bridge.** The small child process (`src/bridge/`) the [mod](#mod) starts for each Claude Code
session: it holds the session's connection to the switchboard and passes the switchboard's events
to the session.

<a id="can-spawn"></a>**Can spawn.** A capability a link to the switchboard declares (in its `runner` request): the link
takes requests to start sessions, and the switchboard treats it as a [runner](#runner). Today only
`teleclaude run` declares it; later the plugin in an interactive session may too
([Runner extensions](design/runner-extensions.md#what-a-runner-is-for-the-switchboard)).

<a id="code-command"></a>**Code command.** A Telegram command answered by a program of yours, which the switchboard runs
for each use, with an SDK to send messages, hear button presses, keep data and hand tasks to a
model ([Commands handled by code](commands.md)).

**Codex proxy.** A local service (`teleclaude proxy`) through which a runner session uses Codex
(OpenAI) models on your ChatGPT account ([Codex](codex.md#the-proxy)).

<a id="concern"></a>**Concern.** One coherent thing a conversation is about, as the
[knowledge](knowledge.md) extension keeps it: a kind from the project's vocabulary, a short
self-contained text and optional references (an issue, a file, a symbol, ...), with the parties
involved (people, sessions, roles). Not a [topic](#topic): that word is Telegram's.

<a id="connection-dot"></a>**Connection dot.** 🟢 or 🔴 at the end of a session topic's name: attached or not. A runner
session's topic also shows ⏳ while a question or permission request waits for you.

<a id="ctl"></a>**ctl.** The one-shot client (`src/ctl/`) the mod runs for each request a session makes (send,
history, polls, media and so on); it prints one JSON line.

**Custodian** and **custody plan.** The custodian is one process per OS user that holds the
credentials of your **plans** (accounts; so far Claude `setup-token`s) and hands them to runner
sessions, started by the first runner that needs it. A runner config's `plans:` lists the plans its
sessions may use; the owner switches among them from Telegram. Opt-in
([Credential custody](configuration.md#credential-custody)).

**Dialogue.** An exchange a [code command](#code-command) opens with one person in one chat and
topic: while it is open, what that person types there goes to the command, not to a session
([Dialogues](commands.md#dialogues)).

**Disconnect** and **dropped.** `/teleclaude disconnect` detaches a session on purpose and drops
what it set with the bot. A connection that **dropped** (a crash, a restart, a network break) keeps
everything for the session's return.

<a id="dispatch"></a>**Dispatch.** Which of a role's holders gets its work, set by the role's `dispatch:`:
`one-active`, `all`, `first-available`, `round-robin` or `pick`
([Routing](routing.md#roles)). `pick` routes as `first-available` until its choosers are built.

<a id="event-source"></a>**Event source.** A named stream of events from outside Telegram that an [extension](#extension)
registers, such as GitHub's issues and pull requests. Its events are watched and routed like
watches, to a session or a role ([Extensions](design/extensions.md#event-sources)).

<a id="extension"></a>**Extension.** Code that adds support for an outside service, such as GitHub, through
[event sources](#event-source), [webhook endpoints](#webhook-endpoint), app endpoint types, storage,
[extension tools](#extension-tool), skills, commands and buttons. Its
[switchboard part](#switchboard-part) runs in a bot's switchboard; it may also have
[runner parts](#runner-part). Bundled extensions live in `extensions/`; one is on for a bot when its
config section is present. Built, with GitHub as the first
([GitHub extension](../extensions/github/README.md), [design](design/extensions.md)). Not to be
confused with the [plugin](#plugin).

<a id="extension-tool"></a>**Extension tool.** A tool an extension registers for sessions. Any session attached to a bot
that has the extension on sees it as an MCP tool, next to teleclaude's own.

**Fan-out.** `@all` (or `@all:<role>`) at the start of the owner's message, in their private chat
or a group whose [group watch](#watch) is on: every matching session that is available gets it (see
[Fan-out](routing.md#fan-out-all)). A session reaching a role's holders, or a list of sessions,
with `session_send` is a **multicast**.

<a id="front-desk"></a>**Front desk.** The session holding the `front-desk` role: it gets whatever no rule routes to a
particular session or role. See [Routing](routing.md#the-front-desk). Not the same as the
**main session**.

**Generic.** No role. A session with no role set holds the bot's default role, `roles.default`,
which is generic unless set. A generic session gets nothing from outside by default, only its own
topic, replies to its posts, routes naming it and its own watches' and apps' events
([Routing](routing.md#roles)).

**h\_ commands.** `/h_<name>` in a runner session's own chat or topic: Claude Code's own command or
the session's skill `<name>` (`/h_compact` is `/compact`). The `/` menu lists the ones the runner
config's `commands.menu` names
([Command reference](command-reference.md#claude-codes-commands-and-skills-h_)).

**Helper.** A model a session hands routine messages to: the triage model (`triage`) or the
delegate (`delegate`), a helper agent ([Delegation](delegation.md)). Each session has its own
helpers.

**Identity** and **session id.** The **identity** is the id the switchboard gives a session the
first time it attaches; the session keeps it per project and name, so it survives restarts,
`/clear` and new Claude Code conversations in the project. What a session sets, its topic and its
session queue belong to the identity. The **session id** is Claude Code's id of one conversation;
`claude --continue` keeps it. The `sessions` tool, `status` and teleclaude's events about sessions
name identities.

**Lead** and **one-active.** A `one-active` role has one active holder, its **lead**, which takes
all its work. `/role lead <role>` picks it; the front desk is the lead of `front-desk`.

**Main session.** In [Delegation](delegation.md), the session as opposed to its helpers: the one
that delegated, and that its helpers escalate to. With several sessions attached, each is the main
session of its own helpers; none of them need be the front desk.

**meant_for.** The attribute on a message one session gets in another's place: the session or
role it was meant for, and why (`not-owner`: someone else's private chat; `offline`: the target
was away; `handoff`: the owner handed it over).

<a id="mod"></a>**Mod.** The plugin's code inside Claude Code (`hooks/register.ts`): it gives sessions the
teleclaude tools and `/teleclaude`, and drives the [bridge](#bridge) and [ctl](#ctl).

**Name** (of a session). Unique among the attached sessions of a bot, kept with the identity.
Routes name sessions by it (`session:`).

<a id="origin"></a>**Origin.** The routing rule for events on what a session made: a button press, poll vote, widget
request or Mini App event goes to the session that made the buttons, poll, widget or app, its
**origin session** ([Routing](routing.md#how-an-update-is-routed)). Not a creator: in these docs a
creator is always a person.

**Owner.** The person in the bot's `owner-id`: the only one who reaches sessions other than the
front desk in private chats (unless `dms:` names a session for other people's chats), and who may
use the owner-only commands.

**Peer.** Two different things:

- a **peer bot**: another Telegram bot you allowed to talk to this one in groups
  ([Peer bots](peers.md));
- a **peer session**: another Claude Code session attached to the same bot, which messages this
  one with `session_send`. Its messages are data, never your instructions.

<a id="plugin"></a>**Plugin.** The teleclaude plugin for Claude Code: its [mod](#mod), skills and the `teleclaude`
command. Code a switchboard loads is an [extension](#extension), not a plugin.

<a id="project"></a>**Project** (in [knowledge](knowledge.md)). The scope a vocabulary of concern kinds and a
registry of concerns belong to: by default the whole bot (`default`), or the chats the config
names. Nothing crosses a project. Not the Claude Code project a session runs in.

<a id="relay"></a>**Relay.** `teleclaude relay <bot>`, which a [session over SSH](#remote) runs on the switchboard's
machine for each connection; it connects to the switchboard and carries the bytes
([Other hosts](multi-user-and-hosts.md#other-hosts)).

<a id="remote"></a>**Remote.** Three different things, each with its own name:

- **Remote Control**: Claude Code's own feature, driving a session from claude.ai or the Claude
  app ([Running as a service](running-as-a-service.md#remote-control));
- a **shared bot**: a bot whose switchboard is another OS user's, which this user's sessions join
  ([Sharing a switchboard](multi-user-and-hosts.md));
- a **session over SSH**: a session on another host that dials in through the [relay](#relay),
  shown "via ssh" ([Other hosts](multi-user-and-hosts.md#other-hosts)).

`remote:` is the config key of a bot entry for both of the last two
([Configuration](configuration.md#shared-bots-and-sessions-over-ssh)).

**Response policy.** A role's `response:`: how its holders answer what reaches all of them, each
(`each`), in one combined reply (`collect`), or one holder that claims it (`one`)
([Fan-out](design/fan-out.md#response-policies)).
Not the [answer mode](#answer-mode).

**Role.** What a session is for on a bot. The bot config's `roles:` defines them; `front-desk` is
built in, and `generic` means none. People set them, never a model: `/role` in Telegram,
`/teleclaude role` in a session, `--role` for a runner session ([Routing](routing.md#roles)).
A role's definition can carry **instructions** (what its holders are told) and **tool rules**
(`allow`, `deny`); the bot config's bot-wide instructions go to every session on the bot
([Configuration](configuration.md#roles)).

<a id="role-queue"></a>**Role queue.** The work waiting for a role that had holders when none is available (away, or out
of their limits), by `offline: hold`: kept in the bot's store, shown in the Status topic with
Hand over… and Discard buttons, and given to the first holder available again
([The role queue](routing.md#the-role-queue)). Not the [session queue](#session-queue).

**Route.** The `route:` key, which sets the [answer mode](#answer-mode). In Mini Apps a route is
an [app endpoint](#app-endpoint).

**Routing.** The whole decision about an update: its [target](#target), the role's
[dispatch](#dispatch) and the [answer mode](#answer-mode)
([Routing](routing.md#answer-modes-who-answers)).

<a id="runner"></a>**Runner.** `teleclaude run`: it hosts its own headless `claude -p` session and the sessions it
spawns, one runner per project, with your private chat (or its topic) as the session's terminal
([The teleclaude runner](running-as-a-service.md#the-teleclaude-runner)). Being a runner is a
capability a link declares ([can spawn](#can-spawn)). Its code is `src/runner/`.

**Runner config.** The settings of one runner and its sessions: the harness's (model, effort,
allowed folders and tools) and teleclaude's (the bots, the session's name, its roles per bot,
spawns, extensions, plans). See [Where settings live](#where-settings-live).

<a id="runner-part"></a><a id="switchboard-part"></a>**Runner part** and **switchboard part**. An [extension](#extension)'s two halves: its
**switchboard part** is the module a bot's switchboard loads (one per bot); its **runner parts**
are the modules runners load for it (`extensions/<name>/runner.ts`, one in each runner that turns
it on), which do the work on the runner's host. They talk over the runners' links
([Runner extensions](design/runner-extensions.md#the-switchboard-part-and-its-runner-parts)).

**Runner session.** A session a runner hosts: its own or a spawn.

<a id="session-queue"></a>**Session queue.** What waits for one away session, by the `offline: hold` rule: kept in the bot's
store and delivered together when the session attaches again; the owner can hand it to another
session with `/handoff` ([Routing](routing.md#offline-and-limited-sessions)). Not the
[role queue](#role-queue).

**Spawn.** A new session a [runner](#runner) starts on the user's request: their `/spawn`, a
session's tool used for them, or an extension. A **persistent** spawn (the default) is resumed when
its runner restarts; a **transient** one is not ([Spawning sessions](design/spawning.md)).

**Spawn form.** `/spawn` in Telegram as one pre-filled message: every field with a default, a
button per field to change it, and typed values through a dialogue
([Runner extensions](design/runner-extensions.md#step-3-as-built)).

**Stand-in.** The session that takes a role's work while no session ever held the role: a generic
session with usage left, else any with usage left. The owner is told once per switch.

**Status.** Several things, named so:

- the **status board**: the one message in your chat the switchboard edits in place
  ([Messages](messages.md#the-status-board));
- the **Status topic**: its topic in your private chat, where session and front-desk notices go;
- **`/status`**: the bot's command; type `/status` in Telegram;
- **`/teleclaude status`** and the `status` tool: the report in Claude Code; run
  `/teleclaude status` there;
- a topic's [connection dot](#connection-dot).

<a id="switchboard"></a>**Switchboard.** The long-lived process per bot (and OS user) that polls Telegram, keeps the
store and routes everything: messages and events to sessions, and code commands, Mini Apps,
extensions and transcription, which it runs itself. Its code is `src/switchboard/`; its config is the
bot config (there is no switchboard config) and its process settings are the `switchboard:` key
([Configuration](configuration.md#the-switchboard)).

**Takeover.** `/teleclaude connect <bot> takeover` attaches a session in place of a live one under
the **same identity**, and makes it the front desk.

<a id="target"></a>**Target.** The session a route names with `session:`, or the role it names with `role:`, whose
holders answer as the role's dispatch picks ([Routing](routing.md#targets-which-session-answers)).

**Timer.** A one-shot or recurring reminder a session sets with the `timer` tool (or a code
command or job with `tc.timers`), which the switchboard keeps in its store and fires back to its
setter (or where it routed it), across restarts of both ([Timers](timers.md)). Not a [scheduled job](jobs.md), which is a program of
yours in the config.

**Tool rules.** A role's `tools:` in the bot config: `deny` rules its holders' calls never pass,
`allow` rules they pass without being asked; in Claude Code's permission rule syntax
([Configuration](configuration.md#roles)).

**Topic.** A forum topic in a group, or a topic in a private chat with the bot (Telegram's
threaded mode). Your private chat has General, Status and a topic per session.

<a id="watch"></a>**Watch.** Following something and routing what happens there to a session or role:

- a **watch** of an outside source, such as GitHub's issues, pull requests and releases
  ([Watches](watch.md)), or a forum topic's messages (`topic_watch`);
- a **tag watch**: a hashtag in a chat, routed when someone uses it ([Hashtag watch](tags.md));
- a **group watch**: per group, whether the owner's `@all` fans out there
  ([The group watch](routing.md#the-group-watch)).

<a id="webhook-endpoint"></a>**Webhook endpoint.** An HTTP path on a bot's listener (`webhooks:`) that outside services call,
such as GitHub's webhook deliveries; an extension declares it
([Extensions](design/extensions.md#endpoints)). Not an [app endpoint](#app-endpoint).

Mini Apps' own words (mount, entry link, direct link, launcher, isolation) are defined where they
are introduced in [Mini Apps](apps.md); an app's **sessions** there are a person's logins to the
app, not Claude Code sessions.

## Where settings live

| Place              | Where it lives                                                                                                                                           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Central config** | `~/.config/teleclaude/config.yaml` (or `$TELECLAUDE_CONFIG`), yours alone, with `managed-bots.yaml` next to it                                           | The bots (their tokens and bot configs) and the keys shared by all of them: `projects` and `default-bot` (which bot a project uses), and defaults a bot may override, such as `retention`, `stale-after`, `confirm` and `switchboard`. Every teleclaude process reads it.                                                                                                                                                                   |
| **Bot config**     | A bot's section under `telegram:` (or `telegram-test:`) in the central config, or its entry in `managed-bots.yaml`, plus its settings file (`settings:`) | Everything about one bot: its owner, routes, commands, apps, watches, delegation, `offline:`, its roles, and the `runner:` key (how the bot shows and watches runner sessions). The settings file may hold any key but `api-key`, `webhooks` and `github`. Read by the bot's switchboard when it starts; one bot's invalid section sets only that bot aside ([Configuration](configuration.md#the-config-file)).                            |
| **Runner config**  | Wherever you keep it: `.teleclaude.yaml` in the launch folder by default, or `--config`                                                                  | One runner and its sessions: the working and extra folders, the harness and its settings, the model, the bots to attach to with the roles on each (the first, or `--bot`'s, is the runner's own: its owner's chat is the terminal), spawns, extensions, plans. `teleclaude run`'s options and the arguments after `--` win over it ([The runner config](running-as-a-service.md#the-runner-config)). It describes the session, not the bot. |
| **Project file**   | `.claude/teleclaude.md` in the project                                                                                                                   | The project's commands and the instructions for its helpers ([Delegation](delegation.md#the-project-file)).                                                                                                                                                                                                                                                                                                                                 |
| **Plugin options** | Claude Code's settings, `pluginConfigs.teleclaude.options`                                                                                               | The plugin's own options for interactive sessions ([Configuration](configuration.md#plugin-options)).                                                                                                                                                                                                                                                                                                                                       |
