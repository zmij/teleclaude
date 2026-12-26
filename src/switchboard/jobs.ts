/**
 * The switchboard's one clock, for two sources: the scheduled jobs of the
 * config (docs/jobs.md) and the timers sessions set at runtime, kept in the
 * store (docs/timers.md, docs/design/timers.md).
 *
 * Scheduled jobs: it wakes at the start of each
 * minute and starts the jobs whose schedule names it. A wake that comes late
 * (the process busy or stopped for a while) still starts what was due in the
 * minutes it passed over since the last one it looked at, marked late, but
 * only from the last CATCH_UP_MINUTES and once per job, its latest due minute.
 * A minute that passed while the switchboard was down, or long before a late
 * wake, is skipped: never several runs to catch up. A restart within a job's
 * minute doesn't lose the run, nor start it twice: each run is noted as it
 * starts. A job whose last run still goes skips its turn.
 *
 * Its log records (component `jobs`): `jobs.loaded` at start and
 * `job.scheduled` for each job, then
 * `job.started`, `job.finished`, `job.failed` and `job.skipped` for each run.
 * They name the job, its schedule and chat, never what its program is given.
 *
 * Timers: it also wakes when the soonest timer is due (at most an hour
 * apart, to look again), and fires every timer due by then, the earliest
 * first. Each fire is written to the store before it is delivered (a
 * one-shot removed, a recurring one advanced to its next minute), so a crash
 * in between loses that fire rather than repeating it. What came due while
 * the switchboard was down fires once when it starts, marked late: a
 * recurring timer once, not once per missed minute, then on its schedule
 * from the next minute. Their records sit beside the jobs': `timers.loaded`,
 * `timer.fired` (and `timer.failed` when delivering it threw).
 */

import type { JobView } from "../shared/jobs.js";
import { matches, nextDue, parseSchedule, type Schedule } from "../shared/schedule.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { RunOutcome } from "./code-commands.js";
import type { JobRunRecord } from "./job-store.js";
import type { TimerRecord, TimerStore } from "./timer-store.js";

const MINUTE_MS = 60_000;
/**
 * A wake that comes late still starts a job due in the minutes it passed over, back to this
 * many before its own minute; older ones are skipped, so a long stop doesn't make up for them.
 * Small on purpose: it is there for a wake a little late, not for a machine that slept.
 * TODO(zmij): confirm the bound (5 minutes).
 */
export const CATCH_UP_MINUTES = 5;
/** A timer that fires this long after it was due, or later, is late. */
export const LATE_MS = MINUTE_MS;
/** With timers, the clock looks again at least this often (a far timer, a changed clock). */
const MAX_SLEEP_MS = 60 * MINUTE_MS;

/** How a timer fired. */
export interface TimerFire {
  scheduledFor: number;
  firedAt: number;
  late: boolean;
  /** A recurring timer: when it fires next (none: its schedule has no more). */
  next?: number;
}

/** The timers set at runtime (docs/timers.md): the store, and what delivers one that fired. */
export interface TimerSource {
  store: Pick<TimerStore, "due" | "next" | "advance" | "remove" | "count">;
  /**
   * Delivers a timer that fired; the store already has it advanced or
   * removed. `skipped` says why this fire went nowhere (an earlier one still
   * waits for its session).
   */
  fire: (timer: TimerRecord, fire: TimerFire) => TimerFireSkipped | void | Promise<void>;
}

/** A fire not delivered, and why. */
export interface TimerFireSkipped {
  skipped: string;
}

/** A job the clock keeps time for: the config's, or one made at runtime (`source: store`). */
export interface ClockJob {
  schedule: Schedule;
  chatId?: number;
  threadId?: number;
  /** Made at runtime and kept in the store (docs/jobs.md#jobs-made-at-runtime). */
  source?: "store";
  /** A store job's program (`job:<name>`), and who made it, for `jobs`. */
  program?: string;
  madeBy?: string;
  /** Whose it is (`ownerKey`); unset: the operator's. Whether it runs outside the jail. */
  owner?: string;
  unjailed?: boolean;
  /** When it was made or last changed (ms): no turn due before then runs. */
  since?: number;
}

export interface JobClockDeps {
  /**
   * Each job's schedule, and the chat it posts to (for the log), by name. Read at each wake:
   * jobs made at runtime are added and removed in it (then `rescheduled`).
   */
  jobs: ReadonlyMap<string, ClockJob>;
  /** Runs a job for the minute that started at `scheduled`; resolves once it ended. */
  run: (name: string, scheduled: number) => Promise<RunOutcome>;
  /** The minute (its start) each job last ran for, kept across restarts. */
  runs: {
    lastRun: (name: string) => number | undefined;
    started: (name: string, due: number, at?: number) => void;
    /** How a run ended (`error` when it failed), for `jobs`; none: not kept. */
    finished?: (name: string, at: number, durationMs: number, error?: string) => void;
    /** A turn skipped, and why, for `jobs`. */
    skipped?: (name: string, at: number, reason: string) => void;
    /** How the job's last run went, for `jobs`. */
    record?: (name: string) => JobRunRecord | undefined;
  };
  /** Tells the owner a job failed: once, until a run of it goes well again. */
  tellOwner: (text: string) => void;
  /** Where its records go: the switchboard's logger, component `jobs`. */
  events: Logger;
  /** The timers set at runtime, fired by the same clock; none: jobs only. */
  timers?: TimerSource;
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
  /**
   * The last minute looked at (minutes since the epoch), so a timer that fires early looks at
   * none twice, and the clock sleeps until the minute after it, never past one it hasn't seen.
   */
  #seen = 0;
  #cancel: (() => void) | undefined;
  #started = false;
  #stopped = false;
  #waking = false;

