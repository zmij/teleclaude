/**
 * Jobs made at runtime (docs/jobs.md#jobs-made-at-runtime): kept in the
 * bot's store, run by the config jobs' clock (`JobClock`) under the same
 * rules. This keeps them: it reads them at start, makes, changes and removes
 * them, and keeps the clock's jobs in step (`clock`, then `changed`).
 *
 * A job made at runtime runs a program the config already has (a job's or a
 * code command's), named, never a path: whoever makes one can't run more than
 * the owner set up. The config's jobs win: a name a config job has can't be
 * taken, and a kept job whose name the config took since doesn't run (listed,
 * with why). The program, and the chat, are checked when it is made or
 * changed, and again at each run (`resolve`).
 *
 * Records (component `jobs`): `job.made`, `job.changed`, `job.removed`, and
 * `job.shadowed` at start for one the config's job of the same name hides.
 */

import type { CodeCommandSpec } from "../shared/code-commands.js";
import type { JobView } from "../shared/jobs.js";
import { parseSchedule } from "../shared/schedule.js";
import {
  checkStoreJobSpec,
  type JobMaker,
  type JobProgram,
  type JobsAction,
  makerLabel,
  programLabel,
  StoreJobError,
  type StoreJobSpec,
} from "../shared/store-jobs.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { ClockJob } from "./jobs.js";
import type { StoredJob, StoreJobStore } from "./store-job-store.js";

export interface StoreJobsDeps {
  store: Pick<StoreJobStore, "all" | "get" | "put" | "remove">;
  /** The runs kept for jobs (`job_runs`): a removed job's are forgotten. */
  runs: { forget: (name: string) => void };
  /** Whether the config has a job of this name (it wins). */
  configHas: (name: string) => boolean;
  /** The program's spec in the config now; none: the config has no such program. */
  programOf: (program: JobProgram) => CodeCommandSpec | undefined;
  /** Whether the bot may post in the chat (as sessions may). */
  canSendTo: (chatId: number) => boolean;
  /** The clock's jobs, which this keeps the store's in. */
  clock: Map<string, ClockJob>;
  /** The clock's jobs changed: it sleeps again. */
  changed: () => void;
  /** A job was removed: the clock forgets that it was failing. */
  removed?: (name: string) => void;
  events: Logger;
  now: () => number;
}

/** What a run of a store job needs, looked up now. */
export type ResolvedJob =
  | { code: CodeCommandSpec; program: JobProgram; chatId?: number; threadId?: number }
  | { refused: string };

const PROGRAM_GONE = (program: JobProgram): string =>
  `the config has no ${program.kind === "job" ? "job" : "code command"} ${program.name} (its program is named, never a path; see docs/jobs.md#jobs-made-at-runtime)`;

export class StoreJobs {
  readonly #deps: StoreJobsDeps;
  /** Kept jobs a config job of the same name hides, found at start. */
  readonly #shadowed = new Map<string, StoredJob>();

  constructor(deps: StoreJobsDeps) {
    this.#deps = deps;
  }

