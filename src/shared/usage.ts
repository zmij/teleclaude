import type { UsageReport, UsageRow, UsageTotals } from "./protocol.js";

/** A token count, short: 950, 12.4k, 3.1M. */
export function shortCount(n: number): string {
  if (n < 1000) {
    return String(n);
  }
  if (n < 999_500) {
    return `${trim(n / 1000)}k`;
  }
  if (n < 999_500_000) {
    return `${trim(n / 1_000_000)}M`;
  }
  return `${trim(n / 1_000_000_000)}B`;
}

function trim(value: number): string {
  return value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}

/**
 * One line of totals: output, all input with the cached share, messages.
 * Input counts cached tokens too (read and written), as the GenAI conventions do.
 */
export function usageLine(totals: UsageTotals): string {
  const input = totals.input + totals.cacheRead + totals.cacheWrite;
  const cached = input === 0 ? 0 : Math.round((totals.cacheRead / input) * 100);
  const messages = `${totals.messages} message${totals.messages === 1 ? "" : "s"}`;
  return `${shortCount(totals.output)} out · ${shortCount(input)} in (${cached}% cached) · ${messages}`;
}

const RANGE_TEXT = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" } as const;

/** How a row is named: its label, else its key; a user row with nobody behind it says so. */
function rowName(report: UsageReport, row: UsageRow): string {
  if (row.label !== undefined) {
    return row.label;
  }
  return report.by === "user" && row.key === "" ? "no person (timers, watches, …)" : row.key;
}

/** A usage report as plain text, for /usage and the usage tool. */
export function formatUsage(report: UsageReport): string {
  const span = report.from === report.to ? report.from : `${report.from} to ${report.to}`;
  const head = `${RANGE_TEXT[report.range]} (UTC, ${span}), by ${report.by}`;
  if (report.rows.length === 0) {
    return `${head}: nothing metered.`;
  }
  const rows = report.rows.map((row: UsageRow) => `• ${rowName(report, row)}: ${usageLine(row)}`);
  return [head, ...rows, `Total: ${usageLine(report.total)}`].join("\n");
}
