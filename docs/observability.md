# Observability

The switchboard writes its logs, metrics and (when turned on) traces as **OpenTelemetry** data in
local files; every other teleclaude process (the runners, the custodian, the sessions' bridges,
`ctl`, the MCP server, the relay and the `teleclaude` commands) writes its traces next to them. teleclaude never sends
telemetry anywhere: collecting it and shipping it to a log or metrics store is up to you, for
example with an OpenTelemetry Collector.

## Files

| What                          | Where                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Logs (OTLP/JSON)              | `~/.local/state/teleclaude/otel/<bot>.logs.jsonl` (or `$XDG_STATE_HOME/teleclaude/otel/`); macOS: `~/Library/Logs/teleclaude/otel/` |
| Metrics (OTLP/JSON)           | `<bot>.metrics.jsonl` in the same folder, a snapshot every `metrics-interval`                                                       |
| Traces (OTLP/JSON)            | `<bot>.traces.jsonl` in the same folder, only with `traces: true`                                                                   |
| A runner's traces             | `runner-<name>.traces.jsonl` in the same folder, when one of its bots has `traces: true` ([Traces](#traces))                        |
| A sandbox runner's traces     | `runner-sandbox-<profile>[-<creator>].traces.jsonl` in the same folder, when its bot's (or the top-level) `traces` is `true`        |
| The custodian's traces        | `custodian.traces.jsonl` in the same folder, when the config's or one of its bots' `traces` is `true`                               |
| The envoy's traces            | `envoy.traces.jsonl` in the same folder ([the envoy](envoy.md)), when the config's or one of its bots' `traces` is `true`           |
| A session's bridge's traces   | `bridge-<bot>-<session>.traces.jsonl` in the same folder, when its bot's `traces` is `true`                                         |
| `ctl`'s traces                | `ctl-<bot>.traces.jsonl` in the same folder, shared by every run for the bot, when its `traces` is `true`                           |
| The MCP server's traces       | `mcp-<session>.traces.jsonl` in the same folder (`teleclaude mcp`, `mcp call`), when the config's or a bot's `traces` is `true`     |
| The relay's traces            | `relay-<bot>.traces.jsonl` in the same folder (`teleclaude relay`), when its bot's `traces` is `true`                               |
| The commands' traces          | `cli.traces.jsonl` in the same folder, shared by the other `teleclaude` commands, when the config's or a bot's `traces` is `true`   |
| Rotated copies                | the same name with `.1`, `.2`, … (`.1` is the newest)                                                                               |
| Crashes and warnings, as text | the runtime log, `$XDG_RUNTIME_DIR/teleclaude/<bot>.log` (as before)                                                                |

The folder is private (0700) and the files are 0600. All three rotate by size with the same
settings (default 5 MiB, keeping 3 old files), so they never grow without bound.

Each line is one OTLP/JSON `ExportLogsServiceRequest` with a single log record, following the
OTLP specification's JSON mapping: lowerCamelCase keys, timestamps (`timeUnixNano`) as decimal
strings, `severityNumber` as an integer (debug 5, info 9, warn 13, error 17), an `eventName`
such as `polling.stopped`, and typed attributes. The resource carries `service.name`
(`teleclaude-switchboard`), `service.version`, `service.instance.id`, `teleclaude.bot` and
`process.pid`; `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` in the switchboard's environment
add to or override them.

## Collecting the logs

The OpenTelemetry Collector (contrib distribution) reads these files with its `otlpjsonfile`
receiver. A minimal config:

```yaml
receivers:
  otlpjsonfile/logs:
    include: ["/home/you/.local/state/teleclaude/otel/*.logs.jsonl"]
    start_at: end
  otlpjsonfile/metrics:
    include: ["/home/you/.local/state/teleclaude/otel/*.metrics.jsonl"]
    start_at: end
  otlpjsonfile/traces:
    include: ["/home/you/.local/state/teleclaude/otel/*.traces.jsonl"]
    start_at: end
exporters:
  debug: {} # replace with your stores' exporters (e.g. otlphttp, prometheusremotewrite)
service:
  pipelines:
    logs:
      receivers: [otlpjsonfile/logs]
      exporters: [debug]
    metrics:
      receivers: [otlpjsonfile/metrics]
      exporters: [debug]
    traces:
      receivers: [otlpjsonfile/traces]
      exporters: [debug]
```

Each file needs its own receiver: a receiver yields one signal per pipeline, and a metrics line
read into a logs pipeline is dropped.

## Metrics

Every `metrics-interval` (default 30 s) the switchboard appends one line to `<bot>.metrics.jsonl`:
an OTLP/JSON `ExportMetricsServiceRequest` holding every metric, with the same resource as the
logs. Sums and histograms are **cumulative** since the switchboard started (`startTimeUnixNano`), so
a missed or rotated-away line loses nothing but resolution; a restart starts them from zero.
A last snapshot is written when the switchboard stops.

