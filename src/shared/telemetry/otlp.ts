/**
 * OpenTelemetry log records in OTLP/JSON, one export request per line (the
 * format the OpenTelemetry Collector's `otlpjsonfile` receiver reads).
 *
 * Per the OTLP specification's JSON mapping: keys are lowerCamelCase proto
 * field names, 64-bit integers (including `timeUnixNano`) are decimal
 * strings, enums are integers, and trace/span ids would be hex (unused here).
 */

/** A log attribute value: what OTLP's `AnyValue` can carry. */
export type AttributeValue = string | number | boolean | readonly AttributeValue[] | null;

export type Attributes = Record<string, AttributeValue | undefined>;

export type Level = "debug" | "info" | "warn" | "error";

export const LEVELS: readonly Level[] = ["debug", "info", "warn", "error"];

/** OTLP SeverityNumber for each level (DEBUG=5, INFO=9, WARN=13, ERROR=17). */
export const SEVERITY: Record<Level, number> = { debug: 5, info: 9, warn: 13, error: 17 };

export interface LogRecord {
  /** Milliseconds since the epoch. */
  time: number;
  level: Level;
  body: string;
  /** A short event name, such as `polling.stopped` (OTLP `eventName`). */
  event?: string;
  attributes: Attributes;
}

export interface Scope {
  name: string;
  version?: string;
}

type AnyValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: AnyValue[] } };

export function anyValue(value: AttributeValue): AnyValue {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(anyValue) } };
  }
  return { stringValue: "" };
}

export function keyValues(attributes: Attributes): { key: string; value: AnyValue }[] {
  return Object.entries(attributes)
    .filter((entry): entry is [string, AttributeValue] => entry[1] !== undefined)
    .map(([key, value]) => ({ key, value: anyValue(value) }));
}

/** One OTLP/JSON `ExportLogsServiceRequest` holding a single record. */
export function encodeLogLine(record: LogRecord, resource: Attributes, scope: Scope): string {
  const nanos = `${BigInt(Math.round(record.time)) * 1_000_000n}`;
  return JSON.stringify({
    resourceLogs: [
      {
        resource: { attributes: keyValues(resource) },
        scopeLogs: [
          {
            scope: {
              name: scope.name,
              ...(scope.version !== undefined && { version: scope.version }),
            },
            logRecords: [
              {
                timeUnixNano: nanos,
                observedTimeUnixNano: nanos,
                severityNumber: SEVERITY[record.level],
                severityText: record.level.toUpperCase(),
                body: { stringValue: record.body },
                ...(record.event !== undefined && { eventName: record.event }),
                attributes: keyValues(record.attributes),
              },
            ],
          },
        ],
      },
    ],
  });
}

/** Back from one encoded line to a flat record (for reading the logs). */
export interface DecodedRecord {
  time: number;
  level: Level;
  body: string;
  event?: string;
  attributes: Record<string, AttributeValue>;
}

function plainValue(value: unknown): AttributeValue {
  const v = (value ?? {}) as Record<string, unknown>;
  if (typeof v.stringValue === "string") {
    return v.stringValue;
  }
  if (typeof v.boolValue === "boolean") {
    return v.boolValue;
  }
  if (v.intValue !== undefined) {
    return Number(v.intValue);
  }
  if (typeof v.doubleValue === "number") {
    return v.doubleValue;
  }
  const array = v.arrayValue as { values?: unknown[] } | undefined;
  if (array !== undefined) {
    return (array.values ?? []).map(plainValue);
  }
  return null;
}

const BY_SEVERITY = new Map<number, Level>(
  (Object.entries(SEVERITY) as [Level, number][]).map(([level, n]) => [n, level]),
);

export function decodeLogLine(line: string): DecodedRecord | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const record = (
    parsed as {
      resourceLogs?: { scopeLogs?: { logRecords?: Record<string, unknown>[] }[] }[];
    }
  ).resourceLogs?.[0]?.scopeLogs?.[0]?.logRecords?.[0];
  if (record === undefined) {
    return undefined;
  }
  const attributes: Record<string, AttributeValue> = {};
  for (const kv of (record.attributes as { key: string; value: unknown }[] | undefined) ?? []) {
    attributes[kv.key] = plainValue(kv.value);
  }
  const nanos = String(record.timeUnixNano ?? "0");
  return {
    time: Number(BigInt(nanos) / 1_000_000n),
    level: BY_SEVERITY.get(Number(record.severityNumber)) ?? "info",
    body: String((record.body as { stringValue?: string } | undefined)?.stringValue ?? ""),
    ...(typeof record.eventName === "string" && { event: record.eventName }),
    attributes,
  };
}
