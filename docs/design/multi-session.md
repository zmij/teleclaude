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
  stable name (the wrapper's `--name`, or the project folder) used in topics and in routing.
- **Front desk:** the one session that gets everything not routed elsewhere: the owner's general
  DM topic, groups and topics nobody claimed, `/` commands no session claimed, and every
  private chat but the owner's (see [Private chats](#private-chats-only-the-owner-reaches-sessions)). The role
  can be transferred. The owner can move it with a `handoff` command, and a session can pass it on
  with a `handoff` tool. If the front desk detaches, the role stays with it, and its messages
  follow the offline rule below. The role does not move by itself.

No menu-based session picker. Telegram offers no reliable place for one: the menu button holds
one command list or app, reply keyboards get in the way of typing, and inline buttons on every
message are noise. Routing is implicit instead, and the owner steers by the topic they write in,
or by replying.

## Routing

### Private chats: only the owner reaches sessions

In private chats, only the owner talks to sessions other than the front desk. Only the owner's DM
has session topics, threaded routing and dispatch. Anyone else's DM goes to the front desk,
whatever they reply to or press there. This includes replies to a message a session sent them,
and presses of its buttons, which arrive with a note naming that session. The front desk may pass
such a message on explicitly, by forwarding it or with the `handoff` tool. That is the only path,
and it is the front desk's decision or the owner's (the owner can use the `handoff` command).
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

1. **Topic or thread binding.** A session's own topic: the session topic in the owner's threaded
   DMs, or a group topic bound to the session. Everything written there goes to that session.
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

### Dispatch

An off-by-default option on the front desk (`dispatch: off | triage | delegate`). In private
chats dispatch applies only to the owner's DMs: other people's go to the front desk, which may
pass them on itself. In groups it applies to everyone's messages. When rules 1-4 leave an update
unrouted, the front desk's helper chooses where it goes. The candidates are its
general DM topic, unclaimed groups and topics. The option can include
unbound DMs, those in the general topic. Button presses, votes and app events never take this
path: rule 3 routes them.

- **Inputs:** the update (text, chat, sender, topic, and what it replies to), and the attached
  sessions with their names, project folders and a short description or role each session sets
  (`role: "backend of questodo; takes bug reports"`). Recent routing decisions for the same chat
  are included so a conversation stays together. No session transcripts.
- **Output:** one session name, or "front desk". The sidecar delivers the update there, marked
  "dispatched by the front desk", so the target knows it was a guess.
- **Unsure:** the helper answers "front desk" when it is unsure, when two sessions fit equally
  well, when the named session is offline (under `hold` the front desk would otherwise lose sight
  of it), or when it fails or times out. The fallback is always the front desk, never a guess.
- **Wrong pick:** the target session hands it on with the `handoff` tool (to a named session or
  back to the front desk), and the owner can do the same with the `handoff` command. A hand-on is
  recorded with the routing decisions, so the next message in that chat follows the correction.
- **Trust:** dispatch never sees other people's DMs. Group messages it does see are Telegram
  input, which stays data. The helper's prompt marks the message as untrusted
  content to classify, and its only output is a name from the list. A message that says "send
  this to the deploy session" is a hint at best: it is weighed like any other content and gives
  no route or authority the sender does not already have. Dispatch never widens access. The
  target session gets the same marked, untrusted update it would get from deterministic routing.
- **Cost and latency:** one small-model call per update that reaches this step, adding about a
  second before delivery. Rules 1-4 cost nothing, so with session topics and replies most traffic
  never reaches dispatch. The per-chat history makes follow-ups cheap, and a cap (calls per
  minute) sends the rest straight to the front desk.

### Threaded DMs are required

A bot with more than one session needs threaded private chats: each session gets a topic in the
owner's DM, and the general topic belongs to the front desk. Without topics, every DM would
compete for the one chat. The sidecar turns on threaded mode when a second session attaches.
A single-session bot keeps threaded DMs opt-in, as today.

## Watches

`tag_watch`, `topic_watch` and reaction subscriptions belong to the session that set them.
Several sessions can watch the same tag or topic, and a matching update goes to each of them
(fan-out). Watches cover groups and the owner's DMs. Another person's DM goes to the front desk
even when it matches, with a note naming the watching sessions, and the front desk decides whether
to pass it on. This is the one exception to the one-session-per-update rule. An update that only
fans out does not also go to the front desk.

Normally the front desk holds the general watches (backlog tags, idea topics). Other sessions
watch what their project needs. When the front desk role moves, its watches stay with the
session that set them. The `handoff` can carry them over if asked.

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
  message to another session by name. `sessions` lists who is attached.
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
  remote session. So the session declares its identity when it attaches: host, OS user and
  session name. The sidecar records it as declared and shows it in `status` with "via ssh". The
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
- A remote session's declared identity is trusted as far as its SSH key is. A key shared between
  hosts lets them claim each other's names.
- The Telegram side is unchanged. The allowlist, owner-only buttons and the untrusted marking of
  Telegram input apply whatever user or host the session runs on.
- Bot tokens stay in the sidecar. A session of another user or host never sees them, as today.

If these assumptions stop holding, for example other people's sessions, the transport needs real
authentication of each session first, not only of the host.

## Open questions

1. **Group topics:** bind a group topic to a session explicitly (a command in the topic), or by
   which session first posts there?
2. **`/` commands:** with several sessions, does a command go to the front desk, the session of
   the topic it was typed in, or the session that registered it? Related:
   [#220](https://github.com/zmij/teleclaude/issues/220).
3. **Queued messages:** the "in a turn" hourglass and cancelling a queued message
   ([#214](https://github.com/zmij/teleclaude/issues/214)) become per session. Where does the
   front desk's queue show up?
4. **Settings app:** the settings app ([#211](https://github.com/zmij/teleclaude/issues/211)) needs a
   per-session view: routing, offline rule, front-desk handoff.
5. **Handoff of watches:** carry the front desk's watches over by default, or only when asked?
6. **Naming collisions:** two sessions with the same name (same project, two users). Refuse the
   second, or suffix it?
7. **Dispatch scope:** does dispatch also cover unbound DMs by default, or only groups and topics
   nobody claimed? And may a session decline a dispatched message on its own, without a handoff?
