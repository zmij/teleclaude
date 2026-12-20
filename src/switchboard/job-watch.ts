import { formatSpan } from "../shared/clock.js";
import { DEFAULT_RUNNER_STALL, type RunnerConfig } from "../shared/config.js";

/**
 * The switchboard's watch on model jobs that no session's runner watches
 * (docs/design/model-tools.md#hangs): an app's image job, a provider's health check. It is the
 * runner's stall check for a tool call (src/runner/stall.ts), with the bot's own thresholds:
 * past `runner.stall.tool`, the owner is told once, in a silent message in their private chat,
 * with the job's button (Cancel) and Keep waiting. The notice ends nothing by itself; when the
 * job ends, it says so and loses its buttons.
 */

/** Callback data of the watch's buttons: `xj:<extension>:<n>:<choice>` (not an extension's own). */
export const JOB_BUTTON_PREFIX = "xj:";

/** The `tool` threshold a bot's config gives (the runner's default without `runner:`); false: off. */
export function jobStallMs(runner: RunnerConfig | undefined): number | false {
  if (runner === undefined) {
    return DEFAULT_RUNNER_STALL.tool;
  }
  return runner.stall === false ? false : runner.stall.tool;
}

export interface JobNoticeButton {
  text: string;
  data: string;
}

export interface JobWatcherDeps {
  /** Whose buttons these are (the extension's name, in their callback data). */
  owner: string;
  /** The threshold for a job starting now: ms, or false (not watched). */
  thresholdMs: () => number | false;
  /** Sends the owner a silent notice; resolves its message id. */
  send: (text: string, buttons: JobNoticeButton[][]) => Promise<number | undefined>;
  /** Edits a notice, its buttons gone (none given) or replaced. */
  edit: (messageId: number, text: string, buttons?: JobNoticeButton[][]) => Promise<void>;
  log: (event: string, message: string, attributes: Record<string, string | number>) => void;
  now?: () => number;
}

/** A job to watch. */
export interface WatchJob {
  id: string;
  line: string;
  cancel?: { text: string; run: () => void };
}

/** A watched job's handle: `end` when over; `pause` and `resume` around a wait on the owner. */
export interface JobWatchHandle {
  end: () => void;
  pause: () => void;
  resume: () => void;
}

interface Watched {
  n: number;
  job: WatchJob;
  /** When it started, moved on by the time it was paused: its age is `now - since`. */
  since: number;
  threshold: number;
  /** While the owner is asked (the grant prompt): its clock is stopped. */
  pausedAt?: number | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
  /** The notice, once sent (its id once Telegram answered). */
  notice?: { id?: number; sent: Promise<void> };
  /** The owner pressed one of its buttons. */
  acted: boolean;
}

export class JobWatcher {
  readonly #deps: JobWatcherDeps;
  readonly #now: () => number;
  #next = 1;
  /** Jobs watched and not over, by their number. */
  readonly #jobs = new Map<number, Watched>();

