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
itself applies at its next run. A job can also be [made at runtime](#jobs-made-at-runtime), by a
session, a terminal or a program, with no config edit and no restart.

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

## Owners and the jail

Every job, the config's and those [made at runtime](#jobs-made-at-runtime), follows one rule, from
[isolating user code](design/program-isolation.md):

- **A job has an owner**: the principal that made it, as the switchboard knows it from the
  connection (never what the request says). A job of the config is yours, the bot owner's (the
  operator's); so is one your session or terminal makes, and one your programs make. One a
  session of another OS user makes is that user's; a [sandbox](sandboxes.md) session's is the
  sandbox's (its creator's, in a profile with a session per creator). Its runs are its owner's:
  never yours unless it is yours.
- **A job runs in the jail** unless it says `unjailed: true`, and only you set that: in the
  config, or with the `jobs` tool or `teleclaude jobs` from your own session or terminal, on any
  job. Nobody else unjails a job, theirs included, and a change by anyone else to a job you
  unjailed takes the opt-out off again (you look at it again).
- **No jail exists yet** (the isolation work's steps 1 to 3). So a jailed job is kept, but doesn't
  run: `/jobs`, the `jobs` tool and `doctor` list it as not running, with why. Until the jail is
  built, **your own jobs run unjailed unless they say `unjailed: false`**: today's behaviour, so
  the config's jobs go on as they did. Everyone else's are jailed. Once the jail exists, the
  default for yours becomes the jail too, and `unjailed: true` is how you keep one outside it.
- **Its program declares what it uses** ([declared capabilities](commands.md#declared-capabilities)):
  a program with `capabilities` makes only the calls it lists, in the chats it lists, and a job's
  chat must be one of those chats. A program without them makes what a job may, as before (your
  programs only: everyone else's will need them).

```yaml
jobs:
  morning:
    schedule: "0 9 * * mon-fri"
    handler: { type: code, dir: ~/bots/morning, run: main.mjs }
    capabilities: { calls: [send, stickers], chats: [owner] }
    unjailed: false # waits for the jail (unset: unjailed, for now)
```

## Jobs made at runtime

A job can also be made while the bot runs, and kept in the bot's store instead of the config: by a
session (the `jobs` tool), from a terminal (`teleclaude jobs create`), or by a program
(`tc.jobs`). It is a scheduled job like the config's: the same schedule, time zone and chat, the
same clock, the same rules (late or not at all, one at a time, summer time, and
[the jail's](#owners-and-the-jail)), the same failure notice, and `/jobs` lists it, marked as made
at runtime, by whom, whose it is, and the program it runs. The only differences from a job of the
config: where it is kept, who made it, and that the config wins on names.

**It runs a program its owner may name**, by name, never a path. Yours are the config's:
`job:<name>`, the program of a job of the config, or `command:<name>`, the program of a
[code command](commands.md) (its `job` handler, `tc.invocation.job` naming the job made at
runtime). Nobody else owns a program a job can name yet (programs published by others come with
[isolation](design/program-isolation.md#publishing-and-versions)), so their jobs are refused for
want of one, with that reason. A program written to run in several places reads where it is from
`tc.invocation.chat`.

- **The program's own data.** A run is the program's run: its folder, data (`tc.db()`, `tc.kv()`)
  and timers are the program's, shared with its other runs.
- **Checked twice.** When the job is made or changed, and again at each run: the program must
  still be there (a code command can be removed with a config reload), the bot must be able to
  post in the chat (your private chat, chats where an allowed person addressed it, groups it is
  in), and the program must declare it, if it declares chats. A run that can't go fails, and you
  hear of it as of any job's failure; the job stays until it is removed.
- **No turns from before it was made.** A job made (or changed) in the middle of a minute its
  schedule names runs from its next minute.
- **The config's jobs win.** A name a job of the config has can't be taken, and the config's jobs
  can't be changed or removed this way. If a job of the config takes the name of one made at
  runtime later (after a restart), the config's runs, and the other is listed as not running
  until you remove it (a record `job.shadowed` in the log says so at start).
- **Kept until removed**, across restarts. Removing a job forgets its runs: one made again under
  its name starts afresh.

### From a session or a terminal

```json
{
  "action": "create",
  "name": "digest-family",
  "schedule": "0 20 * * *",
  "timezone": "Europe/Paris",
  "program": "job:digest",
  "chat_id": -1001234567890
}
```

`update` changes what it is given (`schedule`, `timezone`, `program`, `chat_id`, `thread_id`, and
`unjailed` from your own session); `remove` takes the `name`. The same from a terminal
(`--unjailed` or `--jailed` for the opt-out):

```sh
teleclaude jobs create digest-family --schedule "0 20 * * *" --timezone Europe/Paris \
  --program job:digest --chat -1001234567890
teleclaude jobs update digest-family --schedule "30 20 * * *"
teleclaude jobs remove digest-family
```

### From a program

`tc.jobs` makes and changes jobs that run the program itself, each with a schedule and chat of its
own: a command that sets up a daily post for the chat it is run in, say. A program touches only
the jobs that run itself, in any of its runs (it is the program's decision, as its own code), and
the jobs it makes are its owner's (yours: programs are the config's for now). A program never sets
`unjailed`: its jobs follow the default for their owner.

```js
await run({
  command: async (tc) => {
    const { changed } = await tc.jobs.create({
      name: `daily-${Math.abs(tc.invocation.chat.id)}`,
      schedule: "0 9 * * *",
      chat: tc.invocation.chat.id,
    });
    await tc.reply(changed);
  },
  job: async (tc) => {
    await tc.send(`Good morning (${tc.invocation.job.name}).`);
  },
});
```

`tc.jobs.update({name, ...})`, `tc.jobs.remove(name)` and `tc.jobs.list()`: each answers with the
jobs that run the program (`jobs`) and what it did (`changed`).

### Who may make them

Anyone who reaches the bot's switchboard with a principal: your sessions and terminal, sessions of
[other OS users or hosts](multi-user-and-hosts.md) (trusted or not), [sandbox](sandboxes.md)
sessions, and programs for themselves. What fences them is [the jail's rule](#owners-and-the-jail),
the program its owner may name, and the program's declared calls, not who asks. You see and change
every job; a trusted OS user sees every job; anyone else sees and changes only their own. Helper
agents (triage, delegates) only list them.

The switchboard's log has `job.made`, `job.changed` and `job.removed` (component `jobs`), each
with the job, its schedule, program and chat, and who did it.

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

`/jobs` in your private chat with the bot lists every scheduled job, the config's and those
[made at runtime](#jobs-made-at-runtime) (marked so, with who made it and the program it runs): its schedule and the timezone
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
before that version show only when they were due. Jobs made at runtime are kept there too
(schema 86).
