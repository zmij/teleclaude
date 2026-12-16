# Spawning sessions: design

Status: step 1 built (a wrapper spawns on the user's request; see [Steps](#steps)), the rest designed
([#266](https://github.com/zmij/teleclaude/issues/266)). The decisions
here are the owner's, from the comments on #266. Builds on [the headless wrapper](headless-wrapper.md),
[Roles](roles.md) and [Extensions](extensions.md). The **wrapper**, **wrapper config**, **bot
config** and the other words are used as defined in the [glossary](../glossary.md).

Today a session runs because someone started it: an interactive `claude` with the plugin, or a
wrapper (`teleclaude run`) as a service. **Spawning** is the user's deliberate act of creating a
new interactive session: in the same folder, in a new one, or in an existing worktree, optionally
continuing a conversation that was there before. A wrapper starts it. The user asks with `/spawn`
in Telegram, or asks a session, which helps them spawn.

## Who spawns

- **Only a wrapper spawns.** A wrapper starts and supervises the spawned session the way it
  supervises its own: headless `claude`, resumed when it exits, its answers in its own topic.
  The sidecar never runs a harness; it carries spawn requests to a wrapper.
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

## Which wrapper takes a request

- **From a session's thread:** that session's wrapper. `/spawn` there opens the
  [wizard](#the-wizard) with the current wrapper already selected; in the thread of a session no
  wrapper runs, it is refused.
- **From General** (or anywhere outside a session's thread): the wizard starts by choosing the
  wrapper, and skips that step when only one wrapper can spawn. An ambiguous request is refused.
- **From a session's tool:** the wrapper the request names, else the session's own, else the only
  one; with several and none named it is refused.

**Every wrapper takes spawns.** A wrapper with no `spawn:` key uses the defaults ([Config](#config));
there is no gate. When no wrapper is attached, `/spawn` says so.

## The wizard

`/spawn` in Telegram is a wizard: each step is a message with buttons for its choices. The steps
below come from a first dry run (16 Dec 2026), a prototype command answered by a session; nothing
was spawned.

1. **Wrapper:** which one takes the spawn ([above](#which-wrapper-takes-a-request)), shown with
   its machine.
2. **Folder:**
   - 🌿 **Worktree** of the repository, for:
     - 🏠 **Ongoing work**: a long-lived worktree named after the session, from the default
       branch; the session's branches come and go inside it;
     - 🐞 **an issue**: a new branch for it;
     - 🔀 **a pull request**: its own branch;
     - 🌱 **a new branch**, named by the owner;
     - ♻️ **an existing worktree**.

     Worktrees come from the GitHub extension ([the extension hook](#the-extension-hook)): it
     offers the issues, pull requests and branches. The wrapper lists and creates the worktrees,
     on its own machine.
   - 📁 **New folder** under the root, 🔗 **the wrapper's folder**, or ✍️ **a path** the owner
     types ([Folders](#folders)).
3. **Session:** a fresh one, or one of that folder's earlier sessions to continue
   ([Continuing a session](#continuing-a-session)).
4. **Lifetime:** persistent or transient ([Lifetime](#lifetime)).
5. **Roles:** like the wrapper's session, none, or chosen: each role a toggle (☐/☑) with who holds
   it now, then Done.
6. **First message:** optional, the owner's words, sent to the new session as they are as its
   first input.
7. **Name:** suggestions as buttons ([Naming](#naming)), or one the owner types.
8. **Model:** the wrapper's, or a Codex model through the wrapper's
   [Codex proxy](../codex.md). The spawn request needs a model for this.
9. **Summary:** every choice, then 🚀 Spawn or ✖️ Cancel.

How the steps look:

- **The text explains the buttons one to one:** the same emoji and name, in the same order, and
  nothing else. Paths go in code, so Telegram doesn't turn them into links.
- **An answered step collapses** to one line, the question and the choice, without its buttons; the
  next step is a new message. Every step has Back and Cancel.
- **Typed answers** (a path, the first message, a name) use a forced reply, so a step needs no button
  for them.

Arguments skip steps: `/spawn transient root` asks only what is left. A request from a session or an
extension fills in what it knows.

## Naming

The wizard suggests a name: the branch for a GitHub spawn, otherwise a short slug of the first
message, otherwise `spawn-N`. The owner can type another. The name is used for the session, its
topic and its folder under the root.

## Folders

- **The same folder** as the wrapper's session.
- **A new folder under a root:** the wrapper creates one per spawn in `spawn.root`
  ([Config](#config)).
- **An explicit folder:** named in the request. It also tells a GitHub spawn where to start the
  worktree.
- **A worktree:** with a Git repository, the [extension hook](#the-extension-hook) shapes the folder,
  for example the GitHub extension's new worktree on a branch for an issue or a pull request.
  Checkouts of several repositories are a later follow-up.
- **Reuse:** a spawn can start in an existing folder or worktree.

### Continuing a session

When a spawn starts in an existing folder, the wrapper looks for a session to continue there. It
lists that folder's Claude Code conversations (`~/.claude/projects/<folder>`) and offers the most
recent ones, with their last activity, next to "fresh". When that folder's session is already
running, the spawn is refused and the wizard points to its topic.

## Lifetime

The owner decides whether a spawn is kept and revived:

- **Persistent** (the default): resumed when its wrapper restarts, until it is ended.
- **Transient:** stated when spawning. It isn't revived when its wrapper restarts.

**When the wrapper's own session ends,** its spawned sessions keep running: the wrapper process lives
as long as any of its sessions does. When the wrapper restarts, it brings back its persistent
sessions.

On restart, a transient spawn's clean folder is removed, and one with uncommitted or unpushed work
is kept. A bare folder (no version control) can't be told dirty or clean, so it is kept. Kept
folders are removed with the [cleanup commands](#cleanup).

## Cleanup

- `/spawns` lists the spawned sessions with their state: running, stopped, and their folder dirty
  or clean.
- `/spawn end <name>` stops one.
- `/spawn clean` removes the folders of stopped sessions, and asks first for a dirty folder or a
  bare one.

Each offers a reply keyboard, so nothing needs typing.

## Clearing a session

The owner can clear any wrapped session, spawned or not, from Telegram: `/clear` in the session's
topic. The session starts a fresh conversation and keeps its binding: the same identity, name,
topic, roles and folder. The earlier conversation stays in the folder's history, so it can still be
continued later ([Continuing a session](#continuing-a-session)).

## Streaming

Every spawned session gets its own topic in the owner's private chat, like any session, and every
one streams its answers there as drafts. Telegram limits the edits and messages a bot sends to one
chat, so the wrapper shares that budget fairly between the sessions streaming at once: with one,
drafts update as today (about once a second); with several, each updates less often. Finished
messages are never dropped, only drafts thinned.

## Config

The wrapper config's `spawn:` key, reserved until now:

```yaml
spawn:
  root: ~/work/spawns # where "new folder under the root" creates folders
  default: persistent # or transient
```

Without the key, the root is a `spawns/` folder next to the wrapper's folder, and spawns are
persistent.

A spawned session inherits its wrapper's config (harness, model, bots); the request can change its
folder, roles and first message.

## The extension hook

An extension takes part in spawning through the SDK ([Extensions](extensions.md#spawning-sessions)):

- it asks for a spawn, which goes to a wrapper by the rules [above](#which-wrapper-takes-a-request);
- it shapes the spawn: the GitHub extension, given an issue or a pull request, asks for a new
  worktree of the repository on a branch for it, started in an explicit folder when one is given,
  or continues the worktree already there.

## Steps

1. **A wrapper spawns, on the user's request:** a minimal `/spawn <name> [folder]` and the session
   tool, carried by the sidecar to a wrapper; the wrapper starts and supervises the new session in
   the same, a root or an explicit folder; persistent and transient; `spawn:` in the wrapper config.
2. **The wizard and cleanup:** `/spawn` with reply keyboards and naming, `/spawns`, `/spawn end`,
   `/spawn clean`, `/clear`; continuing an earlier session in a reused folder.
3. **Streaming several sessions:** the fair share of the chat's rate budget.
4. **The extension hook:** the SDK call, and the GitHub extension's worktrees.

### Step 1, as built

- **The owner's request:** `/spawn <name> [folder]` in their private chat with the bot; the lines
  after the first, if any, are the new session's first message. In a session's own topic, that
  session's wrapper takes it (refused when no wrapper runs it); elsewhere, the only wrapper
  attached; with several it is refused (the wizard chooses, step 2).
- **A session's request, for the user:** the `spawn` tool (`ctl spawn`, the `spawn` request), used
  when the user asks the session for a new session. The sidecar picks the wrapper: the one the
  request names (by name or identity), else the asker's own, else the only one attached; with
  several and none named it refuses. Any attached session may ask, another OS user's too
  (`share.users` and `share.trusted` are the only gates).
- **Carrying it:** the sidecar sends a `spawn` event to the wrapper's link and passes the wrapper's
  `spawn-answer` back, or fails after 30 s. The event names no asking session: either way it is the
  user's spawn. The wrapper runs as its own user and makes folders under its own root; the sidecar
  writes into no one's folders. The handler marks where trust gating goes
  ([#258](https://github.com/zmij/teleclaude/issues/258)).
- **The folder:** `root` (the default: `<spawn.root>/<name>`, made by the wrapper, refused when it
  is there already), `same` (the wrapper's own; `.` in `/spawn`) or an absolute path, which must
  exist. `/spawn` answers with a keyboard of the lifetimes, the wrapper's `spawn.default` marked
  "(default)" (the wrapper tells the sidecar its default when it links); the owner's press starts
  it. The tool may name a lifetime; without one, the wrapper's default.
- **The name:** the one asked for (refused when the wrapper runs a session by it), else a slug of the
  first message, else `spawn-N`; a made-up one gets `-2`, `-3`... when taken.
- **The session:** run like the wrapper's own, with its harness, model, bots and config arguments,
  its own state file, link and topic; the tool may set its roles on the wrapper's own bot, else
  it takes the wrapper's own session's. Its first message is the user's request, passed as it is:
  the owner's words from `/spawn`, or the request the session formulated for them.
- **Records:** the wrapper keeps its spawns in its own state file. On start it revives the
  persistent ones; a transient one ends, and its folder is removed only when the wrapper made it
  and it is empty or a clean git work tree of its own (nothing uncommitted, unpushed or stashed).
- An update waits until every session of the wrapper is idle.

## Open questions

None at the moment. The decisions are recorded on [#266](https://github.com/zmij/teleclaude/issues/266).
