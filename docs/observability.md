# Observability

The sidecar writes its logs as **OpenTelemetry** data in local files. teleclaude never sends
telemetry anywhere: collecting it and shipping it to a log or metrics store is up to you, for
example with an OpenTelemetry Collector.

## Files

| What                          | Where                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Logs (OTLP/JSON)              | `~/.local/state/teleclaude/otel/<bot>.logs.jsonl` (or `$XDG_STATE_HOME/teleclaude/otel/`); macOS: `~/Library/Logs/teleclaude/otel/` |
| Rotated copies                | the same name with `.1`, `.2`, … (`.1` is the newest)                                                                               |
| Crashes and warnings, as text | the runtime log, `$XDG_RUNTIME_DIR/teleclaude/<bot>.log` (as before)                                                                |

The folder is private (0700) and the files are 0600. Logs rotate by size (default 5 MiB, keeping
3 old files), so they never grow without bound.

Each line is one OTLP/JSON `ExportLogsServiceRequest` with a single log record, following the
OTLP specification's JSON mapping: lowerCamelCase keys, timestamps (`timeUnixNano`) as decimal
strings, `severityNumber` as an integer (debug 5, info 9, warn 13, error 17), an `eventName`
such as `polling.stopped`, and typed attributes. The resource carries `service.name`
(`teleclaude-sidecar`), `service.version`, `service.instance.id`, `teleclaude.bot` and
`process.pid`; `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` in the sidecar's environment
add to or override them.

## Collecting the logs

The OpenTelemetry Collector (contrib distribution) reads these files with its `otlpjsonfile`
receiver. A minimal config:

```yaml
receivers:
  otlpjsonfile:
    include: ["/home/you/.local/state/teleclaude/otel/*.logs.jsonl"]
    start_at: end
exporters:
  debug: {} # replace with your log store's exporter
service:
  pipelines:
    logs:
      receivers: [otlpjsonfile]
      exporters: [debug]
```

## What is logged

Levels control how many **events** are logged, not what they contain: `debug` adds events
(ignored group messages, for example), it never adds content.

- **Never**, at any level: the bot token, and message content (texts, captions, transcripts,
  button labels, file names, request bodies). A redaction pass also removes anything
  token-shaped, whatever a log line contained.
- **Always fine**: ids (chats, users, messages), method names, error codes, durations, counts,
  usernames of users and bots, and group or channel names.
- **Only with `include-names: true`**: people's display names (first and last name).

## Settings

```yaml
telemetry: # top level; a bot can override any key under its own telemetry:
  dir: ~/.local/state/teleclaude/otel # default: the platform's state folder
  log-level: info # debug, info, warn, error (or TELECLAUDE_LOG_LEVEL)
  include-names: false # log people's display names
  log-max-size: 5MiB # rotate past this size
  log-files: 3 # rotated files kept besides the current one
```

## Reading the logs from a session

The `logs` tool (and `/teleclaude logs`) let the attached session troubleshoot the sidecar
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
