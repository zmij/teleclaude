# Timers

A timer is something a session asks the bot's switchboard to remember: "in 30 minutes, close the
quiz polls", "every evening at 20:30, post the scores". The switchboard keeps it in the bot's
store, so it outlives the session's restarts and its own. A timer a session sets in its own
process (a `sleep`, a background job) dies with the session; one set through teleclaude does not.

Sessions set them with the `timer` tool; [code commands and jobs](#timers-in-code) with the
command SDK. Nothing to configure.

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

A timer waits for a target that is away once, not once per fire. While a fire of a recurring timer
is held (for a session, a role or the front desk), its later fires are skipped rather than held
again; the timer keeps its schedule. The held message, when it is delivered, says how many fires
were skipped (`skipped`) and when the latest of them was due (`lastSkipped`); the next fire after
that is held again, the same way. Cancelling the timer leaves a held message as it is.

A timer can be **routed** elsewhere when it is set (`route`):

- another session, by its identity or name: it is held for that session while it is away;
- a role, `role:<name>`: it goes to the role's holders as the role's work, by the role's dispatch,
  and is kept for the role while no holder is attached ([Roles](routing.md#roles));
- `front-desk`: the front desk.

The note is the setting session's words. A session that gets another's timer reads it as that
session's data, as it would a message from it, never as your instructions.

## Action timers

A timer can carry an action the switchboard does itself when it fires, so no session needs to be
there (`do`):

- `close_poll` (`poll_id`): close a poll; the poll's result still goes to the session that made
  it, as for any poll that closes.
- `send` (`text`, `chat_id`, `thread_id`, `silent`): send a prepared message, as plain text. The
  switchboard sends it on the setter's behalf; a reply to it goes to the session that set the
  timer.
- `unpin` (`message_id`, `chat_id`): unpin a message (the bot needs the right to pin there).

A chat left out is the latest Telegram chat the session is working in (the tool fills it in), or,
for a sandbox session, its creator's private chat. An action timer takes no route: nothing is
delivered when it is done. When it can't be done, the session that set it gets the timer's message
saying what was not done and why, and decides what to do instead.

The action is checked twice, with the setter's rights each time: when it is set, and again when it
fires. A chat must be one the bot may post in (your private chat, chats where an allowed person
addressed it, groups it is in); a sandbox session posts or unpins only in its own chats and closes
only its own polls. A chat the bot has left since, or a sandbox profile changed since, means the
action is not done, and the setter is told.

A recurring action timer does its action at each of its times: a daily reminder posted to a group,
say.

## Timers in code

A [code command](commands.md) or a [scheduled job](jobs.md) sets timers with `tc.timers` in the
command SDK:

- `tc.timers.set({name, at | in | cron, timezone, note, route, data})`: as a session's, plus
  `data` (any JSON up to 16 KiB) kept with the timer. No `do`: the program does its own work.
- `tc.timers.list()`: the program's own timers.
- `tc.timers.cancel({id})` or `tc.timers.cancel({name})`: one of its own.

When it fires, **the program runs again**, as a job does: kind `timer`, as you, with no person
behind it and no session needed, in the chat (and topic) of the run that set it.
`tc.invocation.timer` has its `id`, `name`, `note`, `data`, `scheduled` and `fired` (ISO times),
`late` when it was, and for a recurring one `recurring` (`cron`, `timezone`, `next`). A run of
kind `timer` may make the calls a job may ([What a job may do](jobs.md#what-a-job-may-do)), and set
more timers. A command's timer run may also edit a message a run of the same command sent with
buttons and give it new ones, such as a game card with a countdown: they stay the buttons of the
person whose run sent the card ([Timers](commands.md#timers) has the rule). The program is looked
up by its name in the config when the timer fires: one you removed from the config by then loses
the timer, and the bot tells you.

```js
await run({
  command: async (tc) => {
    await tc.timers.set({ name: "reminder", in: "2h", data: { text: tc.invocation.args } });
    await tc.reply("I'll remind you in two hours.");
  },
  timer: async (tc) => {
    await tc.send(`Reminder: ${tc.invocation.timer.data.text}`);
  },
});
```

A program's timer can be **routed** instead (`route`, as above): to a session, a role or the front
desk, which gets the timer's message, with the note and data, set by the program (`/name` or
`job name`). Your programs are yours: their route may name any role the bot defines or any session
it knows. A route refused when it fires (the role is no longer defined) runs the program again
instead, with `refused` saying why. Its note and data may carry what people wrote: the session
reads them as data.

A program's timers are kept under its name (the command's, or the job's), so its runs share them:
a name set again by any run replaces the timer. `/timers` and the owner's sessions see them with
everyone else's.

**On an inline card.** A run of an [inline card](inline.md#timers-on-a-card) (a press on it, or
the `inline-chosen` run of a posted result with buttons) has no chat; a timer it sets is kept with
the card, and its run is for that card instead: kind `timer`, as you, with no chat,
`invocation.inline.inlineMessageId` and `result` the card's, and `tc.inline.editText` /
`editMarkup` editing that card and no other. Chat calls are refused, as in the card's presses.
Such a timer fires once (`in` or `at`): `cron` and `route` are refused. Its run may set the next
one, so a countdown re-arms itself. Inline queries (kind `inline`) and pick runs set no timers.

## Missed fires

The switchboard runs only while it is up: it starts with the first session and stays up with
none attached, but nothing brings it back after a reboot until a session connects, unless the
bot's switchboard runs [as a service](running-as-a-service.md#a-bot-without-sessions) (or a
session does).

What came due while it was down fires **once** when it is back, marked late: a one-shot once, a
recurring one once (not once for each minute it missed), and then on its schedule from then on. A
timer that fires a minute or more after it was due is marked late, so the session can check
whether it still applies.

A one-shot fires at its own time, to the millisecond the switchboard's clock allows, not on a
minute grid: `in: "5s"` fires five seconds later. Only `cron` timers keep to whole minutes.

A program's timer run counts toward the bot's 8 code runs at once, but not toward the command's
`rate` (no person started it). A fire that comes while 8 runs are going is not run: the switchboard
logs `timer.failed`, and a one-shot is gone, so a timer that re-arms itself from its runs stops
there.

## Who may set them

Every attached session, [sandbox](sandboxes.md) sessions included, and your
[programs](#timers-in-code). There are no limits on how many or how far ahead (up to ten years).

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
