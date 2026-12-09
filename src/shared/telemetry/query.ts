/**
 * Reading a bot's logs for troubleshooting, without flooding a session's
 * context: filters, field selection, small capped pages with a cursor, a
 * summary, or the whole selection written to a file the session owns.
 * Files are streamed line by line, oldest rotated copy first.
 */
import { createReadStream, existsSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { type DecodedRecord, decodeLogLine, LEVELS, type Level } from "./otlp.js";

/** The most records one page returns. */
export const MAX_PAGE_RECORDS = 50;
/** The most bytes of records one page returns. */
export const MAX_PAGE_BYTES = 8 * 1024;
/** Ids matched against record attributes, by attribute name. */
export const ID_ATTRIBUTES = {
  chatId: "chat_id",
  userId: "user_id",
  session: "session",
  requestId: "request_id",
} as const;

export interface LogsQuery {
  /** Milliseconds since the epoch. */
  since?: number;
  until?: number;
  /** The least severe level to include. */
  level?: Level;
  components?: string[];
  events?: string[];
  ids?: { chatId?: number; userId?: number; session?: string; requestId?: string };
  /** Case-insensitive substring of the body. */
  text?: string;
  /** Fields to return: time, level, event, component, body, attributes, or attribute names. */
  fields?: string[];
  limit?: number;
  cursor?: string;
  /** newest (default) pages back from the latest record; oldest pages forward. */
  order?: "newest" | "oldest";
  mode?: "records" | "summary" | "file";
  /** For file mode: an existing directory the session owns. */
  toDir?: string;
}

export interface LogsPage {
  kind: "records";
  total: number;
  records: Record<string, unknown>[];
  nextCursor?: string;
}

export interface LogsSummary {
  kind: "summary";
  total: number;
  first?: string;
  last?: string;
  byLevel: Record<string, number>;
  byComponent: Record<string, number>;
  /** The 20 most frequent events. */
  byEvent: Record<string, number>;
}

export interface LogsFile {
  kind: "file";
  total: number;
  path: string;
}

export type LogsResult = LogsPage | LogsSummary | LogsFile;

export class LogsQueryError extends Error {
  override name = "LogsQueryError";
}

const DEFAULT_FIELDS = ["time", "level", "event", "component", "body"];

function matches(record: DecodedRecord, query: LogsQuery): boolean {
  if (query.since !== undefined && record.time < query.since) {
    return false;
  }
  if (query.until !== undefined && record.time > query.until) {
    return false;
  }
  if (query.level !== undefined && LEVELS.indexOf(record.level) < LEVELS.indexOf(query.level)) {
    return false;
  }
  const component = record.attributes.component;
  if (query.components !== undefined && query.components.length > 0) {
    if (typeof component !== "string" || !query.components.includes(component)) {
      return false;
    }
  }
  if (query.events !== undefined && query.events.length > 0) {
    if (record.event === undefined || !query.events.some((e) => record.event?.startsWith(e))) {
      return false;
    }
  }
  for (const [key, attribute] of Object.entries(ID_ATTRIBUTES)) {
    const wanted = query.ids?.[key as keyof typeof ID_ATTRIBUTES];
    if (wanted !== undefined && String(record.attributes[attribute]) !== String(wanted)) {
      return false;
    }
  }
  if (query.text !== undefined && query.text !== "") {
    if (!record.body.toLowerCase().includes(query.text.toLowerCase())) {
      return false;
    }
  }
  return true;
}

/** A record reduced to the chosen fields. */
export function project(
  record: DecodedRecord,
  fields: readonly string[] = DEFAULT_FIELDS,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field === "time") {
      out.time = new Date(record.time).toISOString();
    } else if (field === "level") {
      out.level = record.level;
    } else if (field === "event") {
      if (record.event !== undefined) {
        out.event = record.event;
      }
    } else if (field === "body") {
      out.body = record.body;
    } else if (field === "attributes") {
      const { component: _, ...rest } = record.attributes;
      if (Object.keys(rest).length > 0) {
        out.attributes = rest;
      }
    } else if (record.attributes[field] !== undefined) {
      out[field] = record.attributes[field];
    }
  }
  return out;
}

