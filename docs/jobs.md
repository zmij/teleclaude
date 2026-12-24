# Scheduled jobs

A job is a program of yours that the switchboard runs on a schedule: an hourly sticker, a morning
digest, a reminder. It is written like a [command handled by code](commands.md), with the same
SDK, and it costs no model tokens. It needs no session, and it survives restarts, because it lives in the
bot's config.

```yaml
telegram:
  my_bot:
    jobs:
      morning: # its name: lowercase letters, digits and dashes
        schedule: "0 9 * * mon-fri" # cron: minute, hour, day of the month, month, day of the week
        timezone: Europe/Paris # optional; default the machine's
        chat: -1001234567890 # optional: where it posts; default your private chat
        thread: 12 # optional: the forum topic in that chat
        handler: { type: code, dir: ~/bots/morning, run: main.mjs }
        limits: { timeout: 60s } # optional, as for commands; this is the default
```

```js
// ~/bots/morning/main.mjs
const { run } = await import(process.env.TELECLAUDE_SDK);

await run({
  job: async (tc) => {
    const day = tc.kv("job").incr("days");
    await tc.send(`Good morning. Day ${day}.`);
  },
});
```

Restart the switchboard (`/teleclaude restart`) after changing `jobs:`. A change to the program
itself applies at its next run.

## The schedule

Five fields, as in cron: `*`, numbers, lists (`0,30`), ranges (`9-17`), steps (`*/15`), and English
names for months and weekdays (`jan`, `mon-fri`). Sunday is 0 or 7. With both the day of the month
and the weekday given, either one matching is enough, as in cron.

| Schedule            | When                                         |
| ------------------- | -------------------------------------------- |
| `7 * * * *`         | every hour, at seven minutes past            |
| `7 9-22 * * *`      | the same, from 9:07 to 22:07: quiet at night |
| `*/15 9-17 * * 1-5` | every quarter of an hour in working hours    |
| `0 9 1 * *`         | at 9:00 on the first of the month            |

- **On time, or a little late, or not at all.** A job starts at the beginning of its minute. If
  the clock wakes late (the switchboard busy or stopped for a moment), it still starts a job that
  was due in the minutes it passed over, once, marked late, but only from the last 5 minutes. One
  that was due longer ago, while the switchboard was down, or the machine asleep, is skipped,
  never made up for later. A restart within the job's own minute loses nothing: the job runs as
  soon as the switchboard is back, once.
- **One at a time.** When a job's last run still goes, its turn is skipped.
- **Summer time.** The schedule follows the time zone's clock: a time the clock skips has no run
  that day, and one it repeats has two.

## Keeping the switchboard up

Once started, the switchboard stays up with no session attached, so jobs run whether or not one
is connected.

It doesn't start by itself after a reboot, though: the first session that connects starts it. To
have jobs back after one, run the bot's switchboard [as a service](running-as-a-service.md#a-bot-without-sessions)
(`teleclaude service install --switchboard --bot <bot>`), or a session as one; either starts at
login (on Linux also at boot, with lingering on).

## What a job may do

`send`, `edit`, `react`, `media`, `delete`, `history`, `stickers`, `chatAction`, `log` and
`timers`, as a command does ([the SDK](commands.md)), in the job's own chat, and
`tc.owner.send` to you. `tc.invocation.job` has its `name` and `scheduled`, the minute it was due.

A job can set [timers](timers.md#timers-in-code) of its own (`tc.timers.set`), for work that comes
at a time its schedule doesn't name: a follow-up an hour after this run, say. When one fires, the
job's program runs again with kind `timer` (`tc.invocation.timer`, with the data it kept), with the
same rights as a scheduled run.

No person started the run, so it has no buttons (but links can go in the text), prompts,
dialogues or ephemeral messages. It can't push to a model yet, nor restart the switchboard.

- **The chat is your choice.** teleclaude posts where the config says, as often as it says. People
  in a group didn't ask for it: mind how often it notifies them.
- **The program runs as you**, with your rights, like a command's handler.
- **When it fails** (an error, or its timeout), the bot tells you once, and not again until a run
  went well. Every failure is in the switchboard's log.
- **Its data and files** are the job's own (`tc.db()`, `tc.kv()`, `tc.invocation.stateDir`;
  [its own data](commands.md#its-own-data)), kept across runs.
- **The switchboard's log** (component `jobs`) says at start which jobs it keeps time for
  (`jobs.loaded`, and `job.scheduled` for each, with its schedule, time zone, chat and the next
  minute it is due), and has each run: `job.started` (with `late` when a late wake started it
  after its minute), then `job.finished` or `job.failed` with
  its duration, or `job.skipped` when its last run still goes or this minute's run had started
  before a restart. The `logs` tool shows them; they never carry what the program sends. The same
  clock fires the [timers](timers.md) sessions and programs set: their records (`timer.*`) are
  here too.

## Example: a random sticker every hour

It replies to one message. If that message is deleted, the sticker goes out without the reply
link, its result says why (`replyFallback`), and the job mentions the person under the sticker
instead.

```js
const { run } = await import(process.env.TELECLAUDE_SDK);

const PACK = "cats"; // a set this bot made, by its short name
const REPLY_TO = 528;
const PERSON = "@someone";

await run({
  job: async (tc) => {
    const { set } = await tc.stickers({ kind: "pack", op: "info", name: PACK });
    const { position } = set.stickers[Math.floor(Math.random() * set.stickers.length)];
    const sent = await tc.stickers({
      kind: "pack",
      op: "send",
      name: PACK,
      position,
      reply: REPLY_TO,
    });
    if (sent.replyFallback !== undefined) {
      await tc.send(PERSON, { reply: sent.messageId });
    }
  },
});
```

## Listing jobs

`/jobs` in your private chat with the bot lists every scheduled job: its schedule and the timezone
it is read in, where it posts, its next run, how its last run went (when it started, ok or failed
with the error, how long it took, or still running), its last skipped turn and why (its last run
still went, or its run for that minute had started before a restart), and whether it is failing
(you were told once; you hear again only after a run goes well). The bot answers it itself, with no
model.

The same list comes from the `jobs` tool in a session (your sessions; not sandbox sessions, and
another OS user's session only if it is trusted, as for `/settings`) and from
`teleclaude jobs [--bot <name>]` in a terminal. A sandbox profile's scheduled digest shows there
too, as `sandbox-digest:<profile>`.

How each job's last run went is kept in the bot's store (schema 69), so it survives restarts; runs
before that version show only when they were due.
