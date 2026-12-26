/**
 * Jobs made at runtime (docs/jobs.md#jobs-made-at-runtime): kept in the
 * bot's store, run by the config jobs' clock (`JobClock`) under the same
 * rules, the jail's included (docs/jobs.md#owners-and-the-jail). This keeps
 * them: it reads them at start, makes, changes and removes them, and keeps the
 * clock's jobs in step (`clock`, then `changed`).
 *
 * A job has an owner, the principal that made it (`JobActor.owner`, which the
 * switchboard knows from the connection, never from the request). It runs a
 * program its owner may name, by name, never a path: the operator names the
 * config's programs; nobody else owns a program a job can run yet, so their
 * jobs are refused for want of one. It is jailed unless `unjailed`, which
 * only the operator sets (`runsUnjailed`: unset is unjailed for the
 * operator's own jobs until the jail exists); a jailed job is kept but doesn't
 * run on a host with no jail, and is listed with why. The config's jobs win
 * on names. The program, its declared chats and the bot's are checked when a
 * job is made or changed, and again at each run (`resolve`).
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
  type JobOwner,
  type JobProgram,
  type JobsAction,
  makerLabel,
  NO_JAIL,
  ownerKey,
  programLabel,
  runsUnjailed,
  StoreJobError,
  type StoreJobSpec,
} from "../shared/store-jobs.js";
import type { Logger } from "../shared/telemetry/logger.js";
import { chatDeclared } from "./code-commands.js";
import type { ClockJob } from "./jobs.js";
import type { StoredJob, StoreJobStore } from "./store-job-store.js";

export interface StoreJobsDeps {
  store: Pick<StoreJobStore, "all" | "get" | "put" | "remove">;
  /** The runs kept for jobs (`job_runs`): a removed job's are forgotten. */
  runs: { forget: (name: string) => void };
  /** Whether the config has a job of this name (it wins). */
  configHas: (name: string) => boolean;
  /** A config program's spec now (the operator's programs); none: the config has no such one. */
  programOf: (program: JobProgram) => CodeCommandSpec | undefined;
  /** Whether the bot may post in the chat (as sessions may). */
  canSendTo: (chatId: number) => boolean;
  /** The bot owner's private chat: a job's chat when it names none. */
  ownerChatId: number;
  /** The clock's jobs, which this keeps the store's in. */
  clock: Map<string, ClockJob>;
  /** The clock's jobs changed: it sleeps again. */
  changed: () => void;
  /** A job was removed: the clock forgets that it was failing. */
  removed?: (name: string) => void;
  events: Logger;
  now: () => number;
}

/**
 * Who asks: the job's owner if it makes one (`owner`), whether that is the
 * operator (the only one who unjails, and who sees and changes every job),
 * who did it (`by`), and for a program's own call (`tc.jobs`) the program,
 * which touches only the jobs that run itself.
 */
export interface JobActor {
  owner: JobOwner;
  operator: boolean;
  by: JobMaker;
  program?: JobProgram;
}

/** What a run of a store job needs, looked up now. */
export type ResolvedJob =
  | {
      code: CodeCommandSpec;
      program: JobProgram;
      owner: JobOwner;
      chatId?: number;
      threadId?: number;
    }
  | { refused: string };

const PROGRAM_GONE = (program: JobProgram): string =>
  `the config has no ${program.kind === "job" ? "job" : "code command"} ${program.name} (its program is named, never a path; see docs/jobs.md#jobs-made-at-runtime)`;

/** No principal but the operator owns a program a job can run, yet. */
const NO_PROGRAMS =
  "a job runs a program its owner may name: the bot owner's are the config's; programs of others (published into a tenant or a sandbox) can't be named by jobs yet (docs/design/program-isolation.md)";

/** A job that isn't on the clock, as `jobs` lists it: the config's jailed one, or a kept one. */
export function idleJobView(
  name: string,
  job: {
    schedule: string;
    timezone?: string;
    chatId?: number;
    threadId?: number;
    owner: JobOwner;
    unjailed: boolean;
  },
  problem: string,
  store?: { program: JobProgram; madeBy: JobMaker },
): JobView {
  return {
    name,
    schedule: job.schedule,
    timezone: job.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(job.chatId !== undefined && { chatId: job.chatId }),
    ...(job.threadId !== undefined && { threadId: job.threadId }),
    owner: ownerKey(job.owner),
    unjailed: job.unjailed,
    ...(store !== undefined && {
      source: "store" as const,
      program: programLabel(store.program),
      madeBy: makerLabel(store.madeBy),
    }),
    problem,
  };
}

