/**
 * Briefs of a session's activity (#409): Claude Code's own `/recap`, written to the
 * session's claude by the runner when the session goes idle after work, while its prompt
 * cache is still warm. The session pays for it from its own plan, cheaply, since the recap
 * reuses the cache. The recap's turn is the runner's own: its text goes into the brief, never
 * to the chat as an answer, and it never counts as a person's input.
 *
 * The keeper only decides and remembers; its host writes to claude and posts the brief: the
 * conversation for the owner's runner sessions (their topic in the owner's DM), the sandbox
 * runner for a sandbox session (the switchboard posts it in the owner's topic of that session,
 * never in the creator's chat).
 *
 * A brief is made when, after a turn of the session's:
 *
 * - briefs are on (the config's default, or the owner's `/brief on|off`);
 * - the session stayed idle {@link BRIEF_IDLE_MS} (nothing ran, nothing waited, no background
 *   work the runner sees), which is still inside the prompt cache's five minutes;
 * - something happened since the last brief (a turn of the session's own);
 * - claude's latest rate-limit reading isn't near the limit (`allowed_warning`) or over it.
 *
 * The signals Claude Code prints after each turn come with it: a `post_turn_summary` whose
 * `needs_action` says the session waits for a person is flagged at once, while briefs are on.
 */

/** Claude Code's command that writes a one-line recap of the session (2.1.341). */
export const RECAP_COMMAND = "/recap";

/**
 * How long the session stays idle after a turn before its brief is made: long enough that a
 * conversation going on isn't recapped turn by turn, short enough that the prompt cache (five
 * minutes) is still warm.
 */
export const BRIEF_IDLE_MS = 3 * 60_000;

/** The longest recap or flag text posted; the rest is cut. */
export const MAX_BRIEF_TEXT = 3000;

/** What the keeper keeps across the runner's restarts (in the session's state). */
export interface BriefState {
  /** The owner's `/brief on|off`, over the config's default. */
  on?: boolean;
  /** The session's own turns since the last brief. */
  turns: number;
}

/** A timer the keeper set. */
export interface BriefTimer {
  cancel(): void;
}

/** What the keeper needs of the runner. */
export interface BriefHost {
  /**
   * Writes {@link RECAP_COMMAND} to claude as a turn of the runner's own, when claude is free
   * for it now; false when it isn't (a turn runs, a message waits, it is stopping).
   */
  submit(): boolean;
  /** Nothing runs or waits: no turn, no queued message, no question, no background work it sees. */
  idle(): boolean;
  /** Posts a brief (or a flag) to the owner, in the session's topic. */
  post(text: string, kind: "brief" | "flag"): void;
  /** What must survive a restart changed. */
  persist(state: BriefState): void;
  now(): number;
  setTimer(ms: number, run: () => void): BriefTimer;
  log(line: string): void;
}

/** Text cut to {@link MAX_BRIEF_TEXT}, on one line's worth of whitespace. */
function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= MAX_BRIEF_TEXT ? trimmed : `${trimmed.slice(0, MAX_BRIEF_TEXT - 1)}…`;
}

/** What a `post_turn_summary` says the session needs from a person, if anything. */
export function needsActionOf(record: Record<string, unknown>): string | undefined {
  if (record.type !== "system" || record.subtype !== "post_turn_summary") {
    return undefined;
  }
  const needs = record.needs_action;
  if (typeof needs === "string" && needs.trim() !== "") {
    return needs.trim();
  }
  if (needs === true) {
    const detail = record.status_detail;
    return typeof detail === "string" && detail.trim() !== "" ? detail.trim() : "it waits for you";
  }
  return undefined;
}

/**
 * Whether a `rate_limit_event` says the session is near its limit or over it: Claude Code's
 * own warning (`allowed_warning`) or a refusal. Undefined when the record is no such reading.
 */
export function nearLimitOf(record: Record<string, unknown>): boolean | undefined {
  const info = record.rate_limit_info;
  if (record.type !== "rate_limit_event" || typeof info !== "object" || info === null) {
    return undefined;
  }
  const status = (info as Record<string, unknown>).status;
  return status === "allowed_warning" || status === "rejected";
}

/** The text of a recap's `result`, when its turn went well. */
export function recapTextOf(record: Record<string, unknown>): string | undefined {
  if (record.type !== "result" || record.is_error === true || record.subtype !== "success") {
    return undefined;
  }
  const text = record.result;
  return typeof text === "string" && text.trim() !== "" ? text.trim() : undefined;
}

/** What the keeper took from a state file: anything it doesn't know is dropped. */
export function briefStateOf(value: unknown): Partial<BriefState> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.on === "boolean" && { on: record.on }),
    ...(typeof record.turns === "number" &&
      Number.isSafeInteger(record.turns) &&
      record.turns > 0 && { turns: record.turns }),
  };
}

/** One session's briefs. */
export class BriefKeeper {
  readonly #host: BriefHost;
  /** The config's default (`runner.brief`, a sandbox profile's `brief`). */
  #configured: boolean;
  #on: boolean | undefined;
  #turns: number;
  /** A recap went to claude; its turn's result is the brief. */
  #pending = false;
  #timer: BriefTimer | undefined;
  /** When the last turn ended: activity after it puts the brief off. */
  #endedAt = 0;
  #activeAt = 0;
  #nearLimit = false;
  /** The latest needs_action flagged, so the same one isn't flagged after every turn. */
  #flagged: string | undefined;