async function* readRecords(files: readonly string[]): AsyncGenerator<DecodedRecord> {
  for (const file of files) {
    if (!existsSync(file)) {
      continue;
    }
    const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
    for await (const line of lines) {
      if (line === "") {
        continue;
      }
      const record = decodeLogLine(line);
      if (record !== undefined) {
        yield record;
      }
    }
  }
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString("base64url");
}

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor === "") {
    return 0;
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown };
    if (typeof parsed.o === "number" && Number.isSafeInteger(parsed.o) && parsed.o >= 0) {
      return parsed.o;
    }
  } catch {
    // Fall through.
  }
  throw new LogsQueryError("cursor is not one this tool returned");
}

/** Runs a query over a log's files (oldest first). */
export async function queryLogs(
  files: readonly string[],
  query: LogsQuery,
  options: { bot: string; now?: () => number } = { bot: "bot" },
): Promise<LogsResult> {
  const mode = query.mode ?? "records";
  if (mode === "summary") {
    const summary: LogsSummary = {
      kind: "summary",
      total: 0,
      byLevel: {},
      byComponent: {},
      byEvent: {},
    };
    const events: Record<string, number> = {};
    for await (const record of readRecords(files)) {
      if (!matches(record, query)) {
        continue;
      }
      summary.total++;
      const time = new Date(record.time).toISOString();
      summary.first ??= time;
      summary.last = time;
      summary.byLevel[record.level] = (summary.byLevel[record.level] ?? 0) + 1;
      const component = String(record.attributes.component ?? "(none)");
      summary.byComponent[component] = (summary.byComponent[component] ?? 0) + 1;
      const event = record.event ?? "(free text)";
      events[event] = (events[event] ?? 0) + 1;
    }
    summary.byEvent = Object.fromEntries(
      Object.entries(events)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20),
    );
    return summary;
  }
  if (mode === "file") {
    if (query.toDir === undefined || !path.isAbsolute(query.toDir)) {
      throw new LogsQueryError(
        "file mode needs to_dir: the absolute path of an existing directory",
      );
    }
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(query.toDir);
    } catch {
      throw new LogsQueryError(`${query.toDir} does not exist`);
    }
    if (!info.isDirectory()) {
      throw new LogsQueryError(`${query.toDir} is not a directory`);
    }
    const stamp = new Date((options.now ?? Date.now)()).toISOString().replace(/[:.]/g, "-");
    const file = path.join(query.toDir, `teleclaude-${options.bot}-logs-${stamp}.jsonl`);
    const lines: string[] = [];
    for await (const record of readRecords(files)) {
      if (matches(record, query)) {
        lines.push(
          JSON.stringify(project(record, query.fields ?? [...DEFAULT_FIELDS, "attributes"])),
        );
      }
    }
    writeFileSync(file, lines.length === 0 ? "" : `${lines.join("\n")}\n`, { mode: 0o600 });
    return { kind: "file", total: lines.length, path: file };
  }

  const limit = Math.max(1, Math.min(query.limit ?? 20, MAX_PAGE_RECORDS));
  const offset = decodeCursor(query.cursor);
  const fields = query.fields ?? DEFAULT_FIELDS;
  const newest = (query.order ?? "newest") === "newest";
  let total = 0;
  // Oldest first: keep the page in order. Newest first: keep only the last
  // offset+limit matches in a ring, so memory stays small.
  const window: DecodedRecord[] = [];
  for await (const record of readRecords(files)) {
    if (!matches(record, query)) {
      continue;
    }
    total++;
    if (newest) {
      window.push(record);
      if (window.length > offset + limit) {
        window.shift();
      }
    } else if (total > offset && window.length < limit) {
      window.push(record);
    }
  }
  const ordered = newest ? window.slice(0, Math.max(0, window.length - offset)).reverse() : window;
  const records: Record<string, unknown>[] = [];
  let bytes = 0;
  for (const record of ordered) {
    const projected = project(record, fields);
    const size = Buffer.byteLength(JSON.stringify(projected));
    if (records.length > 0 && bytes + size > MAX_PAGE_BYTES) {
      break;
    }
    records.push(projected);
    bytes += size;
  }
  const consumed = offset + records.length;
  return {
    kind: "records",
    total,
    records,
    ...(consumed < total && { nextCursor: encodeCursor(consumed) }),
  };
}
