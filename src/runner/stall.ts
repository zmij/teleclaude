/**
 * Stall checks of the runner: a turn that waits on the model's API with
 * no output for a while, a tool call with no result for a while, a subagent
 * that shows nothing, a background command that keeps running, or a model
 * job of the session (an image job) that runs on in the switchboard after
 * its tool returned, aged as a tool call, between turns too. A subagent run in the
 * background and its calls are watched past the end of the turn that started it,
 * while the harness says background work runs. The
 * tracker only keeps times and decides, on the harness's neutral events (a
 * call's pace and command come from the harness's adapter); the conversation
 * tells the owner and acts on their choice.
 */

import type { RunnerStall } from "../shared/config.js";
import type { ToolPace } from "./harness/events.js";

/** The thresholds (`runner: stall:`), in milliseconds. */
export type StallSettings = RunnerStall;

/** How often the stall checks run while something could stall. */
export const STALL_CHECK_MS = 15_000;

/** Something that stalled, as the owner is told about it. */
export type Stall =
  | { kind: "model"; key: string; since: number }
  | {
      kind: "tool";
      key: string;
      since: number;
      name: string;
      line: string;
      /** Bash: the command, so it can be killed. */
      command?: string;
    }
  | { kind: "agent"; key: string; since: number; line: string }
  | { kind: "background"; key: string; since: number; line: string; command: string }
  | {
      kind: "job";
      key: string;
      since: number;
      line: string;
      /** The job's key, as the switchboard named it. */
      job: string;
      /** The bot whose switchboard runs it (none: the runner's own). */
      bot?: string;
      /** The switchboard can end it (Cancel). */
      cancellable: boolean;
    };

interface ToolCall {
  id: string;
  name: string;
  line: string;
  pace: ToolPace;
  startedAt: number;
  parent?: string | undefined;
  command?: string;
  background: boolean;
  /** Agent (Task) calls: the latest output of their subagent. */
  activeAt: number;
}

interface Background {
  key: string;
  line: string;
  command: string;
  startedAt: number;
}

/** A model job of the session, running in a switchboard. */
interface Job {
  key: string;
  job: string;
  line: string;
  startedAt: number;
  /** While it waits on the owner (a grant prompt): its age, standing still. */
  waitingAge?: number;
  bot?: string;
  cancellable: boolean;
}

export class StallTracker {
  readonly #settings: StallSettings;
  /** Calls of the running turn without a result, by id. */
  readonly #calls = new Map<string, ToolCall>();
  /**
   * Subagents run in the background (their Agent call's result came at once), by the call's
   * id, until the harness says their task ended.
   */
  readonly #agents = new Map<string, ToolCall>();
  /** Background commands the session started, until they are found gone. */
  readonly #background = new Map<string, Background>();
  /** The session's model jobs running in a switchboard, by their stall key. */
  readonly #jobs = new Map<string, Job>();
  /** The latest output of the main thread. */
  #activeAt = 0;
  /** While the owner is asked something, nothing ages. */
  #pausedAt: number | undefined;
  /** Stalls the owner was told about and that still hold, by key. */
  readonly #reported = new Map<string, Stall>();
  /** Stalls the owner chose to wait out: not reported again. */
  readonly #waived = new Set<string>();

  constructor(settings: StallSettings) {
    this.#settings = settings;
  }

  get settings(): StallSettings {
    return this.#settings;
  }

  /** Something came from claude: from a subagent when `parent` names its call. */
  activity(now: number, parent?: string): void {
    this.#activeAt = now;
    if (parent !== undefined) {
      const agent = this.#calls.get(parent) ?? this.#agents.get(parent);
      if (agent !== undefined) {
        agent.activeAt = now;
      }
    }
  }

  /** A message went to claude: it now waits on the model. */
  submitted(now: number): void {
    this.#activeAt = now;
  }