  constructor(host: BriefHost, options: { on: boolean; state?: Partial<BriefState> }) {
    this.#host = host;
    this.#configured = options.on;
    this.#on = options.state?.on;
    this.#turns = options.state?.turns ?? 0;
  }

  /** Whether briefs are made: the owner's choice, else the config's. */
  get on(): boolean {
    return this.#on ?? this.#configured;
  }

  /** The owner's choice, if they made one. */
  get chosen(): boolean | undefined {
    return this.#on;
  }

  /** A recap is out: its turn is the runner's own. */
  get pending(): boolean {
    return this.#pending;
  }

  /** The session's own turns since the last brief. */
  get turns(): number {
    return this.#turns;
  }

  /** The config's default changed (a reload, a profile the switchboard gave again). */
  configure(on: boolean): void {
    this.#configured = on;
    if (this.on) {
      this.#arm();
    } else {
      this.#cancel();
    }
  }

  /**
   * The owner's `/brief on|off`; undefined: the config decides again. A choice that matches
   * the config is kept all the same: the owner said so.
   */
  set(on: boolean | undefined): void {
    this.#on = on;
    this.#save();
    if (this.on) {
      this.#arm();
    } else {
      this.#cancel();
    }
  }

  /** One record of claude's stdout: the signals (summaries, rate limits) and activity. */
  observe(record: Record<string, unknown>): void {
    const near = nearLimitOf(record);
    if (near !== undefined) {
      this.#nearLimit = near;
      return;
    }
    if (record.type === "system" && record.subtype === "post_turn_summary") {
      if (this.#pending) {
        // The recap's own turn: not the session's work.
        return;
      }
      const needs = needsActionOf(record);
      if (needs === undefined) {
        this.#flagged = undefined;
        return;
      }
      if (this.on && needs !== this.#flagged) {
        this.#flagged = needs;
        this.#host.post(clip(needs), "flag");
      }
      return;
    }
    if (record.type === "system" && record.subtype !== "init") {
      // Claude Code's other notes (task summaries, hooks): no activity of the session's.
      return;
    }
    if (record.type === "result" || record.type === "keep_alive") {
      return;
    }
    this.#activeAt = this.#host.now();
  }

  /**
   * A turn ended (its `result`). `own`: the runner's own turn (the connect), not the session's
   * work. The recap's own turn is known by the keeper, whatever `own` says.
   */
  turnEnded(record: Record<string, unknown>, own: boolean): void {
    if (this.#pending) {
      this.#pending = false;
      const text = recapTextOf(record);
      if (text === undefined) {
        // Not tried again until the session works again: a failing recap would loop.
        this.#host.log("the recap for the brief failed; none is posted");
        return;
      }
      this.#turns = 0;
      this.#save();
      this.#host.post(clip(text), "brief");
      return;
    }
    if (own) {
      return;
    }
    this.#turns += 1;
    this.#endedAt = this.#host.now();
    this.#save();
    this.#arm();
  }

  /** claude exited: a recap that was out is lost with it. */
  detached(): void {
    this.#pending = false;
    this.#cancel();
  }

  /** The runner stops: no more timers. */
  stop(): void {
    this.#cancel();
  }

  #arm(): void {
    this.#cancel();
    if (!this.on || this.#turns === 0) {
      return;
    }
    this.#timer = this.#host.setTimer(BRIEF_IDLE_MS, () => {
      this.#timer = undefined;
      this.#due();
    });
  }

  #cancel(): void {
    this.#timer?.cancel();
    this.#timer = undefined;
  }

  /** The idle wait is over: a brief, if nothing stands in the way. */
  #due(): void {
    if (!this.on || this.#turns === 0 || this.#pending) {
      return;
    }
    if (this.#activeAt > this.#endedAt || !this.#host.idle()) {
      // The session went on: the end of what runs now arms it again.
      return;
    }
    if (this.#nearLimit) {
      this.#host.log("near the rate limit: no brief this time");
      return;
    }
    if (this.#host.submit()) {
      this.#pending = true;
    }
  }

  #save(): void {
    this.#host.persist({ ...(this.#on !== undefined && { on: this.#on }), turns: this.#turns });
  }
}

/** A brief or a flag as the owner sees it. */
export function briefText(text: string, kind: "brief" | "flag"): string {
  return kind === "brief" ? `📝 ${text}` : `❗ Needs you: ${text}`;
}

/** What `/brief` shows. */
export function briefStatusText(on: boolean, chosen: boolean | undefined): string {
  const whose = chosen === undefined ? " (the config's default)" : "";
  return on
    ? `Briefs are on${whose}: when the session goes idle after work, its /recap comes here. /brief off stops them.`
    : `Briefs are off${whose}. /brief on: when the session goes idle after work, its /recap comes here, paid from its plan.`;
}

/**
 * `/brief [on|off]` of the owner's, for a keeper: the text to answer with. Alone, the setting.
 */
export function briefCommand(
  args: string,
  keeper: Pick<BriefKeeper, "on" | "chosen" | "set">,
): string {
  const word = args.trim().toLowerCase();
  if (word === "") {
    return briefStatusText(keeper.on, keeper.chosen);
  }
  if (word !== "on" && word !== "off") {
    return "Use /brief, /brief on or /brief off.";
  }
  keeper.set(word === "on");
  return word === "on"
    ? "Briefs on: when the session goes idle after work, its /recap comes here."
    : "Briefs off.";
}
