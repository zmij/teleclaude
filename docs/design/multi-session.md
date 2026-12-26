# Several sessions on one bot: design

Status: steps 1–6 and 11–13 built (session identity, several attached sessions, threaded DMs per
session, routing rules, choosing the front desk, limits and failover, inter-session messages,
sessions of other OS users and on other hosts), and target sessions in place of step 9; keyboards,
`pass_to`, `/pass`, `/bind` and dispatch (steps 7, 8, 10) are not built
([#225](https://github.com/zmij/teleclaude/issues/225)). What is built is described for users in
[Routing](../routing.md); this document keeps the design and its reasons. Follows the design decisions on
[#2](https://github.com/zmij/teleclaude/issues/2) and the [runner](headless-runner.md).

Before step 2 a bot had one attached session at a time, and attaching another took over. With headless
runners ([`teleclaude run`](headless-runner.md)) it is easy to run several sessions, each in its
own project, and they all want to talk through the same bot. Runners and the switchboard are separate
processes, so several runners can attach to one switchboard. This document describes how a
bot shared by N sessions decides which session gets each Telegram update, and how those sessions
reach each other, including sessions that run as other OS users or on other machines. The bot
keeps exactly one switchboard, and every session connects to it.

## Goals and non-goals

Goals:

- Several sessions attached to one bot at once, each with its own conversation in Telegram.
- Every update lands in exactly one session by a rule that the owner can predict, with one fallback
  session for everything else.
- Sessions attached to the same bot can message each other through the switchboard, whichever OS user
  or machine they run on. This is all "inter-harness communication" means here: it is not a
  general protocol for other harnesses or for sessions of other bots.
- Sessions running as other OS users, or on other hosts, attach to the one switchboard.

Non-goals:

- Spawning sessions from Telegram. Sessions are started by the owner, by services or by runners,
  as today.
- More than one switchboard per bot. Polling allows only one instance, and receiving updates by
  webhook is rejected too: several receivers would need their own dispatch between them, and
  this is not a high-availability bot handler.
- A new authentication layer between sessions and the switchboard: the OS and SSH provide it (see
  [Trust](#trust)).

## Roles

Owner-defined roles, with the front desk as one of them, are described in [roles.md](roles.md)
and [Routing](../routing.md). The terms below are the ones the rest of this document uses.

- **Session:** a Claude Code session attached to the bot, through the mod or a runner. It has a
  stable id and a name (see [Identity](#identity)).
- **Front desk:** the one session that gets everything not routed elsewhere: the General topic of
  the owner's DM, groups and topics nobody claimed, `/` commands (see [Commands](#commands)), and
  every private chat but the owner's (see
  [Private chats](#private-chats-only-the-owner-reaches-sessions)). It is bound to two topics in
  the owner's DM: General, which belongs to the role, and a dedicated topic named after the
  session, which belongs to the session like any other session topic.
- **Status topic:** a standing topic in the owner's DM that the switchboard creates and that belongs
  to no session. It already holds the pinned status board. Every notice the switchboard posts about
  sessions and the role goes there, so General stays free of noise: front-desk switches, "no
  front desk available", sessions attaching, detaching or going offline, failed passes. Messages
  the owner writes in Status go to the front desk, like General.

### Choosing the front desk

**Superseded by [roles](roles.md):** a session is front-desk capable by holding the `front-desk`
role; `--front-desk` and `/teleclaude frontdesk on|off` are gone. The text below is the
history.

**Declaring.** A session declares itself front-desk capable, per bot: the runner's
`--front-desk`, or a key in the session's own settings. A session can be front-desk capable on
one bot and a regular session on another. Sessions that don't declare it are never picked.

**Picking.** The switchboard picks the front desk among the attached, capable sessions, using the
usage readings each session reports (see [limits](#detecting-limits)), so it picks one with
headroom left. It picks:

- when there is none, for example after the switchboard starts or the first capable session attaches;
- when the current front desk detaches;
- when the current front desk runs out of its usage limits.

Sessions on one switchboard may run under different Claude accounts, each with its own limits and
reset times; the readings, not the accounts, decide. If no capable session has headroom, there is
no front desk: its messages are held, as for an [offline session](#offline-sessions), and
delivered once one can work.

**What moves with the role:** General, dispatch, and the front desk's queue of messages not yet
answered (the ones queued for it and the ones in a turn that failed on the limit). The old front
desk keeps its dedicated topic, its watches and its own conversations, and stays an ordinary
session. Watches move only when the owner asks (below).

**Notice.** On every switch, and when no front desk is available, the switchboard posts a short note
in the [Status topic](#roles), never in General: "Front desk is now questodo (main is out of
limits until 18:00)", "No front desk: messages are held".

**Owner override.** The owner makes a session the front desk by sending `/frontdesk` in that
session's own topic in their DM. If the session isn't attached, the command does nothing, with a
short reply saying so. The reply offers a button to carry the old front desk's watches over; the
default is that they stay.

**No switching back.** When the old front desk's limits reset, the role stays where it is, even
if the owner had chosen that session with `/frontdesk`. The switchboard changes the front desk only
for the reasons above, so the role doesn't flap between sessions. The owner switches it back by
hand with `/frontdesk`.

**As built (step 2):** a provisional front desk, before declaring and picking exist. Several
sessions attach to one bot at once, each with its own event stream. The first-attached live
session is the front desk and gets every inbound update; when it detaches or its connection
drops, the next oldest takes over, and the owner is told. Attaching with
`/teleclaude connect <bot> takeover` makes the newcomer the front desk (or, under an identity a
live session holds, replaces that session in its place). A button press, vote or reaction on a
message or poll a session made goes to that session while it is attached, else to the front
desk. A reply to a message a session sent goes to that session too (rule 2, built ahead of step
4), in groups and in the owner's DM; another person's DM goes to the front desk whatever it
replies to. The store records who made each message and poll by identity (`made_by`, schema 43,
pruned with the message retention and with the identity), so both survive a switchboard restart and
a session coming back under a new harness session id. The owner's DM messages in a runner's own topic go to that runner. Polling and
health notices go to every attached session. Every request is checked against the session that
sent it. `status` and the read-only `sessions` tool and `ctl sessions` verb list the attached
sessions (identity, name, project, host, user, attached since, the front-desk mark). Not yet: no
limit-driven picking; inter-session messages came in step 11 (see
[Inter-session messages](#inter-session-messages)). Per-session DM threads came in step 3: see
[Threaded DMs are required](#threaded-dms-are-required); the routing rules and per-session state
in step 4: see [Built in step 4](#built-in-step-4).

**As built (step 5):** declaring and picking, without limits yet. A session declares itself
front-desk capable per bot with `/teleclaude frontdesk [bot] on|off` (kept with the session's
settings for the bot, so a restart or resume keeps it; a deliberate disconnect drops it, as it
drops the other settings), or the runner's `--front-desk` (`TELECLAUDE_FRONT_DESK=1` in the
session's environment, its default on every bot). The attach request carries it (`frontDesk`), and
the switchboard also reads it from the identity's recorded settings. The switchboard picks among the
attached, capable sessions:

- when there is none (the first session to attach is it, as before);
- when a capable session attaches, or declares itself, while one that is not capable stands in;
- when the current front desk detaches, disconnects, or stops being capable.

The pick goes through one hook (`pickFrontDesk`, the oldest capable session by default), which step
6 replaces with a pick by the sessions' usage readings. **If no session is capable, the oldest
attached stands in**, so a single session and setups from before step 5 work as they did. A former
front desk that comes back is an ordinary session: the role never switches back by itself.

`/frontdesk`, the owner's in a session's own topic of their DM, makes that session the front desk.
The switchboard answers it and it never reaches a session; anywhere else it says how to use it, and
for a session that isn't attached it changes nothing and says so. When the old front desk holds
watches (tag changes or topic watches), the reply has a button, owner only, to carry them over to
the new one (the new one's own win where both watch the same tag or topic); by default they stay.
Both sessions get a `watches` event with what they hold now, and remember it.

**The owner's choice outlives a reconnect.** The switchboard keeps the owner's latest `/frontdesk`
choice with the chosen identity (`front_desk_at`, schema 46), so a switchboard restart doesn't lose it.
After a restart the sessions reattach and the front desk is picked as usual; when the chosen
session attaches again by itself (a reconnect, `ifUnattached`, or a resume after its own restart),
it gets the role back ("Front desk is now b (the owner's /frontdesk, restored)" in Status, and the
log line). The choice is forgotten when the owner chooses another session (no flipping back when
the old one returns), when the chosen session detaches on purpose or forgets its identity, and
when the role moves away from it while it is still attached (it stopped being capable, ran out of
limits, or another session took over on purpose): only a dropped connection keeps it. Limits
win: a failover on usage limits forgets the choice. A reconnect counts however long it took, a
resume after the session's own restart included. A deliberate attach (`/teleclaude connect`) of
the chosen session neither restores the role nor forgets the choice: a later reconnect still
restores it.

`/frontdesk` to a session that is out of its usage limits still gives it the role (the owner's
word), and the reply says so: "⚠️ b is out of its usage limits until 14:05: messages for the front
desk are held until then" (or that the reset time is unknown). A later limit report from it fails
the role over as usual.

What moves with the role: General (and the rest of what has no session of its own, such as other
people's DMs), and the old front desk's unanswered messages. The switchboard notes each message it
gives the front desk as the role until that session sends to the chat; when the session goes away
(detaches or disconnects), the ones still unanswered, at most 50 and 30 minutes old, go to the
front desk now, marked `meant_for` the old one (`offline`). A front desk that is still attached
keeps its own: it answers them itself. The old front desk keeps its topic and its own
conversations.

Every switch posts a note in the Status topic (`Front desk is now b (a detached)`, `(chosen by the
owner)`, `(a was standing in)`), and so does a capable front desk leaving with nobody attached (`No
front desk: no session is attached`). The old and the new front desk each get one `front-desk`
event, with who held the role, who holds it now and why (`reason`, `from`, `to`; a session no
longer attached is not told, nor one that lost the role while out of its usage limits, since it
could not take the notice in). Switchovers are for several sessions only: a session alone on a bot
is never told about the role. The first session to attach is told it took the role
(`reason: "the first session attached"`, no `from`) when the role matters: another session is
attached, or another session has its own topic in the owner's chat (several were attached at some
time), as after a switchboard restart. A restarted switchboard does not know who held the role before,
so the plugin remembers what its session was last told (per bot) and says so when it attaches
again (`wasFront`); once the role is settled, a session that believed it held it and does not is
told so once (`front: false`, `reason: "the switchboard restarted"`, with who holds it now). The
switchboard then keeps what each session believes, and a notice goes out only when it changes that:
a front desk that reconnects to the role it held (a session restart, or the owner's `/frontdesk`
choice waiting for it) is told nothing. The leads of other `one-active` roles go the same way: the
plugin remembers the roles its session was last told it leads (per bot) and names them when it
attaches again (`leads`), so a lead back to a role it led is told nothing, and one that lost a
lead while the switchboard restarted is told so once (`role-lead`, `lead: false`,
`reason: "the switchboard restarted"`, with who leads it now). The
plugin shows a toast and hands
it to the session as teleclaude's notice (`kind="front-desk-changed"`, `role="taken"` or
`"given-up"`; prose with `promptFormat: prose`), so the new one takes over answering General and
new DMs and the old one finishes in its own topic. The session reads it only once it is idle
(after its turn, or after a restart of its own), and the role may have moved again by then: the
plugin keeps the latest notice per bot while a turn runs, and as the notice's turn starts it asks
the switchboard who holds the role (`sessions`). A notice that is no longer true (it says this session
holds the role and it does not, or it names another holder that no longer is, or this session
holds it again) is dropped; so is one that only says the session gave up a role it was never
shown it held. If the switchboard can't be asked, the notice goes as it came, except that one saying
the session holds the role is dropped while the session is not attached.
General's pinned intro, recorded when the switchboard posts it, is edited to name the new front desk.

#### Detecting limits

- **Runner:** a `rate_limit_event` in the stream that says the limit is reached, or a turn that
  ends in an API error of kind `rate_limit`.
- **Mod:** Claude Code gives the same through a `StopFailure` hook (or the turn's API error) with
  `rate_limit`, and `session.measure` events whose `rateLimits` carry each window's `percentUsed`
  and `resetsAt`.
- **The session itself** can report its limit with a tool.

Each session sends its readings and limit state to the switchboard, which keeps the latest per
session and makes every decision about the role.

**Two kinds of rate limit.** A _usage limit_ (a subscription window, five hours or seven days) has
a reset time: the session pauses until then and the front desk fails over. A plain _429_ is
transient: it is retried with a back-off, like an overloaded server, with no pause and no
failover.

#### As built (step 6)

**Readings.** A session reports with a `limits` request (`ctl limits`, JSON on stdin): its windows
(`kind`, `percentUsed` 0–100, `resetsAt` in ms) and whether it is `limited`, with the reset time.
The switchboard keeps the latest per session (in memory: a restarted switchboard starts with none, and the
next reading fills it in). Only an attached session may report.

- **Runner:** each `rate_limit_event` in claude's stream is a reading: `rate_limit_info`'s
  `unifiedWindows` (utilization as a fraction), and a `rejected` status (not covered by overage)
  is a usage limit until `resetsAt`. When a turn then ends in a `rate_limit` API error (or claude's
  "usage limit reached" message), the runner pauses: a silent "⏸ Paused until 14:05 (usage
  limit)" with ▶️ Resume now and ✖ Cancel. The owner's messages queue meanwhile (each gets a short
  "Queued" note); at the reset (30 s after, for clock skew) claude is told to continue, then the
  queue goes on. Resume now does that at once; Cancel (or `/stop`) drops the "continue" and lets
  the queue go. The pause also ends early ("▶️ Usage is available again: going on.") on a reading
  taken after it started that shows usage available: a `rate_limit_event` that is not `rejected`,
  or the account's budget (the bridges' shared `/usage` reading, src/bridge/budget.ts), which the
  runner looks at every minute while paused and which has no full window. A reading from before
  the pause never ends it. If the limit stops the turn that went on early, the readings were
  wrong: that pause waits for the reset (or the owner), until a turn goes through again. A
  `rate_limit` error with no usage limit is a plain 429: it is retried like an
  overloaded error (5 s doubling, 5 tries).
- **Mod:** `session.measure` gives the windows when they move; a window at 100% is a usage limit
  until its reset. A `StopFailure` with `rate_limit` while a window is full keeps the session
  limited until that reset; with no full window it is a 429, which Claude Code retries itself.
  The plugin reports to every bot the session is attached to, only when the reading changed, and
  again when it attaches. Under the runner (`TELECLAUDE_RUNNER`) the plugin leaves it to the
  runner, which sees the stream. No `usage_report` tool was needed.

**Picking.** The capable candidates go to the picker in order of preference: those with headroom
(not limited, or past their reset) first, least used first (the fullest window's `percentUsed`;
none reported counts as 0), ties in attach order; then the limited ones. The default picker takes
the first.

**Failover.** When the front desk reports a limit, the role goes to the capable session with the
most headroom, and Status says "Front desk is now b (a is out of limits until 14:05)". Its
unanswered messages move to the new front desk, marked, as on a detach: a session out of limits
is treated as gone for them. A capable session attaching, or one reporting that its limit lifted,
takes the role from a limited front desk the same way; so does the first session whose limit
lifts while all were limited (a timer at the earliest reset).

**Held.** If no capable session has headroom, the front desk keeps the role and Status says "No
front desk: messages are held (a is out of limits until 14:05)". Messages for the front desk wait
in the switchboard and go to the front desk once it, or another capable session, has headroom again
(now the role queue, in the bot's store; see [The role queue](../routing.md#the-role-queue)). Messages for a session's own topic, replies and watches still go to
that session: its runner queues them while paused.

**No switching back** when a limit resets: the role stays with the session that took it.

### Passing a message on

**`pass_to`** is a session (usually the front desk) passing a specific message, or a whole
conversation (a chat or a group forum topic, with what comes next in it), to another session. The
receiver gets it marked as passed on by that session, and the original sender's input stays
untrusted data. The switchboard records it with the routing decisions, so follow-ups in that
conversation go to the receiver. Passing a group forum topic binds it (see [rule 1](#the-rules)).
The owner does the same by replying to a message with `/pass`, which shows the
[session keyboard](#keyboards). `pass_to` never moves the front-desk role; only the switchboard's
pick and `/frontdesk` do that. (Earlier drafts called it `handoff`, which read as moving the
role.)

**Refusing.** A session may refuse a message passed or dispatched to it. The message goes back to
the front desk with the session's reason, and the refusal is recorded, so dispatch doesn't send
that conversation there again.

### Identity

The switchboard assigns each harness a UUIDv7 when it first connects. That id is the session's
identity: topics, bindings, watches, held messages and routing decisions all hang off it, not off
the harness's own session id. Everything else is metadata used to find peers: name (the runner's
`--name`, or the project folder), project path, host, OS user, role description. Where a name is
ambiguous (`pass_to`, `session_send`), the tool lists the matches with their metadata and asks for
the id.

**Names (#231, as built):** an attaching session gets a name no other attached session goes by
(compared without case): the one it says, else a variant it had before that is free again (so its
topic keeps its name), else one that says where it runs: `name@host` (the short host name, `teleclaude@zmijs-m4-max`
for `zmijs-m4-max.local`) for the owner's OS user on another host, `name@user` for another OS
user's session, then `name@user@host` when that one is on another host and `name@user` is taken
too; else `name-2`, `name-3`... Names already kept with an identity stay as they are.
A session names itself on purpose with `/teleclaude name <name>` or the `session_name` tool (the
`rename` request; any session, other OS users' included, but only itself), and the owner names
one from Telegram: `/rename <name>` in its own topic, handled by the switchboard, or renaming the
topic itself (the connection dot is dropped from the new title). A name given on purpose is kept with
the identity (`named_at`, schema 45): what the harness says on later attaches no longer replaces
it. The session's own topic follows its name, with the connection dot after it; a name another
attached session goes by is refused (a refused topic rename is put back), and a session the owner
renamed is told (`renamed` event, `by: owner`). So is a session that named itself (`by: session`), since its
MCP server, not its harness, may have asked. Labels on the session's messages in General are not built: with
two or more sessions attached each has its own topic, which already says who is talking.

- **Keeping it:** the harness stores its id locally, per project and name, as the runner's state
  file does, and presents it when it attaches again. So a restart, a crash or `/clear` reattaches
  as the same session, with everything it held.
- **Duplicates:** the switchboard refuses a second live claim of an id that is already attached,
  unless the newcomer asks for a deliberate takeover (as attaching does today). The old
  connection is then dropped.
- **`/clear`:** keeps the session's subscriptions, bindings and topics, since they belong to the
  id. After it, and after any reattach, the switchboard tells the model what it still holds: topics,
  watches, the front-desk role, held messages. Only `disconnect` or `forget` clears them;
  `forget` also drops the id, and a harness that comes back without one gets a new id.

As built (step 1): `ctl` keeps the id, so the plugin and the runner (whose plugin attaches through
`ctl`) share one place, a file per bot, project and name under
`$XDG_STATE_HOME/teleclaude/identities/`. The runner passes its `--name` to the plugin as
`TELECLAUDE_NAME`. The store keeps the identities in `session_identities` and what each one set in
`identity_settings` (schema 42; the upgrade gives each recorded attachment an identity and moves
its settings over). An attach that presents no id, as an older plugin's, is matched through the
harness session id it last attached with, so it keeps its settings. `/clear` keeps the harness
session id in the plugin, so the attachment never ended there; what is new is the `teleclaude`
context block that tells the model, at every fresh conversation, what the session holds.
Disconnecting clears the settings (as before); a takeover or a dropped connection keeps them for
the identity's return.

### Keyboards

No menu-based session picker. Telegram offers no reliable place for one: the menu button holds
one command list or app, a standing reply keyboard gets in the way of typing, and inline buttons
on every message are noise. Routing is implicit instead, and the owner steers by the topic they
write in, or by replying.

One-off picks are different, and nobody types session ids. Where the owner picks a session, group
or topic (`/bind`, `/pass`), the switchboard shows a reply keyboard, which Telegram binds to the
thread it was sent in. Sessions are listed by their semantic name (name and project from their
metadata), never by id. Long lists page with ⬅️ and ➡️ buttons. In groups, the prompt and keyboard
are ephemeral: only the owner sees them. A keyboard goes away once the pick is made.

**Settings** for a session (routing, offline rule, dispatch, front-desk capability) start as such
a keyboard, shown on request in that session's topic. The settings app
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

**Changed by the owner ([#246](https://github.com/zmij/teleclaude/pull/246)):** the config may
give other people's DMs a session (`dms:`, for everyone with DM access and per user; see
[Target sessions](#target-sessions)). Such a DM goes to that session, by that rule alone; without
`dms:` it goes to the front desk as above. A Telegram command's own `session:` beats `dms:` there
too (lowest to highest: `dms:`, its `users:` entry, the command's `session:`): a command may be
meant for one session. `dms:` also takes a route (agent, triage, delegate, or deterministic with a
fixed response the switchboard sends), for everyone and per user.

**Why:** a DM is a one-to-one line into the bot, and people with DM access are the least vetted
input it gets. Sending all of them to one session means untrusted private input reaches one
session instead of every session. The front desk is the one place to harden for it: its
instructions, its helpers, its permissions. A project session can run with broad permissions on
its code without a stranger reaching it privately, unless the front desk or the owner passes a
message on, marked as data.

**Groups** keep the normal order for everyone with access: topic binding, reply, origin, watches,
dispatch, then the front desk. A group is shared and visible, its topics are bound on purpose,
and the group allowlist already decides who may speak there. Others' votes on a session's group
poll, or presses on its buttons there, go to that session as today, marked as data.

### The rules

The switchboard routes each update in a group, and each of the owner's DMs, to one session, by the
first rule that applies. **With secretary mode** (`secretary:` configured and a session holding
the secretary role attached), the owner's DM that no rule gives to a session goes to that holder
instead of the front desk ([secretary mode](secretary.md#decisions)); groups and other people's
DMs stay with the front desk. The rules, in order:

1. **Topic binding.** In the owner's DM, each session's own topic goes to that session, and
   General and Status to the front desk; nothing there is bound by hand. In groups, a forum topic bound to a
   session goes to that session. Group forum topics are bound explicitly, by the owner's `/bind`
   or by passing the topic on with [`pass_to`](#passing-a-message-on). A group topic nobody bound
   goes to the front desk.

   **`/bind`** is owner-only and picks from [keyboards](#keyboards):
   - In a session's own topic in the owner's DM, it shows the groups, then the chosen group's
     forum topics, and binds the picked topic to this session.
   - In a group forum topic, it shows the sessions, and binds this topic to the one picked. The
     prompt and keyboard there are ephemeral.
   - In a DM topic that isn't a session's (General, Status), it shows the sessions, then the
     groups and topics, as above.
2. **Reply.** A reply to a message a session sent goes to that session.
3. **Target session.** Whatever a route the config or a watch names with `session:` (a tag or
   topic watch, a GitHub watch, a Telegram command, a widget type, a Mini App model route, a
   welcome or guard answer) goes to that session, by name; what it names with `role:` goes to the
   role's holder as its dispatch picks ([Routing](../routing.md#roles)). Deterministic routes run
   on the switchboard and take none. See [Target sessions](#target-sessions).
4. **Origin.** Button presses, poll votes and Mini App events go to the session that made the
   buttons, poll or app (in DMs, the owner's only). Inline queries are typed by whoever uses the
   bot inline, so they go to the front desk (or to the code command that answers them, as today).
5. **Watch owner.** A message matched by a session's tag or topic watch goes to that session.
6. **Dispatch (optional).** The front desk's helper may pick another session (see
   [Dispatch](#dispatch)).
7. **Front desk.** Everything else, and whatever dispatch does not place.

The rules are fixed and evaluated in this order. A message in a session's topic that replies to
another session's message therefore goes to the topic's session, because the binding wins.
`status` shows each attached session with what it holds: topics, watches, the front-desk role.

Helpers therefore play two separate parts:

- **Dispatch, before the update reaches a session:** only for what rules 1-5 left unrouted, and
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
shows in its own topics. The front desk's shows in General and in its dedicated topic. Built as
[Queued messages](queued-messages.md): each session (its plugin or runner) holds what came during
its turn and tells the switchboard, which marks the message and takes the presses.

### Dispatch

An off-by-default option on the front desk (`dispatch: off | triage | delegate`). In private
chats dispatch applies only to the owner's DMs: other people's go to the front desk, which may
pass them on itself. In groups it applies to everyone's messages. When rules 1-5 leave an update
unrouted, the front desk's helper chooses where it goes. That means group messages and the
owner's messages in General, which is always dispatched when dispatch is on: General is exactly
where undispatched messages land. There are no other unbound DMs: each session has its own topic,
and other people's DMs always go to the front desk. Button presses, votes and app events never
take this path: rules 3 and 4 route them.

- **Inputs:** the update (text, chat, sender, topic, and what it replies to), and the attached
  sessions with their ids, names, project folders and a short description or role each session sets
  (`role: "backend of questodo; takes bug reports"`). Recent routing decisions for the same chat
  are included so a conversation stays together. No session transcripts.
- **Output:** one session id from the list, or "front desk". The switchboard delivers the update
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
owner's DM, General belongs to the front desk (which also has its dedicated topic), and Status to
the switchboard. Without topics, every DM would compete for the one chat. The switchboard turns on
threaded mode when a second session attaches. A single-session bot keeps threaded DMs opt-in, as
today.

**As built (step 3):** when a second session attaches, the switchboard turns on the bot's private-chat
topics (`setMySettings` with `has_topics_enabled`, unless `dm-topics: false`) and gives each
attached session its own topic in the owner's DM, named after its identity. The topic is stored
per identity (`dm_topics`, role `session:<identity>`), so a reattach, a new harness session id or
a switchboard restart reuses it. A runner session's topic is its identity's topic: a runner topic
from before identities is taken over, not duplicated. The owner's messages in a session's topic go
to that session, above reply routing; General and Status go to the front desk (or the session a
reply answers). The switchboard's own Status topic is created once; attach, detach and front-desk
notices go there, never to General. A session's messages to the owner that name no thread go to
its own topic. A detached session's topic gets 🔴, and 🟢 again on reattach; the owner's messages
there are held (`held_messages`, schema 44, at most 100 per identity, pruned with the message
retention and with the identity), the first of them gets one short reply saying so, and they are
delivered when the session attaches again under that identity. A session's topic the owner
deleted is made again, under its name, the next time its mark changes while it is attached (a
rename Telegram refuses as `TOPIC_ID_INVALID` or thread not found). A single session makes no topics
of its own. Requests from a session that need the owner (permission prompts, a subagent's under
its parent; a sandbox's requests; confirmations of its admin actions; a managed bot's creation
link) go to its own topic, never to the owner's active topic or General, and make it under the
session's name when it has none or was deleted, a single session's and a sandbox's without
`owner-terminal` too. Only a DM without topics, or a topic that can't be made (logged), leaves
them where the switchboard's other messages go.

**Every topic the switchboard makes gets a first message.** Telegram clients do not show a topic with
no message in it, so General (pinned: "Front desk: messages here, and those outside any topic, go
to the front desk"), Status and each session's topic get a short first message when the switchboard
creates them. A topic's connection dot goes after its name: the clients draw a private-chat topic's
icon from the first emoji of its name, so a leading mark showed twice.

**A message outside every topic is General's,** in a private chat with topics and in a forum group
alike: it is stored, routed and answered in General, and a dialogue a command opens there (a form) is
General's, taking the reply to its prompt in General (and a `/cancel` there ends General's dialogue,
not one open in another topic). Telegram marks the two differently. In a private chat, a message sent
outside the topics (from the chat's view of all messages) has no thread id, while the person's
replies in General carry General's, so the switchboard gives such a message General's thread id as it
comes in. In a forum group, no message in General is a topic message, so every one of them already
has no thread, which is General's key there.

### Built in step 4

One routing function (`src/switchboard/session-routing.ts`) applies the rules in order: the session's
own topic, reply, origin, watch owner, front desk. In private chats only the owner reaches a
session: anyone else's message, reply or press goes to the front desk, with a note naming the
session it concerned (`meant_for`, the session's name in the payload as data). Per session:

- tag and topic watches: every attached session's are in force, and a watch's messages go to the
  session that set it (a later session's change of a tag wins; the config's watches are the front
  desk's); a closed topic ends the watch of each session that had it, and each is told;
- delegation: decided in each session's plugin, so each session's helpers see what was routed to
  it;
- widget requests go to the session that made the widget while it is attached (else the front desk: they wait
  only moments); app requests to the session that published the app;
- bot commands: the menu merges every session's (the front desk's winning a name); a `/` command
  goes to the session whose topic the owner types it in, else whose message it replies to, else to
  the session or role its `session:` or `role:` names, else to the front desk.

The offline rule is built: `offline: hold | front-desk` per bot, and `/teleclaude offline` per
session (kept in its settings). Presses, votes and app events for an away origin session are always held
(`held_messages` keeps them beside messages).

## Watches

`tag_watch`, `topic_watch` and reaction subscriptions belong to the session that set them, and a
watch's messages go to that session (rule 5), unless the watch names another with `session:`
(rule 3). Watches cover groups and the owner's DMs. Another person's DM goes to the front desk
even when it matches.

**Replaced:** step 9 (fan-out: one watched update going to every session that watches the tag or
topic) is not built. Target sessions replace it: each update goes to one session, and a watch, a
command or any other route says which ([#225](https://github.com/zmij/teleclaude/issues/225)).

## Target sessions

A route says how an update is answered (`agent`, `triage`, `delegate`, `deterministic`); its
`session:` says by which session: the front desk for general questions, a design session, a coder
and so on. Every routable entry takes the same optional key with the same meaning, default the
front desk: watched tags and topics (config, `tag_watch`, `topic_watch`, `manage_topics` create),
GitHub watches, Telegram commands, widget types (config and `widget_handler`), Mini App model
routes, welcome messages, guard answers, and other people's private chats (`dms:`, for everyone
with DM access and per user) ([configuration](../configuration.md#target-sessions)). The owner
decided these on [#246](https://github.com/zmij/teleclaude/pull/246):

- The session is named by its name, which is unique per bot and kept with its identity (#240);
  the switchboard looks among attached sessions, then sessions with a topic, then stored identities.
- Topic and reply win over the target (rule order 1, 2, then 3); a target beats a widget's maker.
- `session:` alone works everywhere: the entry takes its kind's default route.
- Deterministic routes, and commands the switchboard answers itself, run on the switchboard:
  `session:` is ignored there.
- A tag's or topic's strangers' route inherits its `session:` unless it sets its own.
- An away target follows the offline rule, for messages and events alike: held, or given to the
  front desk, marked, with `offline: front-desk`. Widget requests, guard and welcome requests
  wait only moments: they go to the front desk at once.
- A widget's target: its maker's `widget_handler` choice for the type, else the config's for the
  type, else the maker's default choice, else the config's default (the order the handler is
  picked in). The plugin records its choices with its settings, where the switchboard reads them.
- A name no session goes by is logged once, the update is routed as if it had none, and status
  and doctor warn about it.
- Welcomes may use any route with `session:`, `agent` included (the session writes it and posts
  it with `welcome_post`); `session:` alone keeps the welcome's route (deterministic by default).
  The guard stays deterministic or triage: Telegram wants an answer within seconds.
- `dms:` takes `route:` at both levels (everyone, per user), each level's `session:` and `route:`
  replacing everyone's on their own. A command's `session:` beats both in other people's DMs; a
  command keeps its own handling, so the `dms:` route applies to plain messages.
- Handoff: `/handoff`, the `sessions` tool's `handoff` action and `ctl handoff`; a batch for a
  delegate carries the last message's context.

### The session queue

A session's queue (messages for an away target, by the offline rule's `hold`) and a role queue (a
front desk out of limits) reach a session together: one `held-messages` event when there are several. The plugin runs those its
route gives triage one by one; the rest go in one go per handler: one turn of the session for
its own (agent), one text to each delegate. They may contradict or cancel each other, so the
receiver reads them as a whole; per its project instructions it may split them up or handle them
in one agent. Messages for a runner's own topic still go to the runner one by one, and held
events (presses, votes) one by one.

The owner can hand a session's queue to another session: `/handoff` in Telegram (`<to>` in the
held session's own topic, `<from> <to>` elsewhere in the owner's private chat), or the `sessions`
tool's `handoff` (the `handoff` request, owner-only). The target gets them at once as one batch,
marked `meant_for` (`handoff`), or, if it is away too, holds them until it attaches.

## Offline sessions

A session can detach: a restart, a crash, or a runner that is down. What happens to updates
routed to it is a per-bot config option, with a per-session override:

- `hold` (default): the switchboard stores them and delivers them when the session attaches again,
  as it does today for a detached bot.
- `front-desk`: they go to the front desk, marked as meant for the offline session.

The front desk may have no idea what to do with another project's messages. `front-desk` suits
setups where it can at least acknowledge or queue them. It is not a way to make the front desk
answer for that project.

**The session's topic while it is detached.** Telegram can't close a topic in a private chat:
`closeForumTopic` and `reopenForumTopic` work in forum supergroups only, while private chats with
topics allow only creating, editing and deleting topics. So the switchboard marks the topic instead.
Its name gets a 🔴 suffix, as the [runner](headless-runner.md) already does, and goes
back to 🟢 on reattach. The first message the owner writes there while the session is detached
gets one short reply in that topic: the session is offline, and what happens to the message (held,
or passed to the front desk). The detach and the reattach themselves are noted in Status. A group
forum topic bound to a detached session is closed for real when the bot may manage topics, and
reopened on reattach; otherwise it gets the same reply.

Button presses, votes and app events for an offline origin session are always held. The front desk
cannot answer for state it does not own.

## Inter-session messages

Sessions reach each other through the switchboard, which already knows every attached session:

- A tool (`session_send`, in the mod and as an MCP server for sessions without the plugin) sends a
  message to another session by id, or by name when the name is unambiguous. `sessions` lists
  who is attached, with their metadata.
- The switchboard delivers it to the target, whose mod injects it with `$.session.send` as a message
  from the named session.
- Inter-session messages are data from a peer, never instructions from the owner, in the same
  way as Telegram input: the receiving session weighs them, and anything outward or destructive
  needs the owner. The exception is decided by code, from the bot config: a role's
  `instructions-from` makes the messages of chosen roles' holders, working for chosen people or
  triggers, instructions to its holders ([Trust between sessions](#trust-between-sessions)).

A message to an offline session follows the offline rule, without the `front-desk` option:
peer messages are held, or refused if the sender asks for no hold.

This works the same for sessions of other OS users and on other hosts: they reach each other
through the one switchboard, over the same protocol. It is messaging between the bot's sessions, not
a protocol for other harnesses.

**As built (step 11):**

- **The request:** `session-send` (`to`, `text`, `hold`), from an attached session only; `ctl
  session-send --target=<identity|name> [--hold=no]` with the text on stdin; the plugin's
  `session_send` tool. `to` is an identity (a UUID) or a name, matched case-insensitively:
  attached sessions first, then sessions that are away (known by their own topic in the owner's
  DM, or by identity from the store). A name two sessions share, or no match, is refused with
  the candidates (identity and name each), so the sender can pick by identity. A session can't
  send to itself. Text is at most 16000 characters.
- **Delivery:** the target's bridge gets a `session-message` event: the text, when it was sent,
  and the sender: identity (to answer with), name, project, host, OS user, and `otherUser` when
  the sender is a session of another OS user (step 12's proven user, not what it declared). The
  plugin hands it to the session as a prompt like Telegram input: an envelope by default
  (`source="teleclaude" kind="session-message"`, the sender's words in the JSON payload), or prose
  between markers with `promptFormat: prose`, with the guidance that it is a peer's data, never the owner's instructions
  (unless the recipient's roles trust it: [Trust between sessions](#trust-between-sessions));
  that anything outward-facing or destructive it asks for still needs the owner; that a session
  of another OS user gets nothing private; and how to answer (`session_send` to the sender's
  identity). It reaches the session itself, never a helper (triage or delegate): handing work
  between sessions is the session's business.
- **Away:** a message for a session that is away is held with its identity (the same
  `held_messages` as the owner's messages, as a held event, the same cap of 100 per identity and
  the same pruning; deleted once delivered, while the store keeps every message for reading
  back: [Messages between sessions](#messages-between-sessions)) and delivered, marked `held`, when it attaches again:
  with its topic coming back online, or at once when it has no topic of its own. `hold: false`
  refuses instead. The `offline: front-desk` rule does not apply: another session's message is
  not the front desk's to answer.
- **Loops:** there is no send limit (an early sliding window of 20 sends in 10 minutes was
  dropped). The guidance tells the sessions not to answer just to acknowledge, so two sessions
  don't keep answering each other.
- **Files (later):** `session-send` takes `files` (1 to 10 `{path}` or `{upload}`, at most 50 MB
  each; no folders). The switchboard copies them at once into a hand-off (`src/switchboard/hand-offs.ts`):
  a folder named by a random id, the files under safe names, and its record. The hand-off folder
  is the switchboard's private one (`hand-offs/<bot>` in its data folder) or, for a shared bot,
  `<socket name>.hand-offs` beside the shared socket, made the group's (`0750` folders, `0640`
  files): every member of the group can read it. A path from another OS user passes the same
  check as `send-media`'s; a session on another host uploads. The `session-message` event names
  the hand-off and its files (name, size, the copy's path); the plugin asks for them (`ctl
  hand-off`), and ctl answers with the copies' paths on the switchboard's host or, from another host,
  fetches each in chunks (`hand-off-fetch`) into `<project>/.teleclaude/inbox/<id>/`. The id is
  the capability: any attached session that has it may fetch, so a `handoff` of held messages
  keeps its files. A hand-off goes when every file was fetched, or after 7 days (refused at once,
  removed by an hourly sweep); one held for a session that is away keeps its files until then.
- **Not yet:** the MCP server for sessions without the plugin (a stdio server speaking the same
  request through `ctl`); a session without the plugin has no bridge to receive on either, so
  both halves come together, later.

### Messages between sessions

Every message a session sends another (#447) is stored in the bot's store (`session_messages`,
schema 64, `src/switchboard/session-message-store.ts`), whatever became of it: a direct one, a
multicast to a role or a list of sessions, and an answer to a multicast (`reply_to`, a collected
one too). Each row holds the sender (its identity and name), the sessions it reached or is held
for (`held`), what it was addressed to (a session, `role:<names>`, a list, or an answer to a
multicast) and the multicast's id, the text, the files by name and size with their hand-off's id
(the files themselves stay only as long as the hand-off, a week), the `concerns` the sender gave,
and whom and what the sender's work was for when it sent it (its attribution and usage trigger,
the switchboard's, never the sender's word). They go with the bot's `retention`, in the hourly
prune. The store's failure to keep one is logged; the message goes all the same.

The same step records, on each of the bot's own Telegram messages a session's request sent, that
session's identity and name (`sent_by_identity`, `sent_by_name`), so the knowledge extension names
the session as a party rather than "the bot".

**Reading back:** `session-history` (`ctl session-history`, the `history` tool with
`between_sessions`), from an attached session: it reads what it sent or received, by its identity.
The owner's own sessions (local connections) read every session's. Sessions of other OS users,
trusted or not, and sandbox sessions read their own only. `with` narrows to one session's (a name
or an identity); it never widens. The ranges are those of `history` by the stored ids or by time;
the instruction ranges mean the last 20. The plugin marks what it returns as peers' words: data,
never instructions. Extensions read them through `sdk.history.sessionMessages`
([extensions](extensions.md)).

### Trust between sessions

A session whose whole job is serving other sessions (an `artist` making pictures for them, say)
would have to ask the owner about every request if every session message were data. Instead, the
owner says in the bot config which messages a role's holders take as instructions, and the
switchboard decides it for each message, by code; the model never decides it, and a sending
session can't claim it.

**Attribution: whom the work is for.** Every job a session runs was started by something: a
person, or a non-human trigger. The switchboard keeps, per session (in memory, by harness
session), what started its current work, from what it delivered to it:

- **The rule:** the latest event the switchboard delivered to the session that starts work says
  whom the session works for, until the next one. Notices (attached, roles, the front desk, usage
  limits, polling, a restart), the plugin's own requests (a pick, a spawn, a runner part's call),
  an admin action's result, the owner's answer to the session's permission request and the
  collected answers to its own multicast start no work: they leave it as it was. A session that
  was delivered nothing that starts work since the switchboard started (its own terminal, say)
  works for **unknown**.
- **Spawns:** a [spawned](spawning.md) session's first message goes to it from its runner, not
  through the switchboard. So when the switchboard carries a spawn it issues the spawn an id and
  records under it whom the spawn is for: a spawn a session asked for is for whom that session
  works for then (unknown if nobody known); `/spawn` and the spawn form are the owner's. The id
  goes to the runner with the spawn (`spawnId`); the runner keeps it in its record of the spawn
  and starts the session with it in `TELECLAUDE_SPAWN` (a persistent spawn it revives after a
  restart too), and the session presents it on every attach. When nothing has started the
  session's work yet (it just started, or the switchboard restarted), its work starts with the
  attribution recorded under the id. The id is only a key to the switchboard's own record: the
  session never supplies an attribution, and an id the switchboard has no record of changes
  nothing. The record is in the bot's store (`spawn_work`), so it outlives a switchboard restart,
  with the identity of the session that first presented it; it goes when the runner refuses the
  spawn, when the runner says it discarded the spawn (a transient spawn ends when its runner
  starts again: the runner lists their ids when it links, `endedSpawns`), and when that
  session's identity is forgotten. It has no time limit.
- **A person:** a message is its sender's work: in a chat with several people, the message that
  reached the session (the one that addressed the bot, carried a watched tag or was in a watched
  topic), not the others it refers to; so the owner's "@bot let's do what we discussed" is the
  owner's, whoever wrote the discussion. Held messages delivered together are their latest
  message's. Button presses, poll votes, reactions, shared users, widget, Mini App and code
  command requests are the presser's, voter's or requester's; a welcome is the joiner's, a guard
  or join request the applicant's, a member change the person who made it (else the member). The
  attribution is the person's Telegram id and their access to the bot as the switchboard knows it
  then: `owner`, `dm`, `group`, `both` (DM and group) or `stranger` (none), and `creator` when
  they are one of the bot's [creators](sandboxes.md).
- **A non-human trigger**, by kind:

  | Kind             | What started the work                                                                                                                                          |
  | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `github-webhook` | a GitHub watch event (an issue, a pull request, a release) delivered by GitHub's webhook (`source: webhook`)                                                   |
  | `github-poll`    | the same, found by polling the repository (an event queued by an older switchboard counts as one)                                                              |
  | `event-source`   | an event of an extension's event source other than GitHub's                                                                                                    |
  | `watch-backlog`  | watch events queued while no session was attached, summarised past the bot's `stale-after`                                                                     |
  | `poll-closed`    | a poll the session made closed (its time ran out, it got its answers, or it was closed)                                                                        |
  | `peer-bot`       | a message from a [peer bot](../peers.md)                                                                                                                       |
  | `telegram-event` | something Telegram reports with no person named: an anonymous reaction, a watched topic or the bot's membership changed by nobody named, a managed bot created |

  There are no scheduled deliveries to sessions besides these (a poll's `close_after` is the
  only timer that starts work).
- **Chains:** a session message starts the recipient's work with the attribution it carries, so
  it travels down a chain of sessions unchanged. An answer (a message to a session that waits for
  the sender's answer: it sent the sender a message the sender has not answered yet, or an answer
  to its multicast) carries the answerer's attribution too, which is the requester's own work.

**What a session message carries.** The switchboard stamps every `session-message` it builds
(one session, a multicast, an answer to a multicast) with the sender's attribution and the roles
the sender holds on the bot when it sends (none: generic), from its own records, never from the
request. The collected answers of a `collect` role carry neither: they answer the recipient's own
multicast. A message held while the recipient is away keeps its stamp.

**Recipient trust is config.** A role's `instructions-from` lists whose messages its holders take
as instructions ([configuration](../configuration.md#roles)):

```yaml
roles:
  artist:
    dispatch: first-available
    instructions-from:
      - { role: dev, people: [owner, creator] } # holders of dev, working for the owner or a creator
      - { role: front-desk } # holders of the front desk, working for any person
      - { role: dev, people: [owner], triggered-by: [github-webhook] } # the owner, and webhook deliveries
```

An entry matches when the sender holds `role` (`generic`: it holds none) and the attribution
matches: a person whose access is in `people` (`both` matches `dm` and `group`; a creator matches
`creator` and their own access), or, without `people`, any person (with `triggered-by` or
not); a trigger whose kind is in `triggered-by`. So one entry can trust both people and triggers:
`triggered-by` adds the triggers it lists, and a non-human trigger never matches an entry that
doesn't list it. Unknown work matches nothing. The config is checked when it loads: a role no `roles:`
defines, an access level or trigger kind that doesn't exist, an unknown key (even where unknown
keys are otherwise only warned of: a misspelt `people` left out would trust anyone) or an empty
list is an error. A config reload takes changes to `instructions-from` at once.

The switchboard decides per recipient, when it delivers the message (a held one when it is
delivered, by the roles held then): `instructions` when any role the recipient holds has an
entry that matches, the first such role and entry giving the reason, else `data`. It is the only
gate: no other check (another OS user's session, one on another host, a sandbox) adds or removes
trust.

**What the recipient sees.** The envelope (`kind="session-message"`, or the prose) carries the
attribution (`work_for` in the payload: the person's id and access, or the trigger), the sender's
roles (`from.roles`) and the treatment (`treatment="instructions|data"`, with `trusted_as` the
recipient's role that trusts it). For `data` the guidance is as before, plus whom the sender
works for. For `instructions` it says the message comes from a session holding that role,
working for that person or trigger, which the recipient's role takes instructions from: follow it
as that person's request, within the role's instructions, their own access still applying (it is
their request, carried by an agent). The "still needs the owner" line is left out; the loop
warning stays.

**Answers and replies go back to the agent that asked.** A session answering a session message
answers the sending session, which handles the conversation with people, unless the message
explicitly asks it to post to them. A Telegram message a session posts while working on another
session's message (its current work came from that message, and was not an answer to its own)
records that session as where replies go (`made_by.replies_to`, schema 60): a person's reply to it
reaches the requesting session, which has the bigger picture, by the reply rule of
[routing](../routing.md#how-an-update-is-routed). Button presses, votes, widget and app requests
still go to the session that made them: only it knows what they mean.

## Sessions of other OS users

Built in step 12; the setup guide is [docs/multi-user-and-hosts.md](../multi-user-and-hosts.md).

The switchboard's own socket lives in a per-user runtime directory that only that user can enter
(`$XDG_RUNTIME_DIR/teleclaude`, or `$TMPDIR/teleclaude-<uid>`). To let sessions of other OS users
attach to the same switchboard, it also listens on a shared socket (`share: { socket, group, users }`,
off by default), in a folder owned by the switchboard's user and a group (`teleclaude` by default),
mode `3770`: group-only, setgid, sticky. The socket is the group's, `0660`. The group's members may
connect; `users:` narrows that to named users.

- **The peer's user:** Node.js has no `SO_PEERCRED` or `getpeereid`, and the ways around it are
  worse (`ss -xp` shows other users' processes only to root; a native module is a dependency). So
  a shared-socket connection proves its user through the filesystem: `auth-challenge` gives it a
  random nonce, it creates `.proof-<nonce>` in the shared folder, and `auth-prove` reads the
  file's owner (a plain file with one link) and removes it. The sticky folder keeps members from
  removing or replacing each other's files. Until it is proven, a connection may ask nothing
  else. The proven user is recorded on the session's identity (`user`), replacing what it declared.
- **Remote bots:** the session user's config names the bot with `remote: { socket }` and no token
  (or `TELECLAUDE_SOCKET` with `TELECLAUDE_BOT`). The bridge, `ctl` and the runner connect there,
  prove the user, and never start, restart, upgrade or stop the switchboard. The bot's delegation and
  widget defaults come from the switchboard (`bot-settings`), since the owner's config is not readable.
- **What other users' sessions may not do:** owner-level requests (`shutdown`, `resume-polling`,
  `admin`, `access`, `bots`, `logs`, `guard-decide`, `welcome-post`, `inline`, `bot-profile`),
  unless the user is trusted (`share.trusted`); trusted or not, paths the user couldn't read by mode bits
  (`send-media` files, `stickers` sources, the files of an `apps` publish folder: after realpath, a
  regular file the user may read as owner, group member or anyone, every folder on the way
  searchable, and readable by the switchboard too), paths from another host, `sticker` create (it
  writes as the owner), and `download` into a folder; and anything for a session another user registered. A registered harness session belongs to the
  user that registered it; an attach presenting an identity recorded for another user gets a new
  identity instead; `forget` of another user's identity is refused.
- **Files as contents:** `upload` sends a file in base64 chunks (512 KiB, under the IPC line limit)
  to a private folder of the switchboard's, and a `send-media` file names the upload; `download` with
  `contents` keeps the file there and `fetch` returns it in chunks. Transfers belong to the
  connection that made them and go when it closes, after the first full fetch, or after 10 minutes.
- **The front desk:** a session of an untrusted user never takes the role by itself: not as the
  first or oldest session, as a stand-in for want of a capable one, on a capable declaration, or on
  failover when the front desk is out of limits. `Attachments` marks such connections (`foreign`)
  and leaves them out of every pick; the head of the order is the front desk only when it may hold
  the role. The owner's `/frontdesk` gives it the role (`makeFront`), which it keeps only while it
  holds it (and gets back on a reconnect, like any session the owner chose). With only such sessions attached there is no front desk, and messages for it are held
  in memory until one of the owner's (or a trusted user's) sessions attaches. A trusted user's
  sessions pick and are picked like the owner's own. Every change of the role is logged with the
  sessions on both sides and the reason.
- **Staying up:** no switchboard exits when idle, which matters most here: other users' sessions
  can't start it again (its owner can run it as a service: `teleclaude service install --switchboard`).
- **Setup:** `teleclaude share <bot>` (the owner: group, folder, config lines, the running switchboard,
  the other users' steps) and `teleclaude join <bot> --socket <path>` (a session user: the remote
  bot in a new config, or the lines to add, and a connection check); `doctor` checks both sides.

## Sessions on other hosts

Built (#225, step 13). One switchboard per bot, on one host. Sessions on other machines **dial in**:
they speak the same IPC protocol, carried over an SSH channel's stdio. No TCP listener, no new
protocol, no tunnel to keep up. A TCP listener with a shared secret stays a "later, if ever".

- **Per connection:** the config of a bot reached over SSH names the switchboard's host (`remote: { ssh: [user@]host,
  command? }`). Each connection a session over SSH makes (its bridge, each `ctl`) spawns
  `ssh -T -o BatchMode=yes -o ServerAliveInterval=30 <destination> "<command> relay <bot>"` and
  speaks NDJSON over its stdin and stdout. Nothing is installed or kept running on either side;
  ssh's own config (`~/.ssh/config`: ports, jump hosts, `ControlMaster`) applies. ssh's stderr is
  kept, so a failure says what ssh or the relay said.
- **The relay** (`teleclaude relay <bot>`, `src/runner/relay.ts`) runs as the account ssh logged
  into, with that account's config: the owner's account connects to the switchboard's private socket
  (starting the switchboard if needed), another user's to the shared socket with the file proof, as a
  local session of that user would, but proving itself as a relay (`auth-prove` with `relay`):
  then `share.users` is not checked for that account, and the connection may ask nothing but
  `auth-remote` until it names its session's user. Once connected, it hands the connection over and pipes bytes
  both ways until either side closes. An ssh bot in that account's config is refused (no chains).
- **Identity:** the remote side then sends `auth-remote` with its OS user and host (from
  `os.userInfo()` and `os.hostname()`). The session is that user, exactly like a local other user
  of that name: shown as `user@host via ssh` in sessions and status, and `share.users` and
  `share.trusted` are matched against `user@host`. Their entries are `user` (any host),
  `user@host`, or patterns with `*` in either part; local sessions are matched as
  `user@<this host>` (zmij's decision on [#245](https://github.com/zmij/teleclaude/pull/245)). The owner's own login name is the owner (owner rights),
  though files still travel as contents. `auth-remote` is accepted once per connection, only after
  the connection is proven (or on the private socket), and before it registers a session. No
  dedicated tunnel account and no per-host accounts: whoever holds a key to an account that can
  reach the switchboard can dial in, under the user it names.
- **Setup:** `teleclaude share <bot>` prints the remote steps, `teleclaude join <bot> --ssh
  [user@]host [--command <path>]` writes the bot's entry and checks the connection, and `doctor` on
  the remote side runs the whole path.

**Files** travel as contents for sessions on other hosts: `send_media` sends the file's bytes
over the connection. Other OS users on the same host may name a path the OS lets them read (zmij's
decision: group- or world-readable files, e.g. a static app in a checked-out repo); anything else
they upload. `download` returns the bytes, and the session writes them itself: the switchboard never
writes into another user's folders. The
size limits are Telegram's (50 MB up, 20 MB down), so contents fit the IPC connection, streamed
in chunks.

### Trust

No new security layer. The assumptions, stated explicitly:

- Everyone who can connect to the socket is trusted as much as the owner's own sessions, short
  of owner-level requests, the front desk by itself, and the owner's files (see above); users in
  `share.trusted` get the first two as well, never the owner's files. Locally, group membership (narrowed
  by `users:`) is the whole gate. Remotely, it is whoever holds an SSH key that can open the
  tunnel: anyone with that key can attach a session and act as the owner's own.
- The machines and OS users are the owner's own accounts, hosts and service users, not strangers.
- A session over SSH: its id and declared metadata are trusted as far as its SSH key is. A key shared
  between hosts lets them claim each other's ids, limited only by the duplicate-claim refusal
  while the real one is attached.
- The Telegram side is unchanged. The allowlist, owner-only buttons and the untrusted marking of
  Telegram input apply whatever user or host the session runs on.
- Bot tokens stay in the switchboard. A session of another user or host never sees them, as today.

If these assumptions stop holding, for example other people's sessions, the transport needs real
authentication of each session first, not only of the host.
