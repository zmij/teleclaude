/**
 * The clock of scheduled jobs (docs/jobs.md): wakes at the start of each
 * minute and starts the jobs whose schedule names it. A minute that passed
 * while the switchboard was down, or the machine asleep, is skipped: a job
 * runs on time or not at all, never several times to catch up. A job whose
 * last run still goes skips its turn.
 */

import { matches, type Schedule } from "../shared/schedule.js";
import type { RunOutcome } from "./code-commands.js";

const MINUTE_MS = 60_000;

export interface JobClockDeps {
  /** Each job's schedule, by name. */
  jobs: ReadonlyMap<string, { schedule: Schedule }>;
  /** Runs a job for the minute that started at `scheduled`; resolves once it ended. */
  run: (name: string, scheduled: number) => Promise<RunOutcome>;
  /** Tells the owner a job failed: once, until a run of it goes well again. */
  tellOwner: (text: string) => void;
  log: (line: string) => void;
  now?: () => number;
  /** Calls `wake` after `ms`; returns what cancels it. */
  setTimer?: (ms: number, wake: () => void) => () => void;
}

function systemTimer(ms: number, wake: () => void): () => void {
  const timer = setTimeout(wake, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

export class JobClock {
  readonly #deps: JobClockDeps;
  readonly #now: () => number;
  readonly #running = new Set<string>();
  /** Jobs whose latest run failed: the owner knows. */
  readonly #failing = new Set<string>();
  /** The last minute looked at, so a timer that fires early never runs one twice. */
  #seen: number;
  #cancel: (() => void) | undefined;
  #stopped = false;

  constructor(deps: JobClockDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    // The minute it starts in is over for jobs: it may have had its run before a restart.
    this.#seen = Math.floor(this.#now() / MINUTE_MS);
  }

  start(): void {
    if (this.#deps.jobs.size > 0) {
      this.#sleep();
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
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
        if (matches(job.schedule, minute * MINUTE_MS)) {
          void this.#run(name, minute * MINUTE_MS);
        }
      }
    }
    this.#sleep();
  }

  async #run(name: string, scheduled: number): Promise<void> {
    if (this.#running.has(name)) {
      this.#deps.log(`job ${name}: its last run still goes; this turn is skipped`);
      return;
    }
    this.#running.add(name);
    let problem: string | undefined;
    try {
      const outcome = await this.#deps.run(name, scheduled);
      problem = outcome.ok ? outcome.error : outcome.refused;
    } catch (error) {
      problem = (error as Error).message;
    } finally {
      this.#running.delete(name);
    }
    if (problem === undefined) {
      this.#failing.delete(name);
      return;
    }
    this.#deps.log(`job ${name} failed: ${problem}`);
    if (!this.#failing.has(name) && !this.#stopped) {
      this.#failing.add(name);
      this.#deps.tellOwner(
        `The job ${name} failed: ${problem}. It keeps its schedule; you hear of it again only after a run went well.`,
      );
    }
  }
}
