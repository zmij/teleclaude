/**
 * The switchboard's structured logger. Levels are the *detail* of events (debug
 * logs more events, not more content); what a record may contain never
 * depends on the level:
 *
 * - never message content: texts, captions, transcripts, button labels,
 *   file names, request bodies;
 * - ids, method names, error codes, durations and counts are fine;
 * - usernames (@handles of users and bots) and group or channel names
 *   (titles and usernames) are fine: they aren't personal;
 * - a person's display name (first and last name) only when `include-names`
 *   is on: call sites pass it through {@link Logger.personName}, which drops
 *   it otherwise.
 *
 * Every record also goes through a mechanical redaction pass that removes the
 * bot token (its exact value and anything token-shaped), whatever a call site
 * logged by mistake.
 */
import {
  type Attributes,
  type AttributeValue,
  LEVELS,
  type Level,
  type LogRecord,
} from "./otlp.js";

/** Where records go (a file, stderr, a test array). */
export type LogSink = (record: LogRecord) => void;

export interface LoggerOptions {
  level: Level;
  /** Log people's display names (first and last name); off by default. */
  includeNames?: boolean;
  /** Exact secret values to remove (the bot token), passed once and kept only here. */
  secrets?: readonly string[];
  sinks: readonly LogSink[];
  now?: () => number;
}

const TOKEN_PATTERN = /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g;
const BOT_URL_PATTERN = /\/bot[^/\s"']+/g;
/** A tenant's key (docs/design/tenants.md#keys), as `TENANT_KEY` in config.ts. */
const TENANT_KEY_PATTERN = /\bt_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{43,}/g;

export class Logger {
  readonly #options: LoggerOptions;
  readonly #component: string | undefined;
  readonly #base: Attributes;

  constructor(options: LoggerOptions, component?: string, base: Attributes = {}) {
    this.#options = options;
    this.#component = component;
    this.#base = base;
  }

  /** A logger for a part of the switchboard, adding `component` (and any fixed attributes). */
  child(component: string, base: Attributes = {}): Logger {
    return new Logger(this.#options, component, { ...this.#base, ...base });
  }

  get level(): Level {
    return this.#options.level;
  }

  enabled(level: Level): boolean {
    return LEVELS.indexOf(level) >= LEVELS.indexOf(this.#options.level);
  }

  /** A person's display name as an attribute value: kept only with `include-names`. */
  personName(value: string | undefined): string | undefined {
    return this.#options.includeNames === true ? value : undefined;
  }

  debug(event: string, body: string, attributes: Attributes = {}): void {
    this.#emit("debug", event, body, attributes);
  }

  info(event: string, body: string, attributes: Attributes = {}): void {
    this.#emit("info", event, body, attributes);
  }

  warn(event: string, body: string, attributes: Attributes = {}): void {
    this.#emit("warn", event, body, attributes);
  }

  error(event: string, body: string, attributes: Attributes = {}): void {
    this.#emit("error", event, body, attributes);
  }

  /**
   * The old free-text logging, for call sites not yet moved to events: an
   * info record with the line as its body (still redacted).
   */
  readonly line = (text: string): void => {
    this.#emit("info", undefined, text, {});
  };

  #emit(level: Level, event: string | undefined, body: string, attributes: Attributes): void {
    if (!this.enabled(level)) {
      return;
    }
    const merged: Attributes = {
      ...(this.#component !== undefined && { component: this.#component }),
      ...this.#base,
      ...attributes,
    };
    const record: LogRecord = {
      time: (this.#options.now ?? Date.now)(),
      level,
      body: this.redact(body),
      ...(event !== undefined && { event }),
      attributes: this.#redactAttributes(merged),
    };
    for (const sink of this.#options.sinks) {
      try {
        sink(record);
      } catch {
        // A broken sink must never take the switchboard down; the others still get it.
      }
    }
  }

  /** Removes the bot token and anything token-shaped from a text. */
  redact(text: string): string {
    let out = text;
    for (const secret of this.#options.secrets ?? []) {
      if (secret !== "") {
        out = out.split(secret).join("[token]");
      }
    }
    return out
      .replace(BOT_URL_PATTERN, "/bot[token]")
      .replace(TOKEN_PATTERN, "[token]")
      .replace(TENANT_KEY_PATTERN, "[token]");
  }

  #redactAttributes(attributes: Attributes): Attributes {
    const out: Attributes = {};
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        out[key] = this.#redactValue(value);
      }
    }
    return out;
  }

  #redactValue(value: AttributeValue): AttributeValue {
    if (typeof value === "string") {
      return this.redact(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.#redactValue(item));
    }
    return value;
  }
}

/** A sink writing short human-readable lines (the runtime log, for crashes and warnings). */
export function textSink(
  write: (line: string) => void,
  prefix: string,
  minimum: Level = "warn",
): LogSink {
  return (record) => {
    if (LEVELS.indexOf(record.level) < LEVELS.indexOf(minimum)) {
      return;
    }
    const event = record.event === undefined ? "" : ` ${record.event}`;
    write(
      `${new Date(record.time).toISOString()} ${prefix} ${record.level}${event}: ${record.body}\n`,
    );
  };
}

export function parseLevel(value: string | undefined): Level | undefined {
  return value !== undefined && (LEVELS as readonly string[]).includes(value)
    ? (value as Level)
    : undefined;
}
