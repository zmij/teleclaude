import type { BudgetFact } from "../shared/budget.js";
import type { DirSizeResult } from "../shared/measure-facts.js";
import type { DirSizeFact, DiskFact, LoadFact, PeriodicFacts } from "../shared/session-facts.js";

/**
 * The bridge's periodic facts (docs/design/session-metadata.md): it measures
 * the load and the free disk every `everyMs`, the session directory's size
 * every `dirSizeEveryMs` (the expensive one), the account's budget at start,
 * at attach and every `budgetEveryMs` (when it has a way to read it), and
 * reports the latest of each to the switchboard: when it registers, when the
 * session attaches, and after each measurement.
 */

export interface FactsMeasurer {
  load(now: number): LoadFact;
  disk(now: number): Promise<DiskFact>;
  dirSize(signal: AbortSignal): Promise<DirSizeResult>;
  /** The account's subscription budget (src/bridge/budget.ts); absent for a session without one. */
  budget?: () => Promise<BudgetFact | undefined>;
}

export interface FactsReporterOptions {
  measure: FactsMeasurer;
  everyMs: number;
  dirSizeEveryMs: number;
  /** How often the budget is read (with `measure.budget`). */
  budgetEveryMs?: number;
  /** Sends the facts over the bridge's connection; rejects when that fails. */
  send?: (facts: PeriodicFacts) => Promise<void>;
  log: (line: string) => void;
  clock?: () => number;
}

export class FactsReporter {
  readonly #options: FactsReporterOptions;
  readonly #clock: () => number;
  readonly #stop = new AbortController();
  #send: ((facts: PeriodicFacts) => Promise<void>) | undefined;
  #load: LoadFact | undefined;
  #disk: DiskFact | undefined;
  #dirSize: DirSizeFact | undefined;
  #budget: BudgetFact | undefined;
  #readingBudget = false;
  #timers: ReturnType<typeof setTimeout>[] = [];
  #counting = false;
  /** The last measuring failure logged, so a lasting one is logged once. */
  #lastFailure: string | undefined;

  constructor(options: FactsReporterOptions) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    this.#send = options.send;
  }

  /** The latest facts, as they would be sent. */
  get facts(): PeriodicFacts {
    return {
      ...(this.#load !== undefined && { load: this.#load }),
      ...(this.#disk !== undefined && { disk: this.#disk }),
      ...(this.#dirSize !== undefined && { dirSize: this.#dirSize }),
      ...(this.#budget !== undefined && { budget: this.#budget }),
    };
  }

  /** Starts measuring: everything now, then on the intervals. */
  start(): void {
    void this.#measureQuick().then(() => this.#report());
    void this.#countDir();
    this.#every(this.#options.everyMs, async () => {
      await this.#measureQuick();
      await this.#report();
    });
    this.#every(this.#options.dirSizeEveryMs, () => this.#countDir());
    if (this.#options.measure.budget !== undefined) {
      void this.#readBudget();
      this.#every(this.#options.budgetEveryMs ?? 15 * 60 * 1000, () => this.#readBudget());
    }
  }

  stop(): void {
    this.#stop.abort();
    for (const timer of this.#timers) {
      clearInterval(timer);
    }
    this.#timers = [];
  }

  /** The bridge (re)registered: sends what it has over the new connection. */
  async connected(send: (facts: PeriodicFacts) => Promise<void>): Promise<void> {
    this.#send = send;
    await this.#report();
  }

  /** The session attached: measures the quick facts (and the budget) afresh and reports them. */
  async attached(): Promise<void> {
    await this.#measureQuick();
    await this.#report();
    await this.#readBudget();
  }

  #every(ms: number, run: () => Promise<void>): void {
    const timer = setInterval(() => void run(), ms);
    timer.unref?.();
    this.#timers.push(timer);
  }

  async #measureQuick(): Promise<void> {
    const now = this.#clock();
    try {
      this.#load = this.#options.measure.load(now);
    } catch (error) {
      this.#failed(`the load could not be read: ${(error as Error).message}`);
    }
    try {
      this.#disk = await this.#options.measure.disk(now);
    } catch (error) {
      this.#failed(`the free disk could not be read: ${(error as Error).message}`);
    }
  }

  async #countDir(): Promise<void> {
    if (this.#counting || this.#stop.signal.aborted) {
      return;
    }
    this.#counting = true;
    try {
      const result = await this.#options.measure.dirSize(this.#stop.signal);
      if (this.#stop.signal.aborted) {
        return;
      }
      if (result.timedOut || result.unreadable > 0) {
        this.#options.log(
          `the session directory's size is a lower bound: ${[
            result.timedOut ? "the count ran out of time" : undefined,
            result.unreadable > 0 ? `${result.unreadable} entries could not be read` : undefined,
          ]
            .filter((part) => part !== undefined)
            .join(", ")}`,
        );
      }
      this.#dirSize = { bytes: result.bytes, complete: result.complete, at: result.at };
      await this.#report();
    } catch (error) {
      this.#failed(`the session directory could not be measured: ${(error as Error).message}`);
    } finally {
      this.#counting = false;
    }
  }

  /** Reads the budget (a cached reading while it is fresh) and reports it when it changed. */
  async #readBudget(): Promise<void> {
    const read = this.#options.measure.budget;
    if (read === undefined || this.#readingBudget || this.#stop.signal.aborted) {
      return;
    }
    this.#readingBudget = true;
    try {
      const budget = await read();
      if (budget === undefined || this.#stop.signal.aborted) {
        return;
      }
      const changed = JSON.stringify(budget) !== JSON.stringify(this.#budget);
      this.#budget = budget;
      if (changed) {
        await this.#report();
      }
    } catch (error) {
      this.#failed(`the budget could not be read: ${(error as Error).message}`);
    } finally {
      this.#readingBudget = false;
    }
  }

  async #report(): Promise<void> {
    const facts = this.facts;
    if (this.#send === undefined || Object.keys(facts).length === 0) {
      return;
    }
    try {
      await this.#send(facts);
    } catch (error) {
      // Not registered or the connection dropped: the next report carries them.
      this.#failed(`the facts could not be reported: ${(error as Error).message}`);
    }
  }

  #failed(line: string): void {
    if (line !== this.#lastFailure) {
      this.#lastFailure = line;
      this.#options.log(line);
    }
  }
}
