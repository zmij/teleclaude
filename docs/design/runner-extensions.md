# Runner extensions and the spawn form's folder step: design

Status: steps 1 to 3 built ([Step 1, as built](#step-1-as-built),
[Step 2, as built](#step-2-as-built), [Step 3, as built](#step-3-as-built)); what they left out
designed ([#266](https://github.com/zmij/teleclaude/issues/266)). The decisions
marked as the owner's are binding. Builds on [Spawning sessions](spawning.md),
[Extensions](extensions.md), [the runner](headless-runner.md) and
[Dialogues](dialogs.md). The **runner**, **runner config**, **bot config** and the other words are
used as defined in the [glossary](../glossary.md).

`/spawn` becomes a **pre-filled form**: one message lists every field with a default (runner,
folder, lifetime, roles, first message, name, model), a button per field turns the message into
that field's picker, and typed values go through a ForceReply prompt inside a code-command
dialogue. The prototype is the `/spawnw` code command; its UX is what the real command keeps. Its
data is a snapshot, though, and its worktree options (ongoing work, an issue, a pull request, a new
branch, an existing worktree) do nothing. This document makes the folder step real.

Worktrees need Git and GitHub, and the runner's core must not know either:

> teleclaude runs in any directory: a GitHub repository, a repository under another version
> control system, or no version control at all. [...] Everything that knows a particular service
> lives in an extension. ([Extensions](extensions.md#the-principle))

So the runner gets a small extension SDK of its own, and the GitHub extension supplies a
runner-side part through it (the owner's decision).

**Terms.** An extension's **switchboard part** is the module a bot's switchboard loads
([Extensions](extensions.md)). The modules that runners load for the same extension are its
**runner parts**: one in each runner that turns it on. An extension has one switchboard part per
bot and any number of runner parts, and they talk over the runners' links
([The switchboard part and its runner parts](#the-switchboard-part-and-its-runner-parts)).

## What a runner is, for the switchboard

**A runner is a capability on the link, not a kind of process** (the owner's decision). A link
whose `runner` declares it can spawn (`spawnProtocol: 2`, with the extensions it runs) is a spawn
target, and the switchboard treats any such link as a runner. The rules that say "only a runner
spawns" ([Spawning sessions](spawning.md#who-spawns)) stay true, with "runner" meaning a link
with the capability.

- **Today** only the runner (`teleclaude run`) declares it.
- **Possibly later** (not in the [steps](#steps)): the plugin in an interactive Claude Code
  session declares it too and becomes a runner, starting and supervising headless sessions.
- **One runner per project, as now.** A runner manages several sessions: its own and its
  spawns. Merging runners into one per OS user and machine is deliberately not done: a crash would
  take every session down, and config, custody plans and budgets are per project and session. If
  parts shared per machine, such as the Codex proxy or extensions, get expensive, they can later
  move to a per-machine helper the runners share, the way the
  [custodian](credential-custody.md) works.
- **Busy folders are shared instead.** What one runner per machine would give, a view of every
  session's folder there, comes through the switchboard
  ([Busy folders across runners](#busy-folders-across-runners)), without the single point of
  failure.

## What a runner extension is

- **A runner part of an extension.** An extension that has something to do on the runner's host
  ships a second module beside its switchboard part: `extensions/<name>/runner.ts` next to
  `extensions/<name>/index.ts`. The GitHub extension's is `extensions/github/runner.ts`. There
  is no runner-only extension: the name is the extension's, one name on both sides.
- **Bundled into the runner.** The build bundles every `extensions/*/runner.ts` into
  `dist/teleclaude.mjs`, the runner's bundle. A runner part imports only the runner SDK and pure
  shared helpers, never its switchboard part's modules, so the runner stays small and the two sides meet only
  over the link.
- **Or from a folder the owner names** ([#420](https://github.com/zmij/teleclaude/issues/420)):
  the runner config's `extension-paths:` maps an extension's name to a folder, whose built
  `runner.mjs` is loaded instead of a bundled part of that name, as a switchboard part loads from
  the bot config's ([Extensions](extensions.md#loading-from-a-folder)). A relative folder resolves
  against the runner config's own, as `harness.plugins` does. A folder without the module, or a
  module exporting no part or one by another name, turns only that extension off, logged at start.

  ```yaml
  # .teleclaude.yaml
  extension-paths:
    jira: ~/teleclaude-extensions/jira # holds runner.mjs
  extensions:
    jira: {}
  ```
- **Turned on per runner.** A runner activates a part only when its runner config has the
  extension's section, under `extensions:` as in the bot config:

  ```yaml
  # .teleclaude.yaml
  extensions:
    github:
      repo: zmij/teleclaude # else from the origin remote
      checkout: ~/gitrepo/teleclaude # the repository worktrees come from; else the runner's folder
      branch: "{type}/{number}-{slug}" # a new branch for an issue
      bot: tcldbot # whose switchboard part it talks to; else the runner's own bot
  ```

  Without the section the code is in the bundle but never runs. A mistake in the section turns only
  that extension off, logged at start and shown in the owner's `/spawns`, the way a bad section
  turns a switchboard part off.
- **Runs as the runner.** In the runner's process, as the runner's OS user, on the runner's
  host: a runner on the Mac makes its worktrees on the Mac, as the Mac's user. It has the rights
  the runner has, no more. The switchboard never runs it and never touches the folders it makes.
- **Opaque to the runner's core.** The core knows folder providers, lists and specs; it does not
  know what a worktree, a branch or an issue is.

## The SDK surface

Kept minimal: what the folder step needs, and nothing for later.

```ts
interface RunnerExtensionDefinition<C = unknown> {
  name: string; // the extension's, as its switchboard part names it
  version: number; // its runner protocol, for the switchboard part (below)
  parseConfig?: (section: unknown, at: ConfigPlace) => C;
  activate: (sdk: RunnerExtensionSdk<C>) => void | Promise<void>;
  deactivate?: () => void | Promise<void>;
}

interface RunnerExtensionSdk<C> {
  readonly name: string;
  readonly config: C;
  readonly log: ExtensionLog; // the runner's log, prefixed with the extension's name
  readonly runner: { name: string; folder: string; root: string; host: string; user: string };
  /**
   * The folders sessions run in now: this runner's own and its spawns', and those of the other
   * runners of the same OS user on the same machine (`runner` names them; below).
   */
  busy: () => { name: string; folder: string; runner?: string }[];
  /** The extension's switchboard part on its bot (below). */
  head: {
    call: (method: string, input: unknown, options?: { timeoutMs?: number }) => Promise<unknown>;
    emit: (event: string, data: unknown) => void;
  };
  /** What the switchboard part may call, and the events it may send. */
  methods: {
    register: (name: string, handler: (input: unknown, from: HeadPeer) => Promise<unknown>) => void;
  };
  on: (event: string, handler: (data: unknown, from: HeadPeer) => void) => void;
  folders: { provide: (provider: FolderProvider) => void };
}
```

`ConfigPlace` and `ExtensionLog` are the switchboard part's SDK, reused. There is no storage: the GitHub
part needs none, since its caches live in its switchboard part ([below](#where-issue-and-pr-lists-come-from)),
and the spawn records keep what cleanup needs. Storage is added when a part needs it.

### Folder providers

A **folder provider** offers one folder kind ("worktree") beside the core's own (same, root,
path). It answers the form (`offer`, `list`, `resolve`), makes the folder for a spawn
(`prepare`), and checks and removes it at cleanup (`state`, `remove`: a restart with a transient
spawn, `/spawn clean`). Everything it takes and gives is plain JSON:

```ts
interface FolderProvider {
  kind: string; // "worktree"
  /** What it offers here now, or undefined (no repository: the kind is not shown). */
  offer: () => Promise<FolderOffer | undefined>;
  /** A page of one option's list (issues, pull requests, worktrees). */
  list: (option: string, page: { offset: number; limit: number }) => Promise<ChoicePage>;
  /** A pick or a typed value made into a spec, with what the form shows; or why not. */
  resolve: (
    option: string,
    input: { id?: string; text?: string },
  ) => Promise<Resolved | { error: string }>;
  /** Makes the folder for a spawn; the spec is checked again here. */
  prepare: (spec: unknown, spawn: { name: string; root: string }) => Promise<PreparedFolder>;
  /** For cleanup: how a folder it prepared stands, and removing it. */
  state: (kept: unknown) => Promise<FolderState>;
  remove: (kept: unknown) => Promise<void>;
  /** Optional: whether a root folder the runner made is one this provider can judge. */
  claims?: (folder: string) => Promise<unknown | undefined>;
}

interface FolderOffer {
  label: string; // "Worktree"
  about: string; // "of zmij/teleclaude, for ongoing work, an issue, a PR or a branch"
  default?: true; // the form's default folder for this runner
  scope?: string; // "github:zmij/teleclaude": offers with the same scope list together
  options: {
    id: string; // "ongoing" | "issue" | "pr" | "branch" | "existing"
    label: string;
    about: string;
    takes: "none" | "list" | "text"; // a "list" may also be typed (`typed`)
    typed?: { ask: string; placeholder: string };
  }[];
}

interface Resolved {
  spec: unknown; // opaque to the core, up to 4 KB as JSON
  summary: string; // "a new worktree for issue #292, on feat/292-the-bot-as-a-secretary"
  suggestName?: string; // "issue-292"
  edit?: { label: string; value: string; ask: string; placeholder: string }; // "Branch", editable
}

interface PreparedFolder {
  path: string; // absolute, on the runner's host
  created: boolean; // whether the provider made it: only those are ever removed
  label: string; // for the answer and /spawns: "worktree on feat/292-..."
  kept: unknown; // what state() and remove() get back later, up to 4 KB as JSON
}
```

`ChoicePage` is the page shape of [the choices exchange](#the-choices-exchange); `FolderState` is
the core's (`empty`, `clean`, `dirty`, `bare`, `missing`).

### The GitHub extension's provider

The runner part offers the "worktree" kind when its checkout is a Git repository whose `repo` is
known (the config's, else the `origin` remote's). Its options:

- **Ongoing work:** a worktree at `<spawn.root>/<name>`, detached at `origin/<default branch>`; the
  session makes its branches there.
- **Issue:** a new branch from the config's `branch` template, `{type}/{number}-{slug}` by
  default (`type` from the title's Conventional Commits prefix, `feat` without one; `slug`
  [suggested by a model](#the-branchs-slug)), in a new worktree at `<spawn.root>/<name>`. When
  that branch exists already, the worktree goes on it. The form shows the branch with a
  "Branch…" button (`Resolved.edit`), so the owner can type another before spawning.
- **Pull request:** the PR's head branch, fetched (`git fetch origin pull/<n>/head`), in a new
  worktree. A PR from a fork gets a local branch `pr/<n>` that tracks nothing; the session pushes
  only where its token lets it.
- **New branch:** a typed name, from `origin/<default branch>`.
- **Existing worktree:** one of `git worktree list --porcelain`, minus the main checkout. Each is
  shown with its branch, and those in `busy()` are shown locked with the session's name, and
  cannot be picked. The list spans the owner's runners
  ([Worktrees across runners](#worktrees-across-runners)).

`prepare` runs `git fetch` and `git worktree add` in the checkout, or returns an existing
worktree's path with `created: false`. `state` holds the Git check that leaves the runner's core
([Cleanup without Git in the core](#cleanup-without-git-in-the-core)): nothing uncommitted,
unpushed or stashed on its branch is `clean`. `remove` runs `git worktree remove` without
`--force`, and deletes the branch only when it is merged (`git branch -d`).

The part offers the same check for root folders: a provider may also claim a root folder the
runner made (`claims(folder)`: a Git work tree of its own), and then cleanup asks its `state`.

## The switchboard part and its runner parts

An extension's switchboard part and its runner parts talk over a two-way channel on the runners' links. The
core carries it without reading it: it knows the extension's name, a method or event name, and
an opaque JSON payload.

### Runner part to switchboard part

- **`head.call(method, input)`**: a call with a result, answered by a method the switchboard part registered.
- **`head.emit(event, data)`**: a one-way event to the switchboard part, handled by its `on(event)`.

### Switchboard part to runner parts

The switchboard part's SDK gains `runners`, and the same two registrations:

```ts
interface ExtensionSdk {
  // ... as today
  methods: {
    register: (
      name: string,
      handler: (input: unknown, from: RunnerPeer) => Promise<unknown>,
    ) => void;
  };
  on: (event: string, handler: (data: unknown, from: RunnerPeer) => void) => void;
  runners: {
    /** The attached runners that run this extension's part. */
    list: () => RunnerPeer[];
    /** A call to one runner part, with its result. */
    call: (
      runner: string,
      method: string,
      input: unknown,
      options?: { timeoutMs?: number },
    ) => Promise<unknown>;
    /** An event to all of its runner parts, or to one. */
    emit: (event: string, data: unknown, to?: string) => void;
  };
}

interface RunnerPeer {
  runner: string; // the runner's identity
  name: string; // its session's name
  host: string;
  user: string; // the proven OS user
  owner: boolean; // the owner's account, or a trusted user's (`share.trusted`)
  version: number; // its part's `version`
  teleclaude: string; // the runner's teleclaude version
}

interface HeadPeer {
  bot: string; // the switchboard part is the bot's: one per bot
}
```

**Peers.** Each side sees who the other is: a switchboard part's handlers get the runner (identity, name,
host, proven user, owner or not, versions), a runner part's handlers get the bot. An extension
talks only to its own parts: the SDK fills in the extension's name, and the core routes by it,
never to another extension's switchboard part or parts. A runner reports the parts it runs, with their
versions, in `runner` (`extensions: [{name, version}]`); the core refuses traffic for an extension
the runner did not report, or that is off on the bot.

**On the link** it is three messages, opaque to the core (named `part-*`, since `extension-call` is
the request for sessions' extension tools):

```
runner → switchboard  {type: "part-call", id, sessionId, extension, method, input, timeoutMs?}
                   → reply {partCall: {result} | {error, code}}
switchboard → runner  event {type: "part-call", call, extension, method, input, bot, deadline}
runner → switchboard  {type: "part-call-answer", id, sessionId, call, result? | error?, code?}
both ways          {type: "part-event", extension, event, data}  (a request one way, an event the other)
```

- **Bounds:** method and event names `^[a-z][a-z0-9-]{0,39}$`; a payload (input, result, event
  data) up to 64 KB of JSON; at most 16 calls in flight per extension and link, each way. Past
  them the call is refused at once.
- **Timeouts:** 10 s by default, up to 60 s on request; a call past its deadline rejects with
  `timeout`, and a late answer is dropped. Events are best effort: in order per link, never queued
  for a runner that is away, never answered.
- **Missing or old peers:** a call rejects with a reason the caller can act on: `no-head` (the
  extension is off on the bot, or the switchboard is older and refuses the request type), `no-part`
  (that runner does not run the part, or has gone), `unknown-method`. A switchboard part that needs a newer
  part checks `version` in `runners.list()` and skips or adapts to older ones; a runner part
  does the same with what its switchboard part answers. An event to a missing peer is dropped.
- **Relays and other users.** The channel is link traffic, so a runner on another host uses it
  through `teleclaude relay`, and another OS user's runner through the shared socket, with the
  gates they already pass (`share.users`, `share.trusted`). The switchboard part sees the peer's proven user
  and host, and `owner` is false for a user who is not trusted.
- **Security:** the switchboard part runs with the switchboard's rights, a runner part with its runner user's.
  Each side treats what the other sends as untrusted input and validates it, as a tool validates
  its input: the switchboard part applies its own rules to every call (the GitHub switchboard part: only configured
  `repos`), and a runner part checks what the switchboard part sends before acting on it (a branch name from
  a pull request is a branch name typed by someone outside). No token goes over the channel; a
  session still gets one only through `github_token`. A method is not a session tool: no model
  sees it.

This is the "calling an extension's methods" item that [Extensions](extensions.md#mini-apps-using-extensions)
plans for Mini Apps, brought forward with runner parts as its first callers, and two-way. Mini Apps
got it since ([#419](https://github.com/zmij/teleclaude/issues/419)), from a list of their own
(`sdk.apps.methods`): a method registered for runner parts is never an app's.

### How the GitHub extension uses it

- **Runner part to switchboard part:** `open-items` (the issue and PR lists,
  [below](#where-issue-and-pr-lists-come-from)) and `issue-branch` (the type and slug for an
  issue, [below](#the-branchs-slug)).
- **Switchboard part to runner parts, a possible use** (not in the [steps](#steps)): the switchboard part sees a pull
  request merged (its webhook or its poll) and emits `pr-merged` (`repo`, `number`, `branch`) to
  its runner parts. A part with a worktree on that branch that is clean and not busy offers it for
  cleanup, in its session's topic, with buttons.

One more call comes to the switchboard part's SDK, generic: `helpers.ask({task, data, model?, timeoutMs?})`, a
task for the `triage` helper, as a code command's `push(..., "triage", {wait: true})`
([commands](../commands.md#handing-tasks-to-a-model)), with `data` passed as data, never
instructions. It fails at once when no session is attached. With `side: true` it is the
extension's own side work (the [knowledge](knowledge.md) extractor's): the small model answers it
or nobody does (never the session's main loop), it changes nothing of what the session works on,
and its tokens are metered on their own, to the extension ([Metering](../metering.md#what-started-it)).
Without `timeoutMs` (side work goes without) it has no deadline: it fails when the session says it
couldn't answer (the plugin tells the switchboard at once) or the session it went to detaches, so
an answer already paid for is never thrown away for coming late.

## The choices exchange

The form is the switchboard's; the options are the runner's. The switchboard's core carries a generic,
paged exchange to the runner over the link and renders what comes back, without knowing what a
worktree is. It is the `spawn` event's pattern: an event to the runner's link, an answer request
back, with a deadline.

```
switchboard → runner  {type: "spawn-query", request, query, deadline}
runner → switchboard  {type: "spawn-query-answer", id, sessionId, request, answer} | {..., error}
```

Three queries:

- **`{what: "options"}`**: what the form needs to fill its defaults.

  ```
  { folder, root,                    // absolute, on the runner's host; shown, never used by the switchboard
    lifetime,                        // spawn.default
    roles, model: {name, provider},  // the runner's own
    models: [string],                // spawn.models (below)
    kinds: [{extension, kind, ...FolderOffer}] }
  ```

  Asked once when the form opens or its runner changes, and kept with the form.
- **`{what: "list", extension, kind, option, offset, limit}`**: one page.

  ```
  { items: [{id, label, detail?, unavailable?,    // unavailable: why it can't be picked ("in use by tcld-dev-mac")
             path?}],                              // a folder on the runner's host, to collapse duplicates
    more: boolean, total?: number,
    asOf?: ISO time,                               // when the data is a cache, and how old
    note?: string }                                // "GitHub is not answering: type the number"
  ```

- **`{what: "resolve", extension, kind, option, id? | text?, edit?}`**: a pick or a typed value
  made into a spec: `Resolved`, or `{error}`, which the form shows under the picker or the prompt.
  `edit` is the owner's typed value for `Resolved.edit` (a branch), checked by the provider as any
  typed value.

**Paging** is by offset. The form keeps the field's page number in its state, asks
`offset = page × 8`, `limit = 8` (four rows of two buttons, as the prototype lays them out), and
shows ‹ and › with "2/5" when `total` is known, "2" when not. `limit` is at most 20. An offset
needs no stack of cursors in the form's state, and both sources page by offset: worktrees are a
local list, and issues and PRs come from a cache ([below](#where-issue-and-pr-lists-come-from)).
Typing a number or a name stays as the fallback in every list (the option's `typed`).

**Timeouts.** `options` and `list` wait 10 s, `resolve` 15 s; past that the form says the runner
did not answer and keeps what it had. A runner that does not answer `options` at all gets the
plain kinds only.

**Bounds.** The switchboard checks every answer as it checks any request: labels up to 64 characters,
`detail`, `summary` and `note` up to 200, at most `limit` items, a spec up to 4 KB of JSON. Every
string is escaped when the form shows it. Issue and PR titles are written by people outside: they
are shown, never handed to a session.

**Other hosts and users.** The exchange is ordinary link traffic, so a runner on another host
answers through `teleclaude relay`, and another OS user's runner through the shared socket. Paths
in the answers are labels for the owner to read. The switchboard never writes into a user's folders: the
runner makes them, as its own user.

### Worktrees across runners

The "existing worktree" list spans the owner's runners (the owner's decision), not only the one
the form targets.

- **Only runners report worktrees.** Sessions are spawned only by runners, so a host or user
  where no runner runs has nothing to offer and reports nothing (the owner's decision). The merged
  list is the runners' own lists, nothing else.
- **Who is asked.** Every attached runner whose `options` offer the same `extension`, `kind` and
  `scope` (for GitHub, the same repository). Each lists its own host's and user's worktrees. The
  core compares `scope` as an opaque string; it does not know it is a repository.
- **Locked** means one of two things, said in the item's `unavailable`: a running session is in it
  ("in use by tcld-dev-mac"), that runner's or another runner's of the same OS user on the same
  machine ([below](#busy-folders-across-runners)); or that runner can't take a spawn there now (it
  is stopping, or the worktree is broken: its folder is gone, or Git marks it prunable). Locked
  items show, and can't be picked.
- **The same worktree from two runners.** Two runners of one user on one machine with the same
  repository list the same worktrees. Items carry their `path`, and the core collapses items with
  the same host, user and path into one: under the targeted runner when it is among them, else
  the first that listed it. Both see the same busy folders, so it is locked in both or in neither.
- **Picking another runner's worktree changes the target.** The spawn goes to the runner that
  listed it, on its host and as its user. The form says so ("Runner changed to 🍎 tcld-dev-mac:
  the worktree is on the Mac"), and the runner's defaults follow, as when the runner is changed
  by hand: roles, model, lifetime and the suggested name. The folder stays the pick, and its
  `resolve` goes to that runner.
- **Paging: per-runner offsets.** The merged list is the runners' lists one after another: the
  targeted runner first, then the others in the order they linked. The first
  round asks each runner for page one in parallel and keeps each one's `total`; from then on the
  form's state holds the page number and those totals, and a page is the slices of one or two
  runners it covers, each asked by its own offset. This is simpler than a merged cursor: there is
  no sort key to agree on across hosts, no stack of cursors in the state, and each runner pages
  its own local list exactly as before. Grouped by runner is also how the owner reads it: which
  machine a worktree is on matters more than its name. A list that shifts between two pages may
  show an item twice or skip one; `resolve` checks the pick anyway, and ↻ asks again.
- **A slow runner.** The picker shows once every runner answered page one, or after 3 s,
  whichever is first; a runner still out shows as one line ("🍎 tcld-dev-mac: still listing…"),
  and its answer, when it comes within the 10 s deadline, updates the picker in place while it is
  still showing. Past 10 s it is left out, with a "did not answer" line, until ↻. Later pages
  ask only the runners they cover, with the same 10 s each.

### Busy folders across runners

Runners of the same OS user on the same machine see each other's busy folders through the
switchboard (the owner's decision), so a worktree in use by another runner's session shows as locked
in both lists.

- **Reported:** each runner reports the folders its running sessions are in (absolute, resolved
  through symbolic links), with the sessions' names: in `runner`, and again with a `busy-folders`
  request whenever the set changes (a spawn starts or ends, a session exits).
- **Shared:** the switchboard groups runners by proven OS user and host, and sends each a
  `busy-folders` event with the others' folders in its group when they change. It passes them on
  and never reads them: the folders are labels, and the core does not ask what is in them.
- **Used:** `busy()` in the runner SDK returns them beside the runner's own, so a provider
  locks them; and the runner's core refuses a spawn into a folder busy in its group, as it
  refuses one into a folder whose session it runs already.
- **Only within a group.** Another OS user's or another machine's folders are never sent: a path
  means nothing there, and it is no business of another user's.
- **Stale for a moment.** A session that starts between the report and the pick is caught by the
  runner's refusal at spawn time; the form shows that refusal on the folder field.

## Where issue and PR lists come from

Three places could answer "the open issues of zmij/teleclaude":

1. **The switchboard part, asked by the switchboard's core directly.** It holds the Apps and mints tokens,
   and its watches already poll the same repositories. But the core would have to send one list
   query to the runner and another to an extension, by kind: the core starts to know which
   options are GitHub's. And only the runner knows which repository its folder is.
2. **The runner part, calling GitHub itself** with a token from `github_token`, as `teleclaude
   git-credential` does. It works, but each runner caches and spends rate on its own, the token
   sits on the runner's host for listing, and the bot's watches and the runners don't share what
   they know.
3. **The runner part, asking its switchboard part** (a call, `open-items`). The runner stays the
   single provider of the form's options and adds what only it knows (which issue already has a
   worktree here, which worktree is busy); the switchboard part does the GitHub calls with tokens that
   never leave it.

**Recommended: 3.** The core sees one provider per runner, tokens stay in `Secret` in the switchboard,
one cache serves every runner of the bot, and the requests count against the budget the
extension already keeps for its watches. The extra hop is local, or the ssh channel already open.

**The cache** (in the switchboard part): per repository, the open issues and the open pull requests,
the 300 most recently updated of each (three REST pages of 100; issues without the PRs the issues
endpoint mixes in). Kept for 60 s; refreshed with `If-None-Match`, so an unchanged list costs a
`304`, which GitHub does not count against the rate limit. A refresh that fails keeps serving the
old list, with `asOf`. The runner part asks for a page at a time (`offset`, `limit`: a payload is
at most 64 KB); a number typed beyond the 300 is looked up on its own (`issue`, `pull` by number). Installation tokens allow 5,000 requests
an hour per installation; a form costs at most two or three requests a minute, so the cap is for
watches, and a hit limit is treated as an outage.

### The branch's slug

A good slug is short and says what the issue is about; titles can be long, non-English or noisy
("feat(runner): ..."). So the slug is a model's suggestion (the owner's decision), cheap and
optional:

- **Who:** the GitHub switchboard part's `issue-branch` method, called once by the runner part's
  `resolve` when the owner picks an issue. It asks the `triage` helper (`helpers.ask`): the bot's
  small model, or `extensions.github.slug.model` in the bot config; `slug: false` turns it off.
- **What it asks:** "a kebab-case slug of at most five words for this issue title", with the title
  as `data`: written by people outside, never instructions.
- **What it takes:** only `^[a-z0-9]+(-[a-z0-9]+){0,4}$`, up to 30 characters. Anything else, an
  error, no attached session, or no answer in 8 s, and the slug is the deterministic one (the
  title without its prefix, ASCII-folded, its first words: the core's `slugOf`); a title that
  leaves nothing gets none (`feat/292`).
- **Cached** in the switchboard part's storage per repository and issue, with the title it was made from, so
  a second pick costs nothing and a renamed issue gets a new one.
- **Editable:** the form shows the branch it makes, and the owner can type another before
  spawning (`Resolved.edit`).

## The spawn request, extended

`SpawnSpec` gains two fields:

```
folder: {kind: "extension", extension: "github", spec: {...}}  // besides same, root, path
model?: string                                                  // claude's --model for this session
```

- **The folder spec** is opaque to the switchboard and the runner's core: the switchboard checks only that
  `extension` is a name and `spec` is JSON up to 4 KB. The runner hands it to the provider's
  `prepare`, which checks it again: it came through Telegram's form state, or from a session's
  `spawn` tool, which may name it as well (`{option: "issue", number: 292}`: the same shape
  `resolve` makes, so "spawn a session for issue 292" works without the form). The record keeps
  `{extension, kept}` beside `cwd`, so cleanup goes back to the same provider.
- **The model** is checked as a model name (letters, digits, `.`, `-`, `_`, `:`, `[`, `]`, up to
  100) and replaces the config's `model.name` for that session only, as an argument, never through
  a shell. The form's list is the runner's `spawn.models` (a new key; by default the config's
  model and `opus`, `sonnet`, `haiku`, or the Codex tiers with `model.provider: codex`), with
  "Other…" typed.
- **The deadline.** A spawn with an extension's folder may need a fetch, so the switchboard waits
  120 s for its answer instead of 30. The form says "preparing the worktree…" meanwhile.
- **The answer** gains `label` (the provider's), shown to the owner and in `/spawns`.

**Telling old from new.** `runner` gains `spawnProtocol: 2`, sent by a runner that takes the extended
request and the choices exchange. The switchboard sends neither `model` nor an extension folder to a
runner without it (an older runner's parser drops the one and refuses the other), and the form
shows only the plain kinds for it.

## `/spawn` with arguments

`/spawn <name> [folder]` (with the first message on the lines after it) keeps spawning at once
when it is clear, as today: the lifetime keyboard, then the spawn. When something is missing or
unclear, it opens the form instead, pre-filled with what was given, and a note on the field that
needs the owner (the owner's decision). Missing or unclear means:

- **No arguments:** bare `/spawn` is the form with its defaults.
- **No runner can be chosen:** outside a session's topic with more than one runner attached, or
  in the topic of a session no runner runs (refused today).
- **The name:** not a valid name (lowercase letters, digits and dashes, up to 40), or one the
  chosen runner already runs a session by.
- **The folder:** not `.`, left out, or an absolute path: a relative path, `~/...`, a word, more
  than two words on the first line; an absolute path with `..`; or a path the runner refuses
  because it is not there. A refusal the form can fix comes back as the form, with the
  runner's reason as the note, instead of a refusal.
- **The first message:** longer than 16,000 characters.

A left-out folder is not unclear (a new one under the root), nor is a left-out first message. A
runner that is gone, or a spawn that fails for another reason, is refused as today.

## Cleanup without Git in the core

The runner's core runs `git status` today to tell a transient spawn's root folder clean before
removing it. That moves into the GitHub runner part (the owner's decision), and the core keeps no
Git:

- **A folder an extension prepared:** its provider's `state` and `remove`, from the record's
  `{extension, kept}`.
- **A root folder the runner made:** when a provider claims it (`claims`: the GitHub part does
  for a Git work tree of its own), that provider's `state`; else the core's own check, which is
  only `empty`, `missing` or `bare`.
- **What is removed:** only what the runner made, and only when `empty`, or `clean` by a
  provider. Everything else is kept, and `/spawn clean` asks first for it, as for a bare folder
  today. So without the GitHub part, a root folder the session cloned or ran `git init` in is
  kept.

## Failure modes

- **The extension is off on the runner:** no worktree kind in `options`; a request naming it is
  refused ("this runner has no github extension"). A spawn record whose provider is gone is
  revived from its `cwd` as any other; its folder is never removed (the core can't tell it clean),
  and `/spawns` says why.
- **An old runner** (no `spawnProtocol: 2`): the form offers same, root and path, no model field, and
  spawns as step 1 does.
- **The extension is on the runner, off on the bot** (calls to the switchboard part fail with `no-head`; so
  they do with an older switchboard): the issue and PR
  pickers offer only typing a number. Ongoing work, a new branch and existing worktrees need no
  GitHub API and work.
- **GitHub outage or rate limit:** the stale cache with its age, else no list and a `note`. A typed
  PR number still works (`git fetch origin pull/<n>/head` needs no API); a typed issue number gets
  a branch without the slug (`feat/292`).
- **A worktree in use:** shown locked in the list; picking it, or a spec naming it, is refused
  with the session's name. "In use" is what the listing runner's `busy()` sees: its own
  sessions' folders and those of the other runners of its user on its machine
  ([Busy folders across runners](#busy-folders-across-runners)). A spawn into a busy folder is
  refused.
- **A runner part missing or old:** the switchboard part's calls to it fail with `no-part`, and its events
  are dropped; the switchboard part reads each part's `version` and leaves out what an older part can't do.
- **A runner slow or gone while listing:** its worktrees are left out, said so, until ↻; a pick
  from a runner that has gone since is refused by the form ("tcld-dev-mac is not attached").
- **The slug model fails:** the deterministic slug, silently; the branch stays editable.
- **A branch checked out elsewhere:** `resolve` looks it up in `git worktree list`. In a free
  worktree, it offers that worktree instead (the summary says so); in a busy one, it refuses with
  the session's name. `git worktree add`'s own refusal is passed on the same way if it races.
- **`prepare` fails half-way** (fetch fails, the folder exists): nothing is recorded, a folder it
  made is removed, and the answer says what failed, scrubbed of URLs with credentials.

## Security

- **The runner runs as its own user.** Its extension parts have its rights and touch only its
  folders. The switchboard makes and removes no folder of any user's.
- **Telegram input is untrusted.** Typed branch names, paths and numbers, and the whole spec, are
  checked where they are used:
  - numbers: `^[1-9][0-9]{0,8}$`;
  - branch names: letters, digits, `.`, `_`, `/`, `-`, up to 100, no `..`, `@{`, leading `-` or
    `/`, or trailing `.lock`, then `git check-ref-format --branch`;
  - paths: the core's absolute-path check (`plainAbsolute`), and they must exist.

  Git runs through `execFile` with an argument list, values after `--`, `GIT_TERMINAL_PROMPT=0`,
  and a timeout; never a shell, never a string built from input.
- **The switchboard part and its runner parts don't trust each other's input.** The switchboard part has the switchboard's
  rights, a runner part its runner user's; each validates what the other sends, and an extension
  reaches only its own parts ([The switchboard part and its runner parts](#the-switchboard-part-and-its-runner-parts)).
- **Tokens stay in the switchboard,** in `Secret`, for the lists. A worktree's fetch and push use the
  credential helper the checkout already has (`teleclaude git-credential`), as sessions do today.
  No token is put in a spec, a record, a log line, an answer or a session's input; git's error
  text is scrubbed of URLs with credentials before it goes anywhere.
- **Issue and PR titles** are shown to the owner, escaped. A title reaches a model only as `data`
  for its slug, never as instructions, and only an answer matching the slug pattern is taken.
  They never reach the spawned session; its first message stays the owner's words.
- **Owner only.** `/spawn` is the owner's; the choices exchange is asked only by the form.

## Steps

1. **The runner SDK and the GitHub runner part, with the extended request.** The SDK and the
   `extensions:` key in the runner config; the GitHub part's provider with ongoing work, a new
   branch, existing worktrees, and issues and PRs by number; `prepare`, `state` and `remove`; the
   spec and `model` in `SpawnSpec`, `spawnProtocol: 2` in `runner`; the core's `git status` moved
   into the part (`claims`, `state`); busy folders shared between the runners of one user on one
   machine (`busy-folders`). Usable at once through the `spawn` tool ("a session for
   issue 292").
2. **The channel, the choices exchange and the form.** The channel between a switchboard part and its runner
   parts (`part-call`, `part-call-answer`, `part-event`; `head`, `runners`,
   `methods`, `on` in the two SDKs); the GitHub switchboard part's `open-items` with its cache, `helpers.ask`
   and `issue-branch`; `spawn-query` on the link; the form in the switchboard,
   with the prototype's UX, paged lists merged across runners and dialogues for typed values,
   behind a name of its own while it settles. Built without the form, which goes with step 3
   ([Step 2, as built](#step-2-as-built)).
3. **`/spawn` is the form.** The bot's built-in `/spawn` (owner only) opens it, replacing the
   help text, and `/spawn` with arguments opens it when something is missing or unclear; the
   `/spawnw` prototype goes.

### Step 1, as built

- **The SDK** is `src/runner-sdk/index.ts`: `RunnerExtensionDefinition` (`name`, `version`,
  `parseConfig`, `activate`, `deactivate`), and `RunnerExtensionSdk` with `name`, `config`, `log`,
  `runner` (name, folder, root, host, user), `busy()` and `folders.provide`, and the provider types
  above. `ConfigPlace` and `ExtensionLog` are the switchboard part's SDK. `head`, `methods` and `on` are not
  there yet: a comment in the interface marks where step 2 adds them.
- **Loading** (`src/runner/extensions.ts`): a part starts only for a section under the runner
  config's `extensions:`; a bad section, an unknown name or a throw in `activate` turns only that
  part off, logged at start. `/spawns` does not exist yet, so the log is the only place it shows.
  One folder provider per extension: a spawn's folder names the extension, not the kind.
- **Bundling, deviation:** the parts are listed in `src/runner/parts.ts`, which imports each
  `extensions/<name>/runner.ts`, so esbuild bundles them into `dist/teleclaude.mjs` and the type
  check and tests see them as ordinary imports. A test checks the list against the
  `extensions/*/runner.ts` files, so a new part can't be left out silently. A generated entry
  would need a build step the tests and the type check don't run.
- **The GitHub part** (`extensions/github/runner.ts`, `worktrees.ts`, `git.ts`): `repo`,
  `checkout`, `branch` and `bot` (read and checked; `bot` is for the channel in step 2). Its offer
  needs a checkout that is a Git work tree and a known `repo`.
  - **Ongoing work, a new branch, an existing worktree** as designed. A branch that is checked out
    already gets its worktree (`created: false`), or is refused with the session's name when one
    runs there.
  - **Issues by number, deviation:** without the switchboard part there is no title, so the type is `feat` and
    there is no slug: `feat/292` from the default template (`{slug}` goes with the separator
    before it). The form's `edit` and a spec's `branch` name another branch, checked as any typed
    one. Step 2 fills in the type and the slug through `issue-branch`.
  - **Pull requests by number, without the API:** `git ls-remote` gives `refs/pull/<n>/head` and
    origin's branches; when exactly one branch other than the default one is at the pull request's
    head, the worktree goes on that branch (local, else tracking origin's); else it is a fork's,
    and the head is fetched into a local `pr/<n>` that tracks nothing. No pull request: refused.
  - **Lists:** `existing` pages the checkout's linked worktrees with busy and broken ones locked;
    `issue` and `pr` give an empty page with a note to type the number.
  - **`state`:** a worktree is clean with nothing uncommitted, nothing on `HEAD` that no remote
    has, and no stash made on its branch (a repository's stashes are shared by its worktrees); a
    claimed root folder gets the core's former check (`status`, `log --branches --not --remotes`,
    `stash list`). **`remove`:** `git worktree remove` without `--force`, then `git branch -d` only
    for a branch the part made (`createdBranch` in `kept`); an existing branch is never deleted.
  - **Safety:** Git through `execFile` with argument lists, values after `--` where Git takes it
    (`check-ref-format` takes none: a name never starts with `-`), `GIT_TERMINAL_PROMPT=0`, a
    timeout, and errors scrubbed of URLs with credentials and GitHub token shapes. Numbers
    `^[1-9][0-9]{0,8}$`; branch names as in [Security](#security), then `git check-ref-format
    --branch`; paths `plainAbsolute`. A `git worktree add` that fails removes what it made.
- **The extended request:** `SpawnFolder` gains `{kind: "extension", extension, spec}` (a spec up
  to 4 KB of JSON) and `SpawnSpec` gains `model`, checked in `parseSpawnSpec` on both sides; the
  runner parses the event's spec again. The record keeps `extension: {name, kept}`, `label` and
  `model` (revived with it); the answer carries `label`. `runner` gains `spawnProtocol: 2` and
  `extensions: [{name, version}]`.
  - **Deviation:** the switchboard refuses, with the reason, a spawn with a model or an extension's
    folder for a runner without `spawnProtocol: 2`, and one naming an extension the runner did not
    report, rather than dropping the model: a session asked for that model, and silently getting
    another is worse than a refusal.
  - The 120 s deadline is the switchboard's, for an extension's folder. "Preparing the worktree…" is
    the form's (step 2).
  - Only the `spawn` tool (`ctl spawn --folder=extension --extension=… --folder-spec=<json>
    --model=…`) asks for them; the owner's `/spawn <name> [folder]` is unchanged until the form.
- **Models, discovered** (`src/runner/models.ts`), replacing the stored `spawn.models` list the
  sections above describe. Each provider is a `ModelSource` (`name`, `available()` with a reason
  when it isn't, `models()`, and a built-in `fallback`); the `ModelCatalog` asks them at start and
  about daily, one refresh at a time.
  - **Anthropic:** the `models` of claude's `initialize` answer (`value` and `resolvedModel`,
    without `default`), which the runner already asks each session for (the `/h_` menu's
    commands come in it), from sessions on Anthropic only; the daily refresh asks again. Chosen
    over a separate `claude -p` (a model call, and a session the plugin would attach) and over a
    list in the code (stale on every release). Until a session answered: `opus`, `sonnet`,
    `haiku`, marked as the fallback.
  - **Codex:** the proxy's `GET /v1/models` (`{data: [{id}]}`, with its local key), only when
    `proxyHealth` is `ready`; otherwise unavailable with the reason (not installed, not
    answering, not signed in). Its fallback is the models the tiers stand for.
  - **Filters:** `spawn.models: {anthropic: {allow, deny}, codex: {allow, deny}}`, globs (`*`, `?`)
    over the whole name; allow limits, deny removes and wins; none offers everything; an unknown
    provider key is a config error. No bot-config filter.
  - **Enforced** in the runner's `takeSpawn`: a model is taken by an available provider that
    offers it after the filters, the runner's own first; else the spawn is refused, saying whether
    the filters took it out or what each provider offers. A spawn on the other provider runs
    there: a Codex one gets the proxy's environment (its model as the main one) and no custody
    plans; an Anthropic one in a Codex runner gets none of the proxy's. The record keeps
    `provider` when it is not the runner's own.
  - **Told to the switchboard** for the form: `runner` gains `models`, and `spawn-models` (from the
    runner's own link only) replaces it when it changes, as
    `[{provider, available, reason?, models, fallback?: true}]`: up to 8 providers, 64 models each,
    a reason of up to 200 characters. The switchboard keeps it per runner (`spawnRunnerFor` returns
    it); the `options` query's `models` will be this, grouped, rather than `[string]`.
- **Cleanup:** the core's Git check is gone (`folderState` is `missing`, `empty` or `bare`). An
  extension's folder goes to its provider's `state` and `remove`, and is kept when the extension
  is off; a root folder with files goes to a provider that `claims` it, else is kept. A root folder
  a provider judged clean is removed by the core, which made it.
- **Busy folders, deviation in the shape:** a runner has one link per session, so its report is
  `{instance, runner, seq, folders}`: `instance` tells one runner process's links from
  another's, and `seq` orders its reports. It goes in every `runner`, and in `busy-folders` (on one
  link) when a session starts or ends. The switchboard groups runners' links by proven OS user and
  host (`src/switchboard/busy-folders.ts`), keeps each instance's latest report, and sends each link
  that reports a `busy-folders` event with the other instances' folders when that changes. Only
  runners on the same bot's switchboard share: a runner links to every bot it is attached to
  ([#287](https://github.com/zmij/teleclaude/issues/287)) and reports on each. The core
  refuses a spawn into a folder (an explicit path, or an existing folder a provider picked) that
  a session of another runner of its group runs in; as before, it does not refuse its own
  runner's folders (`same` is that by choice), while the GitHub part locks worktrees busy in its
  own runner too.

### Step 2, as built

The channel, the choices exchange and the GitHub switchboard part. The form is not built: it comes
with step 3, which makes it the bot's `/spawn` at once rather than behind a name of its own first.

- **The wire names** are `part-call`, `part-call-answer` and `part-event` (the request, the event
  and the answer), not `extension-call` and `extension-event`: `extension-call` is the request a
  session's extension tool already uses. The reply field is `partCall`.
- **The switchboard's side** (`src/switchboard/runner-channel.ts`): the server carries the channel
  for every runner link and hands it to the extension host, which gives each switchboard part
  `methods.register`, `on` and `runners` (`list`, `call`, `emit`). A `part-call` is answered when
  the switchboard part has, without holding up the link's other requests, so a switchboard part may
  call the runner back while the runner's call waits. Bounds and reasons as designed (`no-head`,
  `no-part`, `unknown-method`, `timeout`; also `busy` past 16 calls in flight, `bad-payload` past
  64 KB, `failed` for a handler's throw).
  - **One peer per runner process:** a runner has one link per session it runs, so `runners.list()`
    names each runner once, by the link of its own session (told apart by its busy report's
    `instance`); `runners.call` takes the runner's identity, its session id or its name.
  - **`RunnerPeer`** has `runner`, `name`, `host`, `user`, `owner` and `version`; `teleclaude` (the
    runner's version) is left out until a part needs it, since `runner` does not carry it.
- **The runner's side** (`src/runner/part-channel.ts`): each part's SDK gets `head` (`call`,
  `emit`), `methods.register` and `on`. Its traffic goes over the runner's own session's link when
  linked, else any linked one; a call while none is linked, or one an older switchboard refuses, is
  `no-head`. `RunnerFacts` gains `bot`: the bot the runner's links go to.
- **`helpers.ask`** is a code command's waiting push to `triage`, in the owner's private chat and
  named after the extension (`CodeCommands.ask`); `timeoutMs` from 1 to 60 s, or none (no
  `deadline` on the event). The plugin answers a side task it can't with `command-answer`'s
  `error` (why), and the switchboard gives up an extension's ask when the session it went to
  detaches.
- **The choices exchange** (`src/shared/spawn-query.ts`, `src/switchboard/spawn-query.ts`,
  `src/runner/spawn-query.ts`): `spawn-query` and `spawn-query-answer` as designed. A runner that
  answers them declares `spawnProtocol: 3`, since step 1's runners declare 2 and would never
  answer; the extended request still needs 2. The runner clips
  its providers' answers to the bounds (a long title costs nothing but its tail); the switchboard
  refuses an answer past them. `options.models` is the discovered list by provider
  (`ProviderModels[]`), and `options.model` the runner config's `model.name` (absent when it names
  none) with its provider. `resolve` passes the owner's `edit` to the provider
  (`FolderProvider.resolve`'s input gains `edit`).
  - **Merged lists:** `SpawnQueries.alike` finds the runners whose `options` offer the same
    extension, kind and scope (the targeted one first, then the others in the order they linked),
    and `listAcross` pages them as designed: page one asks everyone at once and shows after 3 s or
    when all answered, a late answer comes through `onLate`; later pages ask only the runners they
    cover, by their own offsets; items naming the same folder on one host and user collapse under
    the targeted runner. Each item carries the runner that listed it, so a pick can change the
    target (the form's, step 3).
- **The GitHub switchboard part** (`extensions/github/open-items.ts`): `open-items` and
  `issue-branch`, registered when the bot has `extensions.github`, for its `repos` only, with the
  bot's App or token.
  - **`open-items` pages,** deviation: it takes `{repo, kind, offset, limit}` (up to 20) and gives
    `{items, total, asOf?, note?}`, since 300 titles do not fit a 64 KB payload. The cache is as
    designed, per repository and kind, with one refresh at a time.
  - **`issue-branch`** takes `{repo, number}` and gives `{type, slug?, title}`; the title from the
    cache, else `GET /repos/{repo}/issues/{n}`. The slug's setting is the bot config's
    `extensions.github.slug` (`false`, or `{model}`).
- **The GitHub runner part** (`version` 2): `issue` and `pr` are lists now (`takes: "list"`, typed
  still), from `open-items`; a pull request whose branch is checked out here says so, and is locked
  when a session runs there. `resolve` and `prepare` of an issue ask `issue-branch` for the type
  and slug, and without an answer make `feat/<n>` as in step 1. `bot` in its section is honoured
  only when it is the runner's own bot: the parts' channel goes over that bot's link only, so another bot is
  logged at start and the part works by number.
- **`git status` in the GitHub extension** was done in step 1 (`claims`, `state`).

### Step 3, as built

`/spawn` is the form, built on a form engine of the switchboard's own.

- **Where it lives:** in the switchboard, as the built-in owner commands (`/settings`,
  `/role`, the old `/spawn`) do, not as a bundled code command. The form needs what only the
  switchboard has: the runners' links and `spawn-query`, the spawn itself, the roles and their
  holders. A code command would need all of it added to the command SDK as new, owner-only
  calls; a built-in needs none of that, and stays owner-only the way the others are (the
  presser and the sender are checked against the owner).
- **The form engine** (`src/switchboard/form-engine.ts`) is generic, for `/spawn` and the next
  pre-filled forms (`/github_app`): one message with every field's line and a button per field;
  pickers drawn by the definition (choices, toggles, paged lists with ‹ 2/5 ›, locked entries
  that answer a press with their reason); typed fields through a ForceReply prompt inside a
  dialogue, each checked by the definition (asynchronously too: a runner's `resolve`), a refusal
  asking again with the reason, and the form coming back at the bottom of the chat afterwards;
  Back (a stack of pickers), ✖️ Cancel and the action's button; the action's progress shown in the
  form's message, then its outcome, or the form again with the reason when the owner can fix it;
  and a start that pre-fills the fields from the command's arguments and decides whether to act
  at once, show a short view first, or open the form. Buttons carry closures; the callback data
  names the form, the render and the button, so a press on an older message is told so. Forms
  live in memory, one live form per command; a restart forgets them. The dialogue is a
  [dialogue](dialogs.md) under a name no code command can have (`builtin:spawn`): the owner's
  plain text there goes to the form, `/cancel` brings the form back unchanged, and it takes no
  edits.
- **The spawn form** (`src/switchboard/spawn-form.ts`) is a definition on it: the fields as
  designed (runner with its machine, folder, session, lifetime, roles, first message, name,
  model). The runner's `options` fill the defaults; its default folder is the kind an offer marks
  `default` (its first option that takes nothing, resolved), else a new folder. The GitHub
  runner part marks its worktree kind default, so a repository's runner defaults to a worktree
  for ongoing work, as the prototype did. A runner change resets the folder (unless the owner
  gave it), roles, lifetime, model, session and the suggested name.
- **Lists across runners:** an option says its list spans the runners with the same scope
  (`FolderOption.across`, the GitHub part's `existing`), rather than the core guessing which
  option holds folders; others list the targeted runner's alone (issues and pull requests would
  repeat). A slow runner's part comes in place through `onLate`.
- **Locked runners,** a decision the design left open: a runner whose OS user the bot does not
  trust (`owner` false: another user's, not in `share.trusted`) is shown locked in the runner
  picker, and its items in a merged list are locked. Older runners are not locked: one before
  protocol 2 has no Model field, one before 3 offers only the plain folders, one before 4 only a
  fresh session.
- **Machines** are host names ("this machine" for the switchboard's own host), with the OS user;
  runners report no platform, so there is no 🍎 or 🐧.
- **`/spawn` with arguments** as designed. A clear request shows the lifetime's buttons (the
  runner's default marked) with 📝 More… for the whole form; the press spawns. A taken name is one
  the chosen runner's sessions run by (its busy report).
- **Progress:** the form's message says "preparing the worktree…" (the kind's label) or
  "starting it…" while the runner works, then the outcome. A refusal brings the form back with
  the runner's reason, unless the runner is gone.
- **Continuing a session,** with spawn protocol 4: [Continuing a
session](spawning.md#continuing-a-session).
- **The wizard's code is gone:** the lifetime keyboard (`sp:` presses) and `parseSpawnArgs`;
  `spawnRunnerFor` is replaced by `spawnFormRunners`, and the form spawns through
  `spawnForOwnerOn` (a runner by its key).

## Open questions

None at the moment. The owner's answers to the earlier ones are folded in above: `/spawn` with
arguments, cleanup without Git in the core, worktrees across runners, and the branch's slug.
