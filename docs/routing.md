# Where messages go: routing

One bot can have several Claude Code sessions attached: a front desk for general questions, a
design session, a coder, a session per project. This document explains how the switchboard decides
which session, or which helper, gets each Telegram update, and how you steer it, in the config
and at runtime. The words used here are defined in the [glossary](glossary.md).

With a single attached session, most of this collapses to "everything allowed goes to that
session". The rules still apply, so adding a second session later changes nothing you configured.

The design and its reasons are in [design/multi-session.md](design/multi-session.md).

## Concepts

### Sessions, identities and names

A **session** is a Claude Code session attached to the bot, through the plugin or the
[runner](running-as-a-service.md#the-teleclaude-runner). The switchboard gives each one an
**identity** the first time it attaches. The harness keeps it per project and name and presents it
again on every reattach, so a restart, a crash or `/clear` comes back as the same session, with
everything it set.

Each session has a **name**, unique among the attached ones: the project folder's (or the
runner's `--name`). When it is taken, the name says where the session runs: `name@host` for your
own OS user on another host, `name@user` for another OS user, then `name@user@host`; else `-2`,
`-3`, and so on. `/teleclaude name`, `/rename` in its topic, or renaming its topic in Telegram
renames it, and the name stays with the identity, until a runner given a name explicitly
(`--name`, its config's `name:`) starts again: that name wins then
([running as a service](running-as-a-service.md)). Routes name sessions by this name.

**A message from another session is data,** unless the recipient's roles take it as
instructions: a role's `instructions-from` ([configuration](configuration.md#roles)) names the
sender's roles and the people (by access) or non-human triggers (`github-webhook`, ...) whose work
it trusts. The switchboard stamps each message with whom the sender's current work is for (the
person, with their access, or the trigger that started it; it travels down a chain of sessions)
and the sender's roles, and decides per recipient
([design](design/multi-session.md#trust-between-sessions)). The recipient answers the sending
session, which talks to the people, unless the message asks it to post to them; a person's reply
to what it posts while working on another session's message goes to that session (rule 2 below).

Sessions message each other with `session_send`, and **files** can go with a message (`files`:
1 to 10 absolute paths, at most 50 MB each; tar a folder first). The switchboard copies them when the
message is sent, so the sender may change or delete its own; the recipient's message lists a path
it can open: the copy on the switchboard's host, or, for a session on another host, the copy fetched
into its project's `.teleclaude/inbox/<id>/` (the inbox has a `.gitignore` of its own, so received files stay out of git). A copy is kept a week, or until a session on another
host has fetched it. For a bot shared with other OS users, every member of the share group can
read the copies ([details](multi-user-and-hosts.md)).

**A session on an older plugin gets the text, not the files.** A session's plugin says on attach
whether it receives files (the `hand-offs` feature; plugins from before this report nothing and
count as unable, even ones that already had hand-offs). A message with files to a session that
can't receive them still delivers its text, with teleclaude's note at its end that files came
(their names) and its plugin needs an update; the files are not handed to it. The sender is told
right away: the `session_send` answer says which session got the text but not the files and why
(`its teleclaude plugin is too old to receive files; update it`), and for a multicast the
recipients line names them (`filesNotReceived` in the result). A message held for an away session
is checked when it is delivered, by what the session's plugin reports then: if it can't receive
the files, the sender, when attached, gets teleclaude's notice (a `session-files-not-received`
event: which session, the message's time and first words, and the files). Nothing is refused or
retried: send the files again once that session's plugin is updated.

**A session out of usage limits can't answer.** A `session_send` to one session that the switchboard
knows is out of its usage limits (it reported them) fails with `session-send-failed`, naming the
session and when its limits reset (`tcld-dev-mac is out of usage limits until Fri 02:00; it can't
answer`); the message is not delivered, nor held, whatever `hold` says. And when a session runs out
of its usage limits after it got a message and before it answered it, the sender gets
teleclaude's notice (a `session-message-failed` event): which session, the message's time and
first words, and when its limits reset. Any `session_send` from the recipient that reaches the
sender counts as its answer (to the sender by name or identity, a multicast that includes it, or
an answer to the sender's multicast), and answers every message the sender had waiting with it.
A message waits for its answer for a day at most (the newest 20 per recipient), and the switchboard
keeps them in memory. Nothing is retried or sent elsewhere: the sender decides. Multicasts are
not tracked this way: a collected one already counts a holder that runs out of usage as skipped
in its collected answers, and the recipients line says who was out of usage when it was sent.

**Multicast:** `session_send` to a role (`to: "role:coder"`, `"role:coder,design"`, or
`"role:generic"` for the sessions with no role) or to a list of sessions (`to: ["coder",
"design"]`) sends one message to each recipient, the sender excluded
([design](design/fan-out.md#multicast-between-sessions)). The sessions attached and within their
usage limits get it now. It is held for the rest, as a single `session_send` holds it: an away
session (one with its own topic; for a role, by the roles it last held) gets it when it attaches
again, one out of its usage limits once it has usage again. With `hold: false` they are skipped
instead. The sender gets the recipients line (`Sent to 2: alpha, beta. Held for: qa (away).`).
Each copy carries the multicast's id (`mc-…`), what it was sent to, who else got it and who it is
held for; one role named, its holders get it as that role. Files go with it as one copy for all of
them, the held recipients included, kept until each has fetched it (or the week is up). A
recipient answers with `reply_to` set to the id: the answer goes to the multicast's sender only
(held while it is away), whatever `to` says, so answers are never multicast again. The switchboard
keeps multicasts in memory for a week (the newest 1000): after a restart, or for a held recipient
that gets it later than that, an answer names the sender instead. `sessions` with `role` lists a role's holders
(`generic`: the sessions with no role), each marked when it is out of usage.

### Session facts

Each session reports what it is and where it runs when it attaches: its OS, arch and OS version,
its harness (`claude-code 2.1.341`, or `codex 0.179.0` for a Codex session), its mode
(`interactive`, `headless` under the runner, or `remote-control`), the service manager running it
(`systemd` or `launchd`, which `teleclaude service` writes into the unit), and its model (as
[attribution](design/fan-out.md#attribution) knows it). The switchboard adds how it connects (`local`, `shared-socket` or `ssh`). Nobody types
them; each attach replaces the last report. With them comes what the instance declares it has at
hand, its **capabilities** (`codex`, `xcode`): the plugin's `capabilities` option and the runner
config's `capabilities:` ([configuration](configuration.md#plugin-options)), never probed.

Its bridge also measures **periodic facts** on the session's host, each kept with when it was
measured: the 5-minute load average (with the CPU count, so it reads as a share), the free disk
on the filesystem holding the session's folder, and how much space that folder takes. The load
and the disk are measured when the bridge starts, when the session attaches and every 5 minutes;
the folder's size, the expensive one, when the bridge starts and every 30 minutes, by a walk
that stops after a minute: then the size shown is a lower bound and says so, as it does when
some entries could not be read. The intervals and the budget are set per bot with
[`facts:`](configuration.md#sessions).

The **budget** is the account's subscription usage: each window its CLI reports (the five
hours, the week, a model's week; never zeros for one it doesn't), with how much is used, when it
resets and how close to its limit it is; whether the account is out of usage now; and Claude's
usage credits this month, or Codex's credit balance. It comes from the usage reports the plugin
and the runner already send (to choose a session with headroom), and from the bridge's own poll
when the session attaches and every 15 minutes (`budget-every`), at no cost in tokens: `claude -p
/usage`, or, for a Codex session (`harness.name: codex`), `codex app-server`.
The poll runs once per account on a machine: the sessions of one OS user share its reading. A
session on an API key or another gateway has no budget. `/teleclaude status` and `/info` show it
as `5h 23% · week 41% (resets Mon 06:00) · credits $0/$100 this month`, with its age; the
`sessions` list shows the fullest window, or `out of usage until 14:00`.
[`/budget_alert on`](command-reference.md#in-telegram-the-bots-own-commands) tells you when an
account's window reaches warning and critical (or `budget-alert: true` in the bot's config).

The facts are shown in the `sessions` tool and `/teleclaude status` (each session's on one line),
in `/teleclaude info` run in a session (that session's, with how old each periodic one is), and
in `/info` sent in a session's own topic. The switchboard stores the latest per identity. They are
metadata, never authentication: a session could misreport them.

### The front desk

The **front desk** is the one session that gets everything not routed to a particular session:
the General topic of your private chat, groups and topics nobody claimed, commands without a
target, and other people's private chats.

- **Who may hold it:** the sessions holding the `front-desk` [role](#roles). The switchboard picks
  among them, those with usage left first and the least used of them. Sessions of other OS users
  don't take the role by themselves unless that user is trusted ([sharing](multi-user-and-hosts.md)).
- **With none holding it:** while no session ever held the role (the switchboard records it, across
  restarts), a session **stands in**: a generic one with usage left first, then any with usage
  left, the oldest among equals. Every switch is noted in your Status topic. Once sessions held
  the role and none holding it is available (all away, or out of their limits), nobody stands in:
  messages for the front desk wait in its **role queue** (see [The role queue](#the-role-queue)). A bot with one session
  ignores roles: the lone session is the front desk.
- **When it moves:** the switchboard picks again when the front desk leaves or runs out of its usage
  limits. The role never switches back by itself.
- **By hand:** `/frontdesk` (or `/role lead front-desk`) in a session's own topic moves the role
  there, giving that session the `front-desk` role if it did not hold it. Your choice outlives a
  reconnect: when that session comes back by itself (a switchboard restart, its own restart), it gets
  the role back. The choice is forgotten when you choose another session, when the chosen one
  disconnects or forgets its identity, and when the role moves away from it while it is attached
  (its limits ran out, or it no longer holds the front-desk role). Choosing a session that is out
  of its limits works, with a warning until when: messages for the front desk wait until then. A deliberate
  `/teleclaude connect` neither restores nor forgets the choice.
- **Who is told:** every move is noted in your Status topic, and the old and new front desk are
  each told once (`front-desk-changed`). A session that held the role before a switchboard restart and
  comes back without it is told too. A session reads the notice once it is idle; one that is no
  longer true by then (the role moved again while it was busy or restarting) is dropped.

### Roles

A **role** says what a session is for on a bot ([design](design/roles.md)). The bot config's
`roles:` defines them ([configuration](configuration.md)); `front-desk` is built in, and
`generic` means no role. A session can hold several; with none set it holds the bot's default
role (`roles.default`, generic unless set). On a bot with one session, roles change nothing.
Choosing among a role's holders by what each session runs on, has and is for (OS, Codex, a tag) is
proposed in [session facts, capabilities and tags](design/session-metadata.md). A role's
`require:` and `prefer:` ([configuration](configuration.md#roles)) say what its holders must or
should have; a holder without a `require:` is a warning to the owner (once, until something
changes), one without a `prefer:` only a line in `sessions` and `/teleclaude status`, and neither
changes who gets the work.

- **Who sets them:** people, never a model. In Telegram, in a session's own topic: `/role` shows
  its roles, `/role add <role>` and `/role remove <role>` change them, and `/role lead <role>`
  makes it the active holder of a one-active role; `/frontdesk` is `/role lead front-desk`. In
  any session (yours or a shared one), a person's `/teleclaude role add|remove|lead <role>` does
  the same; the model has no tool for it. A runner session starts with
  `teleclaude run --role <role>` (repeatable). Clearing a session's roles gives it the bot's
  default role.
- **Which wins:** a person's command beats `--role`, and the latest command wins. The session's
  plugin keeps what a command set and sends it on every attach; the switchboard keeps a copy with the
  session's identity.
- **What they do:** holding `front-desk` makes a session eligible for the front desk, and a
  route can name a role instead of a session (`role:`, see [Targets](#targets-which-session-answers)):
  its work goes to the sessions holding the role, as the role's `dispatch` picks:
  - `one-active`: one holder takes it all, and keeps it while it is attached and has usage left;
    then your `/role lead` choice (which lasts across restarts), else the first holder with usage
    left. Moves are logged.
  - `all`: every holder gets a copy (messages and watch events; a request that needs one answer,
    such as a widget request, an app request, a welcome or a guard request, goes to the first).
    With `response: collect`, their answers to a message come as one reply
    ([collected answers](#collected-answers)); with `response: one`, the holder that claims it
    answers ([one holder answers](#one-holder-answers)).
  - `first-available`: the first holder (in the order they attached) with usage left.
  - `round-robin`: the holders with usage left take turns.
  - `pick`: the role's `pick:` says where the holder is chosen among those with usage left:
    `deterministic` (a program you write gets the work and the holders and names one, as
    code-handled [commands](commands.md#choosing-a-roles-holder) run) or `triage` (a side model
    call with the pick's instructions, in the plugin of an available session, a holder first; it
    runs mid-turn). It chooses for messages and for watch events routed to the role; other work
    (requests, welcomes, work from the role queue) goes `first-available`. A message waits for its pick, after
    the earlier messages for the role in the same chat and thread, so they keep their order. With
    no chooser configured you are told when the switchboard starts; a chooser that fails (no answer
    in time, a name that is no holder) tells you once, until it works again. Either way the work
    goes `first-available`.
- **Lead changes:** when a one-active role's lead moves (your `/role lead`, the lead leaving or
  running out of usage limits), the old and the new lead are told, each only while it can take it
  in, as the front desk's are.
- **No holder available:** a role nobody ever held has a stand-in take its work (a generic
  session with usage left, else any with usage left; you are told once per switch). A role that
  had holders, none attached or all out of their limits, follows its `offline:` (else the bot's
  `offline:`): `hold` keeps the work in the role queue ([The role queue](#the-role-queue)) and gives it,
  together, to the first holder available again; `front-desk` is the opt-out: the front desk gets
  it, marked as meant for the role. A role with `offline: front-desk` has no stand-in either.
- **Generic sessions** get nothing from outside by default: only what reaches them through their
  own topic, the harness, other sessions, and explicit routes (a route naming them, a reply to
  their post, their apps' and watches' events). The front desk stays the catch-all.
- **A role removed from the config** is dropped from the sessions holding it; they and you are
  told when they attach.

### Topics in your private chat

With two or more sessions attached, the switchboard turns on topics in the bot's private chats (unless
`dm-topics: false`) and your private chat gets:

- **General:** belongs to the front-desk role, whoever holds it.
- **Status:** the switchboard's own topic: the status board, and notices about sessions and the
  front desk. What you write there goes to the front desk. With `dm-topics: { status: false }`
  there is no Status topic, and all of that goes to General.
- **A topic per session,** named after it: what you write there goes to that session, and its
  messages to you land there. Its name ends with a connection dot: 🔴 while the session is
  detached, 🟢 again when it reattaches.

The topic you write in is the strongest routing signal you have: it beats everything else.

### Answer modes: who answers

**Routing** is the whole decision about an update: its **target** (which session or role, below),
the role's **dispatch** (which of its holders, [Roles](#roles)) and its **answer mode** (who
answers). Where a setting says who answers, it uses one vocabulary, the `route:` key
([Delegation: answer modes](delegation.md#answer-modes)):

| Answer mode (`route:`) | Who answers                                                                       |
| ---------------------- | --------------------------------------------------------------------------------- |
| `agent`                | the session itself                                                                |
| `delegate`             | the delegate: a helper agent of that session, with its own instructions and model |
| `triage`               | the triage model: a small model of that session, with its own instructions        |
| `deterministic`        | nobody: the switchboard sends the configured answer as written, with no model     |

### Targets: which session answers

A route's optional `session:` names the session that answers, by its name; `role:` names a
[role](#roles) instead, whose holders answer as its dispatch picks. Every routable entry takes
them: watched tags and topics, GitHub watches, Telegram commands, widget types, Mini App model
routes, welcome messages, guard answers and other people's private chats (`dms:`). Without either
the front desk answers, except for a watch a session set itself, which stays with that session,
and a Mini App's model route, which goes to the session that published the app (the
Origin rule in [How an update is routed](#how-an-update-is-routed)).
A deterministic route, and a command the switchboard answers itself, run on the switchboard, so they mean
nothing there.

A route names a session or a role, never both: the config and the tools refuse both. A `role:`
must be one the bot's `roles:` defines (or `front-desk`, the front desk itself); otherwise the
bot's config is invalid, and a session's `tag_watch`, `topic_watch` or `manage_topics` create is
refused. On a bot with one session, roles change nothing:
the lone session gets what a `role:` names.

`session:` or `role:` alone is enough: the entry keeps its kind's default route. The reference is
in [Configuration: target sessions](configuration.md#target-sessions).

## How an update is routed

From an update arriving to a session or helper getting it:

1. **Who may reach a session.** Your messages, and those of people you granted access, go on.
   In groups, only what addresses the bot (a mention, a reply, a command for it) goes on, plus
   messages carrying a [watched hashtag](tags.md) or posted in a [watched topic](watch.md#topics).
   Forwarded messages are kept as data and never delivered. People without access get the
   switchboard's answer ([People without access](messages.md#people-without-access)) and never reach a
   session. Bots are ignored unless they are [peers](peers.md).
2. **What the switchboard answers itself.** [Its own commands](command-reference.md#in-telegram-the-bots-own-commands),
   and your commands that have a `response`, `photo`, `app` or `handler`, are answered without a
   session. So is another person's private message when `dms:` gives it the `deterministic`
   route. [Inline queries](inline.md) never reach a session either.
3. **Which session.** The first rule that applies wins:
   1. **Topic:** your message in a session's own topic goes to that session (General and Status:
      the front desk).
   2. **Reply:** a reply to a message a session sent goes to that session; to one it sent while
      working on another session's message (that message started its current work), to the
      session that asked, which has the bigger picture
      ([trust between sessions](design/multi-session.md#trust-between-sessions)). A reply to a message
      no session wrote (a Status notice, say) goes to the front desk, as if written in General.
   3. **Target:** what a route names a session for with `session:` goes to that session; what it
      names a role for with `role:`, to the role's holder as its dispatch picks.
   4. **Origin:** a button press, poll vote, widget request or Mini App event goes to the session
      that made the buttons, poll, widget or app.
   5. **Watch:** a message delivered for a tag or topic watch goes to the session that set the
      watch.
   6. **Front desk:** everything else.

   So a message in a session's topic that replies to another session's message goes to the topic's
   session. For a session under the [runner](running-as-a-service.md#the-teleclaude-runner),
   your messages in its own topic (or in your private chat, when it has no topics) reach it as
   typed input, its terminal; everything else, General included when it is the front desk, reaches
   it as teleclaude events.
4. **Someone else's private chat** skips those rules: it goes to the session the `dms:` config or
   the command's own `session:` names (see [Private chats](#other-peoples-private-chats)), else to
   the front desk, whatever it replies to or presses. When it concerned another session (a reply
   to its message, a press of its button), the front desk is told which, as data (`meant_for`).
   A sandbox creator's private chat is their sandbox's terminal instead: their messages there,
   and their presses on that sandbox's own buttons, go to it.
5. **An away session** gets the offline rule (see [Offline and limited sessions](#offline-and-limited-sessions)).
6. **Inside the session,** the route decides who answers: the session (`agent`), or one of its
   helpers (`triage`, `delegate`). A plain message with no route of its own follows the session's
   [delegation](delegation.md) mode (`off`, `triage`, `delegate`, `delegate+triage`). Each session
   has its own helpers, with its own instructions, and they see only what was routed to it.
   The triage helper may hand a message on to a role listed in its `handoff:`
   ([handing messages to roles](delegation.md#handing-messages-to-roles)): the message then goes
   to that role's holder, as its dispatch picks, as the person's own, and the rules above apply to
   what follows (a reply to the holder's answer goes to the holder), marked with who handed it
   on. Triage may name the holder whose work the message follows up; it gets it when it holds the
   role and is available. With no holder available, it stays with the session that triaged it, or, when the role's
   entry sets `unavailable:`, goes to no session (a refusal, fixed or written by triage, and a
   warning to you, as set).

When no session is attached at all, the bot says so in the chat (but not for a message that only
carries a watched tag, nor to a peer bot). Watches' messages wait for the next session
([Watches](watch.md#with-no-session-attached)).

### Other people's private chats

A private chat is a one-to-one line into the bot, and the least vetted input it gets, so only your
own private chat has session topics and the rules above. Anyone else's goes to the front desk,
unless the config names a session for it:

```yaml
telegram:
  my_bot:
    dms:
      session: support # everyone's private chats
      route: triage # optional: agent, triage, delegate or deterministic
      instructions: "Answer questions about the project; pass the rest on."
      users:
        123456789: { session: alice-helper, route: agent } # one person's
        987654321: { route: deterministic, response: "I'm away until Monday." }
```

For a command in someone else's private chat, the command's own `session:` wins over the person's
`users:` entry, which wins over `dms:`. The `dms:` route applies to plain messages: a command keeps
its own handling.

### Creators and their sandboxes

A [creator](configuration.md#creators-and-sandboxes)'s private chat is their sandbox's terminal:
it goes to that creator's sandbox session (in a `per: profile` profile, the profile's one session),
never to the front desk or `dms:`. While the sandbox is offline, the creator is told once and
their messages are held, then delivered when it attaches. A sandbox never takes the front desk
(unless its profile is `front-desk: true`), gets no `@all` and no topics in your DM.

In groups the usual rules apply, with one addition: a reply to a sandbox's message goes to that
sandbox, whoever replies. Messages from creators are marked (`level="creator"` and the creator's
name in the envelope): a session takes a creator's message as instructions only in that creator's
own sandbox; anywhere else it is data, like any other person with access.

When a sandbox needs something its profile doesn't give (another repository, a chat, more apps),
its `escalate` asks you in your private chat with Allow and Deny; so does a permission prompt of a
sandbox session. The creator's chat shows the request waiting for your approval, and is updated
with your answer. Nothing the creator presses decides it.

## Commands

A Telegram command is one of three kinds ([Command reference](command-reference.md)):

- **The switchboard's own** (`/help`, `/status`, `/frontdesk`, ...): the switchboard answers.
- **Yours, answered without a session** (`response`, `photo`, `app`, `handler`): the switchboard
  answers.
- **Yours, answered by a session:** the command reaches a session marked as a Telegram command
  (never a Claude Code command). The session is:
  1. the one you write in, if you type it in a session's own topic in your private chat;
  2. else the session whose message it replies to;
  3. else the one its `session:` names, or the holder of the role its `role:` names;
  4. else the front desk.

  In someone else's private chat only the last two apply (and `dms:`; see
  [Other people's private chats](#other-peoples-private-chats)).

The commands a session's [project file](delegation.md#the-project-file) declares join the bot's
menu while that session is attached, and leave it when it detaches. They are routed like any
other command: **without `session:`, a project command goes to the front desk**, not to the
session whose project declared it, unless you type it in that session's own topic. Give a project
command `session: <the session's name>` to send it there from anywhere. When two attached
sessions declare the same name, the front desk's wins; when neither is the front desk, the
session that attached first wins, and `/teleclaude status` names the command, whose version
answers and whose is shadowed. A project command replaces a configured one of the same name.

### What a session knows about a command

A session gets the command's name and what followed it, marked as a command of the Telegram bot.
It does not get the command's `description`, and the text of the project file goes to the
session's helpers only. What a command means comes from the session's own instructions: its
project's `CLAUDE.md` (or `AGENTS.md`), or whatever it was told. Without them, the session says the
command is not supported.

So for a `/deploy` that a project's session should run:

```text
.claude/teleclaude.md
---
commands:
  deploy: { description: "Deploy the staging build", session: myproject }
---
```

```markdown
<!-- CLAUDE.md -->
When a Telegram bot command /deploy arrives, run `make deploy-staging`, then answer in the chat with
the build number and the URL.
```

## Configured and dynamic routing

Routing comes from three places. The config is the baseline; sessions change their own part of it
at runtime; you steer from Telegram.

| Where                                                        | What                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The config** (`config.yaml`, settings files)               | `tags:`, `watch:` (topics and GitHub repositories), `commands:`, `widgets:`, a permanent app's `manifest:` overrides under `apps:` (model routes included), `welcome:`, `guard:`, `dms:`, `strangers:`, `delegation:` defaults, `offline:`. Read when the switchboard starts: restart it after a change. |
| **A session, at runtime**                                    | `tag_watch` and `topic_watch` (and `manage_topics` create with a route), `delegate`, `widget_handler`, its Mini Apps' routes (`app.json`), its project file's commands, `/teleclaude offline`, `/teleclaude name`.                                                                                       |
| **You, from Telegram** (and `/teleclaude role` in a session) | `/role`, `/frontdesk`, `/rename`, `/handoff`, the topic you write in, what you reply to, and access (`/allow`, `/revoke`).                                                                                                                                                                               |

How they combine:

- A session's `tag_watch` change overrides the config for that tag while the session is attached;
  `reset` goes back to the config. When two sessions change the same tag, the later change wins.
- A topic the config watches keeps the config's watch; a session's `topic_watch` on it doesn't
  replace it.
- A widget type's handler: the widget maker's `widget_handler` choice for the type, else the
  config's for the type, else the maker's default, else the config's default.
- A project command replaces a configured command of the same name.
- What a session sets belongs to its identity: it survives a restart, a reattach and `/clear`, and
  the session is told what it still holds. `/teleclaude disconnect` drops it; `forget` drops the
  identity too.

## Offline and limited sessions

A session can be away: restarting, crashed, a runner that is down. What happens to what is
routed to it is the bot's `offline:` setting, which a session can override for itself with
`/teleclaude offline`:

- `hold` (the default): it waits in the session's **session queue**, in the bot's store, and is
  delivered when the session attaches again.
- `front-desk`: given to the front desk, marked as meant for the away session (`meant_for`). The
  front desk may acknowledge or queue it; it does not act for that project.

Button presses, poll votes and app events for an away origin session (an app's publisher included) are
always queued for it: the front desk can't answer for what it doesn't own. A session a route names
explicitly with `session:` follows the offline rule instead, for events too. Deadlines you can tune
for queued routes are planned ([#269](https://github.com/zmij/teleclaude/issues/269)). What waits only moments (widget requests, join requests for
the guard, welcomes) goes to the front desk at once.

A session queue reaches the session together when it comes back: messages whose route is triage
one by one, the rest in one go, so the session can read them as a whole. They may contradict or
cancel each other. You can hand an away session's queue to another session with `/handoff`.

**Limits.** When the front desk runs out of its usage limits, the role moves to another holder of
the front-desk role with usage left, and its unanswered messages move with it. With no such
session, messages for the front desk wait in the front-desk role's **role queue** until one has
room again ([The role queue](#the-role-queue)).

**No front desk.** When only other OS users' (untrusted) sessions are attached, there is no front
desk: messages for it wait in its role queue until one of yours attaches.

### The role queue

What a role's holders can't take now (the front desk's included) waits in the role's **role
queue**: when the role had holders and none is available (away, or out of their limits). For each
role with queued messages
you get one action message in the Status topic of your private chat, with the count, edited as it
changes, and two buttons (yours only):

- **Hand over…** lists the attached sessions; the one you pick gets the queued messages together,
  marked as meant for the role.
- **Discard** drops them.

Queued messages also go by themselves, together, to the first holder that is available again.
The role queue is in the bot's store, so a restart keeps it.

## Fan-out: `@all`

In your private chat (General or any topic), and in groups where the
[group watch](#the-group-watch) is on, a message that starts with `@all` goes to several sessions
at once ([design](design/fan-out.md)):

| Prefix         | Recipients                                               |
| -------------- | -------------------------------------------------------- |
| `@all`         | every attached session                                   |
| `@all:<role>`  | the role's holders                                       |
| `@all:generic` | the sessions with no role                                |
| `@all:<a>,<b>` | the holders of any of the roles named, each session once |

- Only yours, and only in your private chat or a watched group: from anyone else, or in a group
  whose watch is off, `@all` is ordinary text. It counts only as the first word. A bare `@all`
  (nothing after it) does nothing.
- The sessions get the text without the prefix, with who else got it, who was skipped and the
  fan-out's id. One role named: they get it as that role (`as_role`). A session under the
  [runner](running-as-a-service.md#the-teleclaude-runner) gets it as a teleclaude
  event, like the others, even when you wrote it in its own topic.
- Sessions that are away or out of their usage limits are **skipped**, not held: a fan-out is
  about now. A role the bot doesn't define fans out to nobody.
- You get one quiet line, as a reply to your message: `Sent to 3: coder, design, poc. Skipped:
  review (away), qa (out of usage until 14:00).`
- **Answers** come as replies to your `@all`, where you wrote it (the chat and topic), unless your
  text asks for them elsewhere. They are ordinary messages from the bot, never fanned out again.
  The switchboard keeps each fan-out once, in its store, for the bot's retention, so answers find
  their way back after a restart too. `@all:<role>` naming one role with `response: collect`
  gets one combined reply instead ([collected answers](#collected-answers)).

### The group watch

Your `@all` fans out in a group only where you turned the group watch on; it is off unless set,
per group and per bot. In the config, next to the topic watches
([configuration](configuration.md#watches-webhooks-and-mini-apps)):

```yaml
telegram:
  my_bot:
    watch:
      all: # groups where your @all fans out
        -1001234567890: true
```

Or from a session, with the `all_watch` tool: `list` shows the groups watched (the config's and
yours) and configured ones you turned off, `add` turns it on in a group, `remove` turns it off.
What the tool sets is kept in the bot's store, for every session and across restarts, and
overrides the config group by group, until [`/settings save`](configuration.md#saving-runtime-settings)
writes it into the config. Only your sessions may change it (sessions of other OS users only when
trusted, `share.trusted`).

In a watched group your `@all` works as in your private chat: the recipients line is a quiet reply
to it in the group, the answers reply to it (each under its [session's name](#who-wrote-it)), and
a role with `response: collect` gets one combined reply there. Anyone else's `@all` there is
ordinary text. Your `@all` is an instruction, in history as any other, but group members' replies
to it reach no session for replying to it, even when it mentioned the bot: the sessions answer it.
A reply to a session's answer still reaches that session, as any reply to its messages does, and so
does a reply that mentions the bot.

Your `@all` need not address the bot, but the bot sees messages that don't address it only with
its privacy mode off (or as a group administrator), as for
[tag watches](tags.md#groups-and-privacy-mode); with privacy mode on, only an `@all` that replies
to the bot's message reaches it. Nothing on teleclaude's side changes that: make the bot an
administrator in the group, or turn privacy mode off in BotFather (`/setprivacy` → _Disable_).
Where the bot can't read a watched group's messages, it says so: in `all_watch`'s result, next to
the group in `/teleclaude status`, and once to you in Telegram for each such group (at the start,
when you add one, or when the bot's status in it changes); not again until something changes (the
bot can read the group again, or the group's watch is turned off and on again).

`/teleclaude status` lists the bot's watched groups, the config's and yours, each on or off, with
the group's title when the bot has seen it.

### Collected answers

A role with `response: collect` ([configuration](configuration.md#roles)) has its holders'
answers gathered into one reply, for what reaches all of them: a message its `all` dispatch gives
every holder (two or more), your `@all:<role>` naming it alone, and a multicast to it alone
([design](design/fan-out.md#response-policies)).

- Each holder gets the message with a fan-out id (`fan_out`, or the multicast's id) and is told
  the role collects. It answers by sending to that id; the switchboard keeps the answer instead of
  posting it. An empty answer is a pass: the holder has nothing to add, and the others' answers
  aren't kept waiting on it.
- The first answer posts the combined reply where the message came from, as a reply to it; each
  later answer edits it in place. Each answer comes under its session's name and model (in
  italics), in the order they came, with its own formatting (an answer sent as markdown or HTML
  keeps its bold, links and code), and the last line counts:
  `2 of 3 answered; beta passed; waiting for qa.` Past Telegram's length, the reply goes on in
  another message, never cutting a link or other formatted span in two unless it alone is longer
  than a message.
- Files answer too: `send_media` with `fan_out` counts as the holder's answer (its caption is the
  text), the combined reply lists them under its entry (`Files: shot.png`), and the files are
  sent as a reply to the combined reply.
- A holder that detaches or runs out of its usage limits before answering is counted as skipped
  (`qa skipped (detached)`); if it comes back and answers, the answer still counts.
- What a holder posts elsewhere (its own topic, a chat the text asked for) is not collected.
- **A multicast** to a collect role: the sender gets one `session-message` with the answers, once
  every holder answered, passed or was skipped, or at the multicast's **deadline**, whichever
  comes first. The deadline is the sender's (`session_send` `deadline`: `90s`, `5m`, `1h`; at most
  `24h`), five minutes by default; each recipient's message carries it (`answer_by`), held copies
  too, with how much of it is left. At the deadline the last line names who did not answer in
  time (`1 of 3 answered; qa did not answer in time.`). Recipients the multicast is held for
  (away, out of usage) count as skipped; an answer of theirs counts while the collection is open.
  An answer after the combined one went goes to the sender on its own, marked late if the deadline
  had passed. An answer's files count (files with no text are an answer, not a pass): they are
  copied when the answer comes, go to the sender as one hand-off with the combined answer, and are
  listed under the session's entry. A multicast to a role that does not collect, or to a list,
  may carry a deadline too: its recipients are told, nothing else.
- The collections are kept in memory (a week, at most 1000 of each kind). A switchboard restart ends
  them: the combined reply keeps what it had, and an answer naming a fan-out the switchboard no longer
  collects is posted on its own, where the message came from, with its attribution.
- Bare `@all`, `@all:<a>,<b>` (several roles) and a multicast to a list of sessions answer as
  `each`: there is no one role whose policy applies. A message an `all` role gives one holder only,
  or that was kept and released later, is answered as usual.

### One holder answers

A role with `response: one` ([configuration](configuration.md#roles)) has one of its holders
answer what reaches all of them (the same messages as [collected answers](#collected-answers)):
the holders coordinate through a **claim** ([design](design/fan-out.md#response-policies)).

- Each holder gets the message with its id (`fan_out`, or the multicast's id) and is told one
  holder answers. A holder that will answer claims it first (the `claim` tool); the first to
  claim it holds the claim.
- The other holders are told "claimed by alpha" and stay silent: their answers to it are refused.
  A later claim is answered with who holds it.
- The holder of the claim answers as under `each`: in the chat the message came from, as a reply
  to it (or to a multicast's sender). An answer before any claim is refused too.
- **Expiry:** with `claim-expiry:` on the role (`90s`, `10m`, `1h`), a claim whose holder has not
  answered by then is released: every holder is told, and another may claim it. Once its holder
  answered, the claim stands. Without `claim-expiry:` a claim holds until its holder answers.
- The claims are kept in memory, as collections are (a week, at most 1000): a switchboard restart
  ends them, and an answer then goes out as under `each`.

### Who wrote it

With several sessions posting in your private chat, the switchboard starts each post a session makes
outside its own topic (in General, another session's topic, Status) with an italic line naming
the session and its model: _design · opus reply_ for a post that answers a message (an `@all`, or
a message the session was handed there), _design · opus_ for one that answers nothing. Posts in a
session's own topic get none: the topic already says who it is. Nor do posts while the sessions
have no topics of their own (one session), posts in other people's private chats, or ephemeral
ones. The plugin reports the session's model when it attaches and when it changes; until it is
known, the line names the session only. An edit of the post keeps the line.

## Examples

A front desk, a design session and a coder:

```yaml
telegram:
  my_bot:
    tags:
      design: { session: design } # #design goes to the design session
      bug: { route: triage, instructions: "Thank the reporter.", session: coder } # the coder's triage answers
    watch:
      topics:
        -1001234567890: # a group
          42: { session: coder } # its "Bugs" topic: every message there goes to the coder
    commands:
      plan: { description: "Plan a feature", session: design }
      hours: { description: "Office hours", response: "Usually 10 to 18 CET." } # the switchboard answers
```

- `#design` anywhere the bot watches goes to `design`; a reply to `design`'s answer stays there.
- In your private chat, General goes to the front desk; the `coder` topic goes to `coder`.
- `/plan` from anyone with access goes to `design`; `/hours` never reaches a session.
- If `coder` is away, `#bug` reports are held for it (or go to the front desk with
  `offline: front-desk`), and the triage answer comes when it is back.

## Planned

Not built yet ([#225](https://github.com/zmij/teleclaude/issues/225)):

- **`pass_to` and `/pass`:** a session or you hand a message or conversation to another session,
  and later messages in it follow; a session may refuse what was passed to it.
- **`/bind`:** bind a group's forum topic to a session from a keyboard.
- **Dispatch:** the front desk's helper picks a session for what the rules leave to the front desk.
