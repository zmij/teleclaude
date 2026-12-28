# Harness adapters: design

Status: proposal, under discussion; a parallel track to the rest of the runner's work. Builds on
[the runner](headless-runner.md); the user's side of Codex is `harness.name: codex`
([the runner config](../running-as-a-service.md#the-runner-config)).

The runner first drove one harness, Claude Code, and a session on Codex models was Claude Code
talking to OpenAI through a translating proxy (since retired). Codex models did poorly there: they
ran in a harness, a tool set and prompts made for Claude. This document
proposes to drive each harness natively, behind one abstraction, and to split the runner into
parts with one job each. Claude Code and Codex's own CLI come first; the list of harnesses is
open, and nothing here assumes it ends at two.

## Responsibilities

The owner's split:

- **The runner runs harnesses.** It starts and supervises them, passes them messages (the owner's
  instructions and every other event for the session), controls the session's permissions in the
  harness, handles the harness's hooks, and collects and streams the session's output. It talks to
  the bot's switchboard.
- **The Telegram operations a session uses belong to MCP:** `send`, `reply`, `poll`, `history`
  and the rest are tools of teleclaude's MCP server, whatever the harness. The plugin's mod uses
  them; it no longer defines them.
- **Event delivery through the mod stays in the plugin, for interactive Claude Code sessions**
  only (the bridge, toasts, `$.prompt.submit` between turns). It is not used in headless mode:
  when the runner manages a session, every event reaches it through the harness's input, never
  through something added inside the harness.

## The runner's parts

```
                  switchboard (Telegram, the store)
                         │  IPC
              ┌──────────┴───────────┐
              │   switchboard link   │  the runner as a switchboard client: owner's messages,
              │                      │  the session's other events, presses; sends, edits, drafts
              └──┬───────────────▲───┘
     events in   │               │  session output (neutral)
       ┌─────────▼──────┐   ┌────┴──────────────┐
       │ input          │   │ output            │
       │ queue, framing,│   │ text, tools, turns│
       │ steer or turn  │   │ usage, limits     │
       └─────────┬──────┘   └────▲──────────────┘
                 │  HarnessSession                │
       ┌─────────▼────────────────────────────────┴──┐
       │ harness host: adapter + supervisor          │──── control: permissions,
       │ claude │ codex │ ...                         │     questions, hooks
       └─────────────────────────────────────────────┘
```

1. **Harness host.** An adapter per harness (its process, its protocol, normalising what it says)
   and the supervisor (back-off, resume, relaunch), which takes the launch from the adapter. Nothing
   above it knows which harness runs.
2. **Input.** Everything that goes to the session: the owner's messages, and in headless mode
   every other event the plugin's mod delivers today (group messages, tags, timers, polls,
   reactions, peers' messages, ...), rendered as input with the same untrusted-data framing. It
   owns the queue (today's queued messages), and decides per input whether it steers the running
   turn or waits for a new one, by what the harness can do.
3. **Output.** The session's output as a stream of neutral events (below): text as it is written,
   tool calls, subagents, turn ends, usage and limits. Nothing Telegram-specific: drafts, progress
   lines and the 4096-character split are a consumer's business.
4. **Switchboard link.** The runner as a client of each bot's switchboard (`SwitchboardLink` today).
   It feeds the input, and renders the output into the owner's chats (drafts, progress, Stop,
   stalls, pauses), as `Conversion` does today.

**Control** runs alongside: the harness's permission requests and questions, decided by the
session's policy or relayed to the owner through the link (Allow/Deny, a button per option), and
the harness's hooks, answered by the runner. Permission answers stay button-only and owner-only,
as now.

Today `Conversion` (`src/runner/conversion.ts`) holds parts 2 to 4 and Claude's stream-json
parsing in one class; `Conversion.onOutput` reads Claude's records directly. The split moves that
parsing into the Claude adapter and leaves `Conversion` working on neutral events and inputs.

## The adapter interface

A sketch, to be settled when the Claude adapter is carved out:

```ts
interface HarnessAdapter {
  /** The harness: "claude", "codex", and whatever comes next. */
  readonly id: string;
  /** Exhaustive, no defaults: a new capability is a compile error in every adapter. */
  readonly capabilities: HarnessCapabilities;
  /** The process to start: argv, env, resume id, the session's MCP servers and instructions. */
  launch(spec: SessionSpec): LaunchSpec;
  attach(io: ProcessIO): HarnessSession;
}

interface HarnessSession {
  readonly events: AsyncIterable<HarnessEvent>;
  /** A new turn. */
  send(input: UserInput, options?: { model?: string; effort?: string }): Promise<void>;
  /** Into the running turn; the harness's own acknowledgement, never "the write succeeded". */
  steer?(input: UserInput): Promise<"taken" | "queued" | "unconfirmed">;
  interrupt(): Promise<void>;
  /** A permission request, a question or a hook, by its id. */
  answer(requestId: string, answer: ControlAnswer): void;
  /** When a model change takes effect. */
  setModel?(model: string, effort?: string): Promise<"now" | "next-turn" | "relaunch">;
  /** Changes on resume or fork: always taken from the latest `session` event. */
  sessionId(): string | undefined;
}
```

The session's events, a closed set with a raw record kept for logs only:

| Event                     | Carries                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `session`                 | the harness's session id (it may change)                                                                           |
| `text-delta`, `text`      | the answer as it is written, and each finished block; the subagent, when not top level                             |
| `reasoning`               | a summary, when the harness gives one                                                                              |
| `tool`                    | id, kind, a short title, start or end, ok or failed, the subagent                                                  |
| `agent`                   | a subagent: id, description, start or end                                                                          |
| `control`, `control-gone` | a permission request, a question or a hook to answer; its cancellation                                             |
| `turn-end`                | outcome `ok`, `failed`, `cancelled` or `unknown` (absent is unknown, not success); an API error's kind and details |
| `usage`, `limits`         | tokens; the account's limits, as the harness reports them (today's `LimitsReading`)                                |

A tool's kind is one of `command`, `edit`, `read`, `search`, `web`, `mcp`, `todo`, `question`,
`other`: progress lines are written from the kind and title, not from Claude's tool names
(`describeTool` today). A harness's permission modes are not merged into one union: the session's
policy is neutral, and each adapter maps it, or says it can't.

## Claude Code

Unchanged in substance: `claude -p` with stream-json in and out and the control protocol
(`can_use_tool`, `interrupt`, `set_model`, `initialize`), as the runner drives it now. The
adapter is today's parsing, moved. Hooks the runner handles come through the control protocol:
hooks registered on `initialize` arrive as `hook_callback` requests.

In headless mode the plugin still loads (skills, commands), but its event delivery stays off, as
it already does in part for runner sessions (`TELECLAUDE_RUNNER`).

## Codex

`codex app-server`, JSON-RPC over stdio: the interface the Codex app and its VS Code extension
use. `codex exec --json` and the TypeScript Codex SDK built on it start a process a turn, can't
steer, and refuse every approval, so they are not used.

| The runner needs                     | app-server                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| start, resume                        | `thread/start`, `thread/resume` (unfinished items come again as `item/started`)                                                                                                      |
| a turn, its model and effort         | `turn/start` with `model` and `effort`                                                                                                                                               |
| input mid-turn                       | `turn/steer` with `expectedTurnId`                                                                                                                                                   |
| stop                                 | `turn/interrupt`                                                                                                                                                                     |
| output                               | `item/started`, `item/completed`, `item/agentMessage/delta`, `turn/completed`                                                                                                        |
| permissions                          | its requests to us: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`; MCP approvals as `mcpServer/elicitation/request` |
| teleclaude's tools, our instructions | the thread's `config` (`mcp_servers`, with the runner's variables the server needs in its `env`), `developerInstructions`                                                            |
| the sandbox                          | the thread's `sandbox`: `workspace-write` unless the config's arguments name a `sandbox_mode`                                                                                        |
| usage, limits                        | `thread/tokenUsage/updated`, `account/rateLimits/updated`, `account/rateLimits/read`                                                                                                 |
| sign-in                              | `account/read`, `account/login/start`                                                                                                                                                |

Only the stable surface: experimental methods and fields (`dynamicTools` among them) are not
used. Configuration goes per launch and per thread, never by editing `~/.codex/config.toml`.
A thread is resumed only when no other app-server holds it (`thread/loaded/list`): one process
writes a thread.

## Hooks

The runner answers the harness's hooks through its adapter (Claude Code's `hook_callback`
requests, Codex's hooks). Which hooks it handles is left open until a need shows; a harness
without an equivalent says so as a capability, and nothing is allowed silently in its place.

## What moves into the adapters

- **Stall checks** become harness-agnostic: the checker works on the neutral events (a turn's
  silence, a tool call's age by its kind, a subagent's own output, background work). What is
  specific goes to the adapter: which tools are quick, whether a background command still runs,
  and how to find and kill a stalled command (today's Bash kill follows how claude starts a
  command).
- **Limits:** reading the account's limits is the harness's business. Each adapter reports them as
  `limits` events and answers a fresh reading on request (today's `readLimits`), from its own
  source: claude's `rate_limit_event` and `/usage`, Codex's `account/rateLimits/*`. The pause and
  the check of a refusal against a reading stay in the runner.
- **Custody plans** become harness-specific: credentials are the harness's, so custody gets
  adapters of its own, one per harness that has plans to hold
  ([custody adapters](credential-custody.md#custody-adapters)).
- **Harness commands and skills** (`/h_`, the plugin menu, briefs through `/recap`) are naturally
  harness-specific; considered separately.
- **Model calls** ([model tools](model-tools.md#where-model-calls-run), the owner's decision): the
  switchboard makes none. A harness host advertises the model tools it can serve (image generation
  through Codex's sign-in) as facts on the runner's link, found from the harness installed and a
  custody plan allowing it, and makes the calls the switchboard gives it, with or without a running
  session. The adapter's optional hook, `modelCapabilities?(plan, env)`, answers what it serves on
  a plan in the plan's environment; an adapter without it serves none.

## The MCP server

A proposal for step 3, to be settled in review.

Today the plugin's mod defines 67 tools with `$.tool.register`. Most are a thin layer over a `ctl`
verb, with one exception: the mod fills in what the model leaves out from state only it keeps.
`lastChat` (the chat, thread and bot of the latest message delivered, and its sender when it was
ephemeral) is where a reply goes by default. The rest of the mod's state is the helper agents'
bots, drafts and metering. A server of its own can't read that state, so the split is in what
the server needs and where it comes from:

- **The server:** `teleclaude mcp`, a stdio MCP server in the runner's bundle (`src/mcp/`). It
  implements only the stable core of MCP (`initialize`, `tools/list`, `tools/call`, and
  `notifications/tools/list_changed` when its extension tools change), written here, with no SDK
  dependency. The harness starts it per session: Codex through the thread's `mcp_servers`,
  other harnesses through their own MCP configuration, under the name `teleclaude`. In Claude
  Code the tools keep their names (`mcp__teleclaude__send`, which the skill and users' permission
  rules name) only as the mod's: Claude Code names a plugin's server's tools
  `mcp__plugin_<plugin>_<server>__<tool>` (checked with Claude Code 2.1.341), so served from the
  plugin's `.mcp.json` they would be `mcp__plugin_teleclaude_teleclaude__send`. So in Claude Code
  the mod registers the server's tools as its own, from the server's `tools/list`, and passes each
  call to the server (`teleclaude mcp call`, one call per process): one definition, the server's,
  under the names they have now.
- **The session it acts for:** the harness's session id, from the environment the harness gives the server (Claude Code gives its MCP servers `CLAUDE_CODE_SESSION_ID`, and the project folder as their working directory; checked with 2.1.341). A server that lives on while the session's id changes (`/clear`) acts for the id it started with, so a call through the mod names the session it is for. A harness that gives none gets it from the runner as
  `TELECLAUDE_SESSION_ID`, with `TELECLAUDE_NAME` and the project as today. A harness that starts
  its MCP servers before the session has an id (Codex starts them with the thread, and gives them
  no thread id; checked with 0.179.0) gets a file instead, `TELECLAUDE_SESSION_FILE`, which the
  runner writes the id into once it is known; the server reads it at each call. The runner marks
  its own server's tools as needing no approval (Codex's `default_tools_approval_mode`). It calls the
  switchboard as that session, through the same requests `ctl` makes; the switchboard's checks
  are unchanged (only the attached session, only chats it may send to).
- **Defaults are kept by whoever hands the session its messages:** the mod for an interactive
  session, the runner for a headless one. Each writes the session's latest chat (bot, chat,
  thread, and the ephemeral sender) to a file of the session's in the runtime folder
  (`src/shared/latest-chat.ts`; the mod through `ctl latest-chat`). The server reads it to fill in
  a call that names no bot or chat, as the mod fills in `lastChat` now. The switchboard can't keep
  it: it delivers more than the session takes (triage, holds, helpers), and a session's bots each
  have a switchboard of their own.
- **The mod uses the tools, no longer defines them:** each tool moves from `$.tool.register` to the
  server, in batches, starting with the ones that need no mod state (`history`, `info`, `contacts`,
  `topics`, `polls`, ...), then `send`, `reply`, `react` once the latest chat is kept. A tool is never defined in both places at once. A message the mod meters (what the session spent since its last message, reported with it) carries the meter through the call (`teleclaude mcp call --meter=…`), and the call's answer says how that request went, so the mod keeps a meter the switchboard never saw. Tools tied to the mod's state move
  too, the session's side of that state with them (below); only what is Claude Code's own (its
  helper agents, drafts, metering) stays in the mod.
- **Telegram input stays data:** what a tool returns from Telegram (history, votes, transcripts) is
  marked as untrusted data, as the mod marks it now.
- **Extension tools** ([extensions](extensions.md#session-tools)) are the server's too, the one
  part of its list that changes: it asks each attached bot what its extensions offer the session
  (the switchboard leaves out what the session's policy refuses), and tells the client when that
  changes (`notifications/tools/list_changed`; its `initialize` says `listChanged`). In Claude Code
  the mod registers a bot's tools when it attaches (`teleclaude mcp extensions`) and passes each
  call to the server with the bots that offer it; the server picks the bot (the `bot` argument
  chooses among several). The mod keeps only what is Claude Code's: registering, the
  `teleclaude:extensions` skill's text and `/teleclaude <extension>`.

### Tools tied to the mod's state

After the stateless tools have moved, the ones left in the mod are tied to state that the mod
keeps now:

| Tools                                                                          | The state                                                                   |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `widget_create`, `widget_update`, `widget_answer`, `widgets`, `widget_handler` | the widget helper agents' bots, the widget handlers chosen per bot and type |
| `app_publish`, `app_link`, `app_discard`, `apps`, `app_answer`, `app_push`     | the app agents' bots                                                        |
| `command_answer`, `welcome_post`                                               | the bot each command or welcome request came through, by its id             |
| `topic_watch`, `tag_watch`, `manage_topics` (`create` with a route)            | the watches it restores after a reload                                      |
| `session_name`, `connect`, `disconnect`, `restart`, `status`                   | the bots the session is attached to, its identity on each                   |
| `reply`, `delegate`, `escalate`                                                | the delegate agent and its mode                                             |

The tools move to the server, and the session's side of that state moves with them; only what is
the mod's own stays in the mod, the connection tools among it (below).

- **The session's state goes to the bot's store.** The watches a session restores after a reload,
  the widget handlers chosen per bot and type, its delegation: none of it depends on Claude Code.
  Each bot's switchboard keeps it with the session's identity in its store, where a session's
  settings are kept now to be given back when it resumes, and is the one place it is kept. What
  the switchboard holds itself (the watched tags and topics) it records there whenever it changes,
  and gives back to the session when it attaches again, after a restart of either. The server's
  tools change it through the switchboard; the mod and the runner read it from there, and keep no
  copy of their own. Where the switchboard already knows a fact (a request's bot, the session's
  attachments), the server asks it.
- **What is the mod's own stays in the mod.** Claude Code's helper agents (the delegate agent,
  widget, app and command agents), their bots and the agent of each call; the prompt context; and
  the bridge the mod drives. A call from an agent carries its bot and chat to the server, as
  `serverCall` passes them now; the server never learns about agents.
- **The mod reads what it shows.** Where the mod shows the session's state (the prompt context,
  `/teleclaude status`), it asks the switchboard, and keeps no copy of its own.

`reply`, `delegate` and `escalate` move too: they act for the session's delegation, whose mode and
instructions are the session's state, and the agent they answer for is passed in as above.
`session_name` and `status` move: the switchboard knows the session's attachments and names, and
tells the session of a rename (`renamed`).

The connection tools (`connect`, `disconnect`, `restart`) don't move. Who attaches a session
differs by how it runs, and the two must not be mixed up:

- **An interactive session** (Claude Code with the plugin's mod): the mod attaches it. `connect`
  starts the mod's bridge to the bot's switchboard and attaches through it, `disconnect` detaches
  and lets the bridge go, `restart` restarts the switchboard and attaches again. Before `connect`
  there is no bridge, so nothing on the switchboard's side could pass a request to the mod; these
  are the mod's own tools, as the bridge is. The mod also adds to `status` what only it knows (its
  build, a reconnect it made, its permission relay option, how to connect).
- **A headless session** (the runner, any harness): the runner's switchboard link attaches it for
  the session's whole life. The session neither connects nor disconnects itself; the owner starts
  and stops it through the switchboard (session control). The server offers no connection tools,
  and its `status` says nothing of connecting.

## Installation

teleclaude is moving beyond being a Claude Code plugin: a runner driving Codex, or another
harness, needs no Claude Code at all. So it gets a second way to install besides the plugin: an
installation script, published by teleclaude's releases with each version, run as
`curl <the release's installation script> | bash`. It installs the runner, the switchboard and the
MCP server (and the plugin, where Claude Code is installed). The plugin stays the way in for
interactive Claude Code sessions.

- **What and where:** each release publishes `install.sh` (its version filled in), and the assembled
  plugin as `teleclaude.tar.gz` with its SHA-256; the script checks the download against it. Where
  Claude Code is installed, the plugin is the installation: the script adds the marketplace and
  installs or updates the plugin. Without Claude Code (or with `--no-plugin`), the release is
  unpacked into `~/.local/share/teleclaude/releases/<version>` (`TELECLAUDE_HOME`), and `current`
  points at it.
- **One launcher for both:** `~/.local/bin/teleclaude` (the `install-cli` launcher) runs the
  plugin's version when Claude Code has it, else `current`, so the two never both serve.
- **Updates:** the plugin's as before; on its own, running the script again (the two releases
  before stay, for a running service to finish on). A runner installed on its own follows
  `current` as a plugin's runner follows the plugin: it restarts on the release `current` points
  at once its sessions are idle. The bot's `runner.updates` says how new releases come: `manual`
  (`true`), only by the script; `ask`, the runner looks for one every 6 hours (GitHub's
  `releases/latest`) and offers it to the owner with an Install button, once per version; `auto`,
  it installs it by itself. It installs as the script does (`src/runner/releases.ts`): the archive
  checked against its SHA-256, unpacked beside the others, `current` moved, the two releases before
  kept, one runner at a time (a lock in the installation).

## Protocol versions

Neither harness's wire protocol is pinned, and none of their generated types are vendored. The
adapters keep narrow types of their own for the part of each protocol they use, validate what
comes in at the boundary (as with Claude's records today), and pass over unknown fields, items and
notifications (logged at debug, as `raw`). The runner checks the harness's version at start against
a minimum it supports, and says so plainly when it is older. Tests replay recorded transcripts
through the adapters. `codex app-server generate-ts` is a reference when the protocol moves, not
a dependency.

## Out of scope

- Switching a session between providers (Anthropic and OpenAI); dealt with separately.
- Experimental harness features.
- ACP ([Agent Client Protocol](https://agentclientprotocol.com)) as the common layer: its Claude
  and Codex adapters wrap the same native interfaces and lose steering, the richer approvals and
  detailed usage. An ACP adapter may still be one of the adapters, for harnesses that speak it
  natively (Gemini CLI, opencode, ...), next to native ones where a harness offers more.

## Open questions

- **Hooks:** the list, as needs show.

## Steps

1. Carve the Claude adapter out of `Conversion`, with no change in behaviour; the conversion tests
   hold it.
2. Split the input, output and link parts along the interface; event delivery for headless
   sessions through the input part, the mod's delivery off there.
3. The teleclaude MCP server, holding the tools; the mod uses it.
4. Stall checks and limit readings on neutral events, their specifics in the Claude adapter.
5. The Codex adapter: a runner session on `codex app-server`.
6. The installation script, published by the releases, so a runner without Claude Code can be installed.
