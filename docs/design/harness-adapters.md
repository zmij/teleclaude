# Harness adapters: design

Status: proposal, under discussion; a parallel track to the rest of the runner's work. Builds on
[the runner](headless-runner.md); the user's side of Codex today is [Codex models](../codex.md).

Today the runner drives one harness, Claude Code, and a session on Codex models is still Claude
Code, talking to OpenAI through a translating proxy ([CLIProxyAPI](../codex.md)). Codex models
do poorly there: they run in a harness, a tool set and prompts made for Claude. This document
proposes to drive each harness natively, behind one abstraction, starting with Codex's own CLI,
and to split the runner into parts with one job each.

## Responsibilities

The owner's split:

- **The runner runs harnesses.** It starts and supervises them, passes them messages (the owner's
  instructions and every other event for the session), controls the session's permissions in the
  harness, handles the harness's hooks, and collects and streams the session's output. It talks to
  the bot's switchboard.
- **The Telegram operations a session uses stay in MCP:** `send`, `reply`, `poll`, `history` and
  the rest are tools the session calls, whatever the harness.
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
       │ claude (stream-json) │ codex (app-server)   │     questions, hooks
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
  readonly kind: "claude" | "codex";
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

| Event                     | Carries                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `session`                 | the harness's session id (it may change)                                            |
| `text-delta`, `text`      | the answer as it is written, and each finished block; the subagent, when not top level |
| `reasoning`               | a summary, when the harness gives one                                               |
| `tool`                    | id, kind, a short title, start or end, ok or failed, the subagent                   |
| `agent`                   | a subagent: id, description, start or end                                           |
| `control`, `control-gone` | a permission request, a question or a hook to answer; its cancellation              |
| `turn-end`                | outcome `ok`, `failed`, `cancelled` or `unknown` (absent is unknown, not success); an API error's kind and details |
| `usage`, `limits`         | tokens; the account's limits reading (today's `LimitsReading`)                      |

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

| The runner needs             | app-server                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------- |
| start, resume                | `thread/start`, `thread/resume` (unfinished items come again as `item/started`) |
| a turn, its model and effort | `turn/start` with `model` and `effort`                                       |
| input mid-turn               | `turn/steer` with `expectedTurnId`                                           |
| stop                         | `turn/interrupt`                                                             |
| output                       | `item/started`, `item/completed`, `item/agentMessage/delta`, `turn/completed` |
| permissions                  | its requests to us: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`; MCP approvals as `mcpServer/elicitation/request` |
| teleclaude's tools, our instructions | the thread's `config` (`mcp_servers`), `developerInstructions`        |
| usage, limits                | `thread/tokenUsage/updated`, `account/rateLimits/updated`, `account/rateLimits/read` |
| sign-in                      | `account/read`, `account/login/start`                                        |

Only the stable surface: experimental methods and fields (`dynamicTools` among them) are not
used. Configuration goes per launch and per thread, never by editing `~/.codex/config.toml`.
A thread is resumed only when no other app-server holds it (`thread/loaded/list`): one process
writes a thread.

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
  detailed usage. It may come later as one generic adapter for other harnesses (Gemini CLI,
  opencode).

## Open questions

- **One definition of each tool.** The mod registers teleclaude's tools for interactive Claude
  Code (`hooks/register.ts`, which can't import); headless sessions take them from an MCP server.
  How both keep one definition: a shared catalog, generated into the mod?
- **Hooks:** which ones the runner handles, per harness, and what a harness without an
  equivalent does (a capability, never a silent allow).
- **Harness-specific features:** the stall checks' Bash kill (it follows how claude starts a
  command), the `/h_` commands and the plugin menu, briefs through `/recap`, custody plans
  (Anthropic only). Each is a capability, or stays with its adapter.
- **Codex limits:** the app-server's own readings could replace the budget polled from the Codex
  CLI for proxy sessions.

## Steps

1. Carve the Claude adapter out of `Conversion`, with no change in behaviour; the conversion tests
   hold it.
2. Split the input, output and link parts along the interface; event delivery for headless
   sessions through the input part, the mod's delivery off there.
3. The teleclaude MCP server for headless sessions.
4. The Codex adapter: a runner session on `codex app-server`.
