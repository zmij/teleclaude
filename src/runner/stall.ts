/**
 * Stall checks of the runner: a turn that waits on Claude's API with
 * no output for a while, a tool call with no result for a while, a subagent
 * that shows nothing, or a background command that keeps running. The
 * tracker only keeps times and decides; the conversation tells the owner and
 * acts on their choice.
 */

import type { RunnerStall } from "../shared/config.js";

/** The thresholds (`runner: stall:`), in milliseconds. */
export type StallSettings = RunnerStall;

/** Tools that finish in moments unless something is wrong. */
export const QUICK_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "TodoWrite",
  "LS",
]);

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
  | { kind: "background"; key: string; since: number; line: string; command: string };

interface ToolCall {
  id: string;
  name: string;
  line: string;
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

export class StallTracker {
  readonly #settings: StallSettings;
  /** Calls of the running turn without a result, by id. */
  readonly #calls = new Map<string, ToolCall>();
  /** Background commands the session started, until they are found gone. */
  readonly #background = new Map<string, Background>();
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
      const agent = this.#calls.get(parent);
      if (agent !== undefined) {
        agent.activeAt = now;
      }
    }
  }

  /** A message went to claude: it now waits on the model. */
  submitted(now: number): void {
    this.#activeAt = now;
  }

  toolStarted(
    now: number,
    call: { id: string; name: string; line: string; parent?: string; input: unknown },
  ): void {
    const input = (call.input !== null && typeof call.input === "object" ? call.input : {}) as {
      command?: unknown;
      run_in_background?: unknown;
    };
    this.#calls.set(call.id, {
      id: call.id,
      name: call.name,
      line: call.line,
      startedAt: now,
      parent: call.parent,
      ...(call.name === "Bash" &&
        typeof input.command === "string" &&
        input.command.trim() !== "" && { command: input.command }),
      background: input.run_in_background === true,
      activeAt: now,
    });
    this.activity(now, call.parent);
  }

  /** A call's result came back; a background command goes on being watched. */
  toolDone(now: number, id: string): void {
    const call = this.#calls.get(id);
    this.#calls.delete(id);
    this.activity(now);
    if (call?.background === true && call.command !== undefined) {
      this.#background.set(`bg:${id}`, {
        key: `bg:${id}`,
        line: call.line,
        command: call.command,
        startedAt: call.startedAt,
      });
    }
  }

  /** The turn ended: its calls are over (background commands stay). */
  turnEnded(): void {
    this.#calls.clear();
    this.#pausedAt = undefined;
    for (const key of this.#waived) {
      if (!key.startsWith("bg:")) {
        this.#waived.delete(key);
      }
    }
  }

  /** claude exited: its calls and background commands are gone with it. */
  reset(): void {
    this.#calls.clear();
    this.#background.clear();
    this.#reported.clear();
    this.#waived.clear();
    this.#pausedAt = undefined;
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

  /** Whether anything could stall: a turn runs, or background commands are watched. */
  watching(turnRunning: boolean): boolean {
    return turnRunning || this.#background.size > 0;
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
   * `running`: a turn of the owner's runs.
   */
  check(now: number, running: boolean): { started: Stall[]; ended: Stall[] } {
    const current = new Map<string, Stall>();
    if (running && this.#pausedAt === undefined) {
      for (const stall of this.#current(now)) {
        current.set(stall.key, stall);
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

  /** What stalls now, reported or not. */
  #current(now: number): Stall[] {
    const out: Stall[] = [];
    const s = this.#settings;
    const agents = [...this.#calls.values()].filter(
      (call) => call.name === "Agent" || call.name === "Task",
    );
    for (const call of this.#calls.values()) {
      if (call.name === "Agent" || call.name === "Task" || call.background) {
        continue;
      }
      const limit = QUICK_TOOLS.has(call.name) ? s.quick : s.tool;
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
    if (!mainBusy && now - this.#activeAt >= s.model) {
      // A new quiet spell is a new stall: waiting out one doesn't waive the next.
      out.push({ kind: "model", key: `model:${this.#activeAt}`, since: this.#activeAt });
    }
    return out;
  }
}
