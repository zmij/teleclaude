# The runner: design

Status: phase 1 built (`teleclaude run`, see
[Running as a service](../running-as-a-service.md#the-teleclaude-runner)); phase 2 in part (the
owner's chat as the terminal: DMs in, answers streamed as drafts with a Stop button, progress,
`/stop`, the session topic, questions as buttons, permissions as Allow/Deny, the topic status,
[briefs](#briefs)).
Issues
[#202](https://github.com/zmij/teleclaude/issues/202) (runner),
[#203](https://github.com/zmij/teleclaude/issues/203) (conversion layer).

Today a session runs as a service the way [Running as a service](../running-as-a-service.md)
describes, around `claude remote-control` or an interactive `claude` in a detached `screen`.
This document proposes **a second service variant, the runner:** teleclaude itself is
the service, and it runs Claude Code headless with JSON on stdin and stdout. The runner sees
everything the harness says and can answer for the person, which opens a direct Telegram ↔ harness
path: your DMs become the session's input, its answers come back as DMs, its questions arrive as
buttons and its permission requests as Allow/Deny.

Installing and starting it as a service is the job of the [guided setup](service-setup.md), which
offers the runner as its "headless" variant, replacing the `screen` recipe.

## Goals and non-goals

Goals:

- A headless session needs no terminal, no `screen`, and no app to unblock it.
- The owner can hold a whole conversation with the session from Telegram, including its questions
  and permission requests.

Non-goals: Windows services; running several owners' sessions through one runner; replacing
Remote Control (it stays the variant for people who use the Claude app).

## What the harness offers

Claude Code runs headless with `-p` ([Run Claude Code
programmatically](https://code.claude.com/docs/en/headless)):

- **`--input-format stream-json`**: user messages arrive as JSON lines on stdin, and the session
  lives as long as stdin stays open. A message sent while Claude is working is queued, and taken
  into the running turn at its next tool call (after the tool's result); when the turn makes no
  more tool calls, it runs as its own turn ([measured](queued-messages.md#runner-sessions-at-once)).
  `--replay-user-messages` echoes each message as Claude takes it.
- **`--output-format stream-json --verbose`**: every event (system init, assistant messages, tool
  calls and results, the final `result` of each turn) comes out as a JSON line;
  `--include-partial-messages` adds token-level deltas.
- **`--permission-prompt-tool mcp__<server>__<tool>`**: a tool call that needs approval is decided
  by that MCP tool; without one, or a `PermissionRequest` hook, it is denied.
  `--permission-prompts none` denies instead of waiting.
- **`--resume <id>` / `--continue`, `--session-id <uuid>`**: the conversation survives restarts.
- Plugins load as usual; `--bare` skips them, so never use it here.

The [Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) wraps the same harness with a
typed API: streaming input, `interrupt()`, and a `canUseTool` callback that receives both
permission requests and `AskUserQuestion` questions
([Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)).

**Decision: the CLI with stream-json, not the SDK**, for the POC and the conversion layer. The
Agent SDK needs an API key and can't run on the person's Claude subscription; the CLI runs under
their existing Claude Code login, needs no new dependency, and loads the installed plugin exactly
as their other sessions do. Permission requests therefore come through
`--permission-prompt-tool` (or a `PermissionRequest` hook), and `/stop` through the CLI's own
interrupt, not `canUseTool` and `interrupt()`.

## The POC

A new executable, `teleclaude` (`dist/teleclaude.mjs`, run as `teleclaude run`), started by the
service instead of `claude`:

1. Starts `claude -p --input-format stream-json --output-format stream-json --verbose
   --replay-user-messages [--resume <id>]` in the project folder, with `TELECLAUDE_BOT` set. claude's other arguments
   come from the runner config and from what follows `--`, such as
   `teleclaude run -- --permission-mode auto` (see
   [Running as a service](../running-as-a-service.md#the-runner-config)).
2. On the first start, writes one user message: `/teleclaude connect`. The plugin attaches the
   session to the bot exactly as in an interactive session; from then on Telegram messages reach
   the session the way they do today (the plugin submits them between turns).
3. Reads stdout to the end (closing it early can stop background commands), keeps the session id
   from the `system/init` event in `~/.local/state/teleclaude/runner-<project>.json`, and logs
   events at debug level without message text.
4. **Supervises:** when `claude` exits, starts it again with `--resume <id>` after a back-off
   (5 s, doubling to 5 min), and writes `/teleclaude connect` again: a resumed `-p` session
   prints nothing, not even its `system/init`, until its first input
   ([#216](https://github.com/zmij/teleclaude/issues/216)), so the runner links to the owner's
   chat at once with the stored id, and again if the init names another one (the resume failed
   and claude started afresh). SIGTERM to the
   runner closes stdin, waits for the current turn up to a timeout, then stops `claude`.
5. **Shell:** starts `claude` with `SHELL` set to bash when bash is installed (found on `PATH`,
   unless configured otherwise), whatever the login shell is. On macOS the login shell is zsh,
   which doesn't split unquoted variables into words, so the agent often re-runs a command under
   bash ("zsh didn't split the IDs. Running it under bash."). That costs a turn and tokens each
   time. A config key can keep the user's shell or name another one.

The POC has no permission tool and no conversion layer: it starts a headless session with the
test bot's credentials and checks that it stays alive and answers, then the work moves on to
proper Telegram ↔ Claude streaming.

What the POC must answer, live:

- Do prompts the plugin submits between turns start turns in a `-p` stream-json session? (The
  service guide lists this as untested.) If not, the runner delivers Telegram messages itself as
  stdin user messages, which is the conversion layer's first step anyway.
- Does `/teleclaude connect` as a stdin message run the plugin's command?
- Does the session stay idle and alive between messages for hours?

## The conversion layer

Once the runner owns the session's stdin and stdout, it can talk to Telegram directly, and the
owner's private chat becomes the session's terminal:

| Harness (stream-json)                | Telegram                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| user message in                      | the owner's DM (text, voice transcript, files as paths)                                                 |
| assistant text out                   | a DM, streamed as an edited draft, split at Telegram's 4096 characters, Markdown kept                   |
| tool calls and results               | by default one progress line ("✏️ editing src/app.ts", "▶️ pnpm test"), edited in place                 |
| `AskUserQuestion`                    | a message with one button per option; the owner's next DM, typed, answers it too                        |
| permission request (the prompt tool) | the existing relay's Allow/Deny message, answered from Telegram                                         |
| turn `result`                        | the draft finalised; errors and cost summary if configured                                              |
| owner's `/stop`                      | interrupt the turn                                                                                      |
| owner's harness commands             | `/reload_plugins`, `/reload_skills` to claude; `/plugin` run by the runner ([below](#harness-commands)) |
| owner's `/h_<name>`                  | Claude Code's command or skill `/<name>` to claude ([below](#harness-commands))                         |
| owner's `!<command>`                 | run by the runner in the session's folder; recorded for claude ([below](#shell-commands))               |

**How it is built** (phase 2, first part). The runner links to the bot's switchboard as a client of
its own and sends `runner` with the session's id once claude reports it. From then on, while that
session is attached, the switchboard routes the owner's own private-chat messages (in the session's
topic, when the chat has topics) to the runner's connection instead of the session's bridge, so
nothing arrives twice; everything else still goes to the bridge, and when the runner's connection
closes the owner's messages go back to the bridge. With topics, that is the session's own topic only:
as the front desk, it gets General and the owner's messages outside any topic through the bridge,
as plugin events. The switchboard's own commands (`/frontdesk`, `/rename`, `/status`, ...) are handled
by the switchboard before any of this, in the session's topic too. The runner writes them to claude's stdin as
they come, mid-turn too: claude takes them in at the turn's next tool call, or runs them after it.
It keeps them in a queue (of at most 20) only while claude can't take one (starting, paused,
stopped), and its own prompts and `/` commands wait there for the turn's end. It sends claude's text, progress and turn ends back with
the ordinary `send`, `edit` and `chat-action` requests, as the session. The session is told about
all this in its system prompt (`--append-system-prompt`), so it answers in its reply and not with
`send`. `/stop` writes the stream-json control request `{"type":"control_request","request":
{"subtype":"interrupt"}}`; claude ends the turn with `error_during_execution` (and runs next what
it was given and had not taken in). A message the runner holds is marked queued, with Send now and
Cancel, and the runner asks the switchboard before it writes it ([Queued
messages](queued-messages.md)).

**Answers stream as drafts.** The runner runs claude with `--include-partial-messages` and shows
the text as it comes as a Telegram draft (`sendMessageDraft`, Bot API 9.3) in the owner's chat,
at most one update a second, refreshed every 20 s (a draft lasts about 30 s). That second is the
chat's, not each session's: the runner's sessions, its own and its spawns, share it in turn
([Streaming](spawning.md#streaming)). Each finished text
block still goes out as a real message, which replaces the draft. There is no empty draft: while
nothing is being written (thinking, tools running) the chat shows "typing…", repeated every 4.5 s.
Live, an empty draft's "Thinking…" placeholder lingered through whole turns of tool calls, while
the text blocks between them were short and went out as messages almost at once. The draft asks
for Telegram's Stop button (`can_stop`, Bot API 10.3): a press comes back as a
`stopped_message_generation` update, which the switchboard routes only to the runner that drew that
draft (the owner's chat, a draft id it sent), and the runner interrupts the turn as `/stop` does;
the text so far is kept as a message. Telegram for iOS showed no such button, so the turn's own
⏹ Stop is an inline button on its progress line (`line`; on the first batch with `each`), pressed
by the owner only, matched to that turn and that message, repeated on each edit (an edit without
the keyboard drops it) and taken off when the turn ends. With `none` there is no progress message
to carry it, by the owner's choice; `/stop` remains. The runner may always draft in the owner's chat; the bot's
`stream-drafts` setting is for plugin sessions. Where drafts don't work (an older API, an error),
the runner falls back to "typing…" for the rest of the turn; `--no-drafts` or `runner: drafts:
false` turns them off. Markdown list items ("- ", "* ") become "• ", since Telegram has no lists.

**API errors.** claude reports a failed API call as an assistant message with an `error` kind
(and the text "API Error: …"), then ends the turn, often with `success`. The runner doesn't pass
that text on. A transient kind (`overloaded`, `server_error`, or an unclassified "API Error"):
after 5 s, doubling up to 5 min, for at most 5 attempts in a row, it writes a user message telling
claude to continue where it left off (re-sending the owner's message could repeat work already
done). One silent status message says so and is edited in place: the wait and attempt, "went on"
once a turn ends well, or that it gave up. `/stop` or an owner message during the wait ends it.
Other kinds (authentication, billing, an invalid request) are reported with a hint and not
retried.

What the error says beyond its kind is read in `src/runner/api-errors.ts`: claude's
`api_error_status`, `api_error_type` and `api_error_origin` on the record, and the body in its
text. Response headers never reach stream-json, so a `Retry-After` counts only when the body or
text carries it: `resets_in_seconds`, `resets_at`, `retry_after`, "try again in 1m30s". The
provider named is the launch's (the supervisor passes it with each start), Claude's when
`api_error_origin` is `first_party`. With a retry-after within 5 minutes the runner waits once
until it (and 5 s), spending no attempt (at most 10 such waits in a row); past that, or for a
usage limit, it pauses as for a usage limit, but a message of the owner's ends that pause and
goes at once; past 7 days it only says when the limit lifts. A turn the model
answered drops a remembered usage limit, and reports the session's usage as not limited.

Before such a pause (a usage limit, or a retry-after past 5 minutes) the runner checks the
refusal against the account's limits (`src/runner/refusals.ts`): a reading at most 2 minutes old
for the provider's source (the Codex CLI's for Codex, claude's `/usage` otherwise), through the
bridges' `BudgetPoller` and its one-poll-per-account lock (`read({ maxAgeMs })` polls when the
cache is older, and waits for another bridge's poll rather than take an old reading). Meanwhile
the session waits as for a retry: `/stop` or an owner message drops the check. A reading that shows
the account limited or a window full confirms the refusal: the pause, until the reading's reset
when the error gives none or one more than 5 minutes off. One with every window short of full
contradicts it (a stale refusal): the turn goes on after 30 s, the status giving both sides;
after 2 such tries in a row, the next refusal is believed and the pause notice names the mismatch. No reading (no CLI, a failed or stale
poll, no subscription: an API key, a gateway, a custody plan) believes the refusal. The log has
both sides. The counts reset when a turn goes through, a pause starts, or the runner gives up.

**Rate and usage limits.** `rate_limit` is either kind. claude prints a `rate_limit_event` with
each reading (`rate_limit_info`: `status`, `resetsAt` in seconds, `unifiedWindows` with each
window's `utilization` as a fraction); the runner reports each to the switchboard as the session's
usage reading. When the latest one is `rejected` (and overage doesn't cover it), or the error's
text is claude's "usage limit reached", it is a usage limit: the runner pauses with a silent
"⏸ Paused until 14:05 (usage limit)" and ▶️ Resume now / ✖ Cancel, queues the owner's messages,
and at the reset (plus 30 s) tells claude the limit lifted and to continue, or sooner when a
reading taken during the pause shows usage available (the login moved to another subscription,
say): an allowed `rate_limit_event`, or the account's `/usage` budget reading, which it shares
with the session's bridges and looks at each minute. Otherwise it is a
plain 429 and is retried like a transient kind. See
[limits and failover](multi-session.md#as-built-step-6).

**Where the transcript goes.** In a bot without private-chat topics, the owner's main DM: busy
sessions make that chat noisy, which is the user's choice. In a bot with private-chat topics
(threaded DMs), each runner session gets a dedicated topic in the owner's chat, named after the
session's own name (the one `/rename` sets), and the session's messages go to and come from that
topic only.

The topic is the session's identity's, not its harness session's. A session that starts a new
conversation (`/clear`, a resume that failed, another harness) links under a new harness id before
its plugin attaches it, so the runner's `runner` request names the identity its identity file holds
(per bot, folder and name, as the plugin's and `ctl`'s), and the switchboard takes that identity's
topic at once. It takes the identity as an attach takes a claim: only one the store knows, of the
connection's own OS user (`#gate` drops another user's, as for an attach), and not while another
live session is attached under it. An older runner names none and is placed in a topic by its name;
so is a runner whose identity file has none yet. When its session then attaches under an identity
that has a topic of its own, the switchboard moves the runner there: a runner that takes
`runner-place` events (`runner` with `placeEvents`) is told its new place, an older one has its
link closed and takes the identity's topic when it links again. The topic by name, when it was
made for that link and no other runner talks there, is forgotten as a topic by name and closed, as
an ended spawn's is: what was posted there stays readable, and nothing new goes there.

**Tool activity.** A config value, `none | line | throttled | summary | each`, default `line`:
`none` shows only the answers; `line` keeps one progress line per turn, edited in place (at most
every 3 s) and turned into a summary when the turn ends; `throttled` is `line` edited at most every
`progress-interval` (default 15 s), each edit showing what the turn shows by then; `summary` sends
nothing while the turn runs and one line when it ends, the turn's tool calls counted by tool, the
most used first ("✓ 🔧 12 tool calls: Read ×5, Bash ×4, Edit ×3 · 2 m 5 s"); `each` posts a line
per tool call (throttled). Lines show tool names and short arguments, never output. Only tool
calls are folded: questions, permission requests and the session's text go out in full in every
mode. Every edit of a
progress line is a Bot API call to the owner's chat, which Telegram's flood control counts with
the chat's other calls, the other sessions' topics included: `throttled` and `summary` are for a
runner with many sessions in one chat. The switchboard's per-chat budget
([observability](../observability.md#the-per-chat-budget)) merges edits that wait anyway.

**"typing…".** While a turn runs without a draft the runner asks for "typing…" every 4.5 s; the
switchboard shows one status per chat, in the topic whose work started most recently.
`runner: typing: false` (or `--no-typing`) turns it off for the runner's sessions in that bot's
chat, for runners nobody watches as they work.

With `line`, the first line shows the latest call and how many others came ("⚙️ ▶️ Run tests + 3
tools"). From the second call on, every call is listed under it in an expandable quote (Telegram's
`<blockquote expandable>`), the last 40 with "… N earlier" above them. A subagent is one line of
that list, "🤖 its description · N tools", led by the Agent call's `name` when it gives one and by
its `subagent_type` unless that is `general-purpose` ("🤖 researcher (Explore): Survey the docs");
a SendMessage is "✉️ its recipient". The runner keeps each subagent's line for as long as claude
runs, by the Agent call that started it and by its id (the Agent result's "agentId: …", and a
SendMessage result's `resumedAgentId` with its `pin`'s name): a subagent continued in a later turn
writes under the `parent_tool_use_id` of the Agent call that first started it (measured with
Claude Code 2.1.341; its task's notes carry the SendMessage's id instead), so its line keeps its
name, and a message to it by id names it. One the runner never saw start is named from its own
records (`subagent_type`, `task_description`), and "🤖 an agent" only with neither. While it is
the only subagent running, its own latest
call shows on the first line ("🤖 Find the formatter › 📖 format.ts"). "Latest" means the latest
started: the runner reads subagents' results only, to know which are done. At the end the first
line becomes the summary ("✓ 3 tools · 13 s", or the stop or error status) and the list stays as
the turn's record. Descriptions are HTML-escaped. Whether Telegram clients keep an opened quote
open across the 3-second edits is to be seen on real clients.

**Restarts.** Resuming keeps the conversation, but a restart in the middle of a turn used to lose
the turn: the messages that waited for it were gone, and its progress line kept a Stop button that
did nothing. The runner now keeps, in its state file next to the session id (under
`conversation`, mode 0600): the running turn (when it started, its progress line's id, its tool
count and list) and the owner's messages that wait for claude. It also keeps the progress lines of
background commands and agents (`run_in_background`), which stop with claude. They are written as
they change, so a crash or a kill leaves them too.

- **Stopping** (SIGTERM, Ctrl-C, an update): the runner stops at its sessions' edges, never
  cutting a turn in the normal case (**Restarts and stops** below). Messages that come meanwhile
  wait in the state file for the next run. If the stop timeout passes with a turn still running
  (a single long tool call), claude is ended mid-turn, the turn is recorded as cut by a restart,
  and its line ends "✗ interrupted by restart". The link to the switchboard now outlives claude,
  for up to 15 s, so what the last turn wrote still reaches the owner.
- **After a cut** (the next run, or claude exiting on its own in this run), once claude is up the
  runner closes the cut turn's progress line if it is still open (no Stop), and asks the owner
  with ▶️ Continue and 🗑 Drop (their presses only). Nothing goes to claude until they decide:
  - **Continue** tells claude that a restart cut off its turn and to continue where it left off,
    naming the background work that stopped. If claude had shown nothing of the turn yet, it may
    never have taken the message, so the owner's message goes in again instead. The waiting
    messages follow.
  - **Drop** drops the turn and the waiting messages.
  - **A message of the owner's** instead of a press continues, then the message; `/stop` drops.
  - **claude going on by itself**: input the runner doesn't write (a background task's notice, a
    delivery through the session's plugin) starts turns of claude's own. When one of them ends
    while the question waits, the session has gone on without the cut turn: the question is
    withdrawn ("the session has gone on since") and the waiting messages go. Going on with the
    cut turn then would take claude back to where it was cut off, and an undecided question would
    keep the session from ever being idle, so an update would never run. An owner's message that
    never reached claude stays undecided: it is the owner's to send or drop.
  - There is no timeout: the question waits. Another restart asks again and takes the earlier
    question's buttons off.

  The background work named is what claude hasn't said ended: Claude Code's `task_notification`
  (or a `task_updated` to an end state) takes a task off the list, and claude exiting with no turn
  cut forgets it, as it went with claude.

  The connection dot comes back with the link: the `runner` request sets 🟢. Question and permission messages
  of the cut turn keep their buttons; a press under them is ignored.

### Restarts and stops

A restart of the runner (an update, `/restart_runner`, `SIGUSR2`, the `runner_restart` tool's
`when: idle`) and a stop (SIGTERM or SIGINT from systemd, launchd or a terminal, which ends with the
runner exiting instead of running again) happen at the edge of a turn, never in the middle of one.
LLM turns are seconds to minutes between tool calls, not tens of minutes, so the edge comes soon:

1. **Once one is pending, no turn starts**, in any of the runner's sessions, its own and the
   spawned ones (a session started meanwhile drains as it starts). Nothing more goes to claude,
   not even into a running turn: what the owner sends waits, queued in the state file, for the
   next run. No recap for a brief is written either.
2. **Mid-turn, the session stops at its next tool call.** The runner holds the next tool call the
   session asks for, before it runs, and ends claude there; after the restart the session resumes
   (`--resume`) and is told to make that call again, by the tool's name and its input, so it goes on
   exactly there. It is not a cut turn: no "go on?" offer, and the turn's progress line ends
   "↻ paused for a restart of the runner: goes on after it". The held call travels in the state
   file as the first message of the queue, ahead of the owner's, and goes to claude by itself once
   it is up. Background work a stop's timeout cut is named in that message, as when a cut turn
   goes on.
3. **A turn that ends before another tool call** is the edge itself: claude's input closes at the
   turn's end, as it did before.
4. **Background work holds the edge.** While a command run in the background, a background agent
   or a monitor still runs (the session's own, or its subagents'), the session is not at its edge,
   at a turn's end or at a held call alike: those end with claude. The runner reads what runs from
   Claude Code's `background_tasks_changed` (the whole list, each time it changes; a
   `task_notification` or a `task_updated` to an end state takes a task off it), and the edge
   comes once the list is empty. Meanwhile no turn starts and the owner's messages wait, as above;
   a background agent's own tool calls run (they are never held). A restart waits for it as long as
   it takes; a stop's timeout cuts it, as it cuts a turn. When the last task ends claude usually
   starts a turn of its own on its notice: claude finishes that turn after its input closes
   (measured with Claude Code 2.1.341: on end of input it waits for its background tasks and runs
   their notices before it exits), within the stop timeout the supervisor gives a closed input.
5. **Every session stops at its own edge**, and the runner restarts (or exits) once all have. A
   session whose claude isn't running (stopped by the owner, waiting out a back-off) is at its
   edge already; its claude isn't started again in this run.
6. **A stop is bounded by the stop timeout** (`--stop-timeout`, 60 s by default). When it passes
   with a session still short of its edge (a single long tool call, a question waiting for the
   owner), claude is ended and the turn is cut as before: the owner is offered to go on with it
   at the next start. The log says which happened: "every session stopped at its edge: no turn was
   cut", or "the stop timeout (60 s) passed before session … reached its edge …: cutting its
   turn". A restart has no such bound: like the old "once idle" wait, it waits for the edges, with
   no turn starting meanwhile. `runner_restart`'s `when: now` stays immediate: every running turn
   is cut at once (the answer goes out first), and offered again once the runner is back.

What still keeps a session from its edge is what kept it from being idle before: a turn that runs,
a question or permission request waiting for the owner, a wait to go on after an API error, a
usage-limit pause, and now background work (4 above). An undecided cut-turn offer no longer
does: it is in the state file, and the next run asks again. Background work a stop's timeout cut is
named to the session after a held call, to start again what it still needs; after a restart at a
turn's end it is forgotten, as when claude exits with no turn cut.

**Background agents hold no turn.** A subagent run in the background (`run_in_background` on the
Agent call, or one continued with SendMessage) goes on after the main thread's `result`: its
messages and tool calls come with its `parent_tool_use_id`, between turns. They are part of the
turn that runs, if one does, and start none: no `result` ever comes for them, so a turn opened on
them would hold the session (and the owner's queue) until the next turn of claude's own ended it,
and for good once an interrupt stopped the subagent and no such turn came. The owner's next message
goes to claude at once, as when nothing runs. `/stop` (or a stall notice's ⏹) with no turn running
but background work running interrupts claude, which stops its background tasks (measured:
`task_updated` to `killed` for each, then the interrupt's answer, and no `result`).

**How a tool call is held.** Claude Code: the runner registers a PreToolUse hook with the stream-json
`initialize` request (`hooks: {PreToolUse: [{matcher: ".*", hookCallbackIds: ["teleclaude-gate"]}]}`;
every `initialize` carries it, as each one replaces the hooks). Before every tool call, its
subagents' too, claude sends a `hook_callback` control request and waits. The runner answers at
once with an empty answer (the call goes on to its usual permission check), except for a
main-thread call while a restart is pending: that one gets no answer, and once no call the runner
already let through is still running, claude is ended with SIGTERM. Claude Code's transcript then
holds the call with no result; on `--resume` (2.1.341) it adds an error result, "[Tool call
interrupted: the session ended before this call's result was recorded, so its outcome is unknown.
…]", and the runner's message says it never ran and to make it again, which the session does.
Measured with Claude Code 2.1.341, the choices that don't work:

- A deny (from the hook or the permission prompt) shows the model a refusal.
- Closing claude's input while the call waits does too: claude answers the pending hook (and every
  hook after it) as refused, "The user doesn't want to take this action right now", and the model
  writes that it was declined. So a session with the gate never has its input closed mid-turn: a
  cut (`when: now`, the stop timeout, a spawn ended by the owner) ends it with SIGTERM instead.

A subagent's own calls (the hook's `agent_id`) always run: the call that started the subagent is
still running, and the edge waits for it. The hook's timeout is set to a day, so a held call never
times out into running. Codex (`harness.name: codex`) has no such gate in the app-server surface
the runner uses (its approvals come only when its approval policy asks), so a Codex session stops
at the end of its turn only; it may still have its input closed mid-turn, as before. A sandbox's
sessions, which the plugin answers for, run ungated: a sandbox runner's `SIGUSR2` and stop let
their turns finish within the stop timeout, as before.

The code: the drain and the edges in `Conversation` (`drain`, `edge`, `endHow`; `src/runner/conversion.ts`),
the gate in the Claude adapter (`GATE_HOOKS`, `toolGateOf`; `src/runner/harness/claude.ts`),
ending claude at its edge in the supervisor (`Park`; `src/runner/supervisor.ts`), and the
runner-wide wait with the stop timeout (`Edges`; `src/runner/edges.ts`), which `RunnerRestart`
(`src/runner/upgrade.ts`) and the SIGTERM/SIGINT handler use.

**Updates.** The runner runs from a plugin version's folder
(`~/.claude/plugins/cache/teleclaude/teleclaude/<version>/`), so an update used to take effect
only when the service was restarted, cutting off whatever ran. Now every minute the runner reads
Claude Code's `plugins/installed_plugins.json` (under `CLAUDE_CONFIG_DIR` or `~/.claude`). It picks
teleclaude's install path the way the `install-cli` launcher does: an entry with the runner's
entry point, a user install over a project one. When that isn't the folder it runs from, a restart
is pending: each session stops at its edge (**Restarts and stops** above). Then it runs the new
version's `dist/teleclaude.mjs` in its own place, with the same arguments (`process.execve`, so the
PID, which systemd and launchd watch, stays; a child process where Node lacks it). The new run
resumes the session, links again, and posts a silent "↻ The runner updated itself: 0.1.143 →
0.1.144". The owner's `/restart_runner` and `SIGUSR2` take the same path on request (below).
Only a runner running from Claude Code's plugin cache follows updates; one started from a
checkout or a copy says so in its log and stays. `--no-updates` or `runner: updates: false`
turns it off.

**Stall checks.** A turn can hang: the API stops answering mid-response, or a command never ends.
claude runs with `--include-partial-messages` whether or not drafts are on, so its stream shows
it is alive as it writes (and thinks), and a long answer can't be taken for a stall. Every 15 s
while a turn runs the runner looks at:

- **The model:** no output at all while it waits on the API (no tool call outstanding) for
  `model` (default 2 m).
- **A tool call** with no `tool_result` after `tool` (default 10 m) for Bash and anything not
  quick, or `quick` (default 2 m) for reads, searches and edits.
- **A subagent** (Agent or Task call): only its own output counts, not how long it has run, so it
  stalls after `model` of silence with no call of its own outstanding. A stalled call inside it
  counts as that call's stall.
- **A background command** (Bash with `run_in_background`), between turns too: after
  `background` (default 30 m) the runner checks whether it still runs.
- **A background agent**, between turns too, while Claude Code says background work runs: its
  tool calls and its silence as a subagent's; the main thread's own silence between turns is no
  stall. Its notice's ⏹ stops the background work when no turn runs.
- **A model call** the runner makes for a switchboard (a picture for any session or app of the
  bot), between turns too: aged as a tool call, after `tool`, until its answer is out; its notice,
  in the topic of the session whose link carried the call, offers **✖ Cancel**, which ends the
  call as failed ([model tools: hangs](model-tools.md#hangs)).

Time spent waiting on the owner (a question, a permission) doesn't count. A stall is told once,
in a silent message with the owner's buttons, and the progress line's head shows it
("⏳ ▶️ pnpm test · 14 m"):

- **🔪 Kill** (Bash): the runner finds the command's process and kills it with what it started;
  claude gets the command's failure and goes on with the turn. claude runs each Bash call as a
  direct child, `bash -c "… eval '<the command, single-quoted>' && pwd -P >| …"`, in a session and
  process group of its own. So the runner reads claude's descendants (`/proc` on Linux, `ps`
  elsewhere), matches the command's quoted form, sends SIGTERM to the process group and to any
  descendant that left it, and SIGKILL to what is left 3 s later. When two separate processes match,
  or none, nothing is killed and the message says so. Never claude, never its group.
- **⏹ Stop turn**, as Stop on the progress line. For a model stall it is **⏹ Stop and
  continue**: the turn is interrupted, then claude is told to go on where it left off, as after a
  passing API error.
- **⏳ Keep waiting**: not told again about this one.

When the stall ends by itself, the message says so ("✓ ▶️ pnpm test finished after 12 m") and
loses its buttons; so it does when the turn ends. `runner: stall:` sets the thresholds, `stall:
false` turns the checks off, and `--stall-model`, `--stall-tool` and `--no-stall-checks` override
the config for one run.

**A terminal in every attached bot** ([#287](https://github.com/zmij/teleclaude/issues/287)).
The session attaches to every bot in the runner config: the runner writes a `/teleclaude connect
<bot>` for each, its own (`--bot`, else the runner config's first, else the project's) first. The
runner links to each of them as the session's runner (`SwitchboardLink` in `src/runner/link.ts`
keeps one connection per bot), so every bot's owner chat is a terminal: the owner's messages come
from any of them, and turns, drafts, progress, questions and permission requests go to all of
them, each in the session's topic there.

- **The own bot's terminal leads.** A send returns the own bot's message ids, and the other
  terminals' ids are kept against them (`KEPT_COPIES`, the latest thousand messages): an edit
  reaches every copy, and a press under another bot's copy reaches the conversation with the
  lead's id. When the own bot's chat doesn't take a message, the first other copy leads, under
  an id of the runner's own (negative). The other terminals' sends and edits go in order behind
  the conversation's, never holding it up; a terminal whose link is down, or where the session
  hasn't attached, is waited for once, then skipped until it comes back.
- **The owner's messages from another bot** carry its name (`bot` on the message and on its
  queue reference): their ids are that chat's, so transcripts, redactions and the waiting
  messages' marks (#214) go to that bot's switchboard, and the prompt names the bot for the
  session's tools.
- **Permission requests and questions** go to every terminal; the first press, in whichever chat,
  answers, and every copy is edited to show the outcome, its buttons gone.
- **Each bot's `runner: drafts:`** holds in its own chat: drafts where it is on, "typing…" where
  it is off (the conversation drafts while any terminal takes them). A bot that refuses a draft
  gets "typing…" for the rest of that turn.
- **What only one bot does stays with the own bot:** the session's settings that act on claude
  rather than on a chat (`progress`, `stall`, `updates`, `brief`) are the own bot's, as are the
  runner's own notices (its self-update) and the extension parts' channel.

Several sessions sharing one bot (a topic each) came with
[#225](https://github.com/zmij/teleclaude/issues/225); see [the multi-session design](multi-session.md).
`--role <role>` (repeatable) sets the roles on the runner's own bot, the runner config the ones
on each bot; they reach the plugin in `TELECLAUDE_ROLES` (`bot=role,role;bot=role`), which it
sends on attach to each bot as roles given at launch ([roles](roles.md)).

**The runner config** (`src/runner/runner-config.ts`): `--config <path>`, or `.teleclaude.yaml`
in the launch folder when there is one, holds the session's folder, extra folders, the harness and
its settings (plugins, settings as a file or inline, allowed and denied tools), the model and its
effort, the `/h_` entries the owner's menu offers (`commands`, [below](#harness-commands)), and the bots with the session's roles on each ([roles: runner config](roles.md#runner-config); the
user's guide is in [running as a service](../running-as-a-service.md#the-runner-config)). It is
read and checked once at start, with no side effects, and merged with `teleclaude run`'s options,
which win key by key. What it sets for claude becomes arguments (`--add-dir`, `--plugin-dir`,
`--settings`, `--allowedTools`, `--disallowedTools`, `--model`, `--effort`) placed after the
runner's own `--allowedTools` and before its next flag, since some of them take several values,
and ahead of the arguments after `--`. A single-valued one given after `--` is left out of the
config's. The folder from `dir:` is where claude runs, and it keys the runner's state file as the
launch folder does without one. Inline settings (a mapping) go to `--settings` as JSON. The session
attaches to every bot the config names; `--bot` picks the runner's own among them.

### Launches

Each start of a session's `claude` is a launch, and what it runs with is asked for at that start
(`src/runner/launch.ts`, the supervisor's `launch` hook), never fixed when the session begins:

- **its model:** the session's own `--model` (a spawn's, or one the owner picked) replaces the
  config's and the command line's; without one, theirs stays;
- **its environment:** the capabilities and the session's own variables (a spawn's id); a
  launch's environment replaces the previous one's;
- **a custody plan's credentials,** for the plan chosen by then
  ([credential custody](credential-custody.md));
- **`--resume` or not:** a launch goes on with the stored conversation, unless it is to start a
  new one: then the stored session id is dropped first and claude starts with a new one.

A launch that can't be made (no credentials) starts nothing: the
supervisor tries again after its back-off, the stored session kept. Every session can be started
again at once (`Relaunch`): its claude's input ends at a turn boundary the caller picks, it
finishes and exits, and the next launch starts without a back-off, on what the session's next
launch takes by then. A switch of custody plans is one such relaunch.

Relation to what exists:

- **Today's path stays** for interactive and remote-control sessions: the plugin's bridge delivers
  messages as prompts and the session answers with the `send` tool. In the runner, the transcript
  itself is the answer, so the session doesn't need to call `send` for the owner's DMs (the skill
  says so when it runs under the runner). Group messages, tags, polls, apps and every other
  feature keep going through the plugin and its tools: the runner only takes over the owner's
  private chat.
- **The permission relay moves into the runner** for runner sessions: the runner is the
  prompt tool (`--permission-prompt-tool stdio`: claude writes a `can_use_tool` control request
  on stdout, for permissions and for AskUserQuestion alike, and reads the answer as a
  `control_response` on stdin; an interrupt makes it send `control_cancel_request`), so there is
  one place that asks; the plugin's relay stands aside when `TELECLAUDE_RUNNER` is set.
  Interactive sessions keep the plugin's relay. The switchboard routes presses under the runner's
  messages to the runner only, and only the owner's: to the session's runner on whichever link it
  holds now. Its record of them is in memory, so a runner that links again names the messages
  with buttons it sent before (`buttons` on its `runner` request); the switchboard takes back
  only those its session made, so a question asked before a switchboard restart still takes a
  press.
- **The switchboard stays the only thing that talks to Telegram.** The runner is a switchboard client like
  the bridge: it gets the owner's DMs as events and sends through the switchboard, so access checks,
  rate limits and the store are unchanged.

Security:

- **Owner only, by default.** Only the owner's private chat is the session's input; everything else
  reaches it as data through the plugin, as now. Other people never get the runner's direct path.
- **Approvals can't be spoofed:** a permission answer counts only as a press of that request's
  button by the owner, matched to the pending request id, never as text.
- **Rate and size limits** on what goes in (a flood of DMs is queued, not run in parallel) and out
  (progress edits are throttled to stay inside Telegram's limits).
- **Secrets:** tool output can contain anything. Progress lines show tool names and short
  arguments, never output; full output only on request, and never for tools whose output the
  config marks as sensitive.

## Harness commands

The owner's harness commands, in the session's own chat or topic ([#220](https://github.com/zmij/teleclaude/issues/220);
`src/runner/harness-commands.ts`, `src/runner/plugin-menu.ts`). None of them reaches the model,
but the `/h_` commands below, which are Claude Code's own commands and the session's skills.

- **`/reload_plugins` and `/reload_skills`** stand for Claude Code's own `/reload-plugins` and
  `/reload-skills`, which work in a headless session: written to its stdin as a user message,
  they reload and answer with a synthetic assistant message ("Reloaded: 2 plugins · 4 skills ·
  …") and a `result` with `num_turns: 0`, no model call (checked with Claude Code 2.1). The chat
  takes the snake case names only, as every Telegram command (to Telegram, a dashed
  `/reload-plugins` is `/reload` with the text `-plugins`); the runner writes Claude Code's
  spelling, and queues it like a message: during a turn it runs after it, and the owner is told
  so.
- **`/plugin`** (or `/plugins`) without arguments is Claude Code's plugin screen as buttons: the
  installed plugins (● enabled, ○ disabled) with Update marketplaces, Reload plugins and Close; a
  plugin's page with Update, Enable or Disable, Uninstall (after a confirmation), Reload plugins and
  Back. It is one message, edited in place; buttons carry the menu's number and the plugin's place
  in the list it last showed, so a press under an earlier menu does nothing, and every action
  checks the installed list again. The argument forms (`/plugin list`, `/plugin update [name|all]`,
  `/plugin enable|disable <name>`) are shortcuts that answer in a message, with a Reload button
  after a change.
- **Installing:** the top's Marketplaces button lists the marketplaces (`claude plugin marketplace
  list --json`, plus any other the plugins on offer come from, such as one claude.ai hosts, which
  can be browsed but not removed) with how many plugins each offers (`claude plugin list --json
  --available`, which leaves out the installed ones). A marketplace's page has Browse plugins,
  Update and Remove (after a confirmation: its plugins lose their source); its list
  shows eight plugins a page, the most installed first, with Previous and Next; a plugin's page
  shows its version, installs and description, and Install: user, project or local
  (`claude plugin install <id> --scope <scope>`), then its installed page with Reload plugins.
  `/plugin search <words>` opens a menu at the plugins on offer whose id or description has every
  word. The shortcuts: `/plugin install <name[@marketplace]> [scope]` (the name checked against
  the plugins on offer: one only one marketplace has, or the full id), `/plugin marketplace
  [list]`, `/plugin marketplace add <source>` (one word, never an option), `/plugin marketplace
  remove <name>`, `/plugin marketplace update [name|all]`. Adding a marketplace takes a typed
  source, so it has no button.
- **The `/` menu:** the runner says on `runner` that it takes these commands (`harness: true`), and
  while one such runner is linked the switchboard adds `/plugin`, `/reload_plugins` and
  `/reload_skills` to the command menu of the owner's private chat (`BotCommandScopeChat`), after
  the other commands and never in place of a command of the same name (the bot's, the attached
  session's project's or teleclaude's own). The switchboard holds the list (`RUNNER_COMMANDS` in
  `src/shared/protocol.ts`), so a runner can't put other words in the menu; they leave it when the
  last such runner disconnects. The menu is the chat's: in a chat with topics they show in every
  topic, and only the runner session's topic takes them.
- The runner runs `claude plugin ...` itself, the same `claude` it runs the session with and its
  environment, with `execFile` (no shell), one command at a time, and names checked against
  `claude plugin list --json`. It never passes `-y`. teleclaude is never disabled or uninstalled
  from the chat it carries, nor the
  marketplace it comes from removed, and Claude Code's own plugins (`@builtin`, synced) are not
  updated or removed. A plugin change applies once the session reloads its
  plugins; a teleclaude update also restarts the runner itself between turns, as any update does.
- **A command the marketplace declares:** a plugin whose marketplace installs it by running a
  command (a command source) or fetches its archive through one (a headersHelper) isn't installed
  until a person accepts that command. The runner runs `claude plugin install <id> --scope <scope>
  --json`; such an install fails without running anything and reports `shownCommand` (`kind`,
  `command`, `mode`, `sha256`; checked with Claude Code 2.1.341). The menu shows the command
  exactly as reported, with Accept and install and Cancel; Accept runs the install again with
  `--accept-command <sha256>`, which the CLI takes for exactly that command and that catalog. The
  hash stays in the menu's memory (a button's data is too short for it, and carries only the menu's
  number). If the marketplace changed the command meanwhile, the CLI refuses
  (`acceptCommandMatched: false`) and runs nothing; the menu says so and shows the new command. A
  command over 3,000 characters isn't shown (it wouldn't fit a message whole): it is left to a
  terminal. An update still never accepts a changed command.
- **The CLI as the owner's tool:** the CLI ignores `--accept-command` inside a Claude Code session
  ("--accept-command is ignored inside a Claude Code session: run this in your own terminal"), so
  that the model can't accept an install command by itself: a session's shell, and anything started
  from it, could otherwise accept whatever it was shown. In the runner the acceptance is the
  owner's own press in Telegram, which reaches it only through the switchboard's owner-only buttons:
  the same kind of human approval the permission relay gives a tool call. So the runner runs its
  `claude plugin …` calls as the owner's tool, not as something inside the session
  (`src/runner/plugin-cli.ts`): their environment leaves out the variables Claude Code puts in a
  session's shell (`SESSION_MARKERS`). Claude Code 2.1.341 sets `CLAUDECODE=1` and
  `CLAUDE_CODE_CHILD_SESSION` there (the binary names the latter when it ignores an offer "started
  from a Claude Code session's shell (CLAUDE_CODE_CHILD_SESSION is set in its environment)"), and
  ties the shell to its session with `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID`,
  `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_EXECPATH`, `CLAUDE_CODE_ENVIRONMENT_KIND`, the
  messaging socket and token, the bridge's and worker's variables, `CLAUDE_PID` and
  `CLAUDE_EFFORT`; all of them are left out. Which of them the install check reads can't be told
  from the compiled binary, so the list is every marker a session's shell carries; configuration
  (`CLAUDE_CONFIG_DIR`, the providers' and the account's variables) stays. A runner run as a
  service has none of them anyway; one started from a session's shell would. Only these calls
  drop the markers: they run only on the owner's commands and presses, and nothing the model runs
  goes through them. Should the CLI still refuse an accepted command, the menu shows its words and
  doesn't ask again. Tested with a fake runner (the child's environment has no marker); a real
  accepted install was not run from inside a session, where it is rightly blocked.
- **Plugin options:** a plugin declares options in its manifest's `userConfig` (`type` string,
  number, boolean, directory or file; `title`, `description`, `required`, `default`, `sensitive`,
  `multiple`, `options` for a string's choices, `min` and `max` for a number). Claude Code keeps the
  values itself: non-sensitive ones under `pluginConfigs.<id>.options` in the user settings,
  sensitive ones in its secure storage (on Linux, the credentials file in its config folder). The
  runner never writes either. `claude plugin configure <id> --json` gives the schema, the values
  (a sensitive one always blank), `choices`, `configured` and `unconfigured`; `claude plugin
  configure <id> --values-stdin --json` takes a JSON object of single-line strings on stdin, checks
  each against the schema and stores it as `/plugin configure` does, or answers `refused` with
  the option and the reason. (`claude plugin install --config key=value` would put a value in
  the arguments, where a process list shows it, so the runner doesn't use it.) After an install
  with options unset (`unsetOptionCount`), the menu asks for each in turn: the prompt says what it
  takes and its default, with buttons for its choices, the default and Skip (not for a required
  one); a value typed as a message is checked (one line, a number in range, a choice), saved
  through the CLI one option at a time, and asked again with the reason when refused. Each option
  waits ten minutes for its answer (`OPTION_WAIT_MS`); then the asking stops, the rest of the walk
  with it, and the menu names the options left unset and points to the plugin's Options button.
  Another button stops it too. While an option waits, the owner's next message without a command
  is its value and never reaches claude. A sensitive one's message is deleted at
  once (`runner-redact`: the switchboard blanks its text in the store, then deletes it from Telegram;
  only the session's runner, only the owner's messages in its chat or topic), and the value goes
  only to the CLI's stdin: never logged, shown or kept. A plugin's page has Options (when `claude
  plugin list --json` says `hasUserConfig`) to see and change them.
- **Claude Code's commands and skills as `/h_<name>`** (`src/runner/session-commands.ts`). One
  flat command namespace would hold the bot's commands, the runner's and Claude Code's, so Claude
  Code's take the `h_` prefix: `/h_<name> [args]` from the owner, in the session's own chat or
  topic, is written to claude as `/<name> [args]`. A menu name is `h_` and the name lowercased,
  with every character Telegram doesn't take (`-`, `:`, ...) as `_`, at most 32 characters in all.
  It is resolved back through a table built from the session's own list, never by reversing the
  mapping (which loses `-` and `:`): two commands that map to one name (`my-skill`, `my_skill`)
  collide and are left out of the menu, and typed, the answer names both so the owner sends the
  one meant as it is; a name over 32 characters is left out; an alias (`/h_review` for
  `code-review`) resolves unless a command's own name or another command's alias takes it, and is
  not listed. A name the session doesn't have gets a short answer and never reaches claude. A
  bare `/x` still reaches claude as before.
- **Where the list comes from:** the runner sends claude the `initialize` control request first
  thing on each new process (before anything else, as the Agent SDK does). Its answer lists every
  command and skill with its description and aliases, with no model call (checked with Claude
  Code 2.1.341, which also answers a second `initialize`). Each turn's `system`/`init` record lists
  the names only (`slash_commands`): when they differ from the table's, and after a
  `/reload-plugins` or `/reload-skills`, the runner asks again. The `/plugin` command isn't in a
  headless session's list (it is interactive), which is why the runner has its own.
- **The runner's twins:** where the runner handles a Claude Code command itself
  (`reload-plugins`, `reload-skills`, `plugin`, `plugins`; `RUNNER_TWINS`), its `h_` twin is
  never listed, and typed, it is the runner's command with the same arguments (`/h_plugin list`
  is `/plugin list`; arguments the runner's command doesn't take get its usage), whether or not
  claude lists it: never a pass-through. `/plans` (custody) is the runner's own and no Claude
  Code command, so it has no twin; Claude Code's `/plan` is `/h_plan`, and goes to claude.
- **A curated menu** (`commands` in the runner config; the owner's decision): most of Claude
  Code's own commands aren't of use from a chat, and the session's commands and skills are the
  owner's to pick, so the menu offers only the ones `commands.menu` names (a session's own
  `commands.sessions.<name>` replaces it; lists don't merge), in the list's order, by Claude Code's
  names. Without a list it offers none. The table still resolves every command and skill typed,
  listed or not. A listed name the session doesn't have, one that collides, one too long, or a
  runner's twin is left out, and the runner logs it once per name (`CommandTable.leftOut`); the
  config is checked at start for names that could never be entries (a `/`, a space, too long).
- **The `h_` menu:** the runner sends the list (`runner-commands`: one-line descriptions, cut at
  100 characters) once linked, again after a reconnect and whenever it changes. The switchboard takes
  it only from the session's own runner on its own connection, one that takes the harness commands
  (`runner` with `harness`), checks each name (`h_` and up to 30 of `a-z0-9_`) and description (one
  line, 1 to 256 characters), at most 100, and lists them in the owner's private chat's menu after
  the runner's harness commands, never in place of a command of the same name; with several
  runners, each name once, in the order they linked. Telegram's menu holds 100 commands: what
  doesn't fit is cut from the end, so the last `h_` commands go first, a backstop now that the list is curated (`runnerMenu` in
  `src/switchboard/app.ts`). They leave the menu with their runner.

## Shell commands

Claude Code's interactive `!` (bash mode), in a runner session's chat (`src/runner/shell.ts`).
The owner's message that starts with `!` (no command, no media) is a shell command; the runner
runs it itself, never the model:

- **Where and how:** `$SHELL -c <text>` (the runner's `--shell`, else its own `SHELL`, else
  `/bin/sh`), the text as the single argument after `-c`, never put into another command line. It
  runs in the session's folder, with the environment the session's harness gets (the runner's own,
  the session's variables on top, `TELECLAUDE_*` as the supervisor sets them; a custody plan's
  token stays the harness's alone), stdin closed, in a process group of its own. The same for
  Claude Code and Codex sessions.
- **Owner only:** `mayRunShell` (the access the switchboard reports with the message is `owner`),
  the one check to widen later. Anyone else's `!` is answered "Only the bot's owner may run shell
  commands here." and nothing runs; the log says a command was refused, never which.
- **Beside the turns:** it runs while a turn runs, like a second terminal, and starts no turn.
  Its message (silent) shows it running, its latest output's tail refreshed every 3 s, with ⏹ Kill
  (owner-only, as every runner button): SIGTERM to its group, pressed again SIGKILL. No time limit.
  A stop or restart of the runner (`hold`) kills those still running.
- **Its output:** the message becomes the output (terminal escapes stripped) in a `<pre>` block
  with the exit code (or the signal) and how long it ran. Past 3500 characters the message shows
  the tail and the whole output goes as a document (uploaded as contents, so it works where the
  switchboard can't read the runner's files), up to Telegram's 50 MB.
- **To the session**, once it ends: the command and its output go to the session it ran in as a
  message of their own, queued like the owner's (joining a running turn), in a
  `<teleclaude-shell ended="…" took-ms="…">` envelope holding Claude Code's record of a `!`:
  `<bash-input>…</bash-input>` and `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`
  (each stream's first 30000 characters, Claude Code's own default; a non-zero exit or a kill is
  added to stderr). The envelope tells the model the owner already saw the output.
- **The log** has a line that a command started and how it ended (exit, duration), never its text
  or output.
- **Sandboxes:** a sandbox runner's sessions (docs/design/sandboxes.md) have no runner terminal:
  their messages reach them through the plugin, so `!` there is an ordinary message for the
  session, not run by the runner. A Codex session's own sandbox (`workspace-write`) binds the
  model's commands, not the owner's, as with Codex's and Claude Code's own `!`.

## Session control

The owner controls a runner session's claude from its own topic, with the runner's commands
(`src/runner/session-control.ts`; in `RUNNER_COMMANDS`, so the owner's menu lists them while a
runner runs). Each waits for the end of the current turn (nothing runs and no question waits),
says so when a turn runs ("at the end of the turn", as a switch of plans does), and holds the
owner's messages meanwhile, so the next turn runs after the change.

- **`/model`** without an argument shows the session's model (its launch's, else the one claude's
  `system`/`init` reports) and Claude's models the runner offers (`catalog.list()`, after
  `spawn.models`), a button per other model, sent silently as `/plans` is. `/model <name>`, or a
  button, checks the choice with `catalog.choose`. The model goes in with the `set_model` control
  request
  (`{"type":"control_request","request_id":…,"request":{"subtype":"set_model","model":…}}`):
  Claude Code 2.1.341 answers it with a `control_response` (`success` with the model, or `error`
  with the reason, `not_found` for a model it doesn't know) and its next `system`/`init` reports the
  new model, the conversation going on (checked live). A `set_model` claude refuses starts claude
  again on it, `--resume`d ([launches](#launches)).
- **The model is kept** (the owner's decision: the config wins, and a change from Telegram is
  written into it): a spawn's record (`model`) is its config; the runner's own session's is the
  runner config, where `model.name` is written as `settings save` writes, comments and layout kept, a backup first,
  read back and put back when it doesn't load (src/shared/config-edit.ts). The owner is told when it
  can't be kept (no runner config: it holds until the runner restarts) or won't win at the next
  start (a `--model` on the command line).
- **`/restart_session`** starts claude again, `--resume`d: the same conversation in a new process.
- **`/restart_runner`** restarts the whole runner in its own place
  ([#283](https://github.com/zmij/teleclaude/issues/283)): the restart of an update (**Updates**
  above), asked for. Each session stops at its edge, the end of its turn or its next tool call
  (**Restarts and stops** above; checked at once, at each session's turn end and claude's exit,
  and every minute), and it runs the installed
  plugin version (its own when it doesn't follow updates) with the same arguments, so the
  config is read again; the PID stays, so a service manager sees nothing. Back, it posts a
  silent "↻ The runner restarted (0.1.270)." `SIGUSR2` asks the same: the runner puts its PID in
  its sessions' environment (`TELECLAUDE_RUNNER_PID`), so a session the owner asks runs
  `kill -USR2 "$TELECLAUDE_RUNNER_PID"`, and the release script signals each runner. Not SIGHUP,
  which a closed terminal sends. A sandbox runner takes `SIGUSR2` too, without waiting for edges
  (it has no owner's terminal and no view of its sessions' queues): its sessions stop as on
  SIGTERM, then it runs again the same way; its creators' sessions don't get its PID.
- **The `runner_restart` tool** asks the same through the switchboard, for any session's runner
  linked to the bot: the request (`runner-restart`, the owner's own sessions only) goes to the
  link that speaks for that runner process as a `spawn-control` `restart-runner` (spawn protocol
  9; an older runner is told to be too old, and the answer points to `/restart_runner`), with
  `when` and who asked, for the runner's log. `idle` is `/restart_runner`'s path, at the sessions'
  edges; `now` takes the restart at once: it cuts every running turn (a gated claude is ended with
  SIGTERM; a Codex session gets the stop timeout to finish its turn), and the cut turn is offered
  once it is back, a moment after the answer goes out (`setImmediate`), so a session restarting
  its own runner gets its answer first. The
  tool is listed with the extensions' tools (`ownerTools` in the `extensions` answer), so only
  the sessions that may use it see it.
- **`/clear`** starts claude again without `--resume`: the state's session id is dropped and claude
  starts a new conversation. The session keeps its name, identity, topic (see **Where the
  transcript goes**), roles and folder; what
  the owner sent meanwhile goes to the new conversation.
- **Stop and start** (internal for now; the switchboard's session dialogue drives them): a stop ends
  the session's claude at the end of the turn and keeps it stopped (`stopped` in its state file),
  across the runner's restarts too, for a spawn as for the runner's own session; the runner itself
  stays up (it serves the spawns and the link), and the topic stays linked. The owner's messages
  meanwhile wait, and the owner is told so. A start runs claude again, `--resume`d.
  `/restart_session` on a stopped session starts it; `/clear` on one makes its start a new
  conversation.
- **`/progress`** shows how much tool activity the session shows (`none`, `line`, `throttled`, `summary` or `each`, the
  bot config's `runner.progress` or `--progress` until switched), a button per other one, sent
  silently; `/progress <mode>`, or a button, switches it at once, with no wait for the end of the
  turn: claude is not involved. A turn that already showed tool activity keeps its display to its
  end, so a progress line is not left half done (its Stop button, its summary); the next turn
  takes the new one, and a turn that ran no tool yet takes it at once. The switch holds for the
  session, across `/restart_session` and `/clear`, until the runner restarts; nothing is written
  into the config, which stays the source.

Claude Code's own `/model` and `/clear` stay reachable as `/h_model` and `/h_clear`.

## The runner's own link

The owner's ask: start a bot's runner with no session configured, add plans with `/plans` and
spawn sessions later. Before it, a runner linked to a bot only through its sessions (`runner`,
per session, while that session is attached), so a runner with no session running there was
invisible to the bot: `/plans` reached no custodian, `/spawn` found no runner, and no model call
went to it.

- **One link per bot, for the runner itself:** the runner keeps a connection to the switchboard of
  every bot its config names (its own and the others under `teleclaude.bots`) for as long as it
  runs, and links it with `runner-link` (`src/runner/runner-link.ts`), whether or not it runs a
  session for that bot or any session of it runs. It carries what the per-session link does for
  the runner as a whole: its name, `spawn.default`, the spawn protocol, its extensions' parts, its
  busy folders, its models and model facts, and the spawns it discarded. Over it come spawns, the
  spawn form's queries (the `/plans` dialogue's `custody-*` ones among them), the owner's control
  of its sessions (`/sessions`), the extension channel and model calls, each answered on the same
  connection. It takes no topic, no terminal and no harness commands: those stay its sessions'
  links', which are unchanged.
- **Its key, not a session's:** the request's `sessionId` is the link's own key, `runner:` and a
  random id kept in the runner's state file, so the bot knows the runner by the same key after a
  restart. The switchboard refuses a session's `runner` with such a key and a `runner-link` without
  one, and a key another connection holds; the follow-up requests (`spawn-answer`,
  `spawn-query-answer`, `model-call-result`, the reports) are taken from the link's own connection
  only, as a session runner's are. Who may link doesn't change: other OS users' runners pass `#gate`
  as for `runner`, and a sandbox's link is refused.
- **Counted once:** a runner process is one runner however many links it has (its busy report's
  `instance`). For the spawn form, the channel and the `/plans` dialogue, its own session's link
  speaks for it while it is linked, else its own link, else a spawn's; `/spawn` and the `spawn`
  tool count it once ("the only runner"); model calls already took each runner once by its facts'
  id; a session's meter names its runner as before, the own link's key only when none of its
  sessions is linked.
- **`session: false`** in the runner config: the runner runs no session of its own. It links to its
  bots, answers `/plans` and `/sessions` (its spawns only), starts the sessions spawned on it
  (in `spawn.root`, with its config's harness, model and bots) and makes model calls; it runs, as a
  service too, until it is stopped, whether or not anything was spawned. Its restart and update
  notices go to its log only (they went to its own session's topic).
- **Versions:** an older switchboard refuses `runner-link` as an unknown request; the runner then
  keeps that connection open without a link and links again once it closes (a restarted, perhaps
  updated, switchboard), while its sessions' links carry everything as before. An older runner
  never sends it, and the switchboard goes on with its sessions' links. The spawn protocol is
  unchanged.

## Briefs

[#409](https://github.com/zmij/teleclaude/issues/409). Opt-in (`runner.brief`, or the owner's
`/brief on|off` in the session's topic, kept in the session's state and winning over the config):
when the session goes idle after work, the runner writes Claude Code's own `/recap` to it and
posts the one or two sentences it gives in the session's topic, silently, as "📝 …". The session
writes it from its own plan and warm prompt cache; the runner waits three minutes of quiet (no turn,
no background task the stall checks track), inside the five-minute cache. The recap's turn is the
runner's own, muted like the connect turn: its output never reaches the chat as an answer, and it
is not the owner's message. No brief when nothing happened since the last one, and none near the
rate limit (`rate_limit_event` with `allowed_warning` or `rejected`); a recap that fails posts
nothing until more work comes. Claude Code's `post_turn_summary` after a turn is the other signal:
with briefs on, a turn whose `needs_action` is set is posted at once, with a notification, as
"❗ Needs you: …", once per distinct need. The same keeper (`src/runner/briefs.ts`) serves sandbox
sessions, whose briefs go to the owner's topic for the session through the switchboard
([Sandboxes](sandboxes.md#escalation-and-oversight)).

## Phases

| Phase         | Contents                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Runner POC | [#202](https://github.com/zmij/teleclaude/issues/202): `teleclaude run`, connect on first start, resume, supervision; the live answers above.                                              |
| 2. Conversion | [#203](https://github.com/zmij/teleclaude/issues/203): DMs in, transcript out, questions as buttons, permissions as Allow/Deny, progress (none, line or each), `/stop`, the session topic. |

These are independent of the [guided setup](service-setup.md)
([#201](https://github.com/zmij/teleclaude/issues/201)), which offers the runner once it exists.

## Decided questions

1. **CLI or Agent SDK:** the CLI. The SDK requires an API key and can't use the subscription.
2. **Where the transcript goes:** the owner's main DM; with threaded DMs, a dedicated topic named
   after the session.
3. **Tool activity:** configurable `none | line | each`, default `line`.
4. **Several projects:** one bot per runner session; several sessions on one bot is out of scope.
5. **Status in Telegram:** no menu-button label. Where private-chat topics exist, the session
   topic's name ends with a coarse status (a leading emoji would also become the topic's icon):
   online (🟢, the runner and the session are up), offline (🔴) and waiting for input (⏳, while a
   question or a permission request waits for the owner). No working or idle states: each rename posts a service message in the chat, so the
   name changes only on these transitions, debounced.
6. **Streaming:** answers stream as Telegram drafts in the owner's private chat, with the draft's
   Stop button mapped to the same interrupt as `/stop`, and finish as real messages; elsewhere, on
   older Bot APIs or on errors, "typing…" as before.
7. **Questions:** a button per option, and a typed message (or a voice note's transcript) answers
   the question shown, so there is no "Other…" button; an italic footer says so. The answered
   message shows "Answered: …" and loses its buttons. `/stop` cancels instead of answering.
   Permission requests stay button-only: text never allows or denies anything.
