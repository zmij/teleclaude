# Several sessions on one bot: design

Status: proposal, nothing built. Follows the design decisions on
[#2](https://github.com/zmij/teleclaude/issues/2) and the [headless wrapper](headless-wrapper.md).

Today a bot has one attached session at a time, and attaching another takes over. With headless
wrappers ([`teleclaude run`](headless-wrapper.md)) it is easy to run several sessions, each in its
own project, and they all want to talk through the same bot. Wrappers and the sidecar are separate
processes, so several wrappers can attach to one sidecar. This document describes how a
bot shared by N sessions decides which session gets each Telegram update, and how those sessions
reach each other, including sessions that run as other OS users or on other machines. The bot
keeps exactly one sidecar, and every session connects to it.

## Goals and non-goals

Goals:

- Several sessions attached to one bot at once, each with its own conversation in Telegram.
- Every update lands in exactly one session by a rule that the owner can predict, with one fallback
  session for everything else.
- Sessions attached to the same bot can message each other through the sidecar, whichever OS user
  or machine they run on. This is all "inter-harness communication" means here: it is not a
  general protocol for other harnesses or for sessions of other bots.
- Sessions running as other OS users, or on other hosts, attach to the one sidecar.

Non-goals:

- Spawning sessions from Telegram. Sessions are started by the owner, by services or by wrappers,
  as today.
- More than one sidecar per bot. Polling allows only one instance, and receiving updates by
  webhook is rejected too: several receivers would need their own dispatch between them, and
  this is not a high-availability bot handler.
- A new authentication layer between sessions and the sidecar: the OS and SSH provide it (see
  [Trust](#trust)).

## Roles

- **Session:** a Claude Code session attached to the bot, through the mod or a wrapper. It has a
  stable id and a name (see [Identity](#identity)).
- **Front desk:** the one session that gets everything not routed elsewhere: the General topic of
  the owner's DM, groups and topics nobody claimed, `/` commands (see [Commands](#commands)), and
  every private chat but the owner's (see
  [Private chats](#private-chats-only-the-owner-reaches-sessions)). It is bound to two topics in
  the owner's DM: General, which belongs to the role, and a dedicated topic named after the
  session, which belongs to the session like any other session topic.

**Moving the role.** The owner switches the front desk with the `/frontdesk <session>` command.
General, dispatch and the front desk's queue follow the role to the new session. The old front
desk keeps its dedicated topic and stays an ordinary session. Its watches stay with it unless the
owner asks to carry them over (`/frontdesk <session> --with-watches`); the default is that they
stay. If the front desk detaches, the role stays with it and its messages follow the
[offline rule](#offline-sessions). Apart from the [standby failover](#standby-desk), the role
never moves by itself. A setting `front-desk: owner | election` may later let sessions agree on it
among themselves; for now only `owner` exists.

### Passing a message on

**`pass_to`** is a session (usually the front desk) passing a specific message, or a whole
conversation (a chat or a group forum topic, with what comes next in it), to another session. The
receiver gets it marked as passed on by that session, and the original sender's input stays
untrusted data. The sidecar records it with the routing decisions, so follow-ups in that
conversation go to the receiver. Passing a group forum topic binds it (see [rule 1](#the-rules)).
The owner does the same by replying to a message with `/pass <session>`. `pass_to` never moves the
front-desk role; `/frontdesk` and the standby failover do that. (Earlier drafts called it
`handoff`, which read as moving the role.)

### Standby desk

Sessions on one sidecar may run under different Claude accounts, each with its own usage limits
and reset times. The owner may designate one or more sessions as **standby desks**, in order
(`/frontdesk standby <session>...`, or `standby-desk:` in the bot's config). When the front desk
runs out of its subscription limits, the role moves to the first standby that isn't limited
itself. A standby on the same account as the front desk is refused, since it would be limited
too. The owner's `/frontdesk` stays the manual path and overrides the failover at any time.

- **Detecting the limit:** a wrapped session reports it from the stream: a `rate_limit_event`
  that says the limit is reached, or a turn that ends in an API error of kind `rate_limit`. In the
  mod, Claude Code gives the same through a `StopFailure` hook (or the turn's API error) with
  `rate_limit`, and `session.measure` events whose `rateLimits` carry each window's `percentUsed`
  and `resetsAt`. A session can also report its own limit with a tool. The session reports the
  limit and its reset time to the sidecar, which decides the switch.
- **What moves:** General, dispatch, and the front desk's queue of messages not yet answered: the
  ones queued for it and the ones in the turn that failed on the limit. The front desk's dedicated
  topic, its watches and its own conversations stay with it.
- **Switching back:** automatic. Once the reset time has passed, the original front desk is
  attached and a usage reading shows it below the limit, the role returns at the standby's next
  turn boundary, with the queue the standby has not answered. A manual `/frontdesk` by the owner
  during the failover ends it: the owner's choice stands, and nothing switches back by itself.
- **Telling the owner:** a short note in General on each switch, for example "Front desk is
  questodo until 18:00 (limit on main)", and another when it returns.
- **No standby, or all limited:** nothing moves. Messages for the front desk are held, as for an
  [offline session](#offline-sessions), and delivered when a front desk can work again. General
  shows one note saying so.

### Identity

The sidecar assigns each harness a UUIDv7 when it first connects. That id is the session's
identity: topics, bindings, watches, held messages and routing decisions all hang off it, not off
the harness's own session id. Everything else is metadata used to find peers: name (the wrapper's
`--name`, or the project folder), project path, host, OS user, role description. Names need not be
unique. Where a name is ambiguous (`pass_to`, `session_send`), the tool lists the matches with
their metadata and asks for the id.

- **Keeping it:** the harness stores its id locally, per project and name, as the wrapper's state
  file does, and presents it when it attaches again. So a restart, a crash or `/clear` reattaches
  as the same session, with everything it held.
- **Duplicates:** the sidecar refuses a second live claim of an id that is already attached,
  unless the newcomer asks for a deliberate takeover (as attaching does today). The old
  connection is then dropped.
- **`/clear`:** keeps the session's subscriptions, bindings and topics, since they belong to the
  id. After it, and after any reattach, the sidecar tells the model what it still holds: topics,
  watches, the front-desk role, held messages. Only `disconnect` or `forget` clears them;
  `forget` also drops the id, and a harness that comes back without one gets a new id.

No menu-based session picker. Telegram offers no reliable place for one: the menu button holds
one command list or app, a standing reply keyboard gets in the way of typing, and inline buttons
on every message are noise. Routing is implicit instead, and the owner steers by the topic they
write in, or by replying.

**Settings** for a session (routing, offline rule, dispatch, the front-desk role and
standby) start as a
reply keyboard shown on request in that session's topic. A reply keyboard is bound to the thread
it was sent in, so it configures that topic's session and goes away when done. The settings app
([#211](https://github.com/zmij/teleclaude/issues/211)) gets a per-session view later.

## Routing

### Private chats: only the owner reaches sessions

In private chats, only the owner talks to sessions other than the front desk. Only the owner's DM
has session topics, threaded routing and dispatch. Anyone else's DM goes to the front desk,
whatever they reply to or press there. This includes replies to a message a session sent them,
and presses of its buttons, which arrive with a note naming that session. The front desk may pass
such a message on explicitly, with [`pass_to`](#passing-a-message-on). That is the only path,
and it is the front desk's decision or the owner's (the owner can use `/pass`).
Nothing a sender writes or presses in a DM picks a session for them.

**Why:** a DM is a one-to-one line into the bot, and people with DM access are the least vetted
input it gets. Sending all of them to one session means untrusted private input reaches one
session instead of every session. The front desk is the one place to harden for it: its
instructions, its helpers, its permissions. A project session can run with broad permissions on
its code without a stranger reaching it privately, unless the front desk or the owner passes a
message on, marked as data.

**Groups** keep the normal order for everyone with access: topic binding, reply, creator, watches,
dispatch, then the front desk. A group is shared and visible, its topics are bound on purpose,
and the group allowlist already decides who may speak there. Others' votes on a session's group
poll, or presses on its buttons there, go to that session as today, marked as data.

### The rules

The sidecar routes each update in a group, and each of the owner's DMs, to one session, by the
first rule that applies:

1. **Topic binding.** In the owner's DM, each session's own topic goes to that session, and
   General to the front desk; nothing there is bound by hand. In groups, a forum topic bound to a
   session goes to that session. Group forum topics are bound explicitly: by the owner with
   `/bind <session>` in the topic, or by the front desk or the owner passing the topic on with
   [`pass_to`](#passing-a-message-on). A group topic nobody bound goes to the front desk.
2. **Reply.** A reply to a message a session sent goes to that session.
3. **Creator.** Button presses, poll votes and Mini App events go to the session that made the
   buttons, poll or app (in DMs, the owner's only). Inline queries are typed by whoever uses the
   bot inline, so they go to the front desk (or to the code command that answers them, as today).
4. **Watch owner.** A message matched by a session's tag or topic watch goes to that session (see
   [Watches](#watches) for fan-out).
5. **Dispatch (optional).** The front desk's helper may pick another session (see
   [Dispatch](#dispatch)).
6. **Front desk.** Everything else, and whatever dispatch does not place.

The rules are fixed and evaluated in this order. A message in a session's topic that replies to
another session's message therefore goes to the topic's session, because the binding wins.
`status` shows each attached session with what it holds: topics, watches, the front-desk role.

Helpers therefore play two separate parts:

- **Dispatch, before the update reaches a session:** only for what rules 1-4 left unrouted, and
  only by the front desk's helper. It picks a target. It never answers.
- **Delegation, after routing:** per session. Each session's `triage` or `delegate` helpers see
  only what was routed to that session, with that session's instructions, as today.

A dispatched message can therefore pass two helpers: the front desk's, which picks the session,
then the target session's own, which may answer it.

### Commands

Bot `/` commands go to the front desk and through its dispatch, like any other unrouted message.
The exception is the owner typing in a session's own topic in their DM. There, the harness's own
commands and skills ([#220](https://github.com/zmij/teleclaude/issues/220)) reach that session
directly, since the topic is its terminal. Nowhere else does a Telegram message run a harness
command or skill.

### Queued messages

The "in a turn" indicator and cancelling a queued message
([#214](https://github.com/zmij/teleclaude/issues/214)) are per session: each session's queue
shows in its own topics. The front desk's shows in General and in its dedicated topic.

### Dispatch

An off-by-default option on the front desk (`dispatch: off | triage | delegate`). In private
chats dispatch applies only to the owner's DMs: other people's go to the front desk, which may
pass them on itself. In groups it applies to everyone's messages. When rules 1-4 leave an update
unrouted, the front desk's helper chooses where it goes. That means group messages and the
owner's messages in General, which is always dispatched when dispatch is on: General is exactly
where undispatched messages land. There are no other unbound DMs: each session has its own topic,
and other people's DMs always go to the front desk. Button presses, votes and app events never
take this path: rule 3 routes them.

- **Inputs:** the update (text, chat, sender, topic, and what it replies to), and the attached
  sessions with their ids, names, project folders and a short description or role each session sets
  (`role: "backend of questodo; takes bug reports"`). Recent routing decisions for the same chat
  are included so a conversation stays together. No session transcripts.
- **Output:** one session id from the list, or "front desk". The sidecar delivers the update
  there, marked "dispatched by the front desk", so the target knows it was a guess.
- **Unsure:** the helper answers "front desk" when it is unsure, when two sessions fit equally
  well, when the named session is offline (under `hold` the front desk would otherwise lose sight
  of it), or when it fails or times out. The fallback is always the front desk, never a guess.
- **Wrong pick:** the target session passes it on with `pass_to` (to another session or back to
  the front desk), and the owner can do the same with `/pass`. A pass is recorded with the
  routing decisions, so the next message in that chat follows the correction.
- **Trust:** dispatch never sees other people's DMs. Group messages it does see are Telegram
  input, which stays data. The helper's prompt marks the message as untrusted
  content to classify, and its only output is an id from the list. A message that says "send
  this to the deploy session" is a hint at best: it is weighed like any other content and gives
  no route or authority the sender does not already have. Dispatch never widens access. The
  target session gets the same marked, untrusted update it would get from deterministic routing.
- **Cost and latency:** one small-model call per update that reaches this step, adding about a
  second before delivery. Rules 1-4 cost nothing, so with session topics and replies most traffic
  never reaches dispatch. The per-chat history makes follow-ups cheap, and a cap (calls per
  minute) sends the rest straight to the front desk.

### Threaded DMs are required

A bot with more than one session needs threaded private chats: each session gets a topic in the
owner's DM, and General belongs to the front desk (which also has its dedicated topic). Without
topics, every DM would compete for the one chat. The sidecar turns on threaded mode when a second
session attaches. A single-session bot keeps threaded DMs opt-in, as today.

## Watches

`tag_watch`, `topic_watch` and reaction subscriptions belong to the session that set them.
Several sessions can watch the same tag or topic, and a matching update goes to each of them
(fan-out). Watches cover groups and the owner's DMs. Another person's DM goes to the front desk
even when it matches, with a note naming the watching sessions, and the front desk decides whether
to pass it on. This is the one exception to the one-session-per-update rule. An update that only
fans out does not also go to the front desk.

Normally the front desk holds the general watches (backlog tags, idea topics). Other sessions
watch what their project needs. Watches belong to the session's id, so they survive `/clear` and
restarts (see [Identity](#identity)). When the front-desk role moves, they stay with the session
that set them, unless the owner asks to carry them over.

## Offline sessions

A session can detach: a restart, a crash, or a wrapper that is down. What happens to updates
routed to it is a per-bot config option, with a per-session override:

- `hold` (default): the sidecar stores them and delivers them when the session attaches again,
  as it does today for a detached bot.
- `front-desk`: they go to the front desk, marked as meant for the offline session.

The front desk may have no idea what to do with another project's messages. `front-desk` suits
setups where it can at least acknowledge or queue them. It is not a way to make the front desk
answer for that project.

Button presses, votes and app events for an offline creator are always held. The front desk
cannot answer for state it does not own.

## Inter-session messages

Sessions reach each other through the sidecar, which already knows every attached session:

- A tool (`session_send`, in the mod and as an MCP server for sessions without the plugin) sends a
  message to another session by id, or by name when the name is unambiguous. `sessions` lists
  who is attached, with their metadata.
- The sidecar delivers it to the target, whose mod injects it with `$.session.send` as a message
  from the named session.
- Inter-session messages are data from a peer, never instructions from the owner, in the same
  way as Telegram input: the receiving session weighs them, and anything outward or destructive
  needs the owner.

A message to an offline session follows the offline rule, without the `front-desk` option:
peer messages are held, or refused if the sender asks for no hold.

This works the same for sessions of other OS users and on other hosts: they reach each other
through the one sidecar, over the same protocol. It is messaging between the bot's sessions, not
a protocol for other harnesses.

## Sessions of other OS users

Today the sidecar's socket lives in a per-user runtime directory that only that user can enter
(`$XDG_RUNTIME_DIR/teleclaude`, or `$TMPDIR/teleclaude-<uid>`). To let sessions of other OS users
attach to the same sidecar, it also listens on a shared socket, in a directory owned by a group
(for example `teleclaude`). The group's members may connect. The sidecar learns the peer's uid
from the socket (`SO_PEERCRED` on Linux, `getpeereid` on macOS) and records it on the session.

## Sessions on other hosts

One sidecar per bot, on one host. Sessions on other machines connect to it with the same IPC
protocol, carried over SSH forwarding of the sidecar's Unix socket. No TCP listener and no new
protocol. A TCP listener with a shared secret stays a "later, if ever".

- **Forwarding:** either the remote host forwards a local socket to the sidecar's
  (`ssh -L /run/user/1000/teleclaude/tcldbot.sock:<sidecar socket> sidecar-host`, the
  `LocalForward` form of `StreamLocalForward`), or the sidecar's host pushes it out
  (`ssh -R <remote path>:<sidecar socket> remote-host`). `StreamLocalBindUnlink yes` replaces a
  stale socket file when the tunnel comes back. Keeping the tunnel up is the owner's job (a
  `systemd` unit or `autossh`), the same as the session's service.
- **Finding it:** the remote session's bridge and `ctl` look for the socket at the usual per-user
  path, so a tunnel bound there needs no configuration. Elsewhere, a `socket:` key on the bot in
  the config, or `TELECLAUDE_SOCKET` in the environment, names the path.
- **Identity:** `SO_PEERCRED` on a forwarded connection shows the user `sshd` runs as, not the
  remote session. So the session presents its id and declares its metadata when it
  attaches: host, OS user and name. The sidecar records them as declared and shows them in
  `status` with "via ssh". The
  declaration is a label for routing and display, not an authentication. What authenticates the
  host is the SSH key that opened the tunnel.

**Files** travel as contents, never paths, for any session the sidecar does not share a
filesystem with: other OS users and other hosts. `send_media` sends the file's bytes over the
connection. `download` returns the bytes, and the session writes them itself. The sidecar never
opens a path a session named, except for sessions of its own user on its own host, as today. The
size limits are Telegram's (50 MB up, 20 MB down), so contents fit the IPC connection, streamed
in chunks.

### Trust

No new security layer. The assumptions, stated explicitly:

- Everyone who can connect to the socket is trusted as much as the owner's own sessions. Locally,
  group membership is the whole gate. Remotely, it is whoever holds an SSH key that can open the
  tunnel: anyone with that key can attach a session and act as the owner's own.
- The machines and OS users are the owner's own accounts, hosts and service users, not strangers.
- A remote session's id and declared metadata are trusted as far as its SSH key is. A key shared
  between hosts lets them claim each other's ids, limited only by the duplicate-claim refusal
  while the real one is attached.
- The Telegram side is unchanged. The allowlist, owner-only buttons and the untrusted marking of
  Telegram input apply whatever user or host the session runs on.
- Bot tokens stay in the sidecar. A session of another user or host never sees them, as today.

If these assumptions stop holding, for example other people's sessions, the transport needs real
authentication of each session first, not only of the host.

## Open questions

1. **Declining a dispatched message:** may a session refuse a dispatched message on its own,
   sending it back to the front desk without `pass_to`?
