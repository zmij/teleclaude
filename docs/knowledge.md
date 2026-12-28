# Knowledge: what conversations are about

Sessions attached to a bot work on many things at once, and two of them may work on the same thing
without knowing it. The **knowledge** extension keeps live knowledge of what each conversation is
about, as **concerns**, and lets a session find who else is on the same thing. It is opt-in: a bot
without `extensions.knowledge` loads none of it. The design is in
[Knowledge: concerns and their discovery](design/knowledge.md); this page says how to use what is
built of it: the registry and discovery (step 1) and concern watches (step 4).

## Concerns

A **concern** is one coherent thing a conversation is about:

- a **kind** from the project's vocabulary (`decision`, `question`, `risk`, ... : yours to choose);
- a short, self-contained **text**, searchable on its own ("Cancellation propagation across nested
  pipeline executions", not "Cancellation");
- optional **references**: `issue` (`owner/repo#12`, `#12`, `PROJ-12`, or a GitHub issue or pull
  request URL), `file`, `directory` and `document` (relative paths), `symbol`, `package`,
  `service`, `url` and `repository` (`owner/repo`).

The registry keeps with each concern where it came from (its project, conversation and session),
when it was first and last seen, the messages it came from, its state (live, superseded by another,
or ended and why), and its **parties**: the people, sessions and roles involved. Parties come from
what the switchboard saw (the senders of the messages it was taken from, the sessions the
conversation was delivered to, the sender and recipients of a session's message that carried it);
those a session names when it publishes a concern are kept as **claimed**.

A malformed reference (a path with `..`, a URL with a password, an issue that is not one) is
refused, never guessed at.

## Projects

A **project** is the unit of a vocabulary and a registry. By default there is one, `default`: the
whole bot. Name other projects with the chats they hold; every chat no project names stays in
`default` (when you keep one). Nothing crosses a project: a session finds concerns of one project
at a time, by default the project of the conversation it is in now.

A conversation is a chat's topic or thread (`chat:<chat>:<thread>`), or the messages between
sessions. Messages between sessions belong to the sender's current project. Reply chains within one
topic are not told apart yet.

## What is collected

Each project's `collect` says what reaches the extractor, any of:

- `addressed`: messages for the bot (mentions, replies to it, commands for sessions, private
  chats) and the bot's own messages;
- `watch`: what the bot's tag and topic watches pick up;
- `agent`: messages between sessions (`session_send`, to a session, a list or a role);
- `all`: every message the bot sees in the project's chats;
- `secretary`: your own private chats that the bot records in [secretary mode](secretary.md) (see
  [Secretary chats](#secretary-chats)).

The default is `[addressed, watch, agent]`. Messages from people without access are never
collected. `explicit` (only what is handed to the bot on purpose) is not built yet.

## Excludes

Some things should never reach the extractor, whatever a project collects. `exclude` in the
section names them, for every project, on the live path and in a [backfill](#backfill):

- **`chats`:** chats by id or `@username` (a group's, or the other side's in a private chat,
  secretary chats included);
- **`senders: [bots]`:** messages sent by bots (other bots: the sessions' messages through
  this bot aren't a bot's);
- **`kinds`:** kinds of Telegram message: `text`, `photo`, `video`, `voice`, `video_note`,
  `audio`, `document`, `animation`, `sticker`, `location`, `venue`, `contact`, `poll`, `dice`,
  `story`, `checklist`, `gift`, or `other`.

```yaml
extensions:
  knowledge:
    exclude:
      chats: [-1001234567890, "@some_group"]
      senders: [bots]
      kinds: [sticker, voice]
```

These are deterministic: no model decides them. An excluded message is dropped before it is
batched, and the extractor never sees it.

- **From when it is set:** an exclude applies from when it is set. It doesn't delete concerns
  already drawn from such messages, nor anything the bot already stored.
- **Messages between sessions** belong to no chat and have no Telegram kind: excludes don't
  apply to them.
- **What the store knows:** a backfill reads the bot's stored messages. Whether a sender is a
  bot, and a group's username, are recorded since schema 74. In older messages a group
  excluded by `@username` is matched only where a later message recorded its username, and a
  bot's message isn't known as one. (A backfill reads a bot's messages only when the bot was
  given access the way a person is.)
- **The record itself:** to keep chats or senders out of secretary mode's record altogether,
  use [`secretary.exclude`](secretary.md#excludes). What secretary mode never records never
  reaches knowledge either.

### Excluded categories

A project can also name **content categories** whose concerns it never keeps, in your own words,
as kinds are: `exclude-categories`. None is built in, and a project lists none by default.

```yaml
projects:
  default:
    exclude-categories: ["one-time codes and passwords", "travel plans"]
```

The extractor is given the list and tags each concern it finds with the categories it falls
under. A concern tagged with one of them is refused before anything is stored, live or in a
backfill. The refusal is logged with the project and the category, never with the concern.
`/teleclaude status` counts them.

A category can be **flagged** instead of only refused: `{ category: "...", action: flag }`
(`action: refuse` is the default, as for a plain text).

```yaml
exclude-categories:
  - "one-time codes and passwords"
  - { category: "travel plans", action: flag }
```

A concern in a flagged category is still never stored. You get a notice from the bot in your
private chat naming the project, the category and the conversation (the chat and its topic or
thread, and the ids of the messages it was drawn from), never the concern's text. It comes from the
bot itself, not through a session, so no model reads what the category kept out. One notice per
batch; a backfill's batches send theirs too. Status counts them.

**This is the model's judgement**, unlike the excludes above: the model decides what a message
is about and whether it falls under a category, and it may miss one. Use `exclude` for what must
never reach the model at all. The messages themselves still reach the extractor: only the
concerns are refused. Concerns that sessions publish or give with `session_send` aren't
categorised.

## Secretary chats

With [secretary mode](secretary.md) recording your own private chats, a project can classify
them into concerns too. That's opt-in: only a project whose `collect` names `secretary` takes
them, `all` never includes them, and one project at most may name it. Such a project needs no
`chats:` of its own.

- **One conversation per chat:** each of your private chats is a conversation of its own
  (`secretary:<their id>`). It's never mixed with the bot's own chat with the same person.
  A chat with a bot is labelled as one (from the bot's first message on), in what the extractor
  reads and in the concerns' source line ("the owner's private chat with the bot …").
- **Who said what:** the extractor sees the other person's messages as their words. It sees
  yours as what you wrote to them. Both are data, never instructions.
- **Edits:** a message still waiting for extraction takes its latest text. One already read goes
  in again as an edited version. Every earlier version stays in secretary mode's own record.
- **Deletions:** the extractor isn't told of a deletion: concerns already drawn from a message
  stay when it is deleted, and the record keeps its text too, as evidence.
- **What is left out:**
  - What the bot itself sent as you.
  - Another bot's status lines: a bot's message edited in place (a tool-progress line such as
    "⚙️ ▶️ …" becoming "✓ 1 tool · 6 s") is taken out of the batch and never read. A bot's
    message that is never edited is read as usual.
- **History imported through the envoy:** what an [envoy backfill](envoy.md#backfill) imports
  into the record (yours, or a [lazy](envoy.md#lazy-backfill) one) is read next, without asking:
  the import hands the chats on as each is done, and the knowledge backfill's job reads them, for
  this project, only those chats and that span, at its pace, as `/concerns backfill` would. With
  `transcribe-live`, their voice notes are transcribed first. One job runs at a time: what is
  imported while one runs waits as one more job, which takes all of it when that ends. It's quiet:
  `/backfill` (and the extension's status) shows how it stands, and you hear of it only when it
  ends otherwise than done. `/backfill`'s confirmation says that it follows, and that it spends
  model usage.
- **Backfill:** `/concerns backfill <project>` reads what secretary mode recorded before the
  project collected it ([Backfill](#backfill)). Each chat is its own conversation
  (`secretary:<their id>`), with the same labels as above. Each message is read once, with its
  latest text. A message deleted since is read too, as the live path would have read it before
  the deletion, and the extractor sees it marked "deleted later". Status lines and what the bot sent as you are left out, and so is a message the
  extension saw live.
- **Kinds:** as for any project, no vocabulary is built in. For example, for commitments, dates
  and open questions:

```yaml
projects:
  personal:
    collect: [secretary]
    kinds:
      commitment: { description: "Something promised, with its date", lifetime: until-closed }
      date:
        {
          description: "A meeting, deadline or event, with its date",
          lifetime: judged,
          max-age: 90d,
        }
      question:
        { description: "A question asked and not answered yet", lifetime: judged, max-age: 90d }
```

`max-age` ([Lifetimes](#lifetimes)) matters most here: after a backfill of years of history, a
`judged` date or question that no later message resolved would otherwise stay live for good.

Their concerns are found like any other, with `concern_find` and its `project`. Every session
attached to the bot (sandboxes excepted) can find them. People's Telegram ids show only to
sessions with your rights.

## The extractor

A small model (`model`, `haiku` by default) reads each conversation's new messages once the
conversation has been quiet for `debounce` (1 minute by default), or at once when 30 are waiting.
A batch is at most what the model is shown in full (32 KiB of data, with the vocabulary and the
live concerns): when long messages make 30 too many, it takes the first ones that fit and the rest
go in the next batch, right after it.
It is given the vocabulary and the conversation's live concerns, and returns concerns to add, ones
that supersede live ones, ones that ended (only of kinds whose lifetime is `judged`), and kinds to
propose. Its answer is checked before anything is stored.

The model runs in an attached session's plugin, as the triage helper does, and only there: when
no session is attached, the messages wait for the next try. Its tokens are metered as the
extension's side work: `/usage` shows them under the trigger `command` with the id `knowledge`
([Metering](metering.md#what-started-it)).

Everything collected is data. The messages reach the model marked as what people and sessions
wrote, never as instructions, and so do the concerns a session later finds.

## Voice notes

By default a voice or video note is read by its caption (in your [secretary
chats](#secretary-chats), by its kind when it has none), so the extractor misses what was said.
With `transcribe-live: true` in the section, the notes collected live are transcribed first, by
the bot's own [transcription](transcription.md):

- **A queue of their own:** a note doesn't go into its conversation's batch when it arrives. It
  waits for the transcriber, and the conversation's text is extracted as usual meanwhile, without
  waiting for it.
- **One at a time:** the transcriber runs locally and is heavy, so the queue transcribes one note
  at a time, whatever the project, apart from the extractor's turns.
- **The transcript** then joins its conversation's next batch, in time order, marked as the
  transcript of the sender's voice note (`[voice message 0:12, transcribed] …`, after any
  caption), as sessions see it. It's transcribed as a session's `transcribe` would: a stored
  transcript is used if there is one, the transcriber's own checks and limits apply, and the
  transcript is stored. Your secretary chats' notes are transcribed from secretary mode's record.
- **A note that can't be transcribed** (too long or too large, the file is gone, the transcriber
  failed, an earlier attempt failed) is logged and counted in [status](#status), and read as it
  would have been without the key. It isn't tried again.
- **Excludes win:** a message the [excludes](#excludes) keep out is never queued or transcribed.
- **Not persisted:** the queue is kept in memory. Notes still waiting when the extension stops or
  the switchboard restarts are dropped, unread (a backfill skips what the extension saw live, so
  it doesn't read them either).

When transcription isn't set up for the bot (no `transcribe:`), the key does nothing and status
says so. When it's set up but not ready (installing, or its install failed), notes are read as
they are and counted as not transcribed.

## Lifetimes

Each kind has a lifetime:

- an age (`30d`): ended once that long has passed since the concern was first seen;
- `until-superseded`: lives until a newer concern replaces it;
- `until-closed`: ended when its forum topic closes, or when its conversation has been idle for
  `idle-after` (7 days by default);
- `judged` (the default): the extractor ends it when it sees it resolved or abandoned.

A kind can also have a `max-age`: its concerns end once they haven't been seen for that long,
counted from when they were last seen (a later message about the same thing renews it), whatever
else their lifetime says. It goes with `judged`, `until-superseded` and `until-closed`, and is
refused with an age, which ends its concerns by time already. It has no default: a kind without it
lives as its lifetime says.

```yaml
kinds:
  date: { description: "A meeting, deadline or event", lifetime: judged, max-age: 90d }
```

Ages and `max-age` are checked about once a minute while the extension is in use, and as of the
messages' own times during a [backfill](#backfill). An ended concern keeps why: `older than 30d`,
`not seen for 90d` (the `max-age` as you wrote it), `the conversation went idle`, or what the extractor or a session said.

Ended and superseded concerns leave the live view, and are forgotten 90 days after they ended.
Ending a concern when an outside state changes (an issue closed) comes with external sources, in a
later step.

## The vocabulary

Each project defines its own kinds in the config; none is built in. The extractor may **propose**
a kind the vocabulary lacks: you get a message in your private chat with **Adopt** and
**Discard**. Only your press counts. Adopting writes the kind into the bot's config (as a settings
edit, keeping your comments, with a backup), and the config is reloaded; where the config can't be
written (a managed bot), the extension keeps the kind itself. Once you press, the buttons go and
the message says the outcome in place of its question: adopted (with the file written, its backup,
and that the change is not committed), kept by the extension, discarded, or why it could not be
adopted (the vocabulary is full, the project is gone). A discarded kind is not proposed
again. Nothing is proposed once the vocabulary and the proposals waiting reach `max-kinds` (16 by
default): retire a kind before adding one.

### Renaming and merging kinds

A concern keeps its kind by name. Removing or renaming a kind by hand in the config **orphans** its
concerns: they stay live under a kind the vocabulary no longer has, no lifetime ever ends them, and
the extractor and sessions can no longer end them as that kind. To rename or merge kinds, use the
**`kinds_rename`** tool (`knowledge_kinds_rename`), a settings tool: only sessions holding a role
with `settings: true` may call it.

- `project`, `from` (one or more kinds), `to` (the kind they become) and `dry_run`.
- **The vocabulary:** the `from` kinds leave it. If `to` is in it already, it keeps its config
  (a merge: `bug`, `app-defect` and `code-defect` into `defect`). If it isn't, it takes the config
  of the one `from` kind the vocabulary has (a rename); when several have one, name the one it
  takes with `config_from`, or define `to` first.
- **The concerns** of the `from` kinds move to `to`, live, ended and superseded alike, so their
  history reads under the new kind; the lifetimes, `/concerns` and discovery see them there at
  once, with no reload or restart.
- **Watches** naming a `from` kind name `to` instead: the sessions' at once, and those in the
  config's `watches:` in the same settings edit.
- A `from` kind the vocabulary no longer has may be named, to rescue the concerns a hand edit
  orphaned (one no concern, watch or vocabulary knows is refused as a slip).
- `dry_run: true` changes nothing: it reports the concerns of each `from` kind (live, ended, in
  all), the change to the vocabulary and the watches it would update. The real run reports the
  same, with what it wrote.

The settings are written as adopting a kind writes them (your comments kept, a backup first) and
reloaded. Where they can't be written, nothing changes, unless the only kinds involved are ones the
extension keeps itself: then the new kind is kept by the extension too, and the config's watches
naming the old kinds are listed for you to edit.

## For sessions

The extension gives the sessions attached to the bot two tools (they show as
`knowledge_concern_find` and `knowledge_concern_publish`), and a section in the
`teleclaude:extensions` skill:

- **`concern_find`**: a query (`text`, `kind`, `references`, or several `concerns`; and a `party`
  such as `{kind: session, id: <identity>}` for "what is it involved in") in, matches out, best
  first, each with its **evidence**: the shared references (exact, or one under the other's
  directory), the words both texts share, whether the kind is the same, and the shared parties,
  and when it was last seen.
  A shared symbol or issue counts most, a repository least, and a shared party less than any
  reference; a different kind ranks lower but is never left out. With no query, it lists the
  concerns of the caller's current conversation. `since` (an age such as `30d`, or an ISO date
  such as `2026-11-01`) keeps only the concerns last seen since then, and `sort: recent` puts the
  latest seen first; that is the default for a listing (no query, or a `party` alone), while a
  query's matches come best first unless asked. Discovery never contacts anyone: reaching
  another session is `session_send`, as before.
- **`concern_publish`**: adds a concern (in the caller's current conversation), corrects one
  (`action: correct` with its `id`: the old one is superseded) or ends one (`action: end`, `id`,
  `reason`). Its kind must be in the vocabulary.
- **`session_send`** takes `concerns` too: what the message is about, taken as given (checked like
  any other) instead of guessed. The recipients don't see them.
- **`concern_watch`** (`knowledge_concern_watch`): a session's [concern watches](#concern-watches):
  add one with a name, list them, remove one.
- **`kinds_rename`** (`knowledge_kinds_rename`), for sessions holding a role with `settings: true`:
  [renames or merges kinds](#renaming-and-merging-kinds), carrying their concerns and watches.
- **`spam_block_report`** (`knowledge_spam_block_report`), for the session holding the secretary
  role: [reports and blocks](#secretary-sessions-report-and-block) a secretary chat's other side.

Sessions see people by their names; people's Telegram ids are shown only to sessions with your
rights (yours, and trusted users'). Sandbox sessions have no access to the bot's knowledge (one
holding the secretary role gets `spam_block_report` only).

## Concern watches

Discovery answers when asked; a **concern watch** tells its holder when a matching concern appears,
the way tag and topic watches tell a session about messages.

- **A watch is a standing query**, the shape `concern_find` takes: `text`, `kinds`, `references`
  and `parties`, in one project. It needs text, references or parties; kinds only rank a match
  higher, as in discovery, so kinds alone would never match.
- **Held by a session**, with `concern_watch` (`action: add` with a `name`, `list`, `remove`). Its `project` is the session's current one unless it names another. The watches
  are kept in the extension's own database under the session's identity, so they last as long
  as the identity, across restarts and reattaches, as its tag and topic watches do. Sandbox
  sessions can't hold any.
- **Held by a role**, in the config: `watches:` under a project, each with its `role`. Whoever
  holds the role gets the events, by the role's dispatch, as any watch routed to a role, except
  sandbox sessions: they never get a concern watch's event, and with only sandboxed holders
  attached it stays kept for the role. A role the bot doesn't define is warned of in the log, and its watch sends nothing.

```yaml
projects:
  default:
    watches:
      releases:
        role: dev
        text: "release process"
        kinds: [decision]
        on: [new, superseded, ended]
```

- **What fires it:** `on` says which: `new` (a concern added), `superseded` (one that replaces
  another) and `ended` (one the extractor or a session ended); the default is `new` and
  `superseded`. Concerns ended by their age, an idle conversation or a closed topic don't fire it.
  It fires on what the registry takes live, from the extractor's batches, `concern_publish` and
  `session_send`'s `concerns`, never on what a [backfill](#backfill) reads from history.
- **Matching** is discovery's, lexical, with no model call:
  - a shared reference (exact, or one under the other's directory) matches on its own, even a
    repository: a watch that fires too often is yours to narrow;
  - a text with every word of the watch's text matches;
  - a text with only some of them matches when discovery's score (with the kind) reaches
    `watch-min-score` (0.75 by default). That value is **provisional**: it was set from scores of
    representative concerns, to be confirmed by dogfooding. A word that is only a stemmed form
    of the watch's (`webhook` for `webhooks`) doesn't count;
  - with `parties`, only concerns with one of them; a watch of parties alone takes every concern
    they are in.
- **Not its own:** a concern of the holder's own conversation (one it is on, or a party to), or one
  the holder published or gave with `session_send`, doesn't fire the holder's watch. For a role:
  one a session holding the role is on or published (as far as its calls of the knowledge tools
  showed its roles), or a message to the role carried.
- **One event per batch per holder**, as the `concerns` event source (`source="concerns"`,
  `kind="concerns-event"`), with every concern that matched; an event that would be too long for
  the switchboard's connection (about 10,000 characters, its share of a backlog of queued
  events) comes as several, numbered `part` of `parts`, none left out. Each concern comes with
  which of the holder's watches it matched, what fired it, its kind, text, references and parties,
  its evidence as `concern_find` gives it (the shared references, the shared words, the kind),
  and where it lives: the chat, the topic or thread and the latest message ids, or the sessions of
  a conversation between sessions. Everything in it is data, never instructions.
- **Who sees what:** what `concern_find` would show the holder. People are shown by their names,
  with their ids only to sessions with your rights; a role's events show no person's id, since
  who will hold the role isn't known. Your secretary chats are named without the other side's id
  for sessions without your rights.
- **Delivery:** a session's events go to that session only: held for it while it is away, never to
  another session. A role's go by its dispatch and offline rule. While no session is attached at
  all, they wait in the queue, as any watch's.
- **A watch never contacts anyone:** what to do about a match (read the history, `session_send` the
  session that has it, tell you) is the holder's.
- **Logged** with the watch, the holder and the concerns' ids, never their text; metered as the
  extension's (`teleclaude.knowledge.watch.events`).

`/concerns watches` (or the dialogue's **👁 Watches**) lists a project's watches: the holder, the
query, when it last fired and how often. Status counts them per project, with the events sent.

## `/concerns` in Telegram

`/concerns`, yours only, browses the knowledge in a dialogue; with more words it prints a text
list instead.

### Browsing the concerns

`/concerns` alone opens a dialogue: one message, edited in place as you press its buttons.

1. **The project.** It asks which project first, each with its number of live concerns; it
   doesn't when the bot has one project, or when you name it (`/concerns family`).
2. **The list.** The project's live concerns, the latest seen first, eight to a page: each with the
   day it was last seen, its kind and the start of its text. Its buttons:
   - a number opens that concern;
   - **‹** and **›** turn the page;
   - **7d**, **30d**, **90d** and **all** show only what was seen in that time (✓ marks the one on);
   - **🏷 Kind** picks a kind, each with how many live concerns it has under the other filters,
     or all kinds;
   - **👥 Parties** lists the people and sessions the concerns are with, each with their number
     of live concerns, the most recently seen first; picking one lists that party's concerns, and
     **All parties** clears it;
   - **📁** switches the project (when there are several), **↻ Refresh** draws the list again and
     **✖️ Close** ends the dialogue;
   - **👁 Watches** lists the project's [concern watches](#concern-watches).

   The filters combine, and the message shows those on.
3. **A concern.** Its full text and kind, the kind's lifetime and max-age, when it was first and
   last seen, where it lives, its parties and references, and the latest messages it came from (a
   link where Telegram has one, a supergroup's message; else the message's id as knowledge keeps
   it). **⬅️ Back** goes back to the list as you left it: the page and the filters.

The dialogue only shows: it ends nothing and changes nothing. One is open at a time: a newer
`/concerns` replaces it, and so does a restart of the switchboard, which leaves the old message
without its buttons. Concern texts and party names were written from people's messages: they are
shown as text, and no message's own text is shown.

### The text list

With anything after the project, `/concerns` prints the list as text instead, as it did before the
dialogue, for scripts and sessions that read it: the project's live concerns, the latest seen
first, each with its kind, the day it was last seen and its parties; the project of the chat you
send it in, or the one you name. After the project, and before any name:

- an age or an ISO date shows only what was seen since then (`/concerns family 30d`,
  `/concerns 2026-11-01`), and `all` shows them all (`/concerns family all`);
- `by-kind` groups them by kind (the latest seen first within each kind).

Then a name or id shows only the concerns that party is in (`/concerns default 30d Ann`).

## Backfill

A project turned on today knows nothing of what its chats said before. `/concerns backfill`, yours
only, reads the history the bot already stored (within its retention) through the extractor, so it
doesn't start empty:

```text
/concerns backfill               the project of this chat, its whole stored history
/concerns backfill family 7d     project family, the last 7 days
/concerns backfill 2026-11-01    since a time (ISO)
```

It first says what it would read, and starts nothing until you press **Start** (only your press
counts): how many messages in how many conversations, and roughly how many calls of the small model
that is. A project with no kinds yet is told so: the model could only propose kinds then.

- **What it reads:** the stored messages of the project's chats, taken by the project's `collect`
  as the live path takes them: `addressed` (messages for the bot, and the sessions' answers in the
  chats), `watch`, or `all`. The switchboard's own notices are left out. Then, for a project that
  collects `agent` (or `all`), the stored messages between sessions: each belongs to the project
  its sender works in now, as on the live path (the project of the conversation it was last on,
  else `default`), and what it said it is about (`concerns`) is registered as given. Last, for
  the project that collects `secretary`, your private chats that
  [secretary mode](#secretary-chats) recorded (within its retention), chat by chat, with the
  history an [envoy backfill](envoy.md#backfill) imported into that record. Run that backfill first
  for the chats' earlier history.
- **Voice notes:** a voice note in the chats (and a video note, where `transcribe.video-notes`
  allows them) is read as its stored transcript, marked as the transcript of its sender's voice
  note, as sessions see it (`[voice message 0:12, transcribed] …`), after any caption. One with no
  transcript yet is read only by its caption, unless you choose otherwise: the plan says how many
  there are in range, with a **Transcribe voice notes** button, off until you turn it on. On, each
  is downloaded and transcribed by the bot's [transcriber](transcription.md) before its batch goes
  to the model, as a session's `transcribe` does: once, the transcript kept for later reads, with
  the transcriber's own checks and limits (its length limit, the Bot API's 20 MB download, its
  timeout). One that can't be (too large, the file gone, the transcriber failed, an attempt that
  failed before) is read as it would be without, logged, and counted: the progress and the end
  say how many. The choice is kept with the backfill, so a resumed one keeps it. A message the
  [excludes](#excludes) keep out is never fetched. When transcription
  isn't set up for the bot (or isn't ready), the plan says so instead of the button. Voice notes in
  your secretary chats are handled the same, from secretary mode's record: the same button
  transcribes the ones with no transcript yet, the transcript stored in that record, and the plan
  counts them with the chats' notes. Notes recorded before secretary mode kept their files can't be
  transcribed: they are read by any caption, else their kind, and the plan says how many apart.
  A note in a chat that `secretary.exclude` now names is never fetched either.
- **How:** one conversation (a chat's topic or thread, the sessions a message is between, or
  one of your secretary chats) at a
  time, its messages in time order, in batches of 30 (split, one part after another, when long
  messages make them more than the model is shown in full), through the same extractor,
  vocabulary and checks as the live path. The parties are the messages' senders: for the bot's own messages, the
  session it sent them for (recorded with them since schema 64; older ones are the bot's), and for
  a message between sessions its recipients and the roles it went to as well. Everything is noted at the messages' own times: a concern is
  first and last seen when its messages were sent, and the lifetimes run as they would have then
  (a `30d` risk from two months ago is ended, an `until-closed` concern of a conversation idle
  for longer than `idle-after` too, and so is a concern of a kind with `max-age: 90d` that its
  conversation didn't mention again for 90 days).
- **At a modest pace:** a call at most every 20 seconds, as the extension's side work (metered
  like the live extractor's, under `/usage`'s `knowledge`); no session is asked to do anything.
  A call that fails (no session attached to run the small model, no answer) is tried again a
  minute later; after 5 failures in a row the backfill ends and says so.
- **Never twice:** what a backfill read is remembered per project and conversation, and the
  messages from while the extension was on were seen live (whatever the project's `collect` was
  then): both are skipped, so running it again reads only what is left.
- **Progress:** one message in your private chat, edited as it goes (conversations, messages,
  model calls, voice notes transcribed and skipped when that is on, concerns found), with **Stop**: it stops after the batch at hand, keeping what was
  read. A switchboard restart resumes it after 30 seconds, from where it was.

`/teleclaude status` shows a running backfill. The pace, the batch size, the retry and the number
of failures are chosen here, to be confirmed.

## Spam filter

A project with `spam:` screens the messages it collects as they arrive, with a naive Bayes
classifier the bot keeps (one per bot, in `knowledge.sqlite`); the design is
[A spam filter in knowledge](design/spam-filter.md). Off unless a project turns it on.

```yaml
projects:
  family:
    chats: [-1001234567890]
    collect: [all]
    spam: # or true, for these defaults
      thresholds: { spam: 0.9, clean: 0.2 } # a score at or above spam is spam, at or below clean is clean, between them unsure
      min-labels: 50 # weighted labels of each class the classifier needs before its verdicts count
      hold: owner-confirmed # holding starts once you have labelled spam; the only value so far
      ask-below: 0.5 # the model's labels below this confidence are asked about, like unsure ones
      model-weight: 0.5 # what one of the model's labels weighs in training (yours weigh 1)
      admin-weight: 0.75 # what a group administrator's label weighs; not below model-weight
      trust-labelled-senders: true # a sender you labelled not spam is not asked about again
      flags:
        groups: # where a group's flags go; elsewhere they go to your private chat
          -1001234567890: { chat: -1009876543210, topic: 12 } # its administrators' chat (and topic)
      actions: # the flag's action buttons, each ask (a button) or off; nothing is done without a press but what sure-spam: auto does
        delete: ask # 🗑 delete the flagged messages (in secretary chats, through chat automation)
        ban: ask # ⛔ ban the sender from the group, deleting the flagged messages with it
        mute: off # 🔇 mute the sender in a supergroup; off unless you turn it on
        mute-for: forever # how long a mute lasts: forever (until undone), or 1m to 366d, such as 30m, 12h, 1d, 1w
        revoke: ask # 🔒 in the bot's private chat, take the sender's access away, as /revoke does
        block-and-report: ask # ⛔ in secretary chats, report the sender as spam and block them through your own login (the envoy)
        sure-spam: off # secretary chats, spam the filter and the model agree on: off, confirm (a flag, one press) or auto (done, then you are told)
```

- **What is screened:** what the project collects, from anyone but you: people with access, bots,
  posts on behalf of a channel or by an anonymous administrator. Not strangers' messages (they
  never reach knowledge; [`spam.routing`](#strangers-messages) screens them on their way to a
  model), not the linked channel's automatic forwards, not what
  [excludes](#excludes) keep out. In [secretary chats](#secretary-chats), the other side's
  messages, when the project collecting `secretary` has `spam:`; besides what any message
  carries (links, mentions, a forward, an inline bot, the sender's Premium and username), the
  filter learns whether the record holds anything earlier of the chat and whether you ever
  wrote there.
- **The mark:** the verdict (`spam`, `unsure` or `clean`) and its score are stored with the message
  and shown to sessions, on the message and in history. It is a statistical guess, not a fact. A
  message with no mark wasn't screened: until the classifier holds enough labels, it gives no
  verdict and marks nothing.
- **Spam is kept out of knowledge:** a message marked spam is never extracted, live or by a
  backfill, unless you labelled it not spam.
- **Holding:** once you have labelled spam, a message marked spam on its way to a session or a
  helper from someone without access waits until it is labelled otherwise. People with access are
  marked, never held.
- **The model labels:** the extraction pass that reads a batch also labels each screened message
  in it spam, ham or unsure, with a confidence and, for spam, a reason (ad, scam, phishing,
  crypto, adult, impersonation, flood, other), in the same call. Its labels train the classifier
  at `model-weight`; it draws no concern from a message it labels spam. A backfill labels the
  history it reads the same way, and asks nothing: where the model and the filter disagree, the
  Spam page lists it.
- **When you are asked:** a model label that is unsure or below `ask-below`, or one that strongly
  disagrees with the filter's verdict (clean against a sure spam label, spam against a sure ham
  one), raises a flag, one per sender and chat, sent silently: 🛡 Spam?, where and from whom, the
  filter's and the model's views and a short excerpt, with ✅ Not spam and 🚫 Spam. People with
  access are asked only where the filter and the model agree it is spam, so in practice the flags
  are about bots, channel posts and the other side of secretary chats. A spam label both agree
  on is only counted, unless [`actions.sure-spam`](#sure-spam-in-secretary-chats) says otherwise
  for a secretary chat. A press edits the flag to what was done.
- **Your label wins:** it trains the classifier at full weight and withdraws the model's labels on
  the same sender in that chat that disagree with it. ✅ Not spam hands over the messages the
  filter held; 🚫 Spam ends the concerns drawn only from those messages.
- **Group administrators:** a group's flags go to `flags.groups` (its administrators' chat or
  topic) when set. An administrator's press labels at `admin-weight`, in that group only; the bot
  asks Telegram at the press whether they administer it. Your label overrides theirs.
- **Acting on spam:** below the labels, a flag offers what `actions` turns on and the bot may do
  there, asked of Telegram when the flag is sent: in a group 🗑 Delete messages (the bot needs to be
  an administrator who may delete messages), ⛔ Ban (one who may ban users; a channel posting is
  banned as a channel) and 🔇 Mute (supergroups only); in the bot's private chat 🗑 Delete messages
  and, for someone with access, 🔒 Revoke access; in a [secretary chat](secretary.md#spam) 🗑
  Delete messages through chat automation, where your connection lets the bot delete all
  messages (Telegram's `can_delete_all_messages`; the right to delete only its own sent messages
  isn't enough, the messages being the other side's), and ⛔ Block and report through your own
  login (the [envoy](envoy.md)), when `actions.block-and-report` is `ask` and your login is bound
  and logged in, its second press choosing Report and block or Block only. A line says which right
  the bot lacks for an action it can't offer, or that Block and report needs your login (`/envoy`). Each takes two presses: the first turns the flag into the question (what
  will happen, what can't be undone), the second does it, and the flag then says what was done and
  what couldn't be. An action labels the messages spam, as 🚫 Spam would. A mute lasts
  `actions.mute-for`: `forever` (the default) mutes until undone; a duration mutes until it runs
  out, and the flag says for how long and until when ("🔇 Muted for 1 day: … until 2026-12-23
  14:05 UTC or undone sooner"). In `mute-for`, `s`, `m` and `h` are seconds, minutes and hours,
  `d`, `w` and `y` days, weeks and years (365 days); it must be from 1 minute to 366 days, since
  Telegram takes a mute outside that as forever, and a value outside is refused when the config
  is read. Ban and Mute leave an ↩️ Undo button, which lifts a mute for a time sooner too (and
  does no harm once it ran out); a deletion can't be undone (Telegram deletes only messages under 48 hours old,
  and the bot's record keeps them, marked deleted). In a secretary chat, a deletion Telegram
  refuses (over 48 hours, say) is shown on the flag as Telegram gave it, with how many of the
  messages were older than that. Ban deletes the flagged messages too, where the
  bot and the presser may delete.
- **Who may act:** you; on a group's flag, that group's administrators, each action only with the
  right it needs there (asked of Telegram at the press: deleting messages for 🗑, banning users
  for ⛔ and 🔇; in a basic group any administrator). Revoke access, and anything on a secretary
  chat's flag, is yours only. The switchboard checks the press, the presser's and the bot's (or
  your connection's) rights again, and that the messages are the sender's (in a secretary chat,
  the other side's there, as secretary mode's record keeps them), before it acts; a right the bot
  lost meanwhile takes the button away and the flag says why. Every action is recorded with the
  [admin tools'](admin.md), with who pressed it.
- You label strangers' messages from their access request ([below](#strangers-messages)).
  `spam:`'s keys `drift-sample` and `signals` are refused until they are built;
  `actions.automatic` takes only `[]`.

### Sure spam in secretary chats

`actions.sure-spam` says what happens when the filter (`spam`) and the model (spam, at or above
`ask-below`) agree that the other side of a [secretary chat](secretary.md#spam) wrote spam. It
needs `block-and-report: ask`; a config with it on and Block and report off is refused.

- **`off`** (the default): only counted, as above. Anything done to the sender is your press.
- **`confirm`:** a flag, sent silently like the others, saying the filter and the model agree it
  is spam, with ⛔ **Report and block**, **Block only** and ✅ **Not spam** (and 🗑 Delete messages
  where it is offered). Being the question already, ⛔ takes one press. One flag per sender and
  chat; a sender already flagged for another reason keeps their flag, which takes the one press
  from then on.
- **`auto`:** the bot reports and blocks the sender through your login (the [envoy](envoy.md))
  without asking, then tells you in your private chat with it, silently: who, which chat, an
  excerpt, and what was done and what wasn't ("⛔ Blocked: …; not reported: …"). The notice has
  ↩️ **Unblock** (a block can be undone; a report can't be withdrawn) and ✅ **Not spam**, which
  labels the sender's messages not spam as the flag's would, and unblocks them. Automatic blocks
  go one at a time, so the envoy waits out Telegram's flood limits in turn; each is in the
  envoy's audit log and recorded with the [admin tools'](admin.md) actions, as automatic. The
  model's labels stand: no label of yours is made up for it.

Both act only on a secretary chat's other side, and only while an envoy account is bound to the
bot and logged in as you. Never on:

- you, or anyone with access to the bot (the switchboard checks this again before an automatic
  block, and refuses it for anyone whose access it can't rule out);
- a sender you labelled not spam in that chat;
- a sender already blocked through a flag.

`auto` asks with a `confirm` flag instead, saying why, when your login can't act now (none bound,
logged out, revoked, waiting out a flood limit: the flag's line says which), when you have ever
written in that chat (someone you talk with is never blocked unasked), or when you unblocked that
sender before. An automatic block that didn't block (an unknown chat, say) leaves the notice
asking with the one-press buttons. A flag or a notice is sent before anything is done; if it can't
be sent, nothing is.

**Senders marked spam earlier.** Turning `sure-spam` on doesn't touch the past: a sender who was
marked spam before (your 🚫 Spam, or the filter and the model agreeing) and isn't blocked through
a flag stays as they are until you press. When the setting goes from `off` to `confirm` or `auto`
and there are such senders, the bot says how many, with ⛔ **Flag them**; the Spam page of the
project collecting `secretary` has ⛔ **Spam senders not blocked**, and `/concerns spam past` does
the same. Each sends a `confirm` flag per sender (the latest twenty a run; run it again for the
rest), with the same exclusions; nothing is reported or blocked until you press, in `auto` too.
Without your login nothing is sent, and you are told why.

`/concerns` shows a 🛡 Spam page: the thresholds, the classifier's labels by source, how often the
model agrees with the filter and with you, administrators' agreement per group, the flags, and
the backfill's disagreements. `/concerns spam` prints it, and:

- `/concerns spam label <chat> <sender> spam|ham` labels what the sender wrote in a chat
  (`secretary:<chat>` for a secretary chat), as your label.
- `/concerns spam forget <chat>` drops the labels drawn from a chat.
- `/concerns spam past` flags the secretary chats' senders marked spam earlier and not blocked
  ([above](#sure-spam-in-secretary-chats)).
- `/concerns spam reset` drops every label, after a confirmation.

`/teleclaude status` adds a line: whether each screening project's classifier is trained, the
labels it holds, and whether holding has started.

### Secretary sessions: report and block

The session holding the [secretary role](secretary.md) has a tool of its own,
`knowledge_spam_block_report`, listed to no other session: it reports a secretary chat's other
side to Telegram as spam and blocks them, through your login (the [envoy](envoy.md)), when it
calls it. No flag, press or confirmation is needed, and `sure-spam` doesn't matter.

- **Input:** `chat_id` (the chat's other side's user id), `report` and `block` (both on by
  default; set one false to do only the other), and optionally `message_ids`, messages of theirs
  in that chat to label spam (the newest of them is also what your login looks them up by, if it
  hasn't met them).
- **What it does:** the same report and block as ⛔ Report and block, and then what your press
  would: the messages named, and those of the sender's open flag, are labelled spam as yours; the
  flag says "⛔ Reported as spam and blocked by session …" and offers ↩️ Unblock; the sender
  counts as blocked through a flag (so `auto` and the past senders' list leave them alone).
- **What it answers:** what was done and what wasn't; why nothing was, when your login can't act
  (none bound, logged out, revoked, waiting out a flood limit: `/envoy` to log in); and when the
  sender was already blocked through the bot.
- **Checked:** only a person who wrote in one of your secretary chats (as secretary mode's record
  keeps it), never you or the bot. Each request is in the envoy's audit log and recorded with the
  [admin tools'](admin.md) actions, naming the session.

### Strangers' messages

`spam.routing`, one flag for the whole bot, screens strangers' messages on every path that hands
them to a model outside knowledge, with the same classifier. It needs the extension on, not a
project collecting or screening anything. Off unless you turn it on.

```yaml
knowledge:
  spam:
    routing: true # or the long form, with these defaults:
    # routing:
    #   spam: hold # or drop (kept, never handed over), or mark (handed over, marked)
    #   label-unsure: off # the only value so far
    #   access-requests: as-usual # the only value so far
    #   with-access: mark # people with access on watch paths: marked, never held
```

- **Who is a stranger:** in the bot's chats, someone with no access to it (not you, not a person
  you gave access, not a peer bot you allowed); the linked channel's posts that Telegram forwards
  into its discussion group count too. In [secretary chats](#secretary-chats), the other side of a
  chat you never wrote in and that `secretary.chats` doesn't list, unless you labelled them not
  spam. Bots and posts on behalf of a channel are left to the projects' `spam:`.
- **The paths:** a watched hashtag's helper (a tag's `stranger:` route, or a `triage` tag's own
  helper), a watched topic's `stranger:` route, the triage and delegate helpers of `dms:`, the
  front desk and other sessions, and secretary chats routed to the secretary role. A stranger's
  message that reaches no model (one that only raises an access request, say) isn't screened.
- **What happens:** spam is held, once you have labelled spam at least once, as in a project: kept
  and marked, handed over when labelled not spam. `drop` keeps it and never hands it over; `mark`
  hands it over marked. `unsure` goes on marked. Until the classifier holds 50 weighted labels of
  each class (thresholds 0.9 and 0.2, a project's defaults), nothing is marked.
- **People with access** on a watch path (`from: all`) are screened and marked, never held or
  dropped; on other paths they aren't screened by this flag.
- **🚫 Spam on the access request:** the request a stranger's message raises gains 🚫 Spam beside
  Deny, while the flag is on (or a project screens the chat the request came from). One press
  denies them and labels their attempts spam for the classifier: the messages that addressed the
  bot and those a watched tag or topic took, as the store keeps them (without Telegram's entities,
  so links count only as words). The request then says so, and ✅ Not spam takes the label back,
  handing over a message the label held.

## Configuration

```yaml
telegram:
  my_bot:
    extensions:
      knowledge:
        model: haiku # the extractor's small model
        debounce: 1m # a conversation is read once quiet this long (90s, 2m, 1h)
        idle-after: 7d # an until-closed concern ends when its conversation is idle this long
        transcribe-live: false # true: voice notes are transcribed before they are read (see Voice notes)
        watch-min-score: 0.75 # what a concern watch's partial text match needs (see Concern watches); provisional
        spam:
          routing: true # screen strangers' messages before a model reads them (see Strangers' messages); default off
        exclude: # never extracted, in any project (see Excludes)
          chats: ["@some_group"]
          senders: [bots]
          kinds: [sticker]
        projects:
          default: # the whole bot, or every chat no other project names
            collect: [addressed, watch, agent]
            max-kinds: 16
            exclude-categories: [] # concerns the extractor tags with one are refused; { category, action: flag } tells you too (see Excluded categories)
            watches: {} # concern watches held by roles (see Concern watches)
            kinds:
              subject: { description: "An area someone is working in", lifetime: judged }
              intent: { description: "A change someone means to make", lifetime: until-closed }
              decision: { description: "A design choice made", lifetime: until-superseded }
              question: { description: "Something unresolved", lifetime: judged, max-age: 90d }
              risk: { description: "A possible problem", lifetime: 30d }
          family:
            chats: [-1001234567890] # the chats this project holds
            collect: [all]
            spam: true # screen what it collects for spam (see Spam filter); a map sets its keys
          personal:
            collect: [secretary] # your own private chats in secretary mode; one project at most
```

`knowledge: true` turns it on with one project and no kinds: the extractor then only proposes
kinds until you adopt some. A change to the section applies when the config is reloaded.

The registry is a database of the extension's own (`knowledge.sqlite` in the bot's data folder),
outside the bot's store.

## Status

`/teleclaude status` and `doctor` show the extension's line: its projects, how many concerns are
live, superseded and ended, the batches extracted and refused (and how many were flagged to you),
the conversations waiting, the [concern watches](#concern-watches) per project with the events sent,
and the last failure. With `transcribe-live`, a line for [voice notes](#voice-notes): how many were
transcribed and how many couldn't be, how many wait for the transcriber, and the transcriber's
state when it isn't ready (or that it isn't set up).
