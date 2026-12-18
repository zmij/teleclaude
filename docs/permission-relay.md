# Permission prompts in Telegram

When a session you drive from Telegram wants to run something its permission mode doesn't allow
(under `acceptEdits`, most shell commands), Claude Code stops and asks. Normally that prompt only
shows where Claude Code shows it: the terminal, or the remote-control view in the Claude app or on
claude.ai. With the permission relay on, the bot also asks you, its owner, in your private chat:

> **🔐 teleclaude (1234abcd): Bash**
>
> ```
> git push origin main
> ```
> Allow it? Answer here or in the app; the first answer counts. Waits 10 min.
>
> [✅ Allow] [❌ Deny]

Both questions are open at the same time, and **the first answer wins**, wherever it comes from.
Once the prompt is decided, the bot replaces its question with the verdict and the buttons go:

| Verdict                                          | What happened                                          |
| ------------------------------------------------ | ------------------------------------------------------ |
| ✅ Allowed from Telegram                         | You pressed Allow first                                |
| ❌ Denied from Telegram                          | You pressed Deny first; the session is told so         |
| Answered in the app                              | The prompt in the app (or terminal) was answered first |
| ✖ Cancelled in the app                           | The call was abandoned (the session was interrupted)   |
| ⌛ Timed out; answer in the app                  | Nobody answered in Telegram in time                    |
| No longer waiting: the session detached or ended | The session went away while it waited                  |

The tool line stays in the verdict, so you can tell which request it was. A press after the verdict
only gets "Already decided."

## Turning it on

It is off by default and takes two switches:

1. **The bot:** in `~/.config/teleclaude/config.yaml`,

   ```yaml
   telegram:
     my_bot:
       permission-relay: true
       permission-relay-timeout: 10m # optional; default 10m
   ```

   then restart the switchboard (`/teleclaude restart`).

2. **The plugin:** turn on teleclaude's `permissionRelay` option (`/config`, or
   `pluginConfigs.teleclaude.options.permissionRelay: true` in Claude Code's settings), then start
   the session again.

`/teleclaude status` says whether the relay is on, and points out when only one of the two is.

A [sandbox](sandboxes.md) session outside a container needs neither switch: its runner takes its
prompts and the switchboard always puts them to you, with no app to answer instead; one you don't
answer in time is denied.

### Why the plugin needs its own switch

To notice that you answered in the app first, the plugin watches every tool call (it marks a call
settled when it runs or ends). Claude Code turns off two things for tools a plugin watches this way:
moving a running call to the background, and showing its live output while it runs. That is a cost
for every session with the plugin, so the hooks are installed only when you ask for them.

## What is relayed

- Only the **attached** session's prompts, and only to the **owner**, in the private chat. Groups and
  people you granted access never see them, and only the owner's press counts.
- What the call does, shortened: a shell command, the file a Write or Edit changes, a URL, or the
  input as JSON, at most 400 characters, in a quote collapsed until you tap it. It is shown as data,
  never as formatting.
- Calls of a subagent say so ("(subagent Explore)").
- In your private chat with topics, a prompt goes to the asking session's own topic (a subagent's
  to its parent's), made under the session's name when it has none or you deleted it. Without
  topics, or when making it fails, it goes where the switchboard's other messages go.
- Not teleclaude's own tools: their prompts stay with the app.
- Not the prompts Claude Code never relays to hooks: trusting a project, consenting to an MCP server.

The decision is the same as answering in the app once: an Allow lets that one call run and adds no
rule.

## Limits

- **One session per request.** The bot asks for the session attached to it. A session connected to
  several bots asks through the first of them with `permission-relay` on, trying the bot of the
  latest Telegram message first.
- **Same call, twice at once.** The plugin tells calls apart by tool and input; two identical calls
  waiting at the same moment can be confused (the second answer then goes to the app).
- **A switchboard restart** forgets open requests: the session's prompt stays in the app, and a press on
  an old question only takes its buttons off.
- **Terminal sessions.** The relay was built for sessions whose prompts a host answers (remote
  control, the Claude app, the SDK). In a plain terminal session Claude Code may show the prompt
  only once the hook gives up; check before relying on it there.

## Observability

The switchboard logs `permission.asked`, `permission.resolved` (with the outcome and how long it took),
late or refused presses, and failures, with ids, tool names and timings only, never a call's input.
The metrics `teleclaude.permission.requests`, `teleclaude.permission.outcomes` (by outcome),
`teleclaude.permission.duration` and `teleclaude.permission.pending` count them. See
[Observability](observability.md).
