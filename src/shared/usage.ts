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
  const line = `${shortCount(totals.output)} out · ${shortCount(input)} in (${cached}% cached) · ${messages}`;
  const imageOutput = totals.imageOutput ?? 0;
  const imageInput = totals.imageInput ?? 0;
  // Image tokens are priced apart from text: their share, where a provider split them.
  return imageOutput + imageInput === 0
    ? line
    : `${line} · image tokens: ${shortCount(imageOutput)} out, ${shortCount(imageInput)} in`;
}

const RANGE_TEXT = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" } as const;

/** What an empty key means, for the groupings whose key may be empty. */
const EMPTY_KEY: Readonly<Record<string, string>> = {
  user: "no person (timers, watches, …)",
  runner: "no runner (not run by one, or before runners were recorded)",
  plan: "no plan (the harness's own login, or before plans were recorded)",
};

/** How a row is named: its label, else its key; an empty key says what it means. */
export function usageRowName(by: string, row: { key: string; label?: string }): string {
  if (row.label !== undefined) {
    return row.label;
  }
  return row.key === "" ? (EMPTY_KEY[by] ?? row.key) : row.key;
}

/** A usage report as plain text, for /usage and the usage tool. */
export function formatUsage(report: UsageReport): string {
  const span = report.from === report.to ? report.from : `${report.from} to ${report.to}`;
  const head = `${RANGE_TEXT[report.range]} (UTC, ${span}), by ${report.by}`;
  if (report.rows.length === 0) {
    return `${head}: nothing metered.`;
  }
  const rows = report.rows.map(
    (row: UsageRow) => `• ${usageRowName(report.by, row)}: ${usageLine(row)}`,
  );
  return [head, ...rows, `Total: ${usageLine(report.total)}`].join("\n");
}
