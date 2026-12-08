import { type HistoryRange, MAX_HISTORY_MESSAGES } from "./protocol.js";

const UNITS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  min: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

/**
 * A point in time for history: a span back from `now` (`30m`, `90min`, `2h`,
 * `1d`, `1w`; `m` is minutes here) or an ISO 8601 time. Milliseconds since epoch.
 */
export function parseTimePoint(value: string, now: number, where: string): number {
  const span = /^\s*(\d+)\s*(s|m|min|h|d|w)\s*$/i.exec(value);
  if (span !== null) {
    const unit = UNITS[(span[2] ?? "").toLowerCase()] as number;
    return now - Number(span[1]) * unit;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    const at = Date.parse(value);
    if (!Number.isNaN(at)) {
      return at;
    }
  }
  throw new Error(`${where} must be a span such as 30m, 2h or 1d, or an ISO time`);
}

export interface HistoryOptions {
  /** What came after the latest instruction. */
  afterInstruction?: boolean | undefined;
  /** Exact message ids: a list, or comma-separated text (`3948,3949`). */
  ids?: string | readonly number[] | undefined;
  last?: string | number | undefined;
  sinceId?: string | number | undefined;
  fromId?: string | number | undefined;
  toId?: string | number | undefined;
  since?: string | undefined;
  until?: string | undefined;
}

function positive(value: string | number | undefined, name: string): number | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function idList(value: string | readonly number[] | undefined): number[] | undefined {
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
    return undefined;
  }
  const items = typeof value === "string" ? value.split(",").map((part) => part.trim()) : value;
  const ids = items.map((item) => positive(item, "ids"));
  if (ids.length > MAX_HISTORY_MESSAGES) {
    throw new Error(`ids may list at most ${MAX_HISTORY_MESSAGES} messages`);
  }
  return ids as number[];
}

/** Turns history options (one kind of range at most) into a range; none means since-instruction. */
export function historyRange(options: HistoryOptions, now = Date.now()): HistoryRange {
  const ids = idList(options.ids);
  const last = positive(options.last, "last");
  const sinceId = positive(options.sinceId, "since_id");
  const fromId = positive(options.fromId, "from_id");
  const toId = positive(options.toId, "to_id");
  const since = options.since ? options.since : undefined;
  const until = options.until ? options.until : undefined;
  const after = options.afterInstruction === true;
  const kinds = [
    after,
    ids !== undefined,
    last !== undefined,
    sinceId !== undefined,
    fromId !== undefined || toId !== undefined,
    since !== undefined || until !== undefined,
  ].filter(Boolean).length;
  if (kinds > 1) {
    throw new Error(
      "give one range: after_instruction, ids, last, since_id, from_id/to_id, or since/until",
    );
  }
  if (after) {
    return { kind: "after-instruction" };
  }
  if (ids !== undefined) {
    return { kind: "list", ids };
  }
  if (last !== undefined) {
    return { kind: "last", count: last };
  }
  if (sinceId !== undefined) {
    return { kind: "ids", from: sinceId };
  }
  if (fromId !== undefined || toId !== undefined) {
    return {
      kind: "ids",
      ...(fromId !== undefined && { from: fromId }),
      ...(toId !== undefined && { to: toId }),
    };
  }
  if (until !== undefined && since === undefined) {
    throw new Error("until needs since");
  }
  if (since !== undefined) {
    const from = parseTimePoint(since, now, "since");
    const to = until === undefined ? undefined : parseTimePoint(until, now, "until");
    return { kind: "time", from, ...(to !== undefined && { to }) };
  }
  return { kind: "since-instruction" };
}