  constructor(deps: JobClockDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Runs what is due in this minute and hasn't run yet, then keeps time. */
  start(): void {
    this.#started = true;
    this.#logLoaded();
    const timers = this.#deps.timers;
    if (timers !== undefined) {
      const count = timers.store.count();
      const next = timers.store.next();
      this.#deps.events.info(
        "timers.loaded",
        count === 0 ? "no timers" : `${count} timer(s) kept`,
        { timers: count, ...(next !== undefined && { next_due: iso(next) }) },
      );
    }
    if (this.#deps.jobs.size > 0 || timers !== undefined) {
      this.#wake();
    }
  }

  /** A timer was set or cancelled: sleep again, until the soonest of what is kept now. */
  rescheduled(): void {
    if (!this.#started || this.#stopped || this.#waking) {
      return;
    }
    this.#cancel?.();
    this.#cancel = undefined;
    this.#sleep();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
  }

  /** A job made at runtime was removed: one of the same name made later starts afresh. */
  forget(name: string): void {
    this.#failing.delete(name);
  }

  /**
   * The jobs as `jobs` lists them (docs/jobs.md#listing-jobs): each one's
   * schedule, next run, last run and its outcome, last skipped turn.
   */
  list(): JobView[] {
    const now = this.#now();
    const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const views: JobView[] = [];
    for (const [name, job] of this.#deps.jobs) {
      const record = this.#deps.runs.record?.(name);
      const lastDue = record?.due ?? this.#deps.runs.lastRun(name);
      // This minute counts while its run hasn't started yet.
      const due = nextDue(job.schedule, Math.max(minute, job.since ?? 0));
      const next = due === minute && lastDue === due ? nextDue(job.schedule, due + MINUTE_MS) : due;
      const running = this.#running.has(name);
      const view: JobView = {
        name,
        schedule: job.schedule.text,
        timezone: job.schedule.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(job.chatId !== undefined && { chatId: job.chatId }),
        ...(job.threadId !== undefined && { threadId: job.threadId }),
        ...(next !== undefined && { next: iso(next) }),
        ...(this.#failing.has(name) && { failing: true }),
        ...(job.source !== undefined && { source: job.source }),
        ...(job.program !== undefined && { program: job.program }),
        ...(job.madeBy !== undefined && { madeBy: job.madeBy }),
        ...(job.owner !== undefined && { owner: job.owner }),
        ...(job.unjailed !== undefined && { unjailed: job.unjailed }),
      };
      if (lastDue !== undefined) {
        view.last = {
          scheduled: iso(lastDue),
          ...(record?.startedAt !== undefined && { started: iso(record.startedAt) }),
          ...(record?.finishedAt !== undefined && { finished: iso(record.finishedAt) }),
          ...(record?.durationMs !== undefined && { durationMs: record.durationMs }),
          outcome: running ? "running" : (record?.outcome ?? "unknown"),
          ...(record?.error !== undefined && { error: record.error }),
        };
      }
      if (record?.skippedAt !== undefined && record.skipReason !== undefined) {
        view.skipped = { at: iso(record.skippedAt), reason: record.skipReason };
      }
      views.push(view);
    }
    return views;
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
      const due = nextDue(job.schedule, Math.max(minute, job.since ?? 0));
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
    // Config jobs: the start of the minute after the last one looked at; none, when that minute
    // began already (it began while this wake read the store, after a wake a little early).
    // Timers: the soonest one's time.
    let wait: number | undefined;
    if (this.#deps.jobs.size > 0) {
      // At most a minute, should the wall clock have gone back.
      wait = Math.min(Math.max((this.#seen + 1) * MINUTE_MS - now, 0), MINUTE_MS);
    }
    const due = this.#deps.timers?.store.next();
    if (due !== undefined) {
      const until = Math.min(Math.max(due - now, 0), MAX_SLEEP_MS);
      wait = wait === undefined ? until : Math.min(wait, until);
    }
    if (wait === undefined) {
      return;
    }
    this.#cancel = (this.#deps.setTimer ?? systemTimer)(wait, () => {
      this.#cancel = undefined;
      this.#wake();
    });
  }

  #wake(): void {
    if (this.#stopped) {
      return;
    }
    const minute = Math.floor(this.#now() / MINUTE_MS);
    if (minute > this.#seen) {
      // The minutes not looked at yet: at start this one only; later, those since the last
      // one looked at, back to CATCH_UP_MINUTES before this one.
      const from = this.#seen === 0 ? minute : Math.max(this.#seen + 1, minute - CATCH_UP_MINUTES);
      this.#seen = minute;
      for (const [name, job] of this.#deps.jobs) {
        const due = this.#latestDue(job.schedule, from, minute);
        // A job made (or changed) at runtime has no turns from before it was.
        if (due === undefined || (job.since !== undefined && due < job.since)) {
          continue;
        }
        const last = this.#deps.runs.lastRun(name);
        if (last !== undefined && last >= due) {
          this.#deps.runs.skipped?.(name, this.#now(), "already_started");
          this.#deps.events.info(
            "job.skipped",
            `job ${name}: its run for this minute had started before; not again`,
            { job: name, scheduled: iso(due), reason: "already_started" },
          );
          continue;
        }
        void this.#run(name, due, due < minute * MINUTE_MS);
      }
    }
    this.#fireTimers();
    this.#sleep();
  }

  /** The start of the latest minute from `from` to `to` (minutes) that the schedule names. */
  #latestDue(schedule: Schedule, from: number, to: number): number | undefined {
    for (let minute = to; minute >= from; minute--) {
      if (matches(schedule, minute * MINUTE_MS)) {
        return minute * MINUTE_MS;
      }
    }
    return undefined;
  }

