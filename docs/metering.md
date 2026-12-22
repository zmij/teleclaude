# Metering

teleclaude counts the tokens a session spends on its Telegram conversations: per message, per
model, per helper (triage, delegate agents), and by what started the work (a person, a timer, a
watch, another session, ...). The numbers come from Claude Code itself, as the
API reported them for each request; the model never writes them and cannot change them.

## What is measured

The plugin collects the usage of every model request in a pool:

- **agent**: the session's main loop, with its subagents.
- **delegate**: each helper agent teleclaude started (a delegate, tag or widget agent).
- **triage**: the small model that sorts routine messages, per bot.

Every request that puts something in Telegram (`send`, `reply`, `edit`, `forward`, `poll`,
`send_media`, a widget sent or updated, a triage answer) carries a **meter**: what its pool spent
since the previous metered request, per model, as input, output, cache-read and cache-write
tokens. The pool is emptied when the meter goes out, so several messages in one turn add up to
the turn's usage and nothing is counted twice. What a turn spends after its last message (its
closing words, say) goes to the switchboard on its own at the end of the turn, without a message.

A turn is metered to the bot it sent through, else to the bot whose message started it. A turn
that never touched Telegram (you typing in the terminal) is not metered, except the runner's own
`/recap` for a session's brief, which is metered to the bot the session serves. Triage's tokens
for a message it passed on are reported when it hands the message over; what the small model
spends on side work (judging an edit, picking an inline keyword, picking a role's holder, an
extension's own task such as [knowledge](knowledge.md)'s extraction) is reported at once, on its
own.

## What started it