Attributes are kept few and bounded: method names, update and event types, outcomes and
reasons, never chat or user ids, names or content. The one exception is opt-in:
`include-user-ids: true` puts the Telegram id of the person behind metered work on the token
counters ([Metering](metering.md#opentelemetry)), and the asker's on `teleclaude.apps.requests`
(`user`: the id, or `anonymous`; [App requests](#app-requests)). Outcomes of Bot API calls are `ok`,
`bad_request` (400), `forbidden` (401, 403), `not_found` (404), `conflict` (409),
`rate_limited` (429), `server` (5xx), `error` (anything else) and `network` (no answer).

| Metric                                 | Type      | Unit    | Attributes                                | What                                                                              |
| -------------------------------------- | --------- | ------- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| `teleclaude.telegram.requests`         | counter   |         | `method`,`outcome`                        | Bot API calls                                                                     |
| `teleclaude.telegram.request.duration` | histogram | s       | `method`                                  | Bot API call time (not `getUpdates`, which long-polls)                            |
| `teleclaude.telegram.rate_limited`     | counter   |         | `method`                                  | Calls refused with 429                                                            |
| `teleclaude.telegram.retry_after`      | counter   | s       |                                           | Total `retry_after` Telegram asked for                                            |
| `teleclaude.telegram.budget`           | counter   |         | `kind`,`outcome`                          | Calls over their chat's budget: `queued`, `coalesced` or `skipped` (below)        |
| `teleclaude.telegram.budget.waiting`   | gauge     |         |                                           | Calls waiting for their chat's budget                                             |
| `teleclaude.polling.stops`             | counter   |         | `reason`                                  | Times polling stopped (`conflict`, `unauthorized`, `error`)                       |
| `teleclaude.updates`                   | counter   |         | `type`                                    | Updates received (`message`, `callback_query`, ...)                               |
| `teleclaude.update.lag`                | histogram | s       |                                           | From a message being sent to the switchboard receiving it                         |
| `teleclaude.messages.routed`           | counter   |         | `action`                                  | What routing did (`forward`, `ignore`, `refuse`, `stale`, ...)                    |
| `teleclaude.backlog.held`              | counter   |         |                                           | Late messages kept but not delivered                                              |
| `teleclaude.tags.matched`              | counter   |         | `tag`, `target`                           | Messages with a watched hashtag ([Hashtag watch](tags.md#telemetry))              |
| `teleclaude.messages.sent`             | counter   |         | `by`                                      | Messages the bot sent (`session` or `switchboard`)                                |
| `teleclaude.session.events`            | counter   |         | `type`                                    | Events pushed to sessions                                                         |
| `teleclaude.session.events.unattached` | counter   |         | `type`                                    | Events for the attached session while none was                                    |
| `teleclaude.ipc.requests`              | counter   |         | `type`,`outcome`                          | IPC requests (`outcome` is `ok` or the error code)                                |
| `teleclaude.ipc.request.duration`      | histogram | s       | `type`                                    | IPC request time                                                                  |
| `teleclaude.transcriptions`            | counter   |         | `outcome`                                 | Transcriptions run (`ok`, `failed`)                                               |
| `teleclaude.transcription.duration`    | histogram | s       |                                           | Transcription time                                                                |
| `teleclaude.store.pruned`              | counter   |         |                                           | Messages deleted past the retention period                                        |
| `teleclaude.bot_profile.changes`       | counter   |         | `field`                                   | Changes to the bot's own profile (`name`, `description`, `photo`, ...)            |
| `teleclaude.widget.queries`            | counter   |         | `route`                                   | Widget requests: `session`, or why answered empty at once                         |
| `teleclaude.widget.answers`            | counter   |         | `by`                                      | Widget requests answered (`agent`, `triage`, `delegate`, `auto-empty`)            |
| `teleclaude.widget.answer.duration`    | histogram | s       | `by`                                      | From a widget request to its answer                                               |
| `teleclaude.permission.requests`       | counter   |         |                                           | Permission prompts put to the owner in Telegram                                   |
| `teleclaude.permission.outcomes`       | counter   |         | `outcome`                                 | Relayed prompts decided (`allowed`, `denied`, `timed-out`, `closed-*`)            |
| `teleclaude.permission.duration`       | histogram | s       | `outcome`                                 | From a relayed prompt to its outcome                                              |
| `teleclaude.images.calls`              | counter   |         | `provider`,`model`,`caller`,`outcome`     | Image model calls (`done`, `denied`, `refused`, `failed`)                         |
| `teleclaude.images.generated`          | counter   |         | `provider`,`model`,`caller`               | Images the image model made                                                       |
| `teleclaude.alerts`                    | counter   |         | `kind`,`phase`                            | Owner alerts (`raised`, `sent`, `suppressed`, `recovered`, `failed`)              |
| `teleclaude.apps.requests`             | counter   |         | `app`,`app_kind`,`kind`,`status_class`    | Requests the apps' server answered ([App requests](#app-requests))                |
| `teleclaude.apps.request.duration`     | histogram | s       | `app`,`kind`,`status_class`               | From a request's arrival to its answer's end (or its connection's close)          |
| `teleclaude.apps.sign_ins`             | counter   |         | `app`,`method`,`outcome`                  | Sign-ins to apps (`entry-link`, `launch`, `telegram-login`)                       |
| `teleclaude.apps.users`                | gauge     |         | `app`                                     | Distinct people who used each app since the previous snapshot                     |
| `gen_ai.client.inference.usage.*`      | counter   | {token} | see [Metering](metering.md#opentelemetry) | Tokens the sessions and model calls spent, per model, route, trigger and modality |
| `teleclaude.meters`                    | counter   |         | see [Metering](metering.md#opentelemetry) | Meters received ([Metering](metering.md))                                         |
| `teleclaude.build.info`                | gauge     |         |                                           | Always 1; the resource carries the version                                        |
| `teleclaude.start_time`                | gauge     | s       |                                           | When the switchboard started (Unix time)                                          |
| `teleclaude.polling.active`            | gauge     |         |                                           | 1 while polling Telegram                                                          |
| `teleclaude.polling.last_ok`           | gauge     | s       |                                           | When `getUpdates` last succeeded (Unix time)                                      |
| `teleclaude.update.last`               | gauge     | s       |                                           | When the last update arrived (Unix time)                                          |
| `teleclaude.ipc.connections`           | gauge     |         |                                           | Open IPC connections                                                              |
| `teleclaude.ipc.sessions`              | gauge     |         |                                           | Registered sessions                                                               |
| `teleclaude.ipc.attached`              | gauge     |         |                                           | 1 while a session is attached                                                     |
| `teleclaude.transcription.queue`       | gauge     |         |                                           | Voice notes waiting to be transcribed                                             |
| `teleclaude.polls.open`                | gauge     |         |                                           | Open polls                                                                        |
| `teleclaude.admin.pending`             | gauge     |         |                                           | Admin actions waiting for the owner's confirmation                                |
| `teleclaude.widgets`                   | gauge     |         |                                           | Widgets in flight                                                                 |
| `teleclaude.permission.pending`        | gauge     |         |                                           | Relayed permission prompts waiting for an answer                                  |
| `teleclaude.typing.active`             | gauge     |         |                                           | Chats showing the bot typing                                                      |
| `teleclaude.store.size`                | gauge     | By      |                                           | The store's database file                                                         |
| `teleclaude.process.memory.rss`        | gauge     | By      |                                           | Resident memory                                                                   |
| `teleclaude.event_loop.delay`          | gauge     | s       |                                           | Event-loop delay, p99 since the previous snapshot                                 |

A metric with nothing recorded yet is left out of the snapshot.

### A quick look without a Collector

`node dist/ctl.mjs metrics [--bot=<name>]` prints the current values as one JSON line, and
`--format=prometheus` prints them in the Prometheus text format for reading (dots become
underscores, counters end in `_total`). It is read-only and needs no session; the switchboard does
not listen on any port.

## Traces

Traces are **off** by default; `traces: true` turns them on. Off, no span is created and no
file is opened, so they cost nothing. On, each span is one line of a traces file, an OTLP/JSON
`ExportTraceServiceRequest`, written when the span ends.

Each process writes the spans of its own work, to its own file: work another process does for it
is that process's span, the child of the caller's. The caller passes its span with the work as
W3C trace context (`traceparent`, and `tracestate` when it has one), and the callee's span takes
the same trace id with the caller's span as its parent, so a collector that reads all the files
joins them into one trace. A callee given no context (an older caller) starts a trace of its own;
an older callee ignores the context.

| Span                              | Kind     | Written by                        | Parent                                                                                           |
| --------------------------------- | -------- | --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `telegram update`                 | consumer | the switchboard (`<bot>`)         | starts a trace for each update received                                                          |
| `ipc <type>`                      | server   | the switchboard                   | the caller's `ipc <type>` client span when it passed one, else a trace                           |
| `telegram <method>`               | client   | the switchboard                   | the update or request that made the call (not `getUpdates`)                                      |
| `transcribe`                      | internal | the switchboard                   | the request or update that asked for it                                                          |
| `<METHOD> <route>`                | server   | the switchboard                   | starts a trace for each request to an app's route (`<mount>_tc/api/<name>`)                      |
| `code <kind>`                     | internal | the switchboard                   | what started the run: a route's request (`app-request`), an update, a job, a timer               |
| `admin <kind>`                    | internal | the switchboard                   | the request; it ends when the owner confirms or cancels                                          |
| `bot-profile <action>`            | internal | the switchboard                   | the request; a confirmed change ends when the owner applies or cancels; texts only as lengths    |
| `generate_content [<model>]`      | client   | the switchboard                   | the request or update that asked for the model call, if any                                      |
| `envoy login`                     | internal | the switchboard                   | starts a trace for each login from `/envoy`, to its end                                          |
| `envoy login <step>`              | internal | the switchboard                   | its `envoy login` span: one per step (`qr`, `ask`, `answered`, `done`, `failed`)                 |
| `envoy logout`                    | internal | the switchboard                   | starts a trace for a logout from `/envoy`                                                        |
| `envoy backfill`                  | internal | the switchboard                   | starts a trace for each backfill (`/backfill`, or a lazy one), to its end                        |
| `envoy backfill hand-off`         | producer | the switchboard                   | its `envoy backfill` span: what a chat's import hands on to the extensions (knowledge)           |
| `envoy setup <step>`              | internal | the switchboard                   | starts a trace for each step of `/envoy`'s setup (`guide`, `api-id`, `existing`)                 |
| `envoy setup`                     | internal | the switchboard                   | starts a trace for the setup's end: the bot's side, the envoy's `account-add`, the login's start |
| `envoy setup bot`                 | internal | the switchboard                   | its `envoy setup` span: the bot's `envoy: { account }` written into its config                   |
| `account-add`                     | client   | the switchboard                   | its `envoy setup` span: the request to the envoy (the envoy's server span is its child)          |
| `envoy account renamed`           | internal | the switchboard                   | the span current when the envoy told it its account was renamed or merged                        |
| `ipc <type>`                      | client   | every other process               | the span current when it asked: one per request to a switchboard                                 |
| `event <type>`                    | consumer | a runner, a bridge                | the switchboard's span the event was written in (none: a trace)                                  |
| `generate_content <model>`        | server   | a runner                          | the switchboard's `generate_content` span of the call                                            |
| `POST`, `GET`                     | client   | a runner, a command               | a runner's `generate_content` span (a provider request), else the span current                   |
| `codex app-server`                | client   | a runner, a bridge, the custodian | the span current when it started the process (a call, a check, a read, a poll)                   |
| `<method>` (JSON-RPC)             | client   | a runner, a bridge, the custodian | its `codex app-server` span: one per request to the process                                      |
| `read-limits`, `plans`, ...       | client   | a runner, a command               | the span current when it asked: one per request to the custodian                                 |
| `read-limits`, `plans`, ...       | server   | the custodian (`custodian`)       | the runner's client span of the request                                                          |
| `login <provider>`                | client   | the custodian                     | its `login-start` span: the login's process, to the login's end                                  |
| `status`, `login-start`, ...      | client   | a command (`cli`)                 | the span current when it asked: one per request to the envoy                                     |
| `status`, `login-start`, ...      | server   | the envoy (`envoy`)               | the command's client span of the request, else a trace                                           |
| `account start`                   | internal | the envoy                         | starts a trace for each account's start (its database opened, `getMe`)                           |
| `login <method>`                  | internal | the envoy                         | its `login-start` span, or the switchboard's `envoy login` span: the login, to its end           |
| `account rename`, `account merge` | internal | the envoy                         | the login's parent: the account named after its user, or merged into the user's account          |
| `logout`                          | server   | the envoy                         | the switchboard's `envoy logout` span                                                            |
| `backfill`                        | server   | the envoy                         | the switchboard's `envoy backfill` span: the run, to its end; its MTProto calls are its children |
| `download note`                   | server   | the envoy                         | the transcription's span that asked for a backfilled note's file                                 |
| `mtproto <method>`                | client   | the envoy                         | the span current when it called: one per MTProto call to Telegram                                |
| `spawn`                           | server   | a runner                          | the switchboard's span that asked for the spawn                                                  |
| `invoke_agent [<session>]`        | client   | a runner                          | the span the input that started the turn was written in, else a trace                            |
| `execute_tool <tool>`             | internal | a runner                          | its turn's `invoke_agent` span                                                                   |
| `model capabilities`              | internal | a runner                          | starts a trace for each check of its model tools                                                 |
| `session start`                   | internal | a sandbox runner                  | starts a trace for each of its sessions' starts                                                  |
| `git <subcommand>`                | client   | a sandbox runner                  | its `session start` span (a clone, a fetch, a worktree, a config)                                |
| `claude /usage`                   | client   | a runner, a bridge                | a poll of a Claude plan's limits (`claude -p /usage`): the event that asked, else a trace        |
| `ctl <verb>`                      | internal | ctl (`ctl-<bot>`)                 | the span that ran it (`TRACEPARENT`: an MCP server's call), else a trace                         |
| `tools/call <tool>`, `<method>`   | server   | the MCP server (`mcp-<session>`)  | the client's span (`_meta.traceparent`), else a trace                                            |
| `teleclaude relay`                | server   | the relay (`relay-<bot>`)         | starts a trace for each connection it relays                                                     |
| `teleclaude <command>`            | internal | a command (`cli`)                 | the span that ran it (`TRACEPARENT`), else a trace                                               |
| `telegram <method>`               | client   | `teleclaude setup`                | its `teleclaude setup` span                                                                      |

Every request the Mini Apps' server answers is a server span named `<method> <route>` (just
`<method>` when it has none, such as a request for an app that isn't there). It is the root of
the request's trace: it starts as the request comes in, before it is routed, everything its
handling does (a code route's run, store calls, an extension's page, a relay upgrade) is its
child, and it ends when the answer has gone out or the connection closed, so an event stream or a
long download spans its whole life. It has
`http.request.method`, `http.route` (a template: `/apps/game/{file}`, `/_tc/enter/{ticket}`),
`http.response.status_code` (as sent; an error from 500 up), `http.response.body.size` (the
body's bytes sent), `teleclaude.app.ttfb_ms` (when the first byte went out, if one did),
`teleclaude.app.aborted` (the client went away first), `teleclaude.app` and `teleclaude.app.kind`
(`temporary` or `permanent`), `teleclaude.app.request` (what it asked for, as the access log's
`kind`), `teleclaude.app.extension` (an extension's page), `teleclaude.app.access` (the person's
access, or `anonymous`), and with `include-user-ids: true` `teleclaude.app.user`. A request to an
app's route (`POST /apps/game/_tc/api/draw`) adds `teleclaude.app.route`,
`teleclaude.app.handler` (the route's type) and
`teleclaude.app.chat_via`: where the chat the app was opened from came from, `link` (a
[link token](apps.md#links-that-know-their-chat)), `telegram` (the launch data) or `none` (never
the chat itself). Each run
of a program the switchboard starts, a code command's or an app's
[server code](apps.md#server-code), is a `code <kind>` span (`code command`, `code button`,
`code app-request`, ...), the child of what started it, with `teleclaude.code.program` (the
command, `job-<name>` or `app-<id>`), `teleclaude.code.kind`, `teleclaude.code.calls`,
`process.exit.code`, `teleclaude.code.timed_out`, and for an app's run `teleclaude.app`,
`teleclaude.app.route` and `teleclaude.app.request`; a failed run is an error of `exit <code>`,
`timeout` or `spawn`. What the run asks for (its sends' `telegram` spans) is under it, and the
program gets its context as `TRACEPARENT` (and `TRACESTATE`). Neither span holds a request's body,
an answer or a message's text.

Every process passes its context on with what it asks of another one: the switchboard with every
event it writes (`traceparent` and `tracestate` beside the event), and with the model calls
(`model-call`) and spawns (`spawn`) it gives a runner; a runner with every request to a
switchboard and every request to its custodian; every other process with every request to a
switchboard (and to the custodian); the MCP server with each `ctl` it runs, in its environment
(`TRACEPARENT`, `TRACESTATE`, as OpenTelemetry's environment carriers have it). The `ipc` client span of a model call's transfers
(`fetch`, `upload`) and of its answer (`model-call-result`) carry `teleclaude.model_call`.

A runner writes its traces when one of its bots has `traces: true` (its own bot first: that bot's
`telemetry:` gives the folder and rotation); the custodian, which serves the OS user rather than a
bot, when the config's top-level `telemetry:` or one of its bots' has it. Their resource carries
`service.name` (`teleclaude-runner`, `teleclaude-custodian`), `service.version`,
`service.instance.id`, `host.name`, `process.owner` and `process.pid`; a runner's also
`teleclaude.runner` (its name), `teleclaude.runner.user` (`user@host`) and `teleclaude.bot`.

The other processes write theirs by the same switch, each to its own file, with the same resource
(`service.name` `teleclaude-<bridge|ctl|mcp|relay|cli>`, and `teleclaude.bot`,
`teleclaude.session` where they have one):

- **A session's bridge** (the child Claude Code starts for each session), while its bot has
  `traces: true`: each request to the switchboard (`register`, `session-facts`, the upgrade check's
  `status`) in an `ipc` client span, each event it passes on to the session in an `event <type>`
  consumer span, and its polls of the account's limits as a runner's are: `claude /usage` with its
  failure's code, never the reading, and `codex app-server` with its `account/rateLimits/read`. One
  file per session: they stay in the folder after it ends, for the collector to read.
- **`ctl`**, each run for a bot that has `traces: true`: a `ctl <verb>` span (`teleclaude.command`,
  `teleclaude.session`, `process.exit.code`, an error `exit <code>` for a code other than 0), its
  requests to the switchboard (uploads and downloads included) inside it; the child of the MCP
  server's call that ran it. What it runs locally (the transcription environment's installer) is
  the time of that span.
- **The MCP server** (`teleclaude mcp`, and `teleclaude mcp call`, the mod's one call per process),
  when the config's top-level `telemetry:` or one of its bots' has it: a server span per request
  (the MCP conventions' `tools/call <tool>`, `initialize`, ...) with `mcp.method.name`,
  `gen_ai.tool.name`, `gen_ai.operation.name` (`execute_tool`), `jsonrpc.request.id` and
  `network.transport` (`pipe`); a failed tool is an error of type `tool_error`, a JSON-RPC error
  one with its code (`rpc.jsonrpc.error_code`). Never the arguments or the text.
- **The relay** (`teleclaude relay`, a session's connection from another host over ssh), while its
  bot has `traces: true`: a `teleclaude relay` span for each connection, from its start to its end
  (`teleclaude.bot`, `teleclaude.sandbox.profile`, `process.exit.code`), with its proof of the user
  inside. What it relays is the session's own requests, whose spans that session and the
  switchboard write.
- **The other `teleclaude` commands** (`share`, `join`, `settings`, `jobs`, `git-credential`,
  `github-token`, `github-app`, `service`, `setup`, `migrate`, `custodian status|stop`),
  when the config's top-level `telemetry:` or one of its bots' (the command's bot, when it names
  one) has it: a `teleclaude <command>` span with `process.exit.code`, its requests to switchboards
  and to the custodian, its HTTP requests and `setup`'s Bot API calls
  (`telegram getMe`, `telegram getUpdates`, as the switchboard's) inside it. The programs a command
  runs (`systemctl`, `ssh`) are the time of its span.

`ctl`, `mcp call` and the commands run once per request, so many of them write one file: it is
rotated at its size whichever of them wrote it.

A sandbox runner (`teleclaude run --sandbox`) is a runner: the same writer, rotation and switch, by
the telemetry of the bot config on its host (the named bot's, else the top-level section). In a
container that has no config of its own, mount one with a top-level `telemetry:` to have its traces.
Its name is `sandbox-<profile>`, with `-<creator>` when it runs one creator's sessions alone
(`--creator`), and its resource adds `teleclaude.sandbox.profile`; it writes the same spans as a
runner for what it does (its requests and the switchboard's events, its sessions' turns), and a
`session start` span for each of its sessions: `teleclaude.sandbox.profile`,
`teleclaude.sandbox.per`, how it ended (`started`, `failed`), with its folders, its worktree, its
tokens, its clones and its first naming and credentials inside it. Its creators' ids
(`teleclaude.sandbox.creator`, in the resource too) and their sessions' names (which are made of
their names) go on its spans only with `include-user-ids: true`; without, its turns are named
`sandbox <profile>`.

A metered request's span also carries its token counts and what started the work: the trigger's
kind and id, and with `include-user-ids: true` the person, chat and topic
([Metering](metering.md#opentelemetry)).
A model call ([Model tools](design/model-tools.md#metering)) has a span of its own, from its
dispatch to a runner to its result: `gen_ai.operation.name` (`generate_content`: the conventions
name no operation for image generation), `gen_ai.provider.name` (`openai` for Codex),
`gen_ai.output.type` (`image`), `gen_ai.request.model` (when the config names one),
`gen_ai.response.model`, `teleclaude.capability`, `teleclaude.provider`, `teleclaude.runner` and
`teleclaude.plan` (as the token meters name them), `teleclaude.outcome` (`done` or the failure's
kind), `teleclaude.images`, and the tokens the provider reported: `gen_ai.usage.input_tokens`,
`gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens` and their parts by modality,
`gen_ai.usage.{text,image}.{input,output}_tokens` (each only when not zero). A failed call is an
error with its kind as the message and `error.type`; it carries no tokens. A call is the child of
the span current when it was asked (a session's `ipc` request), else it starts a trace.

That span is the switchboard's view of the call, from dispatch to result; the runner that makes it
writes its own, a server span with the same GenAI attributes and tokens, plus `teleclaude.harness`
and `teleclaude.model_call` (the call's id), from the event to its answer (`teleclaude.outcome`
`ended` when the switchboard ended it first). Inside it, each request to the provider (Codex's image
endpoint: one per picture) is a client span with `http.request.method`, `server.address`,
`server.port`, `url.scheme` and `http.response.status_code`, an error from status 400 on (never the
URL's path or query, the headers or the bodies); and the custodian's read of the plan's limits
after the call is a `read-limits` client span (`teleclaude.plan`, `teleclaude.outcome` `read` or
`none`, `teleclaude.limited`), whose server span is the custodian's. A spawn's span on the runner
carries `teleclaude.spawn` (the request's id) and, once started, `teleclaude.session` and
`teleclaude.spawn.lifetime`; a refused one is an error of kind `refused`, without its reason.

A request's client span carries `ipc.request.type` and `teleclaude.outcome` (`ok`, or the
switchboard's error code, which is also its `error.type`; `no-answer` when the connection closed
first); an event's consumer span `teleclaude.event.type`, and what its handler starts (a turn's
input, a part's call, a `/sessions` answer) is its child. A request to the custodian is named by its
type on both sides, with `teleclaude.custodian.request`, the plan it names, and `teleclaude.outcome`
(`ok`, `refused`: an error without the custodian's words); a login's process span carries the
provider, the plan, `process.exit.code` and how the login ended (`done`, `failed`, `cancelled`).

The envoy writes `envoy.traces.jsonl` by the custodian's switch (`service.name`
`teleclaude-envoy`). A request to it is named by its type on both sides, with
`teleclaude.envoy.request`, the account it names (`teleclaude.envoy.account`), a login's method and
`teleclaude.outcome` (`ok`, `refused`; `no-answer` on the client when the connection closed first);
its links to the bots' switchboards are `ipc envoy` and `ipc account-state` client spans. An MTProto
call's span carries `rpc.system` `telegram`, `rpc.method` (the method's name, such as `users.getFullUser`),
the account, `teleclaude.outcome` (`ok`, or Telegram's error, such as `FLOOD_WAIT`, also its
`error.type`) and `teleclaude.telegram.flood_wait_s` when the library waited out a flood wait
before retrying. `account start` carries the account's state found (`teleclaude.envoy.state`),
and `login <method>` how the login ended, and who started it (`teleclaude.envoy.by`: `host`, or
`bot` with `teleclaude.bot`). After a login, `account rename` and `account merge`
([the account's name](envoy.md#the-accounts-name)) carry the account's old name
(`teleclaude.envoy.account`), its new one or the account it was merged into
(`teleclaude.envoy.account.to`), who logged in (`teleclaude.envoy.by`) and `teleclaude.outcome`
(`done`, `failed`); never the Telegram user's id. None of them carries a message's text, the phone
number, a code, the 2FA password, the api_hash or the key.

A login from the bot's `/envoy` ([the envoy](envoy.md#logging-in-from-the-bot)) is the
switchboard's `envoy login` span, with the account, the method and how it ended
(`teleclaude.outcome`: `done`, `failed`, `cancelled`, `replaced`, `no-page`, `not-linked`); each
step is a child span with `teleclaude.envoy.login.step`, and an asked step what it asked
(`teleclaude.envoy.login.ask`: `api-hash`, `phone`, `code`, `password`) and whether it asks again
(`teleclaude.envoy.login.retry`), and where it is answered (`teleclaude.envoy.login.via`: `page`,
or `chat` when the bot has no pages), never the answer; the `done` step says whether the envoy
renamed the account (`teleclaude.envoy.renamed`) or merged it into another
(`teleclaude.envoy.merged`), and the switchboard's `envoy account renamed` span, when the envoy
tells it, carries both names and `teleclaude.envoy.merged`. The envoy's `login <method>` span is its
child, through the link. The page that takes an answer logs `links.envoy_minted`,
`links.envoy_answered` and `links.envoy_refused` with the link's hash and what it asks, never the
answer.

`/envoy`'s [setup](envoy.md#from-the-bot) is a span per step, `envoy setup <step>` with
`teleclaude.envoy.setup.step` (`guide`, with whether `envoy.yaml` has accounts to offer,
`teleclaude.envoy.setup.accounts`; `api-id`, with whether the answer was taken,
`teleclaude.envoy.setup.valid`; `existing`, an account of `envoy.yaml` used, with whether it is
logged in, `teleclaude.envoy.setup.logged_in`; `remove`, an entry not logged in removed, with
whether the envoy did, `teleclaude.envoy.setup.removed`), then the
`envoy setup` span of its end, with the account, the login's method, whether the account was
there (`teleclaude.envoy.setup.existing`), whether the envoy made it (`teleclaude.envoy.created`)
and how it ended (`teleclaude.outcome`: `login`, `logged-in`, `bot-not-recorded`, `envoy-refused`,
`link-waiting`, `link-refused`). Its children are `envoy setup bot` (the bot's config written) and
the envoy's `version` and `account-add` client spans, whose server spans on the envoy are theirs
(`account-add` with `teleclaude.bot`, `teleclaude.envoy.created` and the link's state,
`teleclaude.envoy.link`). The api_id isn't put on a span, nor is anything the owner typed.

A [backfill](envoy.md#backfill) is the switchboard's `envoy backfill` span, with the account, how
many chats (`teleclaude.envoy.backfill.chats`), whether it has a span back
(`teleclaude.envoy.backfill.since`), how it ended (`teleclaude.outcome`: `done`, `failed`,
`cancelled`, `link-closed`, `not-linked`) and its counts: messages new in the record
(`teleclaude.envoy.backfill.imported`), there already (`.present`), left out by
`secretary.exclude` (`.excluded`), told from the envoy's cache (`.cached`) and fetched from
Telegram (`.fetched`), the chats it couldn't read (`.failed`), with
`teleclaude.telegram.flood_wait_s`, the seconds Telegram asked it to wait. The envoy's `backfill`
span is its child (the account, the bot, the chats, the outcome, the counts and the waits, and for
chats it couldn't read their count, `.failed`, and their reasons, `.failure_reasons`: Telegram's
error codes, or `UNKNOWN_PEER` for a chat whose peer the account's session doesn't have; for a lazy run, the lookups by message it made, `.lookups`, and those that found
nobody or failed, `.lookups_failed`), and each `mtproto messages.getHistory` (and a lookup's
`mtproto messages.getMessages`) call is the child of that. A
backfilled note's file is the envoy's `download note` span. None of them carries a message's
text.

The history comes in pages of up to 100 messages (one `mtproto messages.getHistory` each), each
imported and acknowledged before the next is asked for: `.cached` and `.fetched` count the
messages those pages told. A lazy backfill's run has `teleclaude.envoy.backfill.lazy` `true`, and
the chats' ids (`teleclaude.envoy.backfill.chat_ids`) only with the bot's `include-user-ids`;
nothing names a chat otherwise. Each chat's import handed on to the extensions (the knowledge
extension reads it for concerns) is an `envoy backfill hand-off` span under the run's, with the
chats' count (and their ids, as above), and the extensions are told inside it, so the work they
start from it (the transcriptions of its notes, say) is traced under the run. Choosing the
people in `/backfill` (Telegram's user picker, its only way) asks the envoy nothing, so it
has no span: a run's only MTProto calls are its `mtproto messages.getHistory` spans.

`codex app-server`, which a runner asks whether Codex makes pictures on a plan (its model tools'
check, and each call's access check before the provider's request) and the custodian asks for a
plan's limits (`account/rateLimits/read`), is a client span per process: `rpc.system` `jsonrpc`,
`rpc.methods` (the methods asked), `teleclaude.requests` and `teleclaude.outcome` (`done`, `exited`,
`failed` with the start's error code, `ENOENT` for a missing CLI); inside it each request is a
client span named by its method with `rpc.method`, `rpc.jsonrpc.request_id` and its outcome, an
error answer failing it with its JSON-RPC code (`rpc.jsonrpc.error_code`, `error.type`), one the
process ended before answering with `ended`. Never the params or the results: no token, account or
prompt.

A harness session's turn, as the runner reads it off the harness's output, is an `invoke_agent`
client span (the GenAI conventions' agent invocation): `gen_ai.agent.name` (the session's name),
`gen_ai.provider.name`, `gen_ai.request.model` and `gen_ai.response.model` (from the harness's
init), `teleclaude.harness`, `teleclaude.plan`, `teleclaude.outcome` (`ok`, `failed`, `exited` when
the harness ended mid-turn), `teleclaude.answered`, `teleclaude.tool_calls`, and an API error's
kind (`teleclaude.api_error`, `error.type`). Each tool call in it is an `execute_tool <tool>` span
(`gen_ai.tool.name`, `gen_ai.tool.call.id`), ended by its result, or by the turn's end (`ended`).
Never the input, the answer, a tool's arguments or its output.

A runner's other HTTP requests (its update checks and downloads) are `GET`/`POST` client spans
like a model call's provider requests. A check of its model tools is a `model capabilities` span
(`teleclaude.reason`: `start`, `spawn`; `teleclaude.capabilities`, `teleclaude.ready`), its
requests to the custodian and its harnesses' checks inside it. A sandbox runner's git commands are `git <subcommand>` client spans with
`teleclaude.git.command` and `process.exit.code` (an error from a code other than 0), never their
other arguments (a URL, a path) or output.

A runner's polls of its harnesses' limits are traced too: a Codex plan's poll is a
`codex app-server` span with its `account/rateLimits/read`, as above, and a Claude plan's is a
`claude /usage` client span (`process.executable.name`, `teleclaude.command`, `teleclaude.outcome`,
and a failure's code in `error.type`: `ETIMEDOUT`, an exit code), never the reading itself.

A harness's own requests to its model provider (Claude Code's, Codex's) are made inside those
programs, which write no spans and take no trace context: they are the time of the turn's
`invoke_agent` span, not spans of their own.

A failed span has status error and a short message (an error code or a redacted error).
Spans follow the same rule as the logs: ids, method names, types and codes, never message
content, and token-shaped text is redacted.

## What is logged

Levels control how many **events** are logged, not what they contain: `debug` adds events
(ignored group messages, for example), it never adds content.

- **Never**, at any level: the bot token, and message content (texts, captions, transcripts,
  button labels, file names, request bodies). A redaction pass also removes anything
  token-shaped, whatever a log line contained.
- **Always fine**: ids (chats, users, messages), method names, error codes, durations, counts,
  usernames of users and bots, and group or channel names.
- **Only with `include-names: true`**: people's display names (first and last name).

### Widget events

Each widget request gives one `widget.query` record: the widget's id and type, the chat, message
and viewer ids, the size of the request's data, and its `route`: `session` (it went to the
attached session, whose handler answers it), or why the switchboard answered it empty at once
(`display-only`, `stopped`, `inert`, `no-driver`, `not-allowed`, `unknown-widget`,
`undelivered`). Then `widget.answered` says who answered (`answered_by`: `agent` (the session),
`triage` or `delegate`) and how long it took (`latency_ms`), or `widget.auto_answered` that nobody did within
about 12 seconds. `widget.created`, `widget.removed`, `widget.resent`, `widget.stopped`,
`widget.resumed`, `widget.inert`, `widget.live`, `widget.taken_over` and `widget.handler` (a
session chose another handler for a type) record the rest at `info`; `widget.updated` (each data
change sent, at most one a second per widget) only at `debug`. A failed Bot API call for a widget
is a `widget.failed` warning with the operation and Telegram's error. Data and layouts are never
logged, only their sizes.

### App requests

Every request the [Mini Apps](apps.md)' server answers gives one `apps.request` record at `info`,
for every kind of app (scratch apps a session published, permanent ones, public and sandboxed
ones, extensions' pages) and for requests no app takes (an unknown app's 404, a discarded one's
410, a malformed path's 400). It is written when the answer has gone out (Node's `finish`) or
the connection closed before that (`close`): an event stream's (`_tc/events`) when it closes, a
long download's when its last byte has gone. Its fields:

- `method`, `path` (the base path and the request's, never its query; an entry link's ticket and
  a sandboxed session's capability are replaced, `/_tc/enter/{ticket}`,
  `/_tc/s/{capability}/...`);
- `status`, as sent with the headers; `499` (nginx's "client closed request") when the client
  went away before any of the answer was sent;
- `ms`, from the request's arrival to the answer's end or the connection's close; `ttfb_ms`, to
  the first byte of the answer (left out when none went); `bytes`, the body's bytes sent (0 for
  `HEAD`, 204 and 304);
- `aborted: true` when the client closed the connection before the answer's end (for an event
  stream, the page closing it, its usual end; one without it was ended by the switchboard);
- `kind`, what it asked for: `file` (an app's files), `route` (`_tc/api/<name>`), `sdk` (the
  client library and its endpoints: `whoami`, `version`, `events`, `logout`, `token`,
  `requests`, `files`, `sign-in`), `auth` (an entry link, "Log In with Telegram", a Mini App
  launch's sign-in), `launch` (the bot's launcher, `/_tc/launch`), `page` (an extension's page,
  with `extension`), `relay` (the rooms' WebSocket) or `other`;
- `app` (`none` if no app took it), `app_kind` (`temporary`, `permanent` or `none`), and for an
  app `isolation` (`path` or `sandbox`) and `public`;
- `access`: the person's access when the request carries an app session (`owner`, `dm`, ...),
  else `anonymous`, and then `user_id`, their Telegram id (also on a sign-in, the person signing
  in).

Query strings, bodies, cookies, tokens and "Log In with Telegram"'s codes and states are never
recorded. The same requests are counted on `teleclaude.apps.requests` and
`teleclaude.apps.request.duration`; sign-ins on `teleclaude.apps.sign_ins` by `method`
(`entry-link`, `launch`, `telegram-login`) and `outcome` (`ok`, `invalid`, `refused`, `gone`,
`rate_limited`, `failed`); and `teleclaude.apps.users` is the number of different people with
an app session who used each app since the previous snapshot (each snapshot starts it again, `ctl
metrics` too), never the ids themselves. Each request is also a server span, its trace's root
([Traces](#traces)).

A busy public app makes many records: `apps.access-log` in the bot's config
([configuration](configuration.md#mini-apps-and-github-routes)) writes them at `debug` instead,
or not at all (`off`); it changes at once on a config reload. The metrics and spans are recorded
whatever it is.

### Unrecognised input

What Telegram sends that the switchboard doesn't read is logged at `info`, so new Bot API features
show up in the log instead of passing silently:

- `telegram.update.unrecognised`: an update no handler takes, with its `update_type` and
  `chat_id` (if it has one).
- `telegram.message.unrecognised`: a message with no text, caption, media or service field the
  switchboard acts on (a dice, a location, a giveaway, …). Its `message_kind` names the fields that
  aren't metadata (`none` if there are none), `fields` lists all its top-level field names, plus
  `chat_id` and `message_id`. The message is still stored as usual.

Only field names and ids are logged, never values. Each kind is logged at most once an hour; the
next record of that kind carries `held_back`, the number skipped in between. The switchboard
asks Telegram only for the update types it lists (Telegram sends nothing else when a bot names
them), so a brand-new update type appears only once the switchboard asks for it.

### Permission relay events

Each relayed permission prompt gives a `permission.asked` record (the request id, the tool, a
subagent's type, the input's length and the timeout) and a `permission.resolved` record with its
`outcome` (`allowed`, `denied`, `timed-out`, `closed-app`, `closed-cancelled`, `closed-ended`) and
`duration_ms`. A press by someone other than the owner is `permission.press_refused`, one after the
verdict `permission.press_late`; a failed send or edit is a `permission.failed` warning. A call's
input is never logged, only its length. See [Permission prompts in Telegram](permission-relay.md).

### Alert events

`alert.raised` (a warning) when a condition starts, `alert.cleared` when it ends,
`alert.suppressed` when its message was held back by the cooldown, and `alert.failed` (a warning)
when sending it failed, and `alert.edit_failed` when its recovery could not be written into the
alert (it is then sent instead); each carries the alert's `kind`. See [Alerts](#alerts).

## Alerts

When the switchboard is in trouble it tells you, the bot's owner, in your private chat with the bot,
even when no session is attached, and the attached session too (as a toast in Claude Code):

| Kind              | When                                                                                    | Clears when                     |
| ----------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| `polling`         | polling stopped: another program polls the bot, Telegram refused the token, or an error | polling resumes                 |
| `telegram-errors` | 10 or more Bot API calls failed in the last 5 minutes                                   | no errors in the last 5 minutes |
| `transcription`   | installing the managed transcription environment failed                                 | transcription is ready          |
| `store`           | the message store does not answer                                                       | it answers again                |

`polling` is raised the moment polling stops; the others are checked once a minute. An alert
goes out with a sound, whatever `quiet-notices` says. When its condition clears, the alert is
edited in place into one line, such as `✅ my_bot: Telegram errors 02:35–02:40, recovered`, so a
short blip leaves one line in the chat rather than two messages; only if the alert can't be edited
any more (Telegram refuses edits of old or deleted messages) does that line go out as a new, quiet
notice. With the [status board](messages.md#the-status-board) on, each start and end is also noted under
its "Recent" events. At most one alert of a kind goes out per `cooldown` (default 30 minutes): a
condition that comes back within it is logged and told to the session, but not sent to you again,
and neither is its recovery. When Telegram refused the token, the alert itself can't be sent; it
is logged as `alert.failed`, and `/teleclaude doctor` points at the token.

```yaml
bots:
  my_bot:
    alerts: # false turns every alert off
      cooldown: 1h
      telegram-errors: false # turn single kinds off
      via: other_bot # tells you through this bot when Telegram's flood control mutes my_bot
```

### Flood waits

When Telegram's flood control refuses a call (`429 Too Many Requests: retry after N`), the
switchboard keeps to it: until those N seconds pass, the calls of the same kind to that chat
fail at once in the switchboard, with the same 429 and the time left, and never reach Telegram.
Calls made into a running wait only make Telegram's next waits longer, up to hours. Telegram
holds a chat's messages and edits, its chat actions ("typing…") and its drafts apart, so the
switchboard does too. The held calls are counted as `teleclaude.telegram.requests` with outcome
`held`. A wait also empties the chat's [budget](#the-per-chat-budget): for a wait on its messages,
the budget stays empty until the wait ends ("typing…" and drafts there are dropped meanwhile), and
calls waiting for the budget when the wait starts fail at once as held, so no caller waits out an
hours-long hold.

### The per-chat budget

Each chat has a budget for the Bot API calls the switchboard makes to it, shared by all its topics
(`telegram.budget`, [configuration](configuration.md#the-per-chat-budget)): 20 calls a minute,
sustained, and 5 at once after a quiet spell, by default. Within it every call goes at once. Over
it, from first to last:

- "typing…" (and the other chat actions) is dropped: it goes only while more than half the burst
  is left and nothing waits, so it never takes the room a message needs;
- an intermediate draft is skipped: the next one shows the text so far;
- an edit waits, and a newer edit of the same message takes the waiting one's place: only the
  latest text is sent, and each caller gets the answer;
- every other call (messages, media, polls, deletions, reactions, …) waits its turn, in order, and
  is never dropped: its caller's request finishes when it is sent.

The calls it didn't send at once are counted in `teleclaude.telegram.budget` by `kind` (`action`,
`draft`, `edit`, `message`) and `outcome` (`queued`, `coalesced`, `skipped`), each logged at debug
as `telegram.budget`. A chat that stays over its budget for a minute is logged once, at warn, as
`telegram.over_budget`, and as `telegram.budget_recovered` when its line has stayed empty for 30 s.
Reads (`get…`) and calls that name no chat aren't counted.

"typing…" itself is shown once per chat, not per topic: when sessions work in several topics of a
chat at once, the chat's one status goes to the topic whose work started most recently, and moves
on to the next newest when that topic's ends.

A wait longer than the alert `cooldown` (30 minutes by default) means the bot can't tell you
anything for longer than you chose to wait between alerts, so it is logged as `telegram.flood`,
told to the attached sessions, and, when `alerts.via` names another of your bots, sent to you by
that bot: "⚠️ @my_bot is muted by Telegram's flood control until 14:21 (sendMessage in your chat:
retry after 14296 s)". It goes once per wait, and again only if Telegram lengthens it by more than
the cooldown. `via` must be a bot of the same config served by your own OS user; the switchboard
asks that bot's switchboard over its socket (it never uses the other bot's token, and never starts
its switchboard: when it isn't running, the notice is only logged, as `alert.via_failed`).

## Settings

```yaml
telemetry: # top level; a bot can override any key under its own telemetry:
  dir: ~/.local/state/teleclaude/otel # default: the platform's state folder
  log-level: info # debug, info, warn, error (or TELECLAUDE_LOG_LEVEL)
  include-names: false # log people's display names
  log-max-size: 5MiB # rotate past this size
  log-files: 3 # rotated files kept besides the current one (logs, metrics and traces)
  metrics: true # false: no metrics file (ctl metrics still answers)
  metrics-interval: 30s # how often a snapshot is written: 5s to 60min
  traces: false # true: write spans to <bot>.traces.jsonl (and the runners' and custodian's files)
```

## Reading the logs from a session

The `logs` tool (and `/teleclaude logs`) let the attached session troubleshoot the switchboard
without loading the whole log into its context:

- `mode: summary`: counts by level, event and component over the selected range. Start here.
- Filters: `since`/`until` (`30m`, `2h`, `1d` or an ISO time), `level` (the least severe to
  include), `events` (names or prefixes such as `polling.`), `components`, `chat_id`,
  `user_id`, and `text` (a part of the body).
- `fields`: return only what's needed (`time`, `level`, `event`, `component`, `body`,
  `attributes`, or attribute names such as `chat_id`).
- Pages are small: at most 50 records or 8 KB, newest first by default, with a `cursor` for the
  next page and the total count.
- `mode: file` with `to_dir`: writes the whole selection as JSON lines into a directory the
  session owns, for big extracts; the session reads it piecewise and deletes it.

`/teleclaude logs` shows the last hour's summary and the latest warnings and errors.

## Checking the setup

`/teleclaude doctor` (the `doctor` tool, `ctl doctor` for scripts) checks the config, Node, the
build, the folders, the plugin's last start and each bot's switchboard, build, `getMe` and
transcription, with a fix for each problem. See
[Troubleshooting](troubleshooting.md#the-doctor).