  /** Fires every timer due by now, the earliest first. */
  #fireTimers(): void {
    const timers = this.#deps.timers;
    if (timers === undefined) {
      return;
    }
    this.#waking = true;
    try {
      const now = this.#now();
      for (const timer of timers.store.due(now)) {
        this.#fireTimer(timers, timer, now);
      }
    } catch (error) {
      this.#deps.events.error("timers.failed", `firing timers failed: ${(error as Error).message}`);
    } finally {
      this.#waking = false;
    }
  }

  #fireTimer(timers: TimerSource, timer: TimerRecord, now: number): void {
    const { when } = timer.spec;
    let next: number | undefined;
    if ("cron" in when) {
      // From the minute after this one: never twice in a minute, never each missed one.
      const schedule = parseSchedule(when.cron, when.timezone);
      next = nextDue(schedule, (Math.floor(now / MINUTE_MS) + 1) * MINUTE_MS);
      if (next === undefined) {
        timers.store.remove(timer.id);
      } else {
        timers.store.advance(timer.id, next, now);
      }
    } else {
      timers.store.remove(timer.id);
    }
    const late = now - timer.due >= LATE_MS;
    this.#deps.events.info("timer.fired", `timer ${timer.id} fired${late ? ", late" : ""}`, {
      timer: timer.id,
      ...(timer.name !== undefined && { name: timer.name }),
      setter: timer.setter,
      scheduled: iso(timer.due),
      ...(late && { late: true }),
      ...(next !== undefined && { next_due: iso(next) }),
    });
    const fire: TimerFire = {
      scheduledFor: timer.due,
      firedAt: now,
      late,
      ...(next !== undefined && { next }),
    };
    const failed = (error: unknown): void =>
      this.#deps.events.warn(
        "timer.failed",
        `delivering timer ${timer.id} failed: ${(error as Error).message}`,
        { timer: timer.id, setter: timer.setter },
      );
    try {
      const done = timers.fire(timer, fire);
      if (done instanceof Promise) {
        done.catch(failed);
      } else if (done) {
        this.#deps.events.info("timer.skipped", `timer ${timer.id} skipped: ${done.skipped}`, {
          timer: timer.id,
          setter: timer.setter,
          scheduled: iso(timer.due),
          reason: done.skipped,
        });
      }
    } catch (error) {
      failed(error);
    }
  }

  /** `late`: its minute is over, passed over by a wake that came late. */
  async #run(name: string, scheduled: number, late = false): Promise<void> {
    if (this.#running.has(name)) {
      this.#deps.runs.skipped?.(name, this.#now(), "still_running");
      this.#deps.events.warn(
        "job.skipped",
        `job ${name}: its last run still goes; this turn is skipped`,
        { job: name, scheduled: iso(scheduled), reason: "still_running" },
      );
      return;
    }
    this.#running.add(name);
    const startedAt = this.#now();
    this.#deps.events.info("job.started", `job ${name} started${late ? ", late" : ""}`, {
      job: name,
      scheduled: iso(scheduled),
      ...(late && { late: true }),
    });
    let problem: string | undefined;
    try {
      this.#deps.runs.started(name, scheduled, startedAt);
      const outcome = await this.#deps.run(name, scheduled);
      problem = outcome.ok ? outcome.error : outcome.refused;
    } catch (error) {
      problem = (error as Error).message;
    } finally {
      this.#running.delete(name);
    }
    const finishedAt = this.#now();
    const attributes = {
      job: name,
      scheduled: iso(scheduled),
      duration_ms: finishedAt - startedAt,
    };
    try {
      this.#deps.runs.finished?.(name, finishedAt, finishedAt - startedAt, problem);
    } catch (error) {
      this.#deps.events.warn("job.record_failed", `job ${name}: keeping how it went failed`, {
        job: name,
        error: (error as Error).message,
      });
    }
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
