# Isolating user code: programs, their owners and their jails

Status: a write-up for discussion (23 December 2026); nothing is built. It builds on
[trust](trust.md) (principals, tenants, grants, accounting) and replaces the "to work out" list of
[#552](https://github.com/zmij/teleclaude/issues/552). The owner's decisions so far are at the end.

## What a program is

The switchboard runs code that is not its own in several places:

- code commands (`handler: {type: code}`) and their dialogues, buttons and timers;
- jobs and picks;
- inline and guest query handlers written as code;
- Mini Apps' server code (`code` routes).

They differ in packaging (an app has a manifest, pages and routes; a command is a few lines in the
bot's settings), not in kind. Each is a **program**: code with an **owner**, a **state folder**
and a set of **entry points**, run by the switchboard when routing reaches one. Commands are
server-side apps invoked by routing; an app is a program that also has pages. This document treats
them as one thing and uses "program" for all of them. The extensions' runner parts and the
extensions themselves are left aside, as in [trust](trust.md).

## How programs run today

- **One process per call.** Every call starts a Node.js process (`spawn`, no shell) with the
  switchboard's own Node.js, in the program's folder, and talks to it over stdin and stdout; the
  SDK (`TELECLAUDE_SDK`) turns the program's calls into requests the switchboard answers. A run
  ends at its timeout (60 seconds by default, 120 at most).
- **Limits:** a rate per person and route (10 a minute by default), and **at most 8 runs at once
  across the bot**, commands and apps together; a call beyond that is refused (503), not queued.
- **Its data is its own** since [#602](https://github.com/zmij/teleclaude/pull/602): a SQLite file
  in its state folder (`tc.db()`, `tc.kv()`), opened by the program in its own process; the
  switchboard never opens it.
- **No isolation.** The process is the owner's OS user, so it can read and write anything the
  owner can: the bot's database, the configuration with every bot token, other programs' state
  folders, the owner's home, the network. It also **inherits the switchboard's whole
  environment** (`...process.env` in `code-commands.ts`), whatever that holds.

Today that is acceptable only because every program is the owner's own or was published by a
creator the owner trusts. Every scenario of [trust](trust.md) beyond the private bot breaks that.

## Whose code it is

The program's **owner** is the principal who published it, and so:

- the one its model use and its sends are attributed to ([trust: apps](trust.md#apps));
- the one who decides what it may do, within what the operator allows;
- the one responsible for its own rules over its own data ([#602](https://github.com/zmij/teleclaude/pull/602)).

Owners, from most trusted: the operator (the bot owner); a tenant's admin; a creator in a sandbox;
in time, a third party publishing into a tenant (a commercial app). The jail is the same for all of
them; what differs is what each may grant its programs.

**A program belongs to one tenant.** It sees that tenant's people and chats and nothing else; a
program serving two tenants is two programs with two state folders (as a session serving two
tenants would be two sessions: [context is a disclosure boundary](trust.md#context-is-a-disclosure-boundary)
holds for a program's state as much as for a model's context).

## The threat

Not "a bug in the family's game". The design assumes **a program's owner is hostile to everything
outside the program**: they wrote code to read other tenants' data, the bot's database, the bot
token or the operator's files; to burn other people's plans; to send as the bot where they weren't
allowed; to use the host as a proxy; or to make the switchboard fall over. The operator, by
contrast, is trusted with everything ([the bot owner sees everything](trust.md#the-bot-owner-sees-everything)).

## Two layers

Isolation has two layers, and a program needs both:

1. **What it may ask the switchboard (capabilities).** Every effect a program has on the bot goes
   through the SDK: sending, media, timers, pushes to live channels, model calls, the GitHub token,
   other programs. The program's **manifest declares the capabilities** it uses and their targets
   (which chats it may send to, which channels, which models); the switchboard refuses every call
   outside them and checks each call against the grants of the person the run is for. This layer
   is enforced by the switchboard and holds whatever the process is.
2. **What it may touch on the host (the jail).** Without one, capabilities mean nothing: a program
   that can open the bot's database doesn't need to ask the switchboard. The jail lets a run read
   its own published folder, read and write its own state folder, and reach nothing else: no other
   files, no environment of the switchboard's, no network unless declared, no child processes
   unless declared.

### The jail

The options, from the lightest:

- **Node.js's permission model** (`--permission` with `--allow-fs-read`, `--allow-fs-write` and so
  on): built into the Node.js the switchboard already ships with, no dependency, works on Linux and
  macOS alike. But Node.js documents it as a guard against mistakes in trusted code, not a security
  boundary against hostile code, and native modules, WASI and some paths around it are its known
  gaps (to be checked for `node:sqlite`, which [#602](https://github.com/zmij/teleclaude/pull/602)'s
  `tc.db()` needs). Useful in depth, not enough alone.
- **An OS sandbox per run:** bubblewrap (namespaces, a filesystem built from bind mounts, no network
  namespace unless declared) on Linux; `sandbox-exec` profiles on macOS (deprecated by Apple but
  still what the harnesses use); Landlock and seccomp as Linux's unprivileged additions. This is
  what Claude Code's own sandbox does, so it is known to work on the hosts teleclaude supports. Its
  cost per run is to be measured.
- **A container per tenant:** the [sandboxes](sandboxes.md#hosting-runners-in-containers) already
  host creators' sessions in containers; a tenant's programs could run in the tenant's container.
  The strongest boundary and the heaviest; natural once tenants have a switchboard each
  ([trust](trust.md#a-switchboard-per-tenant-behind-a-router)).

The proposal: the OS sandbox per run is the boundary, with the permission model on top; a tenant in a
container gets its programs run in that container. On a host where no sandbox is available, only
the operator's own programs run; others are refused, not run unsandboxed.

Inside the jail:

- **Files:** the published folder read-only, the state folder read-write (so `tc.db()` works), a
  private `/tmp`; nothing else of the host's but what Node.js needs to start.
- **Environment:** built from nothing: the SDK's variables (`TELECLAUDE_SDK`, `TELECLAUDE_STATE_DIR`,
  the run's trace context) and what the manifest declares for the program; never the switchboard's.
- **Network:** none unless the manifest declares hosts; then those hosts only (through a proxy the
  switchboard runs, as the sandboxed harnesses do), counted and logged.
- **Processes:** no children unless declared.
- **Resources:** memory and CPU per run, the run's timeout, the size of the state folder. None of
  their values is set before it is measured.

## Processes: per call, or warm

Today every call is a new process, about 35 ms for a small program on the development machine. A
Mini App game posting strokes every half-second, with players polling, runs into the per-person
rate and the 8 runs at once long before that cost matters. Two shapes:

- **Per call** (as now): the simplest jail (each run starts clean, nothing survives in memory), and
  the cost of the jail is paid on every call.
- **A warm worker per program:** started on demand, kept while calls come, stopped when idle; calls
  are handed to it over its pipe. It pays the jail's start once, and lets a game keep state in
  memory. But a worker holds whatever its calls brought, so **one worker serves one tenant**, and
  calls for different people reach the same memory: the program's owner decides what their own
  program remembers, which is the same rule as for their own database.

Proposal: keep per-call as the default; a program may declare `worker` in its manifest to be kept
warm, with an idle timeout; the limits on runs at once count workers' calls too. Which one is
chosen changes nothing about the jail.

## Limits per owner

The 8 runs at once are the bot's, shared by every owner; one busy game takes them from everyone's
commands. With owners, the limits are:

- **per program:** rate per person and route (as now), runs at once, a worker's memory;
- **per owner (tenant):** runs at once across their programs, and their share of the bot's;
- **per bot:** the host's capacity, the operator's to set.

A program over its owner's share gets 503 like today; another owner's programs don't feel it. The
values come from measuring the host, not from guesses.

## Accounting

Each run records its program, its owner and tenant, the person it ran for, its entry point, its
time and outcome, and its model calls with the plan they ran on
([trust: spend and accounting](trust.md#spend-and-accounting)). A program's model use is its owner's.
Logs: the program's own standard error goes to the switchboard's log tagged with the program,
readable by the program's owner (today, only the operator reads the log).

## Publishing and versions

- Who may publish a program into a tenant follows [grants](trust.md#grants): the operator anywhere,
  a tenant's admin in their tenant, a creator in their sandbox.
- A program's capabilities are shown to whoever publishes or approves it, like an app's permissions
  on a phone; widening them on a new version needs the same approval again.
- The state folder survives new versions; it goes with the program (a week after discard, as apps'
  do now).

## Order of work

1. **Stop leaking the environment** (`...process.env`): build the run's environment from nothing.
   Small, and it closes a hole today.
2. **Capabilities in the manifest**, enforced by the switchboard, with the current behaviour as the
   default for the operator's own programs.
3. **The OS sandbox per run** on Linux, then macOS; refuse non-operator programs where none is
   available.
4. **Limits per owner.**
5. **Warm workers**, if the measurements and the games ask for them.

## Decisions

From the owner (23 December 2026):

1. **The switchboard holds only its own database**; a program's data is its own, in its state
   folder, under its full control, with its own rules
   ([#602](https://github.com/zmij/teleclaude/pull/602)).
2. **Commands and apps are one kind of thing**: commands are server-side apps invoked by routing.
3. **User code isolation gets its own write-up**, based on [trust](trust.md): this document.

## Open questions

1. **The boundary:** an OS sandbox per run, with Node.js's permission model on top, and containers
   for tenants that have one: agreed?
2. **No sandbox available:** refuse non-operator programs, or run them with the permission model
   only and say so?
3. **Warm workers:** wanted, and declared per program?
4. **Network:** none by default, declared hosts through a proxy: agreed? And do the operator's own
   programs keep open network?
5. **Code commands in the bot's settings:** they are the operator's; do they get the jail too (one
   rule for all), or stay as they are?
6. **Logs for owners:** how a program's owner reads their program's log without reading the bot's.
