# Timers

A timer is something a session asks the bot's switchboard to remember: "in 30 minutes, close the
quiz polls", "every evening at 20:30, post the scores". The switchboard keeps it in the bot's
store, so it outlives the session's restarts and its own. A timer a session sets in its own
process (a `sleep`, a background job) dies with the session; one set through teleclaude does not.

Sessions set them with the `timer` tool. Nothing to configure.

## Kinds

- **One-shot**, at a time (`at`: an ISO 8601 time) or after a delay (`in`: `90s`, `30m`, `2h`,
  `1d`, `1w`, or several, such as `1h30m`). It fires once and is gone.
- **Recurring**, on a cron schedule (`cron`: five fields, as [scheduled jobs](jobs.md#the-schedule)
  take). It fires at each minute its schedule names, until it is cancelled.

`timezone` (an IANA name such as `Europe/Paris`) is the wall clock a `cron` schedule is read on,
and an `at` without an offset (`2026-12-24T20:30`). Without one, the switchboard host's clock.

A timer has an id (`tm-…`) and, if its setter gives one, a **name**. A name is the setter's own:
setting a timer under a name it already uses replaces that timer. So a session can re-arm a timer
after a restart without making a second one.

## When one fires

By default the session that set it gets a message (kind `timer`) with the timer's id, name and
note, who set it and when, when it was due, and, for a recurring one, when it fires next. If that
session is away, the message is held for it and delivered when it attaches again, as the owner's
messages are.

A timer can be **routed** elsewhere when it is set (`route`):

- another session, by its identity or name: it is held for that session while it is away;
- a role, `role:<name>`: it goes to the role's holders as the role's work, by the role's dispatch,
  and is kept for the role while no holder is attached ([Roles](routing.md#roles));
- `front-desk`: the front desk.

The note is the setting session's words. A session that gets another's timer reads it as that
session's data, as it would a message from it, never as your instructions.

## Missed fires

The switchboard runs only while it is up: it usually starts with the first session and exits a
while after the last one leaves. A switchboard that keeps timers stays up, as it does for
scheduled jobs, but nothing brings it back after a reboot until a session connects (or a session
runs [as a service](running-as-a-service.md)).

What came due while it was down fires **once** when it is back, marked late: a one-shot once, a
recurring one once (not once for each minute it missed), and then on its schedule from then on. A
timer that fires a minute or more after it was due is marked late, so the session can check
whether it still applies.

## Who may set them

Every attached session, [sandbox](sandboxes.md) sessions included. There are no limits on how
many or how far ahead (up to ten years).

- A session lists and cancels its own timers.
- The owner's sessions (your own, and those of [trusted OS users](multi-user-and-hosts.md)) can
  list every timer on the bot (`all`) and cancel any by its id.
- A sandbox session routes a timer only to whom it may send messages: the front desk and the
  sandboxes its profile `talks-to`. That is checked when it sets the timer and again when it
  fires, with the sandbox's settings then. A route that is refused by then (the role is no longer
  defined, the profile no longer talks to that sandbox) sends the timer back to its setter, saying
  why.

## In Telegram: `/timers`

`/timers` in your private chat with the bot lists every timer, the soonest first, each with a
button to cancel it.

## The switchboard's log

Component `jobs`, the same clock as [scheduled jobs](jobs.md): `timers.loaded` at start (how many, and when the next is due), `timer.set`,
`timer.cancelled` and `timer.fired` (with `late` when it was), each with the timer's id, name and
setter, never its note. The `logs` tool shows them.

## Examples

A session running a quiz, to close its polls at 20:30 even if it restarts:

```json
{
  "action": "set",
  "at": "2026-12-24T20:30",
  "timezone": "Europe/Paris",
  "name": "close-quiz",
  "note": "Close the three quiz polls and post the scores."
}
```

A daily nudge to the role that handles reviews:

```json
{
  "action": "set",
  "cron": "0 9 * * mon-fri",
  "timezone": "Europe/Paris",
  "name": "review-queue",
  "route": "role:reviewer",
  "note": "Look at the open PRs."
}
```

See [the design note](design/timers.md) for how it works.