  constructor(deps: JobWatcherDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Jobs watched now. */
  get size(): number {
    return this.#jobs.size;
  }

  /**
   * Watches a job until `end`. While it is paused (it waits on the owner's answer) its age
   * doesn't grow; it goes on from where it was on `resume`.
   */
  watch(job: WatchJob): JobWatchHandle {
    const threshold = this.#deps.thresholdMs();
    if (threshold === false) {
      return { end: () => {}, pause: () => {}, resume: () => {} };
    }
    const watched: Watched = {
      n: this.#next++,
      job,
      since: this.#now(),
      threshold,
      acted: false,
    };
    this.#jobs.set(watched.n, watched);
    watched.timer = setTimeout(() => this.#stalled(watched), threshold);
    return {
      end: () => this.#end(watched),
      pause: () => this.#pause(watched),
      resume: () => this.#resume(watched),
    };
  }

  #pause(watched: Watched): void {
    if (!this.#jobs.has(watched.n) || watched.pausedAt !== undefined) {
      return;
    }
    watched.pausedAt = this.#now();
    if (watched.timer !== undefined) {
      clearTimeout(watched.timer);
      watched.timer = undefined;
    }
  }

  #resume(watched: Watched): void {
    const pausedAt = watched.pausedAt;
    if (!this.#jobs.has(watched.n) || pausedAt === undefined) {
      return;
    }
    watched.pausedAt = undefined;
    const now = this.#now();
    watched.since += Math.max(0, now - pausedAt);
    if (watched.notice === undefined) {
      const left = Math.max(0, watched.threshold - (now - watched.since));
      watched.timer = setTimeout(() => this.#stalled(watched), left);
    }
  }

  /** Every watch ends (the switchboard stops): notices lose their buttons. */
  stop(): void {
    for (const watched of [...this.#jobs.values()]) {
      this.#end(watched);
    }
  }

  /**
   * A press of one of the watch's buttons (`<n>:<choice>`, after the prefix and owner): a toast
   * for the presser.
   */
  press(data: string): string | undefined {
    const match = /^(\d+):(cancel|wait)$/.exec(data);
    const watched = match === null ? undefined : this.#jobs.get(Number(match[1]));
    if (match === null || watched === undefined || watched.acted) {
      return "That job is no longer running.";
    }
    watched.acted = true;
    const now = this.#now();
    if (match[2] === "wait") {
      this.#editNotice(watched, `${stalledText(watched, now).replace(/\.$/, "")}: waiting.`);
      return undefined;
    }
    const cancel = watched.job.cancel;
    if (cancel === undefined) {
      return undefined;
    }
    this.#deps.log("job-cancelled", "the owner cancelled a stalled job", { job: watched.job.id });
    this.#editNotice(
      watched,
      `✖ Cancelled ${watched.job.line} after ${formatSpan(now - watched.since)}.`,
    );
    cancel.run();
    return undefined;
  }

  #stalled(watched: Watched): void {
    watched.timer = undefined;
    if (!this.#jobs.has(watched.n)) {
      return;
    }
    const now = this.#now();
    this.#deps.log("job-stalled", "a model job has been running past the stall threshold", {
      job: watched.job.id,
      ms: now - watched.since,
    });
    const notice: { id?: number; sent: Promise<void> } = { sent: Promise.resolve() };
    notice.sent = this.#deps
      .send(stalledText(watched, now), this.#buttons(watched))
      .then((id) => {
        if (id !== undefined) {
          notice.id = id;
        }
      })
      .catch((error: unknown) => {
        this.#deps.log("job-notice-failed", "a stalled job's notice was not sent", {
          job: watched.job.id,
          error: (error as Error).message,
        });
      });
    watched.notice = notice;
  }

  #buttons(watched: Watched): JobNoticeButton[][] {
    const data = (choice: string) =>
      `${JOB_BUTTON_PREFIX}${this.#deps.owner}:${watched.n}:${choice}`;
    return [
      [
        ...(watched.job.cancel === undefined
          ? []
          : [{ text: watched.job.cancel.text, data: data("cancel") }]),
        { text: "⏳ Keep waiting", data: data("wait") },
      ],
    ];
  }

  #end(watched: Watched): void {
    if (!this.#jobs.delete(watched.n)) {
      return;
    }
    if (watched.timer !== undefined) {
      clearTimeout(watched.timer);
      watched.timer = undefined;
    }
    if (watched.notice !== undefined && !watched.acted) {
      const span = formatSpan(this.#now() - watched.since);
      this.#editNotice(watched, `✓ ${watched.job.line} finished after ${span}.`);
    }
  }

  #editNotice(watched: Watched, text: string): void {
    const notice = watched.notice;
    if (notice === undefined) {
      return;
    }
    void notice.sent.then(async () => {
      if (notice.id === undefined) {
        return;
      }
      try {
        await this.#deps.edit(notice.id, text);
      } catch (error) {
        this.#deps.log("job-notice-failed", "a stalled job's notice was not edited", {
          job: watched.job.id,
          error: (error as Error).message,
        });
      }
    });
  }
}

function stalledText(watched: Watched, now: number): string {
  return `⏳ ${watched.job.line} has been running for ${formatSpan(now - watched.since)}.`;
}
