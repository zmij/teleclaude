# Metering

teleclaude counts the tokens a session spends on its Telegram conversations: per message, per
model, and per helper (triage, delegate agents). The numbers come from Claude Code itself, as the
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
that never touched Telegram (you typing in the terminal) is not metered. Triage's tokens for a
message it passed on are reported when it hands the message over.

## Where it goes

The switchboard checks each meter (a known route, at most 16 models, whole token counts) and:

- adds it to a **daily roll-up** in the bot's store: one row per UTC day, session, model and
  route, with the tokens and the number of metered messages (each message counted once, under the
  model that wrote the most of it). No message content. Kept for `usage-retention` (default a
  year; `forever` keeps them).
- counts it in **OpenTelemetry metrics** and on the request's span, when traces are on (see
  below).

## Reading it

- In Telegram, the owner sends `/usage` to the bot in the private chat: today's tokens by model.
  Add a range (`today`, `7d`, `30d`) and a grouping (`model`, `session`, `route`, `day`) in any
  order: `/usage 7d session`.
- A session uses the read-only `usage` tool (the same ranges and groupings).
- From a shell: `node dist/ctl.mjs usage --bot=<name> --range=7d --by=day` (no session needed).

A line reads `12.4k out · 3.1M in (94% cached) · 17 messages`. Input counts every input token,
cached or not, as the OpenTelemetry conventions do; the share in brackets came from the cache.
Days are UTC.

## OpenTelemetry

The metrics follow a subset of the
[OpenTelemetry semantic conventions for generative AI](https://github.com/open-telemetry/semantic-conventions-genai),
version **0.1.0** (status: Development, so names may still change). teleclaude's own dimensions
are under `teleclaude.`.

| Metric                                                   | Type    | Unit        | What                                               |
| -------------------------------------------------------- | ------- | ----------- | -------------------------------------------------- |
| `gen_ai.client.inference.usage.input_tokens`             | counter | `{token}`   | Input tokens, cached ones included                 |
| `gen_ai.client.inference.usage.output_tokens`            | counter | `{token}`   | Output tokens                                      |
| `gen_ai.client.inference.usage.cache_read.input_tokens`  | counter | `{token}`   | Input tokens served from the prompt cache          |
| `gen_ai.client.inference.usage.cache_write.input_tokens` | counter | `{token}`   | Input tokens written to the prompt cache           |
| `teleclaude.meters`                                      | counter | `{request}` | Meters received, by route and `teleclaude.message` |

The token counters carry `gen_ai.operation.name` (`chat`), `gen_ai.provider.name` (`anthropic`),
`gen_ai.token.modality` (`unknown`), `gen_ai.response.model`, `teleclaude.session` (the session's
label) and `teleclaude.route` (`agent`, `triage` or `delegate`); the bot is the resource's
`teleclaude.bot`. As the conventions ask, a zero count is not recorded.

With traces on, the `ipc <type>` span of a metered request carries `gen_ai.provider.name`,
`gen_ai.response.model` (the models, comma-separated), `gen_ai.usage.input_tokens`,
`gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens`,
`gen_ai.usage.cache_write.input_tokens` and `teleclaude.route`.

### What is left out

- The `gen_ai.client.inference.operation.*` histograms (duration, per-operation tokens): a meter
  sums many requests, so there is no single operation to time or size.
- `gen_ai.request.model`: Claude Code reports the model that answered, not the one asked for.
- `gen_ai.token.modality` is `unknown`: the usage reports do not split text from images.
- Triage's model is the configured name (such as `haiku`), not the full model id.

## Gaps

- Tokens in flight are lost when the plugin reloads (Claude Code restarts) or when a request
  cannot reach the switchboard and the session ends before the next one.
- Work in a turn that neither a Telegram message started nor sent anything to Telegram is not
  counted, even when it was about an earlier Telegram conversation.
- A background subagent's steps that land between turns are counted with the next message or turn
  end of the main loop.
