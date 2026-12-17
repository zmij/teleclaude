/**
 * The clock of scheduled jobs (docs/jobs.md): wakes at the start of each
 * minute and starts the jobs whose schedule names it. A minute that passed
 * while the switchboard was down, or the machine asleep, is skipped: a job
 * runs on time or not at all, never several times to catch up. A restart
 * within a job's minute doesn't lose the run, nor start it twice: each run is
 * noted as it starts. A job whose last run still goes skips its turn.
 *
 * Its log records (component `jobs`): `jobs.loaded` at start and
 * `job.scheduled` for each job, then
 * `job.started`, `job.finished`, `job.failed` and `job.skipped` for each run.
 * They name the job, its schedule and chat, never what its program is given.
 */

import { matches, nextDue, type Schedule } from "../shared/schedule.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { RunOutcome } from "./code-commands.js";

const MINUTE_MS = 60_000;

export interface JobClockDeps {
  /** Each job's schedule, and the chat it posts to (for the log), by name. */
  jobs: ReadonlyMap<string, { schedule: Schedule; chatId?: number; threadId?: number }>;
  /** Runs a job for the minute that started at `scheduled`; resolves once it ended. */
  run: (name: string, scheduled: number) => Promise<RunOutcome>;
  /** The minute (its start) each job last ran for, kept across restarts. */
  runs: {
    lastRun: (name: string) => number | undefined;
    started: (name: string, due: number) => void;
  };
  /** Tells the owner a job failed: once, until a run of it goes well again. */
  tellOwner: (text: string) => void;
  /** Where its records go: the switchboard's logger, component `jobs`. */
  events: Logger;
  now?: () => number;
  /** Calls `wake` after `ms`; returns what cancels it. */
  setTimer?: (ms: number, wake: () => void) => () => void;
}

function systemTimer(ms: number, wake: () => void): () => void {
  const timer = setTimeout(wake, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

const iso = (time: number): string => new Date(time).toISOString();

export class JobClock {
  readonly #deps: JobClockDeps;
  readonly #now: () => number;
  readonly #running = new Set<string>();
  /** Jobs whose latest run failed: the owner knows. */
  readonly #failing = new Set<string>();
  /** The last minute looked at, so a timer that fires early looks at none twice. */
  #seen = 0;
  #cancel: (() => void) | undefined;
  #stopped = false;

  constructor(deps: JobClockDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Runs what is due in this minute and hasn't run yet, then keeps time. */
  start(): void {
    this.#logLoaded();
    if (this.#deps.jobs.size > 0) {
      this.#wake();
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
  }

  #logLoaded(): void {
    const minute = Math.floor(this.#now() / MINUTE_MS) * MINUTE_MS;
    const names = [...this.#deps.jobs.keys()];
    this.#deps.events.info(
      "jobs.loaded",
      names.length === 0 ? "no scheduled jobs" : `scheduled jobs: ${names.join(", ")}`,
      { jobs: names.length },
    );
    for (const [name, job] of this.#deps.jobs) {
      // This minute counts when its run hasn't started yet: the clock starts it now.
      const due = nextDue(job.schedule, minute);
      const next =
        due === minute && this.#deps.runs.lastRun(name) === due
          ? nextDue(job.schedule, due + MINUTE_MS)
          : due;
      this.#deps.events.info("job.scheduled", `job ${name} is scheduled`, {
        job: name,
        schedule: job.schedule.text,
        timezone: job.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        chat_id: job.chatId,
        thread_id: job.threadId,
        next_due: next === undefined ? undefined : iso(next),
      });
    }
  }

  #sleep(): void {
    if (this.#stopped) {
      return;
    }
    const now = this.#now();
    const next = (Math.floor(now / MINUTE_MS) + 1) * MINUTE_MS;
    this.#cancel = (this.#deps.setTimer ?? systemTimer)(next - now, () => this.#wake());
  }

  #wake(): void {
    if (this.#stopped) {
      return;
    }
    const minute = Math.floor(this.#now() / MINUTE_MS);
    if (minute > this.#seen) {
      this.#seen = minute;
      for (const [name, job] of this.#deps.jobs) {
        const due = minute * MINUTE_MS;
        if (!matches(job.schedule, due)) {
          continue;
        }
        if (this.#deps.runs.lastRun(name) === due) {
          this.#deps.events.info(
            "job.skipped",
            `job ${name}: its run for this minute had started before; not again`,
            { job: name, scheduled: iso(due), reason: "already_started" },
          );
          continue;
        }
        void this.#run(name, due);
      }
    }
    this.#sleep();
  }

  async #run(name: string, scheduled: number): Promise<void> {
    if (this.#running.has(name)) {
      this.#deps.events.warn(
        "job.skipped",
        `job ${name}: its last run still goes; this turn is skipped`,
        { job: name, scheduled: iso(scheduled), reason: "still_running" },
      );
      return;
    }
    this.#running.add(name);
    const startedAt = this.#now();
    this.#deps.events.info("job.started", `job ${name} started`, {
      job: name,
      scheduled: iso(scheduled),
    });
    let problem: string | undefined;
    try {
      this.#deps.runs.started(name, scheduled);
      const outcome = await this.#deps.run(name, scheduled);
      problem = outcome.ok ? outcome.error : outcome.refused;
    } catch (error) {
      problem = (error as Error).message;
    } finally {
      this.#running.delete(name);
    }
    const attributes = {
      job: name,
      scheduled: iso(scheduled),
      duration_ms: this.#now() - startedAt,
    };
    if (problem === undefined) {
      this.#failing.delete(name);
      this.#deps.events.info("job.finished", `job ${name} finished`, attributes);
      return;
    }
    this.#deps.events.warn("job.failed", `job ${name} failed: ${problem}`, {
      ...attributes,
      error: problem,
    });
    if (!this.#failing.has(name) && !this.#stopped) {
      this.#failing.add(name);
      this.#deps.tellOwner(
        `The job ${name} failed: ${problem}. It keeps its schedule; you hear of it again only after a run went well.`,
      );
    }
  }
}
