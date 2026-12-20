# Harness adapters: design

Status: proposal, under discussion; a parallel track to the rest of the runner's work. Builds on
[the runner](headless-runner.md); the user's side of Codex today is [Codex models](../codex.md).

Today the runner drives one harness, Claude Code, and a session on Codex models is still Claude
Code, talking to OpenAI through a translating proxy ([CLIProxyAPI](../codex.md)). Codex models
do poorly there: they run in a harness, a tool set and prompts made for Claude. This document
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
| teleclaude's tools, our instructions | the thread's `config` (`mcp_servers`), `developerInstructions`                                                                                                                       |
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
  adapters of its own, one per harness that has plans to hold.
- **Harness commands and skills** (`/h_`, the plugin menu, briefs through `/recap`) are naturally
  harness-specific; considered separately.

## The MCP server

A proposal for step 3, to be settled in review.

Today the plugin's mod defines 67 tools with `$.tool.register`. Most are a thin layer over a `ctl`
verb, with one exception: the mod fills in what the model leaves out from state only it keeps.
`lastChat` (the chat, thread and bot of the latest message delivered, and its sender when it was
ephemeral) is where a reply goes by default. The rest of the mod's state is the helper agents'
bots, drafts and metering. A server of its own can't read that state, so the split is in what
the server needs and where it comes from:

- **The server:** `teleclaude mcp`, a stdio MCP server in the runner's bundle (`src/mcp/`). It
  implements only the stable core of MCP (`initialize`, `tools/list`, `tools/call`), written here,
  with no SDK dependency. The harness starts it per session: Codex through the thread's `mcp_servers`,
  other harnesses through their own MCP configuration, under the name `teleclaude`. In Claude
  Code the tools keep their names (`mcp__teleclaude__send`, which the skill and users' permission
  rules name) only as the mod's: Claude Code names a plugin's server's tools
  `mcp__plugin_<plugin>_<server>__<tool>` (checked with Claude Code 2.1.341), so served from the
  plugin's `.mcp.json` they would be `mcp__plugin_teleclaude_teleclaude__send`. So in Claude Code
  the mod registers the server's tools as its own, from the server's `tools/list`, and passes each
  call to the server (`teleclaude mcp call`, one call per process): one definition, the server's,
  under the names they have now.
- **The session it acts for:** the harness's session id, from the environment the harness gives the server (Claude Code gives its MCP servers `CLAUDE_CODE_SESSION_ID`, and the project folder as their working directory; checked with 2.1.341). A server that lives on while the session's id changes (`/clear`) acts for the id it started with, so a call through the mod names the session it is for. A harness that gives none gets it from the runner as
  `TELECLAUDE_SESSION_ID`, with `TELECLAUDE_NAME` and the project as today. It calls the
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
  `topics`, `polls`, ...), then `send`, `reply`, `react` once the latest chat is kept. A tool is never defined in both places at once. Tools tied to what only the mod does
  (delegation's helper agents, drafts, metering) stay in the mod until the runner does that work
  for headless sessions.
- **Telegram input stays data:** what a tool returns from Telegram (history, votes, transcripts) is
  marked as untrusted data, as the mod marks it now.

### Tools tied to the mod's state

A proposal, to be settled in review. After the stateless tools have moved, the ones left in the
mod are tied to state that only the mod keeps:

| Tools                                                                          | The mod's state                                                             |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `widget_create`, `widget_update`, `widget_answer`, `widgets`, `widget_handler` | the widget helper agents' bots, the widget handlers chosen per bot and type |
| `app_publish`, `app_link`, `app_discard`, `apps`, `app_answer`, `app_push`     | the app agents' bots                                                        |
| `command_answer`, `welcome_post`                                               | the bot each command or welcome request came through, by its id             |
| `topic_watch`, `tag_watch`, `manage_topics` (`create` with a route)            | the watches it restores after a reload                                      |
| `session_name`, `connect`, `disconnect`, `restart`, `status`                   | the bots the session is attached to, its identity on each                   |
| `reply`, `delegate`, `escalate`                                                | the delegate agent and its mode                                             |

Most of that state is not the mod's by nature: the switchboard already knows which bot a request
came through, which watches a session holds and which bots it is attached to. The mod keeps copies
because it was the only part that ran in the session. So these tools move in two ways:

- **What the switchboard knows, it answers.** `command_answer` and `welcome_post` name their
  request, and the switchboard knows the request's bot; `session_name` renames the session on the
  bots the switchboard has it attached to. The server asks it, and the mod's copy goes.
- **What the mod must keep, the server's answer reports.** A call that changes what the mod keeps
  (a watch added, a handler chosen, a new name) answers with a `changed` field beside its text, as
  `metered` reports the meter now, and the mod updates its state from it. Nothing reaches the mod
  but through its own call, so the mod stays the only writer of its state.

The helper agents' tools (`reply`, `delegate`, `escalate`, and the agent sides of the widget and
app tools) stay in the mod, as above, until the runner runs helper agents for headless sessions.
The connection tools (`connect`, `disconnect`, `restart`, `status`) stay too: they manage the
mod's own bridge, which a headless session doesn't have.

## Installation

teleclaude is moving beyond being a Claude Code plugin: a runner driving Codex, or another
harness, needs no Claude Code at all. So it gets a second way to install besides the plugin: an
installation script, published by teleclaude's releases with each version, run as
`curl <the release's installation script> | bash`. It installs the runner, the switchboard and the
MCP server (and the plugin, where Claude Code is installed). The plugin stays the way in for
interactive Claude Code sessions.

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

- **The installation script:** what it installs where, how it updates (today's self-update follows
  Claude Code's plugin cache), and how it and the plugin share one installation.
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
