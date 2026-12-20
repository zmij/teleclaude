import type { UsageRange } from "./protocol.js";
import { shortCount } from "./usage.js";

/**
 * The images view of `/usage` and the `usage` tool (docs/design/model-tools.md#metering): the
 * bot's image calls over a range, grouped by the person behind them, the caller (a session or an
 * app), the model or the day.
 */

/** How an images report groups its rows. */
export type ImageUsageBy = "user" | "session" | "model" | "day";
export const IMAGE_USAGE_BYS: readonly ImageUsageBy[] = ["user", "session", "model", "day"];

export interface ImageUsageTotals {
  calls: number;
  images: number;
  /** Calls that edited given images. */
  edits: number;
  denials: number;
  /** The provider refused the prompt (its content policy). */
  refusals: number;
  failures: number;
  /** What the provider reported spending, summed by name (tokens, credits). */
  spent: Record<string, number>;
}

export interface ImageUsageRow extends ImageUsageTotals {
  /** The person (a Telegram id; empty: nobody), the caller (`session <name>`, `app <id>`), the model or the day. */
  key: string;
  /** How the row is shown, when not its key (a person's name). */
  label?: string;
}

/** The bot's image roll-up over a range. */
export interface ImageUsageReport {
  range: UsageRange;
  by: ImageUsageBy;
  /** First and last day covered (UTC, YYYY-MM-DD). */
  from: string;
  to: string;
  rows: ImageUsageRow[];
  total: ImageUsageTotals;
}

const RANGE_TEXT = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" } as const;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** One line of totals: calls, images (edits), denials, refusals, failures, what was spent. */
export function imageUsageLine(totals: ImageUsageTotals): string {
  const parts = [
    plural(totals.calls, "call"),
    `${plural(totals.images, "image")}${totals.edits > 0 ? ` (${plural(totals.edits, "edit")})` : ""}`,
  ];
  if (totals.denials > 0) {
    parts.push(`${totals.denials} denied`);
  }
  if (totals.refusals > 0) {
    parts.push(`${totals.refusals} refused`);
  }
  if (totals.failures > 0) {
    parts.push(`${totals.failures} failed`);
  }
  const spent = Object.entries(totals.spent).sort(([a], [b]) => a.localeCompare(b));
  if (spent.length > 0) {
    parts.push(`spent ${spent.map(([name, value]) => `${name} ${shortCount(value)}`).join(", ")}`);
  }
  return parts.join(" · ");
}

/** An images report as plain text, for /usage and the usage tool. */
export function formatImageUsage(report: ImageUsageReport): string {
  const span = report.from === report.to ? report.from : `${report.from} to ${report.to}`;
  const head = `Images: ${RANGE_TEXT[report.range]} (UTC, ${span}), by ${report.by}`;
  if (report.rows.length === 0) {
    return `${head}: no image calls.`;
  }
  const rows = report.rows.map((row) => {
    const name =
      row.label ??
      (report.by === "user" && row.key === "" ? "no person (timers, watches, …)" : row.key);
    return `• ${name}: ${imageUsageLine(row)}`;
  });
  return [head, ...rows, `Total: ${imageUsageLine(report.total)}`].join("\n");
}
