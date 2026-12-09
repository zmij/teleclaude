/**
 * Pure helpers for /teleclaude status, kept apart from the plugin module so
 * they can be unit-tested (the plugin itself runs only inside Claude Code).
 */

/** "This sidecar runs another build" when its version differs from the plugin's. */
export function olderBuildHint(
  sidecar: string | undefined,
  plugin: string | undefined,
): string | undefined {
  if (sidecar === undefined || plugin === undefined || sidecar === plugin) {
    return undefined;
  }
  return `This sidecar runs build ${sidecar}, not this plugin's ${plugin}; run /teleclaude restart to switch.`;
}

/** A short duration: 42s, 5m, 3h, 2d. */
export function shortAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) {
    return `${seconds}s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** One `ctl doctor` check, as the plugin reads it. */
export interface DoctorCheckView {
  name: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  hint?: string;
  bot?: string;
}

const DOCTOR_MARK = { pass: "✓", warn: "!", fail: "✗" } as const;

/** /teleclaude doctor: the verdict, then one line per check, with how to fix the ones that aren't fine. */
export function formatDoctor(report: {
  status: "pass" | "warn" | "fail";
  checks: DoctorCheckView[];
}): string {
  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const check of report.checks) {
    counts[check.status]++;
  }
  const verdict =
    report.status === "pass"
      ? "everything checks out"
      : `${counts.fail} failed, ${counts.warn} to look at`;
  const lines = [`teleclaude doctor: ${verdict} (${report.checks.length} checks)`];
  for (const check of report.checks) {
    const what = check.bot === undefined ? check.name : `${check.name} (${check.bot})`;
    lines.push(`${DOCTOR_MARK[check.status]} ${what}: ${check.detail}`);
    if (check.hint !== undefined && check.status !== "pass") {
      lines.push(`    → ${check.hint}`);
    }
  }
  return lines.join("\n");
}
