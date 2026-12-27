# Spawning sessions: design

Status: step 1 built (a runner spawns on the user's request; see [Steps](#steps)), and of step 4
the runner SDK and the GitHub runner part ([Runner extensions](runner-extensions.md#step-1-as-built)),
the channel between extension parts, the choices exchange and the GitHub lists
([step 2](runner-extensions.md#step-2-as-built)), and `/spawn` as the pre-filled form, with
continuing a folder's earlier conversation ([step 3](runner-extensions.md#step-3-as-built)).
In a session's own topic, `/clear`, `/restart_session` and `/model` are built, with stopping
and starting a session's claude inside the runner ([session control](headless-runner.md#session-control));
the owner's `/sessions` dialogue ([The owner's control](#the-owners-control)) is built in place
of `/spawns` and `/spawn end`; the fair share of the streaming budget is built
([Streaming](#streaming)), and so is `/spawn clean` ([Cleanup](#cleanup)); every step is built
([#266](https://github.com/zmij/teleclaude/issues/266)). The decisions
here are the owner's, from the comments on #266. Builds on [the runner](headless-runner.md),
[Roles](roles.md) and [Extensions](extensions.md). The **runner**, **runner config**, **bot
config** and the other words are used as defined in the [glossary](../glossary.md).

Today a session runs because someone started it: an interactive `claude` with the plugin, or a
runner (`teleclaude run`) as a service. **Spawning** is the user's deliberate act of creating a
new interactive session: in the same folder, in a new one, or in an existing worktree, optionally
continuing a conversation that was there before. A runner starts it. The user asks with `/spawn`
in Telegram, or asks a session, which helps them spawn.

## Who spawns

- **Only a runner spawns.** A runner starts and supervises the spawned session the way it
  supervises its own: headless `claude`, resumed when it exits, its answers in its own topic.
  The switchboard never runs a harness; it carries spawn requests to a runner. "Runner" here is a
  capability a link declares, not a kind of process: today only the runner declares it
  ([What a runner is, for the switchboard](runner-extensions.md#what-a-runner-is-for-the-switchboard)).
- **It is the user's act.** A session can help: when the user asks it for a new session ("do this
  big job in another session"), it spawns one with the `spawn` tool. It formulates the first
  message as the user's request, quoting them where it can, and the new session gets it as the
  owner's request, not as another session's data. The session uses the tool only when the user
  asks for a new session.
- **Not subagent routing.** A session passing a piece of its own work to another session (a head
  session delegating, as with subagents) is a different scenario, not built here; spawning across
  OS users or hosts for that is a later, separate discussion.
- **Who may ask:**
  - the owner, from Telegram, with `/spawn`;
  - a session, through the `spawn` tool, for the user who asked it;
  - an extension, through the SDK hook ([below](#the-extension-hook)).
- **No gate for now.** Each of those passes only the checks it already passes: the owner is the
  owner, a session is an attached session, and an extension is loaded for the bot. The request's
  handler marks the one place where trust gating will be added later
  ([#258](https://github.com/zmij/teleclaude/issues/258)); nothing is gated yet.
- **No cap** on how many spawned sessions run.

## Which runner takes a request

- **From a session's thread:** that session's runner. `/spawn` there opens the
  [form](#the-form) with the current runner already selected; in the thread of a session no
  runner runs, the form asks for the runner, saying why.
- **From General** (or anywhere outside a session's thread): the only runner, else the form
  asks for the runner first.
- **From a session's tool:** the runner the request names, else the session's own, else the only
  one; with several and none named it is refused.

**Every runner takes spawns.** A runner with no `spawn:` key uses the defaults ([Config](#config));
there is no gate. When no runner is attached, `/spawn` says so.

**A runner needs no session to take them.** It is linked to each of its bots through
[its own link](headless-runner.md#the-runners-own-link) as well as its sessions', so a runner none
of whose sessions runs on the bot, or one with no session of its own (`session: false` in its
runner config), is offered by the form and takes spawns; a spawn that came on its own link takes
the runner's plans, not a session's. It is still one runner: counted once, its own session's link
speaking for it while that is linked.

## The form

`/spawn` is a pre-filled form: one message, every field with a default, a picker per field, as
the `/spawnw` prototype showed it; its folder step is designed in
[Runner extensions](runner-extensions.md), and it is built as
[step 3 there](runner-extensions.md#step-3-as-built). It superseded the wizard, which was
designed first as:

`/spawn` in Telegram is a wizard: each step is a message with a reply keyboard of the choices. The
steps (to be polished later):

1. **Runner:** which one takes the spawn ([above](#which-runner-takes-a-request)).
2. **Folder:** the same one as the runner, a new one under the root, an explicit one, or an existing
   worktree or folder from a list ([Folders](#folders)).
3. **Session:** a fresh one, or one of that folder's earlier sessions to continue
   ([Continuing a session](#continuing-a-session)).
4. **Lifetime:** persistent or transient ([Lifetime](#lifetime)).
5. **Roles:** the spawned session's roles, by default the runner's.
6. **First message:** optional, the owner's words, sent to the new session as they are as its
   first input.
7. **Name:** the wizard suggests one ([Naming](#naming)), and the owner can type another.

Arguments skip steps: `/spawn transient root` asks only what is left. A request from a session or an
extension fills in what it knows. With the form, `/spawn <name> [folder]` spawns at once when it is
clear and opens the form pre-filled when something is missing or unclear; what counts as that is in
[Runner extensions](runner-extensions.md#spawn-with-arguments).

## Naming

The wizard suggests a name: the branch for a GitHub spawn, otherwise a short slug of the first
message, otherwise `spawn-N`. The owner can type another. The name is used for the session, its
topic and its folder under the root.

## Folders

- **The same folder** as the runner's session.
- **A new folder under a root:** the runner creates one per spawn in `spawn.root`
  ([Config](#config)).
- **An explicit folder:** named in the request. It also tells a GitHub spawn where to start the
  worktree.
- **A worktree:** with a Git repository, the [extension hook](#the-extension-hook) shapes the folder,
  for example the GitHub extension's new worktree on a branch for an issue or a pull request.
  Checkouts of several repositories are a later follow-up.
- **Reuse:** a spawn can start in an existing folder or worktree.

### Continuing a session

When a spawn starts in an existing folder, the runner looks for a session to continue there. It
lists that folder's Claude Code conversations (`~/.claude/projects/<folder>`) and offers the most
recent ones, with their last activity, next to "fresh". When that folder's session is already
running, the spawn is refused and the wizard points to its topic.

**As built** (with the form): the form's Session field, for a folder that exists (the runner's
own, a typed path, an existing worktree). The runner answers a `sessions` query (`spawn-query`,
`{what: "sessions", folder, offset, limit}`, spawn protocol 4) with a page of the folder's
conversations, most recent first: the last activity as the label, the first thing typed as the
detail, and the one a running session of that runner holds locked (`running in <name>`). The
spawn names it as `resume` (a conversation's id), which the switchboard sends only to a runner of
protocol 4; the runner checks it is that folder's and not running, and starts the session on it
(its state file's `sessionId`, so the first start is `--resume`d). A new folder starts fresh.

## Lifetime

The owner decides whether a spawn is kept and revived:

- **Persistent** (the default): resumed when its runner restarts, until it is ended.
- **Transient:** stated when spawning. It isn't revived when its runner restarts.

**When the runner's own session ends,** its spawned sessions keep running: the runner process lives
as long as any of its sessions does. When the runner restarts, it brings back its persistent
sessions.

On restart, a transient spawn's clean folder is removed, and one with uncommitted or unpushed work
is kept. A bare folder (no version control) can't be told dirty or clean, so it is kept. Kept
folders are removed with the [cleanup commands](#cleanup).

Telling a folder clean is the extensions' runner parts' (the GitHub part's `git status`), so the
core keeps no Git: without a provider that claims it, a folder is removed only when it is empty
([Runner extensions](runner-extensions.md#cleanup-without-git-in-the-core); built in its step 1).

## Cleanup

- `/spawns` lists the spawned sessions with their state: running, stopped, and their folder dirty
  or clean.
- `/spawn end <name>` stops one.
- `/spawn clean` removes the folders of stopped sessions, and asks first for a dirty folder or a
  bare one.

Each offers a reply keyboard, so nothing needs typing.

**As built:** the list and End are the owner's `/sessions` dialogue instead
([The owner's control](#the-owners-control)); `/spawn end` points there. `/spawn clean` is a form
on the switchboard's form engine (`src/switchboard/clean-form.ts`, in the style of `/sessions`, its
buttons inline as the other forms' are, rather than a reply keyboard):

- **What it removes.** "Stopped" in the list above is the ended spawn of the as-built model (a
  stopped spawn is kept to start again, so its folder is never touched). When the owner ends a spawn,
  or a transient spawn's folder is kept at a restart (or its removal fails), the runner keeps the
  folder as a **leftover** in its state file (`leftovers`: name, folder, the provider's
  `{extension, kept}` and label, when it ended), but only a folder it or its provider made
  (`created`): the runner's own folder, a named path and an existing worktree are never removed.
  Spawns ended before this left no leftover.
- **The protocol**, spawn protocol 6 (a runner that declares less is told to be too old):
  `spawn-query` `{what: "leftovers"}` answers `{folders: [{name, folder, label?, state, why?,
  inUse?, at?}]}`, `state` being the provider's or the core's (as at a restart: an extension's
  folder by its provider, a root folder by a provider that claims it, else `empty`, `missing` or
  `bare`) or `unknown` (its extension is off: only it can tell and remove the folder); `inUse` names
  a session that runs in the folder or inside it, of this runner (a stopped spawn's too) or another
  of its group. `spawn-control` `{name, action: "clean", folder, force?}` removes it, waiting as
  long as a `resolve` (Git runs).
- **Asking first.** An empty, clean or missing folder goes at the owner's press, and the form's
  action removes all of them; a dirty or bare one opens a confirmation, and its yes sends `force`.
  The runner judges the folder again before removing it and refuses a dirty or bare one without
  `force`, one in use and an unknown one. A provider removes what it prepared (`remove`: the GitHub
  part's `git worktree remove`, never forced, so Git keeps a worktree with uncommitted changes and
  the owner is told why; its branch goes only when merged); the core removes a root folder it made.
  A leftover is forgotten once its folder is gone.

## Clearing a session

The owner can clear any runner session, spawned or not, from Telegram: `/clear` in the session's
topic. The session starts a fresh conversation and keeps its binding: the same identity, name,
topic, roles and folder. The earlier conversation stays in the folder's history, so it can still be
continued later ([Continuing a session](#continuing-a-session)).

**As built:** `/clear` is the runner's command in the session's topic, at the end of the current
turn: claude starts again without `--resume` (the state's session id dropped), what the owner sent
meanwhile going to the new conversation. Beside it, `/restart_session` starts claude again
`--resume`d, and `/model` switches the session's model, kept in its spawn record (`model`,
`provider`), which is its config ([session control](headless-runner.md#session-control)). The runner
can also stop a session's claude and start it again, `--resume`d: a stopped spawn is kept
(`stopped` in its state file) and not started when the runner starts again, until it is started;
its topic stays. `/sessions` stops and starts one ([The owner's control](#the-owners-control)).

## The owner's control

The owner manages a runner's sessions, its own and its spawns, from one dialogue rather than typed
subcommands: Model, Restart, Clear, Stop or Start, and End for a spawn.

**As built:** `/sessions`, the owner's, in their private chat, is a form on the switchboard's form
engine (`src/switchboard/sessions-form.ts`, in the style of `/spawn`'s): a line per session under
its runner (the owner's runners and trusted users' only), its state, lifetime, model and folder; a
session's panel has Model (a picker of the models the runner reported), Restart, Clear, Stop or
Start, End (spawns only) and a link to its topic. Clear and End ask first, because the runner's
`/plugin` menu asks before its destructive actions (Uninstall, removing a marketplace); the other
actions don't, as the owner's commands don't. Each action asks the runner again for its sessions,
so the panel shows what it did. `/spawn` followed by a management word (`end`, `stop`, `start`,
`restart`, `clear`, `model`, `list`, `clean`, `sessions`) points to `/sessions` instead of opening
the creation form; such a word can't be a spawn's name typed after `/spawn` (the form's Name
still takes it).

The protocol: the switchboard asks a runner over its link, in the choices
exchange, behind spawn protocol 5 (a runner that declares less is told to be too old):

- `spawn-query` with `{what: "spawns"}` lists the runner's sessions, its own first:
  `{name, own?, lifetime, running, stopped?, busy?, model, provider, folder, label}` (`lifetime`
  only for spawns; `running`: its claude runs now; `busy`: a turn runs). A recorded spawn that
  couldn't start (a Codex one without the proxy) is listed as not running.
- `spawn-control` `{name, action, model?}` (`action`: `end`, `stop`, `start`, `restart`, `clear`
  or `model`) is answered on `spawn-query-answer` with `{ok, reason?, ended?}`.
  - Stop, Start, Restart, Clear and Model go to the session's conversation, as `/restart_session`,
    `/clear` and `/model` in its topic do ([Clearing a session](#clearing-a-session)): at the end
    of the turn, said in its topic. A stopped session, the runner's own too, is kept but not
    running (`stopped` in its state file), not started when the runner starts again until it is
    started, and its topic stays open; the runner process stays up for the others and the link.
    Start on a recorded spawn that couldn't start tries to start it again. A spawn's model is kept
    in its record.
  - End is for spawns only: the runner drops the spawn's record (persistent or transient), ends its
    claude at once, removes its state file once it stopped, and keeps its folder (a leftover for
    `/spawn clean` when the runner made it; [Cleanup](#cleanup)). It answers with the spawn's id (`ended`), and the switchboard drops
    whom the spawn was for (`spawn_work`) and closes the spawn's topic.
- `spawn-control` `{name, action: "restart-runner", when, by}` (spawn protocol 9; the
  `runner_restart` tool, not this dialogue) restarts the whole runner, whichever of its sessions
  `name` names: `when: idle` as `/restart_runner`, `now` at once
  ([the runner's restart](headless-runner.md)). It answers `{ok, restart}`, `restart` being `now`,
  `later` (once every session is idle) or `stopping` (it was already).

## Streaming

Every spawned session gets its own topic in the owner's private chat, like any session, and every
one streams its answers there as drafts. Telegram limits the edits and messages a bot sends to one
chat, so the runner shares that budget fairly between the sessions streaming at once: with one,
drafts update as today (about once a second); with several, each updates less often. Finished
messages are never dropped, only drafts thinned.

**As built** (`src/runner/draft-budget.ts`): the runner keeps one draft budget for the owner's
chat, which all its sessions draw on, its own and its spawns: one draft update a second for the
chat (`DRAFT_INTERVAL_MS`), given in turn to the sessions that have one waiting, in the order
they asked; a session that got one and asks again goes behind the others. With one session
streaming it drafts as before; with two each updates every 2 s, with three every 3 s, and so on.
A session asks only when its draft changed (or its 20 s refresh is due), so one that runs tools
with no new text takes nothing from the others; a turn that ends leaves the line. Finished
messages, progress lines and everything else go out as before, never through the budget. The
budget is the runner's: two runners streaming into the same chat each keep their own, as the
switchboard does not pace them.

## Config

The runner config's `spawn:` key, reserved until now:

```yaml
spawn:
  root: ~/work/spawns # where "new folder under the root" creates folders
  default: persistent # or transient
```

Without the key, the root is a `spawns/` folder next to the runner's folder, and spawns are
persistent.

A spawned session inherits its runner's config (harness, model, bots); the request can change its
folder, roles and first message.

## The extension hook

An extension takes part in spawning through the SDK ([Extensions](extensions.md#spawning-sessions)):

- it asks for a spawn, which goes to a runner by the rules [above](#which-runner-takes-a-request);
- it shapes the spawn: the GitHub extension, given an issue or a pull request, asks for a new
  worktree of the repository on a branch for it, started in an explicit folder when one is given,
  or continues the worktree already there.

The folder is made where the runner runs, so the shaping is done by the extension's **runner
part**: a folder provider the runner loads through a small SDK of its own, which offers the
"worktree" kind and its options, pages its lists, prepares the folder and checks it at cleanup.
The spawn request carries the provider's spec opaquely (`{kind: "extension", extension: "github",
spec}`), and the form gets its options through a paged choices exchange on the runner's link. The
runner's core stays free of Git and GitHub. See [Runner extensions](runner-extensions.md).

## Steps

1. **A runner spawns, on the user's request:** a minimal `/spawn <name> [folder]` and the session
   tool, carried by the switchboard to a runner; the runner starts and supervises the new session in
   the same, a root or an explicit folder; persistent and transient; `spawn:` in the runner config.
2. **The wizard and cleanup:** `/spawn` with reply keyboards and naming, `/spawns`, `/spawn end`,
   `/spawn clean`, `/clear`; continuing an earlier session in a reused folder.
3. **Streaming several sessions:** the fair share of the chat's rate budget.
4. **The extension hook:** the SDK call, and the GitHub extension's worktrees, built as
   [Runner extensions](runner-extensions.md#steps) orders it: the runner SDK and the GitHub
   runner part with the extended spawn request (a model, an extension's folder); the paged choices
   exchange and the form; then the form as the bot's built-in `/spawn` (owner only), replacing its
   help text, and the `/spawnw` prototype removed.

### Step 1, as built

- **The owner's request:** `/spawn <name> [folder]` in their private chat with the bot; the lines
  after the first, if any, are the new session's first message. In a session's own topic, that
  session's runner takes it (refused when no runner runs it); elsewhere, the only runner
  attached; with several it is refused (the wizard chooses, step 2).
- **A session's request, for the user:** the `spawn` tool (`ctl spawn`, the `spawn` request), used
  when the user asks the session for a new session. The switchboard picks the runner: the one the
  request names (by name or identity), else the asker's own, else the only one attached; with
  several and none named it refuses. Any attached session may ask, another OS user's too
  (`share.users` and `share.trusted` are the only gates).
- **Carrying it:** the switchboard sends a `spawn` event to the runner's link and passes the runner's
  `spawn-answer` back, or fails after 30 s. The event names no asking session: either way it is the
  user's spawn. The runner runs as its own user and makes folders under its own root; the switchboard
  writes into no one's folders. The handler marks where trust gating goes
  ([#258](https://github.com/zmij/teleclaude/issues/258)). The event carries the spawn's id
  (`spawnId`), the key to the switchboard's record of whom the spawn is for (the asking session's
  current work, or the owner for `/spawn` and the form); the runner keeps it with the spawn and
  starts the session with it (`TELECLAUDE_SPAWN`), revived too, and lists the ids of the spawns it
  discarded when it links (`endedSpawns`)
  ([trust between sessions](multi-session.md#trust-between-sessions)).
- **The folder:** `root` (the default: `<spawn.root>/<name>`, made by the runner, refused when it
  is there already), `same` (the runner's own; `.` in `/spawn`) or an absolute path, which must
  exist. `/spawn` answers with a keyboard of the lifetimes, the runner's `spawn.default` marked
  "(default)" (the runner tells the switchboard its default when it links); the owner's press starts
  it. The tool may name a lifetime; without one, the runner's default.
- **The name:** the one asked for (refused when the runner runs a session by it), else a slug of the
  first message, else `spawn-N`; a made-up one gets `-2`, `-3`... when taken.
- **The session:** run like the runner's own, with its harness, model, bots and config arguments,
  its own state file, link and topic; the tool may set its roles on the runner's own bot, else
  it takes the runner's own session's. Its first message is the user's request, passed as it is:
  the owner's words from `/spawn`, or the request the session formulated for them.
- **Records:** the runner keeps its spawns in its own state file. On start it revives the
  persistent ones; a transient one ends, and its folder is removed only when the runner made it
  and it is empty or a clean git work tree of its own (nothing uncommitted, unpushed or stashed).
  Since [Runner extensions](runner-extensions.md#step-1-as-built), step 1, the clean check is the
  GitHub extension's runner part's, and without it only an empty folder is removed.
- An update waits until every session of the runner is idle.

## Open questions

None at the moment. The decisions are recorded on [#266](https://github.com/zmij/teleclaude/issues/266).
