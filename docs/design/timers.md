# Timers

Status: steps 1 (session timers), 2 (action timers) and 3 (code timers) built. The guide is [Timers](../timers.md).

## Why

A session promised to close quiz polls at 20:30, restarted at 19:23, and its timer died with it.
Timers a session keeps in its own process don't survive the session. The switchboard outlives
sessions, has a store, and already keeps time for [scheduled jobs](../jobs.md): it keeps timers.

## Steps

1. **Session timers**: one-shot and recurring timers a session sets, fired back as an
   event to the session that set it, or where it routed it.
2. **Action timers**: a timer that carries a fixed action the switchboard does itself when it
   fires (close a poll, send a prepared message, unpin a message), needing no session.
3. **Code timers**: command and job programs set timers through the command SDK; when one fires,
   the program is run again with a timer event.

## The store

One table, `timers` (schema 62, `src/switchboard/timer-store.ts`): the id, the setter's key
(`session:<identity>`, or `code:<command|job>:<name>` for a program's), the optional name (unique per setter), when it fires next (`due`), when it
was set and last fired, and the rest as JSON (`spec`): who set it, when (`at`, or `cron` and
`timezone`), its note and its route. The later steps add fields to the JSON, not columns.

## The clock

There is one clock, the scheduled jobs' (`JobClock`, `src/switchboard/jobs.ts`), and it has two
sources: the config's `jobs:` (as before) and the timers in the store. With config jobs it wakes at
each minute, as before; with timers it also wakes when the soonest is due (`next()` of the store,
at most an hour ahead, to look again), and fires every timer due by then, the earliest first.
`Timers` (`src/switchboard/timers.ts`) only sets, lists and cancels them in the store, and tells
the clock (`rescheduled`) so it sleeps until the new soonest. The store's `due`, `next` and
`remove` follow welcome's durable deletes (`welcome.ts`, `scheduleDelete`). A one-shot can't be a
config job's minute match: it fires at its own time, to the second.

"When it last fired" has one home per source: `job_runs` for config jobs (unchanged), the timer's
own row (`due`, `fired_at`) for timers.

**Jobs made at runtime** ([guide](../jobs.md#jobs-made-at-runtime)) are not a third source but more
entries in the jobs' map: `StoreJobs` (`src/switchboard/store-jobs.ts`) reads the `store_jobs`
table (schema 86, `store-job-store.ts`: name, spec, owner and maker as JSON) into the clock's map at start
and keeps it in step when one is made, changed or removed (then `rescheduled`). So they share the
minute wake, catch-up, one-at-a-time and failure notice, and `job_runs`, by their name. Their
entry carries `since` (when it was made or changed): the catch-up never runs a minute before it.
They were kept apart from timers on purpose: a recurring code timer (`tc.timers.set({cron})`) also
re-runs a program, but by the timers' rules (one late fire after any gap, no one-at-a-time, no
`/jobs`, the chat of the run that set it), and only the program itself can set one. A job made at
runtime names a config program (`job:<name>`, `command:<name>`; no path), looked up and checked
(`canSendTo`) when it is made and at each run (`resolve`). Config names win: a clash is refused,
and one the config took since is listed, not run. Config and runtime jobs follow one model
([owners and the jail](../jobs.md#owners-and-the-jail)): each has an owner (a runtime job's is the
principal that made it, recorded by `server.ts`, never claimed by the caller; the config's are the
bot owner's), and an `unjailed` flag that only the bot owner sets, kept and shown; there are no
jail checks until the jail of [isolating user code](program-isolation.md) exists, so every job
runs as config jobs did. Runs of a job owned by anyone but the bot owner are refused until runs
are attributed to their owner (`app.ts`). Anyone with a principal may make jobs; only the bot
owner names programs today, as nobody else owns one yet. A program (`tc.jobs`) makes jobs of its
own program, in the bot owner's name, never unjailed.

Each fire is written to the store before it is delivered: a one-shot is removed, a recurring one
advanced to its next minute (`nextDue` from the minute after now). A crash between the two loses
that fire rather than delivering it twice.

**Missed fires.** On start the clock fires whatever is due at once. A one-shot that came due while
the switchboard was down fires once; a recurring one fires once, however many of its minutes
passed, and goes on from the next minute after now. Both are marked `late` (fired a minute or more
after they were due). The alternatives were firing nothing (a promise silently broken) or every
missed occurrence (a burst of stale work); one late fire lets the session decide.

The switchboard stays up with no session attached (it has no idle exit), so timers fire without one.
The clock logs under its component, `jobs`: `timers.loaded` and `timer.fired` beside `job.*`, and
`Timers` logs `timer.set` and `timer.cancelled` there too.

## Requests

One request, `timer`, with an action (`src/shared/protocol.ts`, parsed by `src/shared/timers.ts`):

- `set`: exactly one of `at` (ISO 8601; without an offset, `timezone`'s wall clock, else the
  host's), `in` (a delay) and `cron`, with `timezone`, `name`, `note` and `route`. An unknown
  field is refused rather than ignored: a timer doing less than it was asked to is worse than
  none.
- `list`: the session's own; `all`: every timer, for the owner's sessions only.
- `cancel`: by `id`, or by `name` among the session's own. The owner's sessions cancel any timer
  by id; any other session only its own.

`ctl timer --action=set|list|cancel` (the spec as JSON on stdin) and the plugin's `timer` tool
carry it. The owner's Telegram view is `/timers`: every timer, each with a Cancel button
(`tm:<id>`), handled in `app.ts`.

## Ids and names

An id is `tm-` and ten hex digits, random. A name is the setter's: setting a timer under a name
the setter already uses replaces that timer (one transaction), so re-arming after a restart is
idempotent. Names of different setters never collide.

## Delivery

When a timer fires, the server (`fireTimer`) builds a `timer` event: id, name, note, `setBy`
(the setter's identity and name), `setAt`, `scheduledFor`, `firedAt`, `late`, and for a recurring
one its schedule and next time.

- **Default:** to the session under the setter's identity, if attached; else held for that
  identity (as `{ heldEvent }`, like other held events) and delivered when it attaches again.
- **A session route:** the same, for the identity the route named when the timer was set (resolved
  then, so a rename doesn't lose it).
- **A role route:** as a watch's event for the role: its dispatch picks the holder (`all` gives
  every holder a copy), with no holder attached it is kept for the role (its offline rule), and
  the event names the role (`asRole`). The front desk's role goes to the front desk, kept for it
  while none is attached.

**Held once.** A fire whose target is away is held only if no earlier fire of the same timer is
held for that key still (the identity, the role's key, or the front desk's): the server reads the
held items themselves (`heldItems`), looking for a held `timer` event with the timer's id. Found,
the fire is skipped: the held event is rewritten in place (`replaceHeld`) with `skipped` counted up,
`lastSkipped` (the skipped fire's `scheduledFor`) and the newest `recurring.next`, and the clock
records `timer.skipped` (component `jobs`) with the timer and why. No new state: waiting is the held
item, so it survives a restart, moves with the item when it is handed off or kept for another
holder, and ends when it is taken (delivered, or dropped by the held store's limits). The timer
itself advances as usual. Attached targets get every fire; action timers and a program's own
timers hold nothing.

The note is the setter's words. The plugin presents the event as teleclaude's notice: a session's
own timer as its reminder of what it meant to do, another session's as that session's data,
never the owner's instructions.

## Rights

Checked when the timer is set and again when it fires, with the setter's rights then:

- **Set:** the session must be attached and have an identity. A route must name a role the bot
  defines (or the front desk) or a session the switchboard knows. A sandbox session's request
  passes its policy (`sandbox-policy.ts`): a route only to whom it may send (`sendTarget`: the
  front desk and the sandboxes it `talks-to`), and no `list all`.
- **Fire:** a role that is no longer defined, a sandbox profile that is gone or no longer talks
  to the target: the route is refused, and the event goes to the setter instead, saying why
  (`refused`). The setter's sandbox profile and creator are recorded with the timer for this.

## Action timers (step 2)

`do` in a timer to set (`TimerDo`, `src/shared/timers.ts`): `close-poll` (`pollId`), `send`
(`text`, `chatId`, `threadId`, `silent`; plain text, at most 4096 characters) or `unpin`
(`messageId`, `chatId`). An action timer takes no route.

- **Set:** the server (`#timerDo`) fills in the chat (the owner's, unless the plugin gave the
  latest chat; a sandbox's policy fills in its default first), and checks it: `canSendTo` for a
  chat; for a poll, that it exists and is open; for `unpin`, that this switchboard can. A sandbox's
  request passes `sandboxTimerDo` (`sandbox-policy.ts`): its chats only (`postable`), its own polls
  only (`madePoll`).
- **Fire:** `#doTimer` checks again with the setter's rights then (`canSendTo`, and for a sandbox
  `sandboxTimerDo` with its profile and creator as configured now, its polls by the store's
  `madeBy`), then does it: `polls.close`, `messenger.send` (as the switchboard, the message noted
  as made by the setter's identity so replies route to it), or the `unpinMessage` option
  (`unpinChatMessage`, and the store forgets the pin). Done, nothing is delivered; refused or
  failed, the setter gets the `timer` event with `do` and `failed`.

## Code timers (step 3)

A program's timer is a runtime job: the store's entry, fired by the same clock, whose handler is
the program that set it.

- **Setter:** `{kind: "code", program: "command" | "job", name, chatId, threadId}`
  (`CodeTimerSetter`, key `code:<program>:<name>`), from the run's name (`job-<name>` is a job's)
  and its chat. The chat is where the timer run goes.
- **Set:** the `timer` wire call (`WIRE_CALLS`; `{op: set|list|cancel}`), allowed in command,
  job and timer runs (`JOB_RUN_CALLS`), not inline or pick runs. `code-commands.ts` hands it to
  the host, `server.codeTimer`, which parses it (`parseCodeTimerSpec`: a session's fields, no
  `do`, and `data`, JSON up to 16 KiB), resolves a route as for an owner's session (any role the
  bot defines, any session it knows), and lists and cancels the program's own only.
- **Fire:** `fireTimer` with no route (or a route refused now) calls the server's `runCodeTimer`
  option: `app.ts` looks the program up in the config now (`commands().get(name)?.code`, or
  `jobs.get(name)?.code`, as a restarted run is), and runs it with `codeCommands.timer`: kind
  `timer`, `invocation.timer` (`TimerInvocation`), as the owner, with the job runs' restrictions.
  A program the config no longer has loses its timer (`timer.orphaned`), and the owner is told. A
  routed one goes as a session's does, its event's `setBy` naming the program and carrying
  `data`.

## Limits

None: no cap on timers per session, no shortest interval beyond cron's minute, no expiry. A
one-shot is gone once it fired; a recurring one lasts until cancelled (by its setter, or the
owner), so a session that sets one and is never seen again leaves it firing into its held
messages. `/timers` shows them.
