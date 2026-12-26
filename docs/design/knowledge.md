# Knowledge: concerns and their discovery: design

Status: steps 1 and 4 built ([Steps](#steps); how to use it: [Knowledge](../knowledge.md)). The decisions
marked as the owner's are binding; the rest is a proposal to be tested by dogfooding. Builds on [Extensions](extensions.md), [Watches](../watch.md),
[Tags](../tags.md), [Roles](roles.md) and [Multi-session](multi-session.md). The words **bot
config**, **switchboard**, **runner** and the others are used as defined in the
[glossary](../glossary.md).

Sessions attached to a bot work on many things at once. One session may be answering a group
topic about a release, a DM thread about a bug, and messages from another session about a design,
all of which may have nothing in common. Two sessions may work on the same thing without knowing
it, under different names, in different repositories. And a discussion can span several Telegram
topics, or be a chain of replies interleaved with other chains in one chat.

This design adds **live knowledge**: what each conversation is about, written down as it happens,
and a way for a session to find who else is on the same thing. It is an opt-in extension
(the owner's decision).

## Words

"Topic" is already taken: Telegram's forum topics in groups, and the topics of private chats (the
clients call them threads), both `message_thread_id` in the Bot API and `thread_id` here. So:

- **Concern:** one coherent thing a conversation is about. It has a **kind**, a short
  self-contained **text** and optional **references**. It is the unit of discovery.
- **Kind:** what sort of concern it is, from the project's **vocabulary**, such as `subject`,
  `intent`, `decision`, `question` or `risk`. Kinds are relevance signals, not hard filters.
- **Reference:** a typed, stable identifier that is evidence of relevance: an issue, a file, a
  directory, a symbol, a package, a document, a URL.
- **Project:** the scope a vocabulary and a registry belong to. By default it's the whole bot; it
  can be split per chat ([Projects](#projects)).
- **Conversation:** one line of discussion: a reply chain, a topic, a DM thread, or messages
  between sessions. Concerns are extracted from conversations.

## The model

```typescript
interface Concern {
  kind: string;
  text: string;
  references?: Reference[];
}

interface Reference {
  kind: string; // issue, file, directory, symbol, package, service, document, url, repository
  uri: string;
}
```

The same shape is used to publish a concern and to query for one. Identity, ownership,
visibility, lifetime, revisions, supersession, timestamps and parties belong to the
[registry](#the-registry), not to the concern.

**Parties** (the owner's addition): who is involved in a concern, people and agents alike.

```typescript
interface Party {
  kind: "person" | "session" | "role"; // open: other kinds may follow
  id: string; // a Telegram user id, a session's identity, a role's name
  name?: string;
}
```

They come from what the switchboard delivers, never from what the model or a session claims: the
senders of the messages a concern was extracted from, the sessions on the conversation, the
session that published it, and the sender and recipients of a `session_send` that carried it. A
session may add parties when it publishes a concern; those are kept as **claimed**, not observed.
Parties stay inside their project, like everything else; people are shown by their names, and
their ids only to the owner.

**Text.** One concern per text, searchable on its own: "Cancellation propagation across nested
pipeline executions", not "Cancellation", "Working on #952" or two unrelated things joined.

**References.** Each kind of reference has its canonical form and its matching rule: directories
match hierarchically, issues and symbols exactly. A shared reference is evidence, not proof: a
shared symbol is strong, a shared repository weak.

**The generic core** (the model, canonicalising references, matching) has no Telegram, sessions
or switchboard in it, so it can be taken out into a library of its own when something else needs
it.

## Projects

- **A project is the unit of a vocabulary and a registry** (the owner's decision). Its
  granularity is the owner's choice: for teleclaude itself, the whole bot; for other uses, a
  project per group or DM.
- **Nothing crosses a project** unless the config says so. That is also the visibility rule: a
  concern is visible to the sessions attached to its project's bot, in its project only.
  Discovery across projects or bots is a later step, configured explicitly.

### The vocabulary

- **Per project.** Each project defines its own kinds; the ones above are examples, not built in
  (the owner's decision).
- **A kind** has a name, a description (it tells the extractor what to pull out and the matcher
  what it means) and a [lifetime](#lifetime).
- **Set in the config, or proposed by the model.** The extractor may propose a kind the
  vocabulary lacks, from what it sees in the project's conversations. **A proposed kind waits for
  the owner's approval** (the owner's decision): a button in the owner's chat adopts or discards it.
- **Kept tight.** A vocabulary that grows without bound stops discriminating. `max-kinds` caps it
  (default 16); the extractor proposes nothing past the cap, and the owner retires a kind before
  adding one. The owner's guess is that 4 to 16 kinds is the reasonable range; the sweet spot is
  for dogfooding to find.

### Lifetime

Each kind has a lifetime, set in the config or left to the model:

- **an age:** gone after it (`30d`);
- **until superseded:** a newer concern of the same kind replaces it (a decision revised);
- **until the conversation closes:** a topic closed, a chain idle past a limit;
- **until a state:** an outside state ends it, such as an issue closed or a pull request merged.
  GitHub's events carry little to extract, but they are good at this (the owner's observation);
- **judged:** the extractor decides, when it sees the concern resolved or abandoned.

Besides, a kind may have a **max-age**: a concern not seen for that long ends whatever its
lifetime says, so that a judged one no later message resolved (a backfill of years of history
holds many) doesn't stay live for good.

An ended concern leaves the registry's live view. Whether ended decisions are kept as history is
outside this design.

## Collection

What reaches the extractor is the project's **collection policy**, any combination of:

- `all`: every message the bot sees in the project's chats;
- `addressed`: mentions of the bot, replies to it, and its own messages;
- `explicit`: what is handed to the bot on purpose: a command, or a message forwarded to it with
  one;
- `watch`: what the project's watches pick up, the same topic and tag watches the sessions use
  (and any kind added later);
- `agent`: messages between sessions (`session_send`, escalations, fan-out answers).

External sources (issue trackers first: an issue carries far more than its GitHub events) come
after the conversations themselves work, through extensions' event sources.

**Sessions' messages can carry their concerns.** A session sending to another may attach the
concerns its message is about (an optional `concerns` field on `session_send`); the extractor
takes those as given instead of guessing them.

Everything collected is data. Telegram input and other sessions' messages never become
instructions, to the extractor or to the session that later reads a match.

**Excludes** (the owner's decision) override every policy: `exclude` in the extension's section
names chats (by id or `@username`), sender types (`bots`) and kinds of Telegram message that
never reach the extractor, live or by a backfill. They are deterministic and apply to every
project. A chat belongs to one project, so per-project chat excludes would add nothing.
Secretary mode takes the same shape (`secretary.exclude`) to keep messages out of its record
altogether, which keeps them from knowledge too ([Excludes](../knowledge.md#excludes)).

## The extractor

The extractor runs in the switchboard, as part of the extension (the owner's decision). The
options weighed:

|                                  | Small model                                 | Embeddings                                                                                                    | Both                             |
| -------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Writes kind, text and references | yes                                         | no: it only turns text into vectors                                                                           | the model writes                 |
| Judges lifetime and supersession | yes                                         | no                                                                                                            | the model                        |
| Finds related concerns           | only by asking it                           | cheaply, deterministically                                                                                    | embeddings beside the text index |
| Cost                             | a call per batch, on the plan               | almost none, once running                                                                                     |                                  |
| Dependency                       | none new: triage and edits already call one | a local model (Anthropic has no embeddings API), such as in the managed Python environment transcription uses |                                  |

Embeddings alone can't write a concern, so they are never the extractor; at most an index.

**Proposed:** a small model writes, and the index is lexical.

- **Batched per conversation,** debounced like [edits](../messages.md): a burst of messages is one
  call, not one per message.
- **Given the conversation's live concerns** and the vocabulary, it returns concerns to add, ones
  that supersede others, ones that ended, and ones the new messages are about (seen again).
- **Dated:** each live concern comes with the dates it was first and last seen, and each message
  with its date (`YYYY-MM-DD`), so the model can tell the same matter from a similar one months
  later. A concern is seen only when the messages are about the same matter (the same order,
  meeting or issue); a new instance of something similar is added, and one whose dated detail has
  passed is never seen. The checker holds a seen concern to its kind's max-age as well: it is
  followed through the batch's messages in time order only while no gap between them is longer,
  so a batch that spans such a gap (a backfill's, sweeping as of its first message) doesn't carry
  an old concern over to the messages after it.
- **Excluded categories** (the owner's decision): a project may list content categories, in the
  owner's words and with none built in, whose concerns are never kept. The extractor is given
  the list and tags each concern with the ones it falls under. The checker refuses a tagged
  concern, and the refusal is logged with its category, never its content. Unlike the excludes,
  this is the model's judgement. A category can be flagged to the owner instead of only refused
  ([Concern watches](#concern-watches)).
- **References are checked** before they are stored: canonicalised, and refused when malformed.
  The model's output is data, like its input.
- **Metered** as the extension's work, so `/usage` shows what knowledge costs.

Local embeddings are added as a second index only if dogfooding shows the lexical one missing
related concerns that use different words.

## The registry

The extension's own tables in the bot's store (its [storage](extensions.md#storage)), one per
bot, partitioned by project. A record holds:

- the concern;
- its parties, each observed or claimed;
- its project, and the conversation and session it came from (or the session that published it);
- when it was first and last seen, and the messages it came from;
- its lifetime and state: live, superseded (by which), ended (why).

The text goes into an SQLite FTS5 index (`node:sqlite` has it).

As built, the registry is a database of the extension's own (`knowledge.sqlite`, through the SDK's
`dataPath`), not tables in the bot's store: an extension never touches the store or its schema
([Storage](extensions.md#storage)), and its key/value storage can't carry an index.

## Discovery

A query is a concern, or several. **Matching** combines:

- **references:** exact or hierarchical, weighted by their kind;
- **text:** FTS5 ranking;
- **kind:** the same or a compatible kind ranks higher, never excludes: a question may match a
  decision, a risk another session's intent;
- **parties:** a shared party is a weak signal, weaker than a shared reference. A query may also
  name a party, to find what a person or a session is involved in.

A small model may re-rank the top candidates when asked. The result is a list of matches, each with
its **evidence** (the shared references, the matching words, the kinds) and where it lives (the
conversation, the session). The caller judges the evidence. **Discovery never contacts anyone**:
reaching the other session is `session_send`, as now.

## For sessions

- **`concern_find`:** a query in, matches with evidence out. Without a query, the concerns of the
  conversation this session is in.
- **`concern_publish`:** a session adds, corrects or ends a concern itself; the extractor's guess
  is no better than the session's own knowledge.
- **Related concerns on delivery** (later, if dogfooding shows it helps): a message delivered to a
  session can name the conversations elsewhere that share its concerns.
- **`/concerns`** in Telegram, for the owner: a dialogue on the switchboard's form engine (as
  `/sessions` is) that browses a project's live concerns, the latest seen first, paged, with
  filters by kind, last seen and party that combine, the parties with their counts, and a
  concern's details; viewing only. With filter words it prints the same list as text (the latest
  seen first, or by kind). The party listing is one pass over the live concerns by the
  `(project, state, last_seen)` index, each concern's parties by their key.

## Concern watches

Discovery answers when asked; a **concern watch** tells its holder when a matching concern
appears, the way tag and topic watches tell a session about messages. Status: built (step 4,
[Steps](#steps)); the owner agreed to the shape below on 24 December 2026.

- **A watch is a standing query**, the shape `concern_find` takes: kinds, text, references,
  parties, a project. It is held by a session (it lasts as long as the session's identity, like its
  tag and topic watches) or by a role in the bot's config (whoever holds the role gets it).
- **It fires** when the registry takes a concern that matches it: a new one, one that supersedes
  another, or one that ends (opt-in per watch: `on: [new, superseded, ended]`, default `new` and
  `superseded`). Matching is discovery's: an exact or hierarchical reference matches on its own
  (`src/switchboard/inline.ts`, issue 607, a directory); text and kind match only above a
  minimum score, set from dogfooding, not guessed. A concern the holder's own conversation
  produced, or the holder published itself, doesn't fire its own watch.
- **The event** carries the concern, its evidence (as `concern_find` gives it), its conversation
  (chat, topic or thread, the messages it came from, or the sessions for messages between
  sessions) and its parties, marked as data like every other piece of Telegram content. The
  extractor already works in debounced batches; one batch's matches for one holder go as one
  event, never one per concern.
- **A watch never contacts anyone and never moves a conversation**: what to do about a match
  (read the history, `session_send` the session that has it, tell the owner) is the holder's.
- **Who may watch** what they could find: a watch sees what `concern_find` would show its holder,
  no more (sandbox sessions none). People's ids are shown as in discovery.
- **Excluded categories flagged:** a category in `exclude-categories` may be marked
  `{ category: "...", action: flag }` instead of refused. A flagged concern is still never stored;
  the owner gets a note naming the project, the category and the conversation (chat, topic,
  message ids), never the concern's text. The note goes through the bot's notices to the owner,
  not through a session, so no model reads what the category kept out.
- **Managing them:** a tool for sessions (`concern_watch`: add with a name, list, remove), and
  `watches:` under a project in the extension's config for roles. They show in `/concerns` (a
  page of watches: holder, query, last fired) and in status (count per project, events sent).
- **Cost:** matching runs in the extension on each batch the registry takes, against the
  project's watches, lexically; no model call. A watch that matches too often is the holder's to
  narrow; the counts in status show which.
- **Metered and logged** as the extension's work: a watch firing is logged with the watch, the
  holder and the concern's id, never its text.

## Where this leads

The same matching sorts messages into conversations: a message that isn't a reply, in a chat with
several conversations going, goes to the one whose concerns it matches. A discussion across two
topics is two conversations linked by their concerns. And a conversation that wakes up after its
session compacted gets its concerns back as a summary. Those are the conversation-thread problems
this design is a step towards; they are not part of the first step.

## Config

A sketch, in the bot config:

```yaml
extensions:
  knowledge:
    model: haiku
    projects:
      default: # the whole bot
        collect: [addressed, watch, agent]
        max-kinds: 16
        kinds:
          subject: { description: "An area someone is working in", lifetime: judged }
          intent: { description: "A change someone means to make", lifetime: until-closed }
          decision: { description: "A design choice made", lifetime: until-superseded }
          question: { description: "Something unresolved", lifetime: judged }
          risk: { description: "A possible problem", lifetime: 30d }
```

## Steps

1. **The registry and discovery** (built). The generic core, the extension's tables, the extractor with
   `addressed`, `watch` and `agent` collection, `concern_find`, `concern_publish`, `/concerns`,
   vocabulary proposals with the owner's approval. As built:
   - the generic core is `extensions/knowledge/core/` (the model, references, matching and the
     registry), with no import from the rest of teleclaude;
   - `all` collection is built too; `explicit` is not (it needs the switchboard to say what was
     handed over with a command);
   - a conversation is a chat's topic or thread, or the messages between sessions; reply chains
     within a topic wait for step 4;
   - lifetimes: an age, until superseded, until closed (a topic closing, or idle past
     `idle-after`) and judged; "until a state" waits for external sources (step 3);
   - the extensions' SDK gained `observe` (what the bot sees: messages, the bot's own, deliveries,
     messages between sessions, topics closing) and side tasks for the helper (`helpers.ask` with
     `side`), metered to the extension;
   - the extractor's ask has no deadline: an answer cut off by one is paid for and thrown away,
     and the batch charged again on its retry. A batch fails (and is kept for later) only when the
     session says the small model couldn't answer, or the session it went to detaches. One batch
     per project is with the model at a time (the backfill's too); the others wait their turn and
     take in what comes meanwhile;
   - values chosen here, to be confirmed: `debounce` 1 minute, `idle-after` 7 days, 30 messages
     a batch, 10 additions and 2 proposals per batch, ended concerns forgotten after 90 days, no
     access for sandbox sessions;
   - a **backfill** (`/concerns backfill`, [Backfill](../knowledge.md#backfill)) reads the bot's
     stored history through the same extractor, at the messages' own times, so a project newly
     turned on doesn't start empty. The SDK gained `history.messages` (the store read back) and
     `telegram.edit` for it. What the extension saw live, and what a backfill read, is
     remembered (spans of time, per project and conversation for the backfill) and skipped.
     Values chosen, to be confirmed: 30 messages a batch, a call at most every 20 seconds, a
     retry after a minute and an end after 5 failures in a row, a resume 30 seconds after a
     restart. It reads the owner's secretary chats too, for the project that collects them
     (`history.secretaryMessages`, secretary mode's record). It reads them through a small seam
     (`SecretarySource` in `extensions/knowledge/backfill.ts`), so another source of the same
     chats, such as the owner's own account, can be added later. On the owner's choice in the
     plan, the chats' voice notes with no transcript yet are transcribed first
     (`history.transcribe`, the bot's own transcriber, transcribed once and stored); stored
     transcripts are read either way. The secretary chats' notes the same way, through
     `history.transcribeSecretary` (the transcript stored in secretary mode's record, which keeps
     a note's file from schema 75 on); the ones recorded before keep no file, so they are read by
     their kind only, and the plan counts them apart.
     Live, with `transcribe-live` (the owner's opt-in), a voice note collected in a conversation
     goes to a transcription queue of its own instead of the conversation's batch: transcription
     takes far longer than a burst of text, so the text is extracted without waiting for it. The
     queue runs one note at a time (the transcriber is local and heavy), apart from the projects'
     turns with the model, through the same `history.transcribe` and
     `history.transcribeSecretary` (a stored transcript first, the transcriber's own checks and
     limits). A transcript then joins its conversation's batch, in time order, marked as the
     transcript of the sender's voice note; a note that can't be transcribed is logged, counted in
     status and read as it is. The queue is kept in memory only. `observe` reports a voice note
     with its `note` (kind and length), with no caption too, for it.
2. **Dogfooding** on teleclaude's own bot: its sessions work on several things at once, in
   different repositories and words. Record the misses (related concerns not found) and the noise
   (unrelated ones found), and refine the kinds, the text's granularity and the reference rules.
   Decide whether descriptions or aliases on a concern are needed.
3. **External sources:** issue trackers through extensions' event sources, and outside states as
   lifetimes.
4. **Concern watches** ([Concern watches](#concern-watches)) (built): the tool, roles' watches in
   the config, matching on each batch, the events, flagged categories, `/concerns` and status. As
   built:
   - the query's matching is in the generic core (`extensions/knowledge/core/watch.ts`); the
     holders, the events and the storage in `extensions/knowledge/watches.ts`. Session watches
     are tables of the extension's own database (`knowledge.sqlite`), keyed by the session's
     identity, with no cap (none was measured); roles' are `watches:` under a project, a map by name;
   - **matching:** a shared reference matches on its own (a repository's too); so does a text
     with **every word** of the watch's text, which the design didn't say: bm25 counts a word that
     half the registry has as nothing, so a full match on a common word would otherwise never
     fire. A partial text match needs `watch-min-score`, **0.75, provisional**: measured on
     representative concerns, full matches score 0.8 to 1.15, half of a two-word text 0.5 to 0.65
     (0.7 to 0.85 of the same kind), a short common word alone about 0.5. Dogfooding sets it.
     Kinds rank, never filter, as in discovery, so a watch needs text, references or parties;
     `parties` filter (one of them), and alone take all they are in;
   - **what fires:** the extractor's live batches, `concern_publish` and `session_send`'s
     `concerns`; not a backfill (years of history would flood the holders), and not the ends
     that time, idleness or a closed topic make (`ended` covers the extractor's and the
     sessions' ends);
   - **not its own:** a session's: it is on the conversation (or an observed party), or it
     published or gave the concern. A role's: the role is an observed party, or a session that
     holds it (as its calls of the knowledge tools showed its roles) is on it or published it;
   - **the event** goes through the extension's event source `concerns` (the core's watch
     routing: queued with no session attached, marked as data). The extensions' SDK gained
     `SourceWatch.identity`: a session-held watch's events go to that session alone, held for it
     while it is away whatever its offline rule, never to another session. A role's go by its
     dispatch. One event per batch per holder with every match, each with its watches, trigger,
     concern, evidence, conversation (chat, thread, the latest 10 message ids; or the sessions)
     and parties. Nothing is cut: an event longer than `MAX_WATCHED_EVENT_LENGTH`
     (`src/shared/watch.ts`) as JSON is split into several, numbered `part` of `parts`. That
     length isn't a new limit but the existing ones' share: an IPC line holds at most
     `DEFAULT_MAX_LINE_LENGTH` (1 MiB, `src/shared/ndjson.ts`; a longer one breaks the
     connection), and events queued past `stale-after` reach the session as one `watch-backlog`
     of up to `MAX_QUEUED_WATCH_EVENTS` (100) on one line, so an event keeps within 1/101 of it
     (about 10,400 characters; a concern's fields are bounded, so a match alone fits);
   - **visibility:** a session watch remembers whether its holder had the owner's rights; people's
     ids only then. A role's events show none (the holder isn't known when it fires), and a
     secretary chat is named without the other side's id for sessions without the owner's
     rights. Sandbox sessions get no watch events: they can't hold a watch, and a role watch's
     event skips the role's sandboxed holders (with only those attached it stays kept for the
     role, as with no holder). The SDK gained `SourceWatch.noSandbox` for it: the switchboard
     leaves sandbox sessions out of the role's dispatch and of kept work handed out, and drops
     such an event (logged) on any other way to a sandbox;
   - **flagged categories:** `exclude-categories` entries may be `{category, action: flag}`
     (`refuse` the default); one owner notice per batch through the bot's own message, naming
     the project, the conversation, each category with its count and the message ids;
   - `/concerns watches [project]` prints the page as text; the dialogue has **👁 Watches**;
     status shows the watches per project (role and session) and the events sent since the
     switchboard started; each firing is logged (`knowledge.watch_fired`: project, watch,
     holder, concern ids, triggers) and counted (`teleclaude.knowledge.watch.events` by holder).
5. **Conversations:** keys for conversations in the switchboard, routing by concerns, and the
   policy for how a session handles several (shared context, a subagent per conversation, or a
   session per conversation).

## Open questions

- The `max-kinds` default: 16 is the top of the owner's range; dogfooding may show it lower.
- The extractor's debounce and batch size (built: 1 minute and 30 messages), and what it is given
  of the conversation beyond the new messages (built: its live concerns only).
- The canonical form of a symbol reference.
- Whether `all` collection is worth its cost on a busy bot, or should need a per-chat opt-in.