Each meter is put down to what started the work, as the switchboard delivered it to the session
(never the session's word):

| Trigger     | What                                                                                     | Its id                         |
| ----------- | ---------------------------------------------------------------------------------------- | ------------------------------ |
| `owner`     | The owner's message (or press, vote, edit, request)                                      |                                |
| `user`      | Someone else's: a person with access, or one the session was handed                      |                                |
| `creator`   | One of the bot's creators ([Sandboxes](sandboxes.md))                                    |                                |
| `peer-bot`  | A peer bot the owner allowed                                                             | the bot's Telegram id          |
| `role`      | A session's multicast to one role this session holds, or a role's work to route (a pick) | the role                       |
| `multicast` | A session's multicast to several sessions                                                | its target (`@all`, a list)    |
| `session`   | Another session's message                                                                | the sending session's name     |
| `timer`     | A timer that fired ([Timers](timers.md))                                                 | the timer's id                 |
| `watch`     | A watch's event, or the backlog of them                                                  | `github:owner/repo`, …         |
| `app`       | A Mini App's request to a model route                                                    | the app's id                   |
| `command`   | A command program's or a job's request to the session, or an extension's side task       | the command, or the extension  |
| `inline`    | Picking an inline keyword for what someone typed                                         |                                |
| `runner`    | The runner's own turn                                                                    | `recap`                        |
| `telegram`  | Something Telegram reported with no person named (an anonymous reaction, a closed poll)  | what it was (`poll-closed`, …) |
| `unknown`   | Nothing the switchboard delivered (the terminal), or usage recorded before this          |                                |

With it go the person behind the work, where there is one (by their Telegram id: the sender of a
message, the person who opened an app or ran a command, and for another session's message the
person that session was working for), and the chat and topic it came from. No message text.

The latest event that starts work is what the session works on until the next one, as for
[trust between sessions](design/multi-session.md#trust-between-sessions). A message the session
holds while it is in a turn ([queued messages](design/queued-messages.md)) starts nothing until the
session takes it: the turn going on stays put down to what started it.

## The runner and the plan

Each meter is also put down to the runner and the custody plan it was spent under:

- **The runner:** the runner that runs the session, as the switchboard knows it, never the
  session's word. A runner session's runner is named by the identity of the runner's own session
  (the one it was started for; its spawns' meters go to the same runner), the id runner
  extensions also know it by. A sandbox session's runner is named by its profile runner's claim:
  `sandbox:<profile>`, or `sandbox:<profile>:<creator>` for a runner that claimed one creator's
  sessions ([Sandboxes](sandboxes.md)). A session no runner links or claims when the meter comes
  (an interactive session, one whose runner is relinking) has none.
- **The plan:** the [custody plan](design/credential-custody.md) the session's harness was
  started on, by name: the plugin reads it from the `TELECLAUDE_PLAN` its runner launched it with,
  and the switchboard takes only a plan's name. A session on the harness's own login has none.
  Triage and helper agents run in the session's harness, so their tokens go to its plan too.

Where there is none, nothing is recorded: no value is guessed. Image calls are recorded one per
call, under the runner that made it (named the same way) and the plan it ran on
([Images](images.md#metering)); a denial, made before any call, has neither.

## Model calls

A model call a runner makes for a model tool ([image generation](images.md#metering)) is metered
too, with the tokens the provider reported for it (Codex's `gpt-image-*`: `input_tokens` and
`output_tokens`, each split into text and image tokens, which are priced apart). Each call adds
to the same daily roll-up, with no message, under:

- the route of its capability (`images.generate`), apart from `agent`, `triage` and `delegate`;
- the model that made it (`gpt-image-2`);
- its caller as the session: a session by its name, an app as `app:<id>`;
- what started it, as the image job's permission check found it, and the runner and plan that
  made it, named as above.

The roll-up keeps the split by modality (schema 76): the text and image parts of the input and of
the output. A session's meter has no split; rows from before schema 76 have none either. A
call that failed, or a result from an older runner that reports no usage, adds no tokens; the
[image counts](images.md#metering) record the call either way, apart from the tokens.

## Where it goes

The switchboard checks each meter (a known route, at most 16 models, whole token counts) and:

- adds it to a **daily roll-up** in the bot's store: one row per UTC day, session, model, route,
  what started it (trigger kind and id, person, chat and topic), runner and plan, with the tokens
  and the number of metered messages (each message counted once, under the model that wrote the
  most of it). No message content. Usage recorded before attribution (schema 63) counts as
  `unknown`; usage recorded before runners and plans were (schema 72) has neither, and is not
  filled in after the fact. Kept for `usage-retention` (default a year; `forever` keeps them).
- counts it in **OpenTelemetry metrics** and on the request's span, when traces are on (see
  below).

## Reading it

- In Telegram, the owner sends `/usage` to the bot in the private chat: today's tokens by model
  (model calls' too: `/usage route` puts `images.generate` on a line of its own).
  Add a range (`today`, `7d`, `30d`) and a grouping (`model`, `session`, `route`, `day`,
  `trigger`, `user`, `runner`, `plan`) in any order: `/usage 7d session`, `/usage 30d trigger`.
  - `trigger` groups by the trigger's kind (`owner`, `timer`, `watch`, ...).
  - `user` groups by the person behind the work: the owner and people with access by name
    (`Ann (@ann, 123)`), others by id, and work with no person behind it (timers, watches, the
    runner, ...) on a line of its own.
  - `runner` groups by the runner, named by its own session's name where the switchboard knows
    it (`main (<id>)`); `plan` by the custody plan. Usage with none (no runner, the harness's own
    login, or recorded before schema 72) is on a line of its own.
- `/usage images` reads the [image generation](images.md#metering) counts instead of tokens, by
  `user` (the default), `session`, `model`, `day`, `runner` or `plan`: `/usage 7d images model`.
- A session uses the read-only `usage` tool (the same ranges and groupings; `view: images` for
  the image counts). Grouping by `user` is
  for the owner's own sessions: other OS users' sessions (`share:`) are refused it, unless trusted.
- From a shell: `node dist/ctl.mjs usage --bot=<name> --range=7d --by=day` (no session needed).

A line reads `12.4k out · 3.1M in (94% cached) · 17 messages`; where image tokens are among
them, it adds their share: `· image tokens: 1.2k out, 10 in`. Input counts every input token,
cached or not, as the OpenTelemetry conventions do; the share in brackets came from the cache.
Days are UTC.

## OpenTelemetry

The metrics follow a subset of the
[OpenTelemetry semantic conventions for generative AI](https://github.com/open-telemetry/semantic-conventions-genai),
version **0.1.0** (status: Development, so names may still change). teleclaude's own dimensions
are under `teleclaude.`.

| Metric                                                   | Type    | Unit        | What                                                                     |
| -------------------------------------------------------- | ------- | ----------- | ------------------------------------------------------------------------ |
| `gen_ai.client.inference.usage.input_tokens`             | counter | `{token}`   | Input tokens, cached ones included                                       |
| `gen_ai.client.inference.usage.output_tokens`            | counter | `{token}`   | Output tokens                                                            |
| `gen_ai.client.inference.usage.cache_read.input_tokens`  | counter | `{token}`   | Input tokens served from the prompt cache                                |
| `gen_ai.client.inference.usage.cache_write.input_tokens` | counter | `{token}`   | Input tokens written to the prompt cache                                 |
| `teleclaude.meters`                                      | counter | `{request}` | Meters received, by route, `teleclaude.message` and `teleclaude.trigger` |

The token counters carry `gen_ai.operation.name` (`chat`), `gen_ai.provider.name` (`anthropic`),
`gen_ai.token.modality` (`text`), `gen_ai.response.model`, `teleclaude.session` (the session's
label), `teleclaude.route` (`agent`, `triage` or `delegate`) and what started the work
([above](#what-started-it)):

- `teleclaude.trigger`: its kind (`owner`, `user`, `timer`, `watch`, ...);
- `teleclaude.trigger.name`: its id, for the kinds whose ids the config or the sessions bound
  (`role`, `watch`, `app`, `command`, `session`, `runner`, `telegram`); not a timer's id, a
  multicast's target or a peer bot's id, which grow without bound;
- `teleclaude.trigger.user`: the person's Telegram id, only with the telemetry key
  `include-user-ids: true` ([Configuration](configuration.md#telemetry)); off by default.

The bot is the resource's `teleclaude.bot`. As the conventions ask, a zero count is not recorded.

A [model call](#model-calls)'s tokens go on the same counters with `gen_ai.operation.name`
`generate_content` (the conventions name no operation for image generation), the provider as the
conventions name it (`openai` for Codex), `gen_ai.response.model`, `teleclaude.route` (the
capability, `images.generate`), `teleclaude.caller` (`session` or `app`) with
`teleclaude.session` (a session's name) or `teleclaude.app` (an app's id), and what started the
work as above. They are split by `gen_ai.token.modality`, one measurement per modality: `image`
for the provider's image parts and `text` for the rest, what a total holds beyond its split and
cached input tokens included: tokens are text unless the provider says otherwise. The call's own span carries its tokens
([Observability](observability.md#traces)).

With traces on, the `ipc <type>` span of a metered request carries `gen_ai.provider.name`,
`gen_ai.response.model` (the models, comma-separated), `gen_ai.usage.input_tokens`,
`gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens`,
`gen_ai.usage.cache_write.input_tokens`, `teleclaude.route`, `teleclaude.trigger` and
`teleclaude.trigger.id` (a peer bot's id only with `include-user-ids`). With `include-user-ids:
true` it also carries `teleclaude.trigger.user`, `teleclaude.trigger.chat_id` and
`teleclaude.trigger.thread_id` (a private chat's id is its person's, so chats wait for the same
switch).

### What is left out

- The `gen_ai.client.inference.operation.*` histograms (duration, per-operation tokens): a meter
  sums many requests, so there is no single operation to time or size.
- `gen_ai.request.model`: Claude Code reports the model that answered, not the one asked for.
- A session's `gen_ai.token.modality` is `text`: tokens are text unless a report says otherwise,
  and Claude Code's usage reports don't split them. Model calls' are split: the provider's image
  parts are `image`, the rest `text`. `unknown` is left for what isn't known, such as audio or video.
- Triage's model is the configured name (such as `haiku`), not the full model id.

## Gaps

- Tokens in flight are lost when the plugin reloads (Claude Code restarts) or when a request
  cannot reach the switchboard and the session ends before the next one.
- Work in a turn that neither a Telegram message started nor sent anything to Telegram is not
  counted, even when it was about an earlier Telegram conversation.
- A background subagent's steps that land between turns are counted with the next message or turn
  end of the main loop.
- What started the work is the latest event that started work when the meter comes: a helper
  (triage, a delegate agent) working on one message while the main loop works on another may be
  put down to the other's trigger. A message the session holds while busy and then takes is
  followed; one the plugin takes without telling the switchboard is not.
- The runner's `/recap` is recognised by its turn's text: an engine that reports the turn's text
  otherwise leaves it unmetered, as before.
- The plan comes with the meter, as the plugin read it from its harness's environment, like the
  token counts themselves; the runner is the switchboard's own record. A meter that reaches the
  switchboard while the session's runner is relinking has no runner.