  /**
   * A tool call started: `pace` sets how long it may take (a subagent's own output counts
   * instead); `command` is a shell command that can be found and killed.
   */
  toolStarted(
    now: number,
    call: {
      id: string;
      name: string;
      line: string;
      pace: ToolPace;
      background: boolean;
      command?: string;
      parent?: string;
    },
  ): void {
    this.#calls.set(call.id, {
      id: call.id,
      name: call.name,
      line: call.line,
      pace: call.pace,
      startedAt: now,
      parent: call.parent,
      ...(call.command !== undefined && { command: call.command }),
      background: call.background,
      activeAt: now,
    });
    this.activity(now, call.parent);
  }

  /** A call's result came back; a background command goes on being watched. */
  toolDone(now: number, id: string): void {
    const call = this.#calls.get(id);
    this.#calls.delete(id);
    this.activity(now);
    if (call?.background === true && call.pace === "agent") {
      // Its subagent works on past the call's result: watched until its task ends.
      this.#agents.set(id, { ...call, activeAt: now });
    }
    if (call?.background === true && call.command !== undefined) {
      this.#background.set(`bg:${id}`, {
        key: `bg:${id}`,
        line: call.line,
        command: call.command,
        startedAt: call.startedAt,
      });
    }
  }

  /**
   * A model job of the session runs in a switchboard (from its tool's return), for `runningMs`
   * already: aged as a tool call until {@link jobDone}, whether or not a turn runs.
   */
  jobStarted(
    now: number,
    job: {
      job: string;
      line: string;
      runningMs: number;
      cancellable: boolean;
      bot?: string;
      /** It waits on the owner: its age stands at `runningMs` until told again without. */
      waiting?: boolean;
    },
  ): void {
    const key = `job:${job.bot ?? ""}:${job.job}`;
    const age = Math.max(0, job.runningMs);
    // Told again (its wait began or ended, a relink): the switchboard's age is the one.
    this.#jobs.set(key, {
      key,
      job: job.job,
      line: job.line,
      startedAt: now - age,
      ...(job.waiting === true && { waitingAge: age }),
      cancellable: job.cancellable,
      ...(job.bot !== undefined && { bot: job.bot }),
    });
  }

  /** A model job's result is out (or it was cancelled). */
  jobDone(job: string, bot?: string): void {
    const key = `job:${bot ?? ""}:${job}`;
    this.#jobs.delete(key);
    this.#waived.delete(key);
  }

  /** The jobs a switchboard told of (`bot`; none: the runner's own), before it tells again. */
  forgetJobs(bot?: string): void {
    for (const job of [...this.#jobs.values()]) {
      if (job.bot === bot) {
        this.jobDone(job.job, bot);
      }
    }
  }

  /**
   * The turn ended: its calls are over (background commands and jobs stay, and so do the calls
   * of subagents that run in the background: those whose Agent call is not the turn's).
   */
  turnEnded(): void {
    const foreground = new Set(
      [...this.#calls.values()].filter((call) => call.pace === "agent").map((call) => call.id),
    );
    for (const [id, call] of this.#calls) {
      if (call.parent === undefined || foreground.has(call.parent)) {
        this.#calls.delete(id);
      }
    }
    this.#pausedAt = undefined;
    for (const key of this.#waived) {
      if (!key.startsWith("bg:") && !key.startsWith("job:")) {
        this.#waived.delete(key);
      }
    }
  }

  /**
   * claude exited: its calls and background commands are gone with it. Its model jobs run on
   * in the switchboard: still watched, told of again (their notices were closed).
   */
  reset(): void {
    this.#calls.clear();
    this.#agents.clear();
    this.#background.clear();
    this.#reported.clear();
    this.#waived.clear();
    this.#pausedAt = undefined;
  }

  /** A subagent run in the background ended (its task, by the call that started it). */
  agentGone(id: string): void {
    this.#agents.delete(id);
    for (const [key, call] of this.#calls) {
      if (call.parent === id) {
        this.#calls.delete(key);
      }
    }
  }

  /** A background command was found gone (or killed). */
  backgroundGone(key: string): void {
    this.#background.delete(key);
    this.#reported.delete(key);
    this.#waived.delete(key);
  }

  /** The owner is asked something: time stops for the stall checks. */
  pause(now: number): void {
    this.#pausedAt ??= now;
  }

  /** The owner answered: what ran goes on aging from here. */
  resume(now: number): void {
    const paused = this.#pausedAt;
    if (paused === undefined) {
      return;
    }
    this.#pausedAt = undefined;
    const shift = Math.max(0, now - paused);
    this.#activeAt += shift;
    for (const call of this.#calls.values()) {
      call.startedAt += shift;
      call.activeAt += shift;
    }
  }

  /** Don't report this stall again. */
  waive(key: string): void {
    this.#waived.add(key);
  }

  /** The background commands watched: started, and not found gone yet. */
  get backgroundCount(): number {
    return this.#background.size;
  }

  /**
   * Whether anything could stall: a turn runs, background work runs (`backgroundWork`: the
   * harness says so), or background commands or jobs are watched.
   */
  watching(turnRunning: boolean, backgroundWork = false): boolean {
    return turnRunning || backgroundWork || this.#background.size > 0 || this.#jobs.size > 0;
  }

  /** Background commands past their threshold, to check whether they still run. */
  backgroundDue(now: number): Background[] {
    return [...this.#background.values()].filter(
      (bg) =>
        now - bg.startedAt >= this.#settings.background &&
        !this.#waived.has(bg.key) &&
        !this.#reported.has(bg.key),
    );
  }

  /** A background command checked and still running: reported from now on. */
  reportBackground(key: string): Stall | undefined {
    const bg = this.#background.get(key);
    if (bg === undefined) {
      return undefined;
    }
    const stall: Stall = {
      kind: "background",
      key,
      since: bg.startedAt,
      line: bg.line,
      command: bg.command,
    };
    this.#reported.set(key, stall);
    return stall;
  }

  /**
   * The stalls of the running turn: the ones that started now (to tell the
   * owner), and the ones reported before that no longer hold (to say so).
   * `running`: a turn of the owner's runs; `backgroundWork`: background work runs (its
   * subagents are checked, turn or none).
   */
  check(
    now: number,
    running: boolean,
    backgroundWork = false,
  ): { started: Stall[]; ended: Stall[] } {
    const current = new Map<string, Stall>();
    if ((running || backgroundWork) && this.#pausedAt === undefined) {
      for (const stall of this.#current(now, running)) {
        current.set(stall.key, stall);
      }
    }
    // Jobs run in the switchboard, turn or none: aged as a tool call.
    for (const job of this.#jobs.values()) {
      if ((job.waitingAge ?? now - job.startedAt) >= this.#settings.tool) {
        current.set(job.key, {
          kind: "job",
          key: job.key,
          since: job.startedAt,
          line: job.line,
          job: job.job,
          cancellable: job.cancellable,
          ...(job.bot !== undefined && { bot: job.bot }),
        });
      }
    }
    const started: Stall[] = [];
    const ended: Stall[] = [];
    for (const [key, stall] of this.#reported) {
      if (stall.kind === "background") {
        continue;
      }
      if (!current.has(key)) {
        this.#reported.delete(key);
        ended.push(stall);
      }
    }
    for (const [key, stall] of current) {
      if (this.#reported.has(key) || this.#waived.has(key)) {
        continue;
      }
      this.#reported.set(key, stall);
      started.push(stall);
    }
    return { started, ended };
  }

  /** The reported stalls that still hold, oldest first. */
  get reported(): Stall[] {
    return [...this.#reported.values()].sort((a, b) => a.since - b.since);
  }

  /**
   * What stalls now, reported or not: the turn's (`turn`: one runs) and the background
   * subagents'.
   */
  #current(now: number, turn: boolean): Stall[] {
    const out: Stall[] = [];
    const s = this.#settings;
    const agents = [
      ...(turn ? [...this.#calls.values()].filter((call) => call.pace === "agent") : []),
      ...this.#agents.values(),
    ];
    for (const call of this.#calls.values()) {
      if (call.pace === "agent" || call.background) {
        continue;
      }
      if (!turn && call.parent === undefined) {
        // Between turns only the background subagents' calls run.
        continue;
      }
      const limit = call.pace === "quick" ? s.quick : s.tool;
      if (now - call.startedAt >= limit) {
        out.push({
          kind: "tool",
          key: `tool:${call.id}`,
          since: call.startedAt,
          name: call.name,
          line: call.line,
          ...(call.command !== undefined && { command: call.command }),
        });
      }
    }
    for (const agent of agents) {
      // A subagent waiting on its own tool is that tool's stall, not its own.
      const busy = [...this.#calls.values()].some(
        (call) => call.parent === agent.id && !call.background,
      );
      if (!busy && now - agent.activeAt >= s.model) {
        out.push({
          kind: "agent",
          key: `agent:${agent.id}:${agent.activeAt}`,
          since: agent.activeAt,
          line: agent.line,
        });
      }
    }
    const mainBusy = [...this.#calls.values()].some(
      (call) => call.parent === undefined && !call.background,
    );
    if (turn && !mainBusy && now - this.#activeAt >= s.model) {
      // A new quiet spell is a new stall: waiting out one doesn't waive the next.
      out.push({ kind: "model", key: `model:${this.#activeAt}`, since: this.#activeAt });
    }
    return out;
  }
}