  /** Reads the kept jobs into the clock's (before it starts). */
  load(): void {
    for (const job of this.#deps.store.all()) {
      if (this.#deps.configHas(job.name)) {
        this.#shadowed.set(job.name, job);
        this.#deps.events.warn(
          "job.shadowed",
          `job ${job.name} made at runtime doesn't run: the config has a job of that name`,
          { job: job.name, program: programLabel(job.spec.program) },
        );
        continue;
      }
      try {
        this.#schedule(job);
      } catch (error) {
        this.#deps.events.warn("job.unreadable", `job ${job.name}: ${(error as Error).message}`, {
          job: job.name,
        });
      }
    }
  }

  /** Whether the job of this name is one made at runtime (and runs). */
  has(name: string): boolean {
    return this.#deps.clock.get(name)?.source === "store";
  }

  /** The kept jobs that don't run (the config took their name), for `jobs`. */
  idle(): JobView[] {
    return [...this.#shadowed.values()].map((job) => ({
      name: job.name,
      schedule: job.spec.schedule,
      timezone: job.spec.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(job.spec.chatId !== undefined && { chatId: job.spec.chatId }),
      ...(job.spec.threadId !== undefined && { threadId: job.spec.threadId }),
      source: "store" as const,
      program: programLabel(job.spec.program),
      madeBy: makerLabel(job.madeBy),
      problem:
        "the config has a job of the same name, which runs instead; remove this one (and make it again under another name)",
    }));
  }

  /**
   * Makes, changes or removes a job (`list`: nothing); returns what it did, in a sentence.
   * `scope`: a program's own call (`tc.jobs`), which touches only jobs that run it.
   * Throws a StoreJobError saying why not.
   */
  apply(action: JobsAction, by: JobMaker, scope?: JobProgram): string | undefined {
    const inScope = (program: JobProgram): boolean =>
      scope === undefined || (program.kind === scope.kind && program.name === scope.name);
    const outOfScope = (): StoreJobError =>
      new StoreJobError(
        `a program makes and changes only the jobs that run itself (${programLabel(scope as JobProgram)})`,
      );
    switch (action.kind) {
      case "list":
        return undefined;
      case "create": {
        const { name, spec } = action;
        if (this.#deps.configHas(name)) {
          throw new StoreJobError(
            `the config has a job named ${name}, and the config's jobs win: choose another name`,
          );
        }
        if (this.#shadowed.has(name) || this.#deps.store.get(name) !== undefined) {
          throw new StoreJobError(`a job named ${name} exists already: update it, or remove it`);
        }
        if (this.#deps.clock.has(name)) {
          throw new StoreJobError(`${name} is taken`);
        }
        if (!inScope(spec.program)) {
          throw outOfScope();
        }
        this.#check(spec);
        const now = this.#deps.now();
        this.#deps.store.put(name, spec, by, now);
        // A name used before starts afresh: no runs, no failing.
        this.#deps.runs.forget(name);
        this.#deps.removed?.(name);
        this.#schedule({ name, spec, madeBy: by, createdAt: now, updatedAt: now });
        this.#deps.changed();
        this.#log("job.made", name, spec, by);
        return `Made job ${name}: ${spec.schedule}, runs ${programLabel(spec.program)}.`;
      }
      case "update": {
        const { name, patch } = action;
        const kept = this.#kept(name);
        if (
          !inScope(kept.spec.program) ||
          (patch.program !== undefined && !inScope(patch.program))
        ) {
          throw outOfScope();
        }
        if (this.#shadowed.has(name)) {
          throw new StoreJobError(
            `job ${name} doesn't run: the config has a job of that name; remove this one instead`,
          );
        }
        const spec = checkStoreJobSpec({ ...kept.spec, ...patch });
        this.#check(spec);
        const now = this.#deps.now();
        this.#deps.store.put(name, spec, by, now);
        this.#schedule({ ...kept, spec, madeBy: by, updatedAt: now });
        this.#deps.changed();
        this.#log("job.changed", name, spec, by);
        return `Changed job ${name}: ${spec.schedule}, runs ${programLabel(spec.program)}.`;
      }
      case "remove": {
        const { name } = action;
        const kept = this.#kept(name);
        if (!inScope(kept.spec.program)) {
          throw outOfScope();
        }
        this.#deps.store.remove(name);
        this.#shadowed.delete(name);
        if (this.#deps.clock.get(name)?.source === "store") {
          this.#deps.clock.delete(name);
          // The config's job of the same name keeps its runs.
          this.#deps.runs.forget(name);
          this.#deps.removed?.(name);
          this.#deps.changed();
        }
        this.#log("job.removed", name, kept.spec, by);
        return `Removed job ${name}.`;
      }
    }
  }

  /**
   * What a run of the job needs, checked now as it was when it was made: the
   * program still in the config, the chat one the bot may post in.
   */
  resolve(name: string): ResolvedJob {
    const job = this.#deps.store.get(name);
    if (job === undefined) {
      return { refused: `job ${name} is no longer kept` };
    }
    const code = this.#deps.programOf(job.spec.program);
    if (code === undefined) {
      return { refused: PROGRAM_GONE(job.spec.program) };
    }
    const { chatId, threadId } = job.spec;
    if (chatId !== undefined && !this.#deps.canSendTo(chatId)) {
      return { refused: `the bot may no longer post in chat ${chatId}` };
    }
    return {
      code,
      program: job.spec.program,
      ...(chatId !== undefined && { chatId }),
      ...(threadId !== undefined && { threadId }),
    };
  }

  #kept(name: string): StoredJob {
    const kept = this.#deps.store.get(name);
    if (kept === undefined) {
      throw new StoreJobError(
        this.#deps.configHas(name)
          ? `${name} is a job of the config: change it there (and restart the switchboard)`
          : `no job named ${name} was made at runtime`,
      );
    }
    return kept;
  }

  /** The program and the chat, as a run will need them. */
  #check(spec: StoreJobSpec): void {
    if (this.#deps.programOf(spec.program) === undefined) {
      throw new StoreJobError(PROGRAM_GONE(spec.program));
    }
    if (spec.chatId !== undefined && !this.#deps.canSendTo(spec.chatId)) {
      throw new StoreJobError(
        `the bot may not post in chat ${spec.chatId}: a job posts to your private chat, chats where an allowed person addressed the bot, or groups it is in`,
      );
    }
  }

  #schedule(job: StoredJob): void {
    this.#deps.clock.set(job.name, {
      schedule: parseSchedule(job.spec.schedule, job.spec.timezone),
      ...(job.spec.chatId !== undefined && { chatId: job.spec.chatId }),
      ...(job.spec.threadId !== undefined && { threadId: job.spec.threadId }),
      source: "store",
      program: programLabel(job.spec.program),
      madeBy: makerLabel(job.madeBy),
      since: job.updatedAt,
    });
  }

  #log(event: string, name: string, spec: StoreJobSpec, by: JobMaker): void {
    this.#deps.events.info(
      event,
      `job ${name}: ${event.slice("job.".length)} by ${makerLabel(by)}`,
      {
        job: name,
        schedule: spec.schedule,
        timezone: spec.timezone,
        program: programLabel(spec.program),
        chat_id: spec.chatId,
        thread_id: spec.threadId,
        by: by.kind === "session" ? by.identity : by.kind,
      },
    );
  }
}
