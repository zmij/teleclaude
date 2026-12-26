/**
 * The bot's scheduled jobs as `jobs` lists them (docs/jobs.md#listing-jobs):
 * the request's reply, `/jobs`, the plugin's `jobs` tool and
 * `teleclaude jobs` all show this.
 */

/** How a job's last run went. */
export interface JobLastRun {
  /** When it was due (ISO), and when it started and ended, if known. */
  scheduled: string;
  started?: string;
  finished?: string;
  durationMs?: number;
  /** ok or failed once it ended; running while it goes; unknown if it never said. */
  outcome: "ok" | "failed" | "running" | "unknown";
  error?: string;
}

/** One scheduled job. */
export interface JobView {
  name: string;
  /** The schedule as configured, and the timezone it is read in. */
  schedule: string;
  timezone: string;
  /** Where it posts (chat id, thread), if not the owner's chat. */
  chatId?: number;
  threadId?: number;
  /** When it runs next (ISO); none: its schedule names no further minute. */
  next?: string;
  last?: JobLastRun;
  /** The last turn it skipped (ISO), and why. */
  skipped?: { at: string; reason: string };
  /** Its latest run failed: the owner was told, and hears again only after a good run. */
  failing?: boolean;
  /**
   * A job made at runtime and kept in the store (docs/jobs.md#jobs-made-at-runtime); unset: the
   * config's.
   */
  source?: "store";
  /** A store job's program (`job:<name>`, `command:<name>`), and who made or last changed it. */
  program?: string;
  madeBy?: string;
  /** Whose it is (`operator`, `user:<name>`, `sandbox:<profile>`); unset: the operator's. */
  owner?: string;
  /** Whether it runs outside the jail (docs/jobs.md#owners-and-the-jail). */
  unjailed?: boolean;
  /** Why it doesn't run: it waits for a jail, or (made at runtime) the config took its name. */
  problem?: string;
}

export interface JobsReport {
  jobs: JobView[];
  /** What a create, update or remove did, in a sentence. */
  changed?: string;
}

const SKIP_REASONS: Record<string, string> = {
  still_running: "its last run still went",
  already_started: "its run for that minute had started before a restart",
};

function when(iso: string): string {
  return iso.replace("T", " ").replace(/:\d\d\.\d+Z$|:\d\dZ$/, " UTC");
}

function duration(ms: number): string {
  if (ms < 1000) {
    return `${ms} ms`;
  }
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${Math.round(seconds - minutes * 60)} s`;
}

/** The report as text: one block per job. */
export function formatJobsReport(report: JobsReport): string {
  const changed = report.changed === undefined ? [] : [report.changed];
  if (report.jobs.length === 0) {
    return [
      ...changed,
      "No scheduled jobs (jobs: in the bot's config, or made with the jobs tool; see docs/jobs.md).",
    ].join("\n");
  }
  const blocks = report.jobs.map((job) => {
    const lines = [`• ${job.name}: ${job.schedule} (${job.timezone})`];
    if (job.source === "store") {
      lines.push(
        `  made at runtime${job.madeBy === undefined ? "" : ` by ${job.madeBy}`}, runs ${job.program ?? "?"}`,
      );
    }
    if (job.owner !== undefined && job.owner !== "operator") {
      lines.push(`  owner: ${job.owner}`);
    }
    if (job.unjailed !== undefined) {
      lines.push(`  ${job.unjailed ? "unjailed: runs outside the jail" : "jailed"}`);
    }
    if (job.problem !== undefined) {
      lines.push(`  not running: ${job.problem}`);
    }
    if (job.chatId !== undefined) {
      lines.push(
        `  posts to chat ${job.chatId}${job.threadId === undefined ? "" : `, topic ${job.threadId}`}`,
      );
    }
    lines.push(`  next: ${job.next === undefined ? "none" : when(job.next)}`);
    const last = job.last;
    if (last === undefined) {
      lines.push("  last: never ran");
    } else {
      const at = when(last.started ?? last.scheduled);
      const took = last.durationMs === undefined ? "" : `, took ${duration(last.durationMs)}`;
      const outcome =
        last.outcome === "ok"
          ? "ok"
          : last.outcome === "failed"
            ? `failed: ${last.error ?? "no reason given"}`
            : last.outcome === "running"
              ? "still running"
              : "outcome not recorded";
      lines.push(`  last: ${at}, ${outcome}${took}`);
    }
    if (job.skipped !== undefined) {
      lines.push(
        `  last skipped: ${when(job.skipped.at)} (${SKIP_REASONS[job.skipped.reason] ?? job.skipped.reason})`,
      );
    }
    if (job.failing === true) {
      lines.push("  failing: you were told; you hear again after a run goes well");
    }
    return lines.join("\n");
  });
  return [...changed, `Scheduled jobs (${report.jobs.length}):`, ...blocks].join("\n");
}
