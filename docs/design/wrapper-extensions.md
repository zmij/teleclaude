# Wrapper extensions and the spawn form's folder step: design

Status: designed, not built ([#266](https://github.com/zmij/teleclaude/issues/266)). The decisions
marked as the owner's are binding. Builds on [Spawning sessions](spawning.md),
[Extensions](extensions.md), [the headless wrapper](headless-wrapper.md) and
[Dialogues](dialogs.md). The **wrapper**, **wrapper config**, **bot config** and the other words are
used as defined in the [glossary](../glossary.md).

`/spawn` becomes a **pre-filled form**: one message lists every field with a default (wrapper,
folder, lifetime, roles, first message, name, model), a button per field turns the message into
that field's picker, and typed values go through a ForceReply prompt inside a code-command
dialogue. The prototype is the `/spawnw` code command; its UX is what the real command keeps. Its
data is a snapshot, though, and its worktree options (ongoing work, an issue, a pull request, a new
branch, an existing worktree) do nothing. This document makes the folder step real.

Worktrees need Git and GitHub, and the wrapper's core must not know either:

> teleclaude runs in any directory: a GitHub repository, a repository under another version
> control system, or no version control at all. [...] Everything that knows a particular service
> lives in an extension. ([Extensions](extensions.md#the-principle))

So the wrapper gets a small extension SDK of its own, and the GitHub extension supplies a
wrapper-side part through it (the owner's decision).

## What a wrapper extension is

- **The wrapper-side part of an extension.** An extension that has something to do on the
  wrapper's host ships a second module beside its sidecar one: `extensions/<name>/wrapper.ts` next
  to `extensions/<name>/index.ts`. The GitHub extension's is `extensions/github/wrapper.ts`. There
  is no wrapper-only extension: the name is the extension's, one name on both sides.
- **Bundled into the wrapper.** The build bundles every `extensions/*/wrapper.ts` into
  `dist/teleclaude.mjs`, the wrapper's bundle. A wrapper part imports only the wrapper SDK and pure
  shared helpers, never the sidecar part's modules, so the wrapper stays small and the two sides
  meet only over the link. Loading from other paths comes later, as for the sidecar side.
- **Turned on per wrapper.** A wrapper activates a part only when its wrapper config has the
  extension's section, under `extensions:` as in the bot config:

  ```yaml
  # .teleclaude.yaml
  extensions:
    github:
      repo: zmij/teleclaude # else from the origin remote
      checkout: ~/gitrepo/teleclaude # the repository worktrees come from; else the wrapper's folder
      branch: "{type}/{number}-{slug}" # a new branch for an issue
      bot: tcldbot # whose sidecar part it asks; else the wrapper's own bot
  ```

  Without the section the code is in the bundle but never runs. A mistake in the section turns only
  that extension off, logged at start and shown in the owner's `/spawns`, the way a bad section
  turns a sidecar extension off.
- **Runs as the wrapper.** In the wrapper's process, as the wrapper's OS user, on the wrapper's
  host: a wrapper on the Mac makes its worktrees on the Mac, as the Mac's user. It has the rights
  the wrapper has, no more. The sidecar never runs it and never touches the folders it makes.
- **Opaque to the wrapper's core.** The core knows folder providers, lists and specs; it does not
  know what a worktree, a branch or an issue is.

## The SDK surface

Kept minimal: what the folder step needs, and nothing for later.

```ts
interface WrapperExtensionDefinition<C = unknown> {
  name: string; // the extension's, as on the sidecar side
  parseConfig?: (section: unknown, at: ConfigPlace) => C;
  activate: (sdk: WrapperExtensionSdk<C>) => void | Promise<void>;
  deactivate?: () => void | Promise<void>;
}

interface WrapperExtensionSdk<C> {
  readonly name: string;
  readonly config: C;
  readonly log: ExtensionLog; // the wrapper's log, prefixed with the extension's name
  readonly wrapper: { name: string; folder: string; root: string; host: string; user: string };
  /** The folders this wrapper's sessions run in now: its own and its spawns'. */
  busy: () => { name: string; folder: string }[];
  /** Calls a method of the extension's sidecar part on its bot (below). */
  sidecar: (method: string, input: unknown) => Promise<unknown>;
  folders: { provide: (provider: FolderProvider) => void };
}
```

`ConfigPlace` and `ExtensionLog` are the sidecar SDK's, reused. There is no storage: the GitHub
part needs none, since its caches live on the sidecar side ([below](#where-issue-and-pr-lists-come-from)),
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
}

interface FolderOffer {
  label: string; // "Worktree"
  about: string; // "of zmij/teleclaude, for ongoing work, an issue, a PR or a branch"
  default?: true; // the form's default folder for this wrapper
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
}

interface PreparedFolder {
  path: string; // absolute, on the wrapper's host
  created: boolean; // whether the provider made it: only those are ever removed
  label: string; // for the answer and /spawns: "worktree on feat/292-..."
  kept: unknown; // what state() and remove() get back later, up to 4 KB as JSON
}
```

`ChoicePage` is the page shape of [the choices exchange](#the-choices-exchange); `FolderState` is
the core's (`empty`, `clean`, `dirty`, `bare`, `missing`).

### The GitHub extension's provider

The wrapper part offers the "worktree" kind when its checkout is a Git repository whose `repo` is
known (the config's, else the `origin` remote's). Its options:

- **Ongoing work:** a worktree at `<spawn.root>/<name>`, detached at `origin/<default branch>`; the
  session makes its branches there.
- **Issue:** a new branch from the config's `branch` template (`type` from the title's
  Conventional Commits prefix, `feat` without one; `slug` from the title), in a new worktree at
  `<spawn.root>/<name>`. When that branch exists already, the worktree goes on it.
- **Pull request:** the PR's head branch, fetched (`git fetch origin pull/<n>/head`), in a new
  worktree. A PR from a fork gets a local branch `pr/<n>` that tracks nothing; the session pushes
  only where its token lets it.
- **New branch:** a typed name, from `origin/<default branch>`.
- **Existing worktree:** one of `git worktree list --porcelain`, minus the main checkout. Each is
  shown with its branch, and those in `busy()` are shown locked with the session's name, and
  cannot be picked.

`prepare` runs `git fetch` and `git worktree add` in the checkout, or returns an existing
worktree's path with `created: false`. `state` reads the worktree as the core reads a clean folder
today (nothing uncommitted, unpushed or stashed on its branch), and `remove` runs `git worktree
remove` without `--force`, and deletes the branch only when it is merged (`git branch -d`).

### The sidecar side: methods

The wrapper part reaches its sidecar part through **methods**: the extension SDK gains
`methods.register(name, handler)`, the item that [Extensions](extensions.md#mini-apps-using-extensions)
plans for Mini Apps ("calling an extension's methods"), brought forward with wrapper parts as its
first callers. A method is not a session tool: the model never sees it.

On the wire it is one request on the wrapper's link, `extension-call` (`extension`, `method`,
`input`), answered with `result` or `error`. Only a wrapped link (one that sent `wrap`) may send it,
and the handler gets the usual `Caller`, so the GitHub part applies its rules as for `github_token`
(only configured `repos`). The input and the result are capped at 64 KB. A wrapper on another host
sends it through `teleclaude relay` like every other request.

## The choices exchange

The form is the sidecar's; the options are the wrapper's. The sidecar's core carries a generic,
paged exchange to the wrapper over the link and renders what comes back, without knowing what a
worktree is. It is the `spawn` event's pattern: an event to the wrapper's link, an answer request
back, with a deadline.

```
sidecar → wrapper  {type: "spawn-query", request, query, deadline}
wrapper → sidecar  {type: "spawn-query-answer", id, sessionId, request, answer} | {..., error}
```

Three queries:

- **`{what: "options"}`**: what the form needs to fill its defaults.

  ```
  { folder, root,                    // absolute, on the wrapper's host; shown, never used by the sidecar
    lifetime,                        // spawn.default
    roles, model: {name, provider},  // the wrapper's own
    models: [string],                // spawn.models (below)
    kinds: [{extension, kind, ...FolderOffer}] }
  ```

  Asked once when the form opens or its wrapper changes, and kept with the form.
- **`{what: "list", extension, kind, option, offset, limit}`**: one page.

  ```
  { items: [{id, label, detail?, unavailable?}],  // unavailable: why it can't be picked ("in use by tcld-dev-mac")
    more: boolean, total?: number,
    asOf?: ISO time,                               // when the data is a cache, and how old
    note?: string }                                // "GitHub is not answering: type the number"
  ```

- **`{what: "resolve", extension, kind, option, id? | text?}`**: a pick or a typed value made into
  a spec: `Resolved`, or `{error}`, which the form shows under the picker or the prompt.

**Paging** is by offset. The form keeps the field's page number in its state, asks
`offset = page × 8`, `limit = 8` (four rows of two buttons, as the prototype lays them out), and
shows ‹ and › with "2/5" when `total` is known, "2" when not. `limit` is at most 20. An offset
needs no stack of cursors in the form's state, and both sources page by offset: worktrees are a
local list, and issues and PRs come from a cache ([below](#where-issue-and-pr-lists-come-from)).
Typing a number or a name stays as the fallback in every list (the option's `typed`).

**Timeouts.** `options` and `list` wait 10 s, `resolve` 15 s; past that the form says the wrapper
did not answer and keeps what it had. A wrapper that does not answer `options` at all gets the
plain kinds only.

**Bounds.** The sidecar checks every answer as it checks any request: labels up to 64 characters,
`detail`, `summary` and `note` up to 200, at most `limit` items, a spec up to 4 KB of JSON. Every
string is escaped when the form shows it. Issue and PR titles are written by people outside: they
are shown, never handed to a session.

**Other hosts and users.** The exchange is ordinary link traffic, so a wrapper on another host
answers through `teleclaude relay`, and another OS user's wrapper through the shared socket. Paths
in the answers are labels for the owner to read. The sidecar never writes into a user's folders: the
wrapper makes them, as its own user.

## Where issue and PR lists come from

Three places could answer "the open issues of zmij/teleclaude":

1. **The sidecar part, asked by the sidecar's core directly.** It holds the Apps and mints tokens,
   and its watches already poll the same repositories. But the core would have to send one list
   query to the wrapper and another to an extension, by kind: the core starts to know which
   options are GitHub's. And only the wrapper knows which repository its folder is.
2. **The wrapper part, calling GitHub itself** with a token from `github_token`, as `teleclaude
   git-credential` does. It works, but each wrapper caches and spends rate on its own, the token
   sits on the wrapper's host for listing, and the bot's watches and the wrappers don't share what
   they know.
3. **The wrapper part, asking its sidecar part** (a method, `open-items`). The wrapper stays the
   single provider of the form's options and adds what only it knows (which issue already has a
   worktree here, which worktree is busy); the sidecar part does the GitHub calls with tokens that
   never leave it.

**Recommended: 3.** The core sees one provider per wrapper, tokens stay in `Secret` in the sidecar,
one cache serves every wrapper of the bot, and the requests count against the budget the
extension already keeps for its watches. The extra hop is local, or the ssh channel already open.

**The cache** (in the sidecar part): per repository, the open issues and the open pull requests,
the 300 most recently updated of each (three REST pages of 100; issues without the PRs the issues
endpoint mixes in). Kept for 60 s; refreshed with `If-None-Match`, so an unchanged list costs a
`304`, which GitHub does not count against the rate limit. A refresh that fails keeps serving the
old list, with `asOf`. The wrapper part pages over the list it gets back; a number typed beyond the
300 is looked up on its own (`issue`, `pull` by number). Installation tokens allow 5,000 requests
an hour per installation; a form costs at most two or three requests a minute, so the cap is for
watches, and a hit limit is treated as an outage.

## The spawn request, extended

`SpawnSpec` gains two fields:

```
folder: {kind: "extension", extension: "github", spec: {...}}  // besides same, root, path
model?: string                                                  // claude's --model for this session
```

- **The folder spec** is opaque to the sidecar and the wrapper's core: the sidecar checks only that
  `extension` is a name and `spec` is JSON up to 4 KB. The wrapper hands it to the provider's
  `prepare`, which checks it again: it came through Telegram's form state, or from a session's
  `spawn` tool, which may name it as well (`{option: "issue", number: 292}`: the same shape
  `resolve` makes, so "spawn a session for issue 292" works without the form). The record keeps
  `{extension, kept}` beside `cwd`, so cleanup goes back to the same provider.
- **The model** is checked as a model name (letters, digits, `.`, `-`, `_`, `:`, `[`, `]`, up to
  100) and replaces the config's `model.name` for that session only, as an argument, never through
  a shell. The form's list is the wrapper's `spawn.models` (a new key; by default the config's
  model and `opus`, `sonnet`, `haiku`, or the Codex tiers with `model.provider: codex`), with
  "Other…" typed.
- **The deadline.** A spawn with an extension's folder may need a fetch, so the sidecar waits
  120 s for its answer instead of 30. The form says "preparing the worktree…" meanwhile.
- **The answer** gains `label` (the provider's), shown to the owner and in `/spawns`.

**Telling old from new.** `wrap` gains `spawnProtocol: 2`, sent by a wrapper that takes the extended
request and the choices exchange. The sidecar sends neither `model` nor an extension folder to a
wrapper without it (an older wrapper's parser drops the one and refuses the other), and the form
shows only the plain kinds for it.

## Failure modes

- **The extension is off on the wrapper:** no worktree kind in `options`; a request naming it is
  refused ("this wrapper has no github extension"). A spawn record whose provider is gone is
  revived from its `cwd` as any other; its folder is never removed (the core can't tell it clean),
  and `/spawns` says why.
- **An old wrapper** (no `spawnProtocol: 2`): the form offers same, root and path, no model field, and
  spawns as step 1 does.
- **The extension is on the wrapper, off on the bot** (no `open-items` method): the issue and PR
  pickers offer only typing a number. Ongoing work, a new branch and existing worktrees need no
  GitHub API and work.
- **GitHub outage or rate limit:** the stale cache with its age, else no list and a `note`. A typed
  PR number still works (`git fetch origin pull/<n>/head` needs no API); a typed issue number gets
  a branch without the slug (`feat/292`).
- **A worktree in use:** shown locked in the list; picking it, or a spec naming it, is refused
  with the session's name. "In use" is what `busy()` sees: this wrapper's sessions. A spawn into a
  folder whose session already runs is refused, as today.
- **A branch checked out elsewhere:** `resolve` looks it up in `git worktree list`. In a free
  worktree, it offers that worktree instead (the summary says so); in a busy one, it refuses with
  the session's name. `git worktree add`'s own refusal is passed on the same way if it races.
- **`prepare` fails half-way** (fetch fails, the folder exists): nothing is recorded, a folder it
  made is removed, and the answer says what failed, scrubbed of URLs with credentials.

## Security

- **The wrapper runs as its own user.** Its extension parts have its rights and touch only its
  folders. The sidecar makes and removes no folder of any user's.
- **Telegram input is untrusted.** Typed branch names, paths and numbers, and the whole spec, are
  checked where they are used:
  - numbers: `^[1-9][0-9]{0,8}$`;
  - branch names: letters, digits, `.`, `_`, `/`, `-`, up to 100, no `..`, `@{`, leading `-` or
    `/`, or trailing `.lock`, then `git check-ref-format --branch`;
  - paths: the core's absolute-path check (`plainAbsolute`), and they must exist.

  Git runs through `execFile` with an argument list, values after `--`, `GIT_TERMINAL_PROMPT=0`,
  and a timeout; never a shell, never a string built from input.
- **Tokens stay in the sidecar,** in `Secret`, for the lists. A worktree's fetch and push use the
  credential helper the checkout already has (`teleclaude git-credential`), as sessions do today.
  No token is put in a spec, a record, a log line, an answer or a session's input; git's error
  text is scrubbed of URLs with credentials before it goes anywhere.
- **Issue and PR titles** are shown to the owner, escaped, and never reach a model. The first
  message stays the owner's words.
- **Owner only.** `/spawn` is the owner's; the choices exchange is asked only by the form.

## Steps

1. **The wrapper SDK and the GitHub wrapper part, with the extended request.** The SDK and the
   `extensions:` key in the wrapper config; the GitHub part's provider with ongoing work, a new
   branch, existing worktrees, and issues and PRs by number; `prepare`, `state` and `remove`; the
   spec and `model` in `SpawnSpec`, `spawnProtocol: 2` in `wrap`. Usable at once through the `spawn` tool
   ("a session for issue 292").
2. **The choices exchange and the form.** `spawn-query` on the link; `methods` and `extension-call`
   in the extension SDK, with the GitHub part's `open-items` and its cache; the form in the sidecar,
   with the prototype's UX, paged lists and dialogues for typed values, behind a name of its own
   while it settles.
3. **`/spawn` is the form.** The bot's built-in `/spawn` (owner only) opens it, replacing the
   help text; the `/spawnw` prototype goes.

## Open questions

1. **`/spawn` with arguments:** should `/spawn <name> [folder]` keep spawning at once, as step 1
   built it, or open the form pre-filled with them?
2. **The core's Git check:** the wrapper's core runs `git status` today to tell a root folder clean
   before removing it. Move that into the GitHub part (then a root folder the session ran
   `git init` in is kept, as a bare one is), or leave it as a stated exception?
3. **Busy worktrees beyond this wrapper:** should the sidecar pass the folders of every attached
   session of the same host and user with a `list` query, so a worktree an interactive session
   uses shows as locked too?
4. **The issue branch template:** is `{type}/{number}-{slug}` the right default?