const SHADOWED =
  "the config has a job of the same name, which runs instead; remove this one (and make it again under another name)";

export class StoreJobs {
  readonly #deps: StoreJobsDeps;
  /** Kept jobs off the clock, and why: the config took their name, or they wait for a jail. */
  readonly #idle = new Map<string, { job: StoredJob; problem: string }>();

  constructor(deps: StoreJobsDeps) {
    this.#deps = deps;
  }

  /** Reads the kept jobs into the clock's (before it starts). */
  load(): void {
    for (const job of this.#deps.store.all()) {
      if (this.#deps.configHas(job.name)) {
        this.#idle.set(job.name, { job, problem: SHADOWED });
        this.#deps.events.warn(
          "job.shadowed",
          `job ${job.name} made at runtime doesn't run: the config has a job of that name`,
          { job: job.name, program: programLabel(job.spec.program) },
        );
        continue;
      }
      try {
        this.#place(job);
      } catch (error) {
        this.#deps.events.warn("job.unreadable", `job ${job.name}: ${(error as Error).message}`, {
          job: job.name,
        });
      }
    }
  }

  /** The kept jobs off the clock, and why, for `jobs`. */
  idle(): JobView[] {
    return [...this.#idle.values()].map(({ job, problem }) =>
      idleJobView(
        job.name,
        { ...job.spec, owner: job.owner, unjailed: runsUnjailed(job.owner, job.spec.unjailed) },
        problem,
        { program: job.spec.program, madeBy: job.madeBy },
      ),
    );
  }

  /**
   * Makes, changes or removes a job (`list`: nothing); returns what it did, in a sentence.
   * Throws a StoreJobError saying why not.
   */
  apply(action: JobsAction, actor: JobActor): string | undefined {
    const scope = actor.program;
    const inScope = (program: JobProgram): boolean =>
      scope === undefined || (program.kind === scope.kind && program.name === scope.name);
    const outOfScope = (): StoreJobError =>
      new StoreJobError(
        `a program makes and changes only the jobs that run itself (${programLabel(scope as JobProgram)})`,
      );
    const unjailing = (spec: Partial<StoreJobSpec>): boolean =>
      spec.unjailed !== undefined && !actor.operator;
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
        if (this.#idle.has(name) || this.#deps.store.get(name) !== undefined) {
          throw new StoreJobError(`a job named ${name} exists already: choose another name`);
        }
        if (this.#deps.clock.has(name)) {
          throw new StoreJobError(`${name} is taken`);
        }
        if (!inScope(spec.program)) {
          throw outOfScope();
        }
        if (unjailing(spec)) {
          throw new StoreJobError("only the bot's owner sets unjailed on a job");
        }
        this.#check(actor.owner, spec);
        const now = this.#deps.now();
        this.#deps.store.put(name, spec, actor.owner, actor.by, now);
        // A name used before starts afresh: no runs, no failing.
        this.#deps.runs.forget(name);
        this.#deps.removed?.(name);
        const placed = this.#place({
          name,
          spec,
          owner: actor.owner,
          madeBy: actor.by,
          createdAt: now,
          updatedAt: now,
        });
        this.#deps.changed();
        this.#log("job.made", name, spec, actor);
        return `Made job ${name}: ${spec.schedule}, runs ${programLabel(spec.program)}${placed ? "" : `; it doesn't run yet: ${NO_JAIL}`}.`;
      }
      case "update": {
        const { name, patch } = action;
        const kept = this.#kept(name, actor);
        if (
          !inScope(kept.spec.program) ||
          (patch.program !== undefined && !inScope(patch.program))
        ) {
          throw outOfScope();
        }
        if (unjailing(patch)) {
          throw new StoreJobError("only the bot's owner sets unjailed on a job");
        }
        if (this.#idle.get(name)?.problem === SHADOWED) {
          throw new StoreJobError(
            `job ${name} doesn't run: the config has a job of that name; remove this one instead`,
          );
        }
        const spec = checkStoreJobSpec({ ...kept.spec, ...patch });
        // A change by anyone but the operator needs the operator's unjailing again.
        if (!actor.operator) {
          delete spec.unjailed;
        }
        this.#check(kept.owner, spec);
        const now = this.#deps.now();
        this.#deps.store.put(name, spec, kept.owner, actor.by, now);
        this.#deps.clock.delete(name);
        this.#idle.delete(name);
        const placed = this.#place({ ...kept, spec, madeBy: actor.by, updatedAt: now });
        this.#deps.changed();
        this.#log("job.changed", name, spec, actor);
        return `Changed job ${name}: ${spec.schedule}, runs ${programLabel(spec.program)}${placed ? "" : `; it doesn't run yet: ${NO_JAIL}`}.`;
      }
      case "remove": {
        const { name } = action;
        const kept = this.#kept(name, actor);
        if (!inScope(kept.spec.program)) {
          throw outOfScope();
        }
        this.#deps.store.remove(name);
        this.#idle.delete(name);
        if (this.#deps.clock.get(name)?.source === "store") {
          this.#deps.clock.delete(name);
          // The config's job of the same name keeps its runs.
          this.#deps.runs.forget(name);
          this.#deps.removed?.(name);
          this.#deps.changed();
        }
        this.#log("job.removed", name, kept.spec, actor);
        return `Removed job ${name}.`;
      }
    }
  }

  /**
   * What a run of the job needs, checked now as when it was made: jailed or not, the
   * program its owner may name still there, the chat one the bot and the program may use.
   */
  resolve(name: string): ResolvedJob {
    const job = this.#deps.store.get(name);
    if (job === undefined) {
      return { refused: `job ${name} is no longer kept` };
    }
    if (!runsUnjailed(job.owner, job.spec.unjailed)) {
      return { refused: NO_JAIL };
    }
    let code: CodeCommandSpec;
    try {
      code = this.#program(job.owner, job.spec.program);
      this.#checkChat(code, job.spec.chatId);
    } catch (error) {
      return { refused: (error as Error).message };
    }
    const { chatId, threadId } = job.spec;
    return {
      code,
      program: job.spec.program,
      owner: job.owner,
      ...(chatId !== undefined && { chatId }),
      ...(threadId !== undefined && { threadId }),
    };
  }

  /** A kept job the actor may change: its owner's, or any for the operator. */
  #kept(name: string, actor: JobActor): StoredJob {
    const kept = this.#deps.store.get(name);
    if (kept === undefined || (!actor.operator && ownerKey(kept.owner) !== ownerKey(actor.owner))) {
      throw new StoreJobError(
        this.#deps.configHas(name)
          ? `${name} is a job of the config: change it there (and restart the switchboard)`
          : `no job named ${name} of yours was made at runtime`,
      );
    }
    return kept;
  }

  /** The program the owner names: the config's, for the operator; none for anyone else yet. */
  #program(owner: JobOwner, program: JobProgram): CodeCommandSpec {
    if (owner.kind !== "operator") {
      throw new StoreJobError(NO_PROGRAMS);
    }
    const code = this.#deps.programOf(program);
    if (code === undefined) {
      throw new StoreJobError(PROGRAM_GONE(program));
    }
    return code;
  }

  /** The chat: one the bot may post in, and among the program's declared chats if it has any. */
  #checkChat(code: CodeCommandSpec, chatId: number | undefined): void {
    if (chatId !== undefined && !this.#deps.canSendTo(chatId)) {
      throw new StoreJobError(
        `the bot may not post in chat ${chatId}: a job posts to the bot owner's private chat, chats where an allowed person addressed the bot, or groups it is in`,
      );
    }
    const chats = code.capabilities?.chats;
    const chat = chatId ?? this.#deps.ownerChatId;
    if (chats !== undefined && !chatDeclared(chats, chat, this.#deps.ownerChatId)) {
      throw new StoreJobError(
        `chat ${chat} is not among the chats the program declares (capabilities.chats)`,
      );
    }
  }

  #check(owner: JobOwner, spec: StoreJobSpec): void {
    this.#checkChat(this.#program(owner, spec.program), spec.chatId);
  }

  /** Puts the job on the clock, or, jailed with no jail here, aside; whether it runs. */
  #place(job: StoredJob): boolean {
    const schedule = parseSchedule(job.spec.schedule, job.spec.timezone);
    const unjailed = runsUnjailed(job.owner, job.spec.unjailed);
    if (!unjailed) {
      this.#idle.set(job.name, { job, problem: NO_JAIL });
      return false;
    }
    this.#deps.clock.set(job.name, {
      schedule,
      ...(job.spec.chatId !== undefined && { chatId: job.spec.chatId }),
      ...(job.spec.threadId !== undefined && { threadId: job.spec.threadId }),
      source: "store",
      program: programLabel(job.spec.program),
      madeBy: makerLabel(job.madeBy),
      owner: ownerKey(job.owner),
      unjailed,
      since: job.updatedAt,
    });
    return true;
  }

  #log(event: string, name: string, spec: StoreJobSpec, actor: JobActor): void {
    const by = actor.by;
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
        unjailed: spec.unjailed,
        actor: ownerKey(actor.owner),
        by: by.kind === "session" ? by.identity : by.kind,
      },
    );
  }
}
