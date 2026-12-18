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
 *
 * Digests (sandbox sessions, for the owner): the same recap, made when the owner or the
 * profile's schedule asks, with a line per turn since the previous digest (Claude Code's own
 * note on each), capped by the profile's `max-age` and `max-turns`; the turns past the caps are
 * counted, never listed.
 */

import { MAX_SANDBOX_DIGEST } from "../shared/protocol.js";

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

/** The longest note of one turn in a digest; the rest is cut. */
export const MAX_DIGEST_NOTE = 200;

/** What a digest covers at most (a sandbox profile's `digest:`). */
export interface DigestCaps {
  maxAgeMs: number;
  maxTurns: number;
}

/** One of the session's turns, for the digest: when it ended, and Claude Code's note on it. */
export interface DigestTurn {
  at: number;
  note?: string;
}

/** The turns since the previous digest. */
export interface DigestLog {
  /** When the previous digest was made (none yet: since the first turn kept). */
  since?: number;
  /** The latest turns, oldest first, at most the caps' `maxTurns`. */
  turns: DigestTurn[];
  /** Turns since the previous digest that are no longer kept (past `maxTurns`). */
  dropped: number;
}

/** What the keeper keeps across the runner's restarts (in the session's state). */
export interface BriefState {
  /** The owner's `/brief on|off`, over the config's default. */
  on?: boolean;
  /** The session's own turns since the last brief. */
  turns: number;
  /** The turns since the previous digest, while the session has digests (sandbox sessions). */
  digest?: DigestLog;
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
  /** Posts a brief, a flag or a digest to the owner, in the session's topic. */
  post(text: string, kind: "brief" | "flag" | "digest"): void;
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

/** Claude Code's own note on a turn: its `post_turn_summary`, else a `task_summary`. */
export function turnNoteOf(record: Record<string, unknown>): string | undefined {
  if (record.type !== "system") {
    return undefined;
  }
  const pick = (...values: unknown[]): string | undefined => {
    for (const value of values) {
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim().replace(/\s+/g, " ");
      }
    }
    return undefined;
  };
  if (record.subtype === "post_turn_summary") {
    return pick(record.recent_action, record.status_detail);
  }
  if (record.subtype === "task_summary") {
    return pick(record.detail);
  }
  return undefined;
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function timeOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function digestLogOf(value: unknown): DigestLog | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const turns: DigestTurn[] = [];
  for (const entry of Array.isArray(record.turns) ? record.turns : []) {
    const turn = entry as Record<string, unknown> | null;
    const at = timeOf(turn?.at);
    if (at !== undefined) {
      const note = turn?.note;
      turns.push({
        at,
        ...(typeof note === "string" && note !== "" && { note: note.slice(0, MAX_DIGEST_NOTE) }),
      });
    }
  }
  const since = timeOf(record.since);
  return { ...(since !== undefined && { since }), turns, dropped: countOf(record.dropped) };
}

/** What the keeper took from a state file: anything it doesn't know is dropped. */
export function briefStateOf(value: unknown): Partial<BriefState> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const digest = digestLogOf(record.digest);
  return {
    ...(typeof record.on === "boolean" && { on: record.on }),
    ...(countOf(record.turns) > 0 && { turns: countOf(record.turns) }),
    ...(digest !== undefined && { digest }),
  };
}

/** A time in a digest: UTC, to the minute (the runner's clock may not be the owner's zone). */
export function digestTime(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * A digest as the owner reads it: since when, the session's recap of where it stands (none:
 * why), a line per turn covered, and the turns it leaves out.
 */
export function digestText(options: {
  since: number | undefined;
  recap: string | undefined;
  /** Why there is no recap, when there is none. */
  noRecap?: string;
  turns: readonly DigestTurn[];
  /** Turns since the previous digest that it doesn't cover (past its caps). */
  uncovered: number;
}): string {
  const { turns, uncovered } = options;
  const count = turns.length + uncovered;
  const from = options.since ?? turns[0]?.at;
  const lines = [
    `${count} turn${count === 1 ? "" : "s"}${from === undefined ? "" : ` since ${digestTime(from)}`}.`,
    options.recap ?? `(No recap: ${options.noRecap ?? "none came"}.)`,
  ];
  if (uncovered > 0) {
    lines.push(`… and ${uncovered} earlier turn${uncovered === 1 ? "" : "s"}, not covered`);
  }
  for (const turn of turns) {
    // UTC, as the first line says.
    const clock = new Date(turn.at).toISOString().slice(0, 16).replace("T", " ");
    lines.push(`• ${clock}${turn.note === undefined ? "" : `: ${turn.note}`}`);
  }
  return lines.join("\n");
}

/** One session's briefs. */
export class BriefKeeper {
  readonly #host: BriefHost;
  /** The config's default (`runner.brief`, a sandbox profile's `brief`). */
  #configured: boolean;
  #on: boolean | undefined;
  #turns: number;
  /** A recap went to claude; its turn's result is the brief, or the digest's recap. */
  #pending: "brief" | "digest" | undefined;
  #timer: BriefTimer | undefined;
  /** When the last turn ended: activity after it puts the brief off. */
  #endedAt = 0;
  #activeAt = 0;
  #nearLimit = false;
  /** The latest needs_action flagged, so the same one isn't flagged after every turn. */
  #flagged: string | undefined;
  /** What a digest covers at most; none: the session has no digests. */
  #caps: DigestCaps | undefined;
  #log: DigestLog;
  /** Claude Code's note on the turn that runs, for the digest. */
  #note: string | undefined;
  /** A digest was asked for and waits for the session to go idle. */
  #digestWanted: "demand" | "scheduled" | undefined;
  /** The last turn was the runner's own: Claude Code's notes after it are not the session's. */
  #afterOwn = false;

  constructor(
    host: BriefHost,
    options: { on: boolean; state?: Partial<BriefState>; digest?: DigestCaps },
  ) {
    this.#host = host;
    this.#configured = options.on;
    this.#on = options.state?.on;
    this.#turns = options.state?.turns ?? 0;
    this.#caps = options.digest;
    this.#log = options.state?.digest ?? { turns: [], dropped: 0 };
  }

  /** The digest's caps changed (a profile the switchboard gave again); none: no digests. */
  configureDigest(caps: DigestCaps | undefined): void {
    this.#caps = caps;
  }

  /**
   * The owner asked for a digest (`demand`), or the profile's schedule did (`scheduled`). It
   * is made when the session is idle: at once if it is, else when it goes idle. With nothing
   * since the previous digest a demand is answered so, and a schedule makes none.
   */
  requestDigest(kind: "demand" | "scheduled"): void {
    if (this.#caps === undefined) {
      return;
    }
    if (this.#log.turns.length === 0 && this.#log.dropped === 0) {
      if (kind === "demand") {
        const since = this.#log.since;
        this.#host.post(
          `Nothing happened${since === undefined ? "" : ` since ${digestTime(since)}`}.`,
          "digest",
        );
      }
      return;
    }
    // A demand wins over a schedule that waits: the owner asked.
    this.#digestWanted = this.#digestWanted === "demand" ? "demand" : kind;
    if (this.#pending === undefined && this.#host.idle()) {
      this.#digestDue();
    }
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
    return this.#pending !== undefined;
  }

  /** The session's own turns since the last brief. */
  get turns(): number {
    return this.#turns;
  }

  /** The turns kept for the next digest. */
  get digestLog(): DigestLog {
    return this.#log;
  }

  /** The config's default changed (a reload, a profile the switchboard gave again). */
  configure(on: boolean): void {
    this.#configured = on;
    this.#arm();
  }

  /**
   * The owner's `/brief on|off`; undefined: the config decides again. A choice that matches
   * the config is kept all the same: the owner said so.
   */
  set(on: boolean | undefined): void {
    this.#on = on;
    this.#save();
    this.#arm();
  }

  /** One record of claude's stdout: the signals (summaries, rate limits) and activity. */
  observe(record: Record<string, unknown>): void {
    const near = nearLimitOf(record);
    if (near !== undefined) {
      this.#nearLimit = near;
      return;
    }
    if (record.type === "system" && record.subtype !== "init") {
      // Claude Code's notes on a turn (summaries, task summaries, hooks): no activity of the
      // session's. Those of the runner's own turns (the recap, the connect) are not its work.
      if (this.#pending !== undefined || this.#afterOwn) {
        return;
      }
      this.#noted(record);
      if (record.subtype === "post_turn_summary") {
        this.#flag(record);
      }
      return;
    }
    if (record.type === "result" || record.type === "keep_alive") {
      return;
    }
    this.#afterOwn = false;
    this.#activeAt = this.#host.now();
  }

  /**
   * A turn ended (its `result`). `own`: the runner's own turn (the connect), not the session's
   * work. The recap's own turn is known by the keeper, whatever `own` says.
   */
  turnEnded(record: Record<string, unknown>, own: boolean): void {
    const pending = this.#pending;
    if (pending !== undefined) {
      this.#pending = undefined;
      this.#afterOwn = true;
      const text = recapTextOf(record);
      if (pending === "digest") {
        this.#postDigest(text, text === undefined ? "the recap failed" : undefined);
        return;
      }
      if (text === undefined) {
        // Not tried again until the session works again: a failing recap would loop.
        this.#host.log("the recap for the brief failed; none is posted");
        if (this.#digestWanted !== undefined) {
          this.#arm();
        }
        return;
      }
      this.#turns = 0;
      this.#save();
      this.#host.post(clip(text), "brief");
      this.#arm();
      return;
    }
    if (own) {
      this.#afterOwn = true;
      return;
    }
    this.#turns += 1;
    this.#endedAt = this.#host.now();
    if (this.#caps !== undefined) {
      this.#log.turns.push({
        at: this.#endedAt,
        ...(this.#note !== undefined && { note: this.#note }),
      });
      while (this.#log.turns.length > this.#caps.maxTurns) {
        this.#log.turns.shift();
        this.#log.dropped += 1;
      }
    }
    this.#note = undefined;
    this.#save();
    this.#arm();
  }

  /** claude exited: a recap that was out is lost with it. */
  detached(): void {
    this.#pending = undefined;
    this.#cancel();
  }

  /** The runner stops: no more timers. */
  stop(): void {
    this.#cancel();
  }

  /**
   * Claude Code's note on a turn, for the digest. It may come before the turn's `result` (the
   * turn that runs gets it) or after (the turn that just ended gets it).
   */
  #noted(record: Record<string, unknown>): void {
    const note = turnNoteOf(record);
    if (note === undefined || this.#caps === undefined) {
      return;
    }
    const clipped =
      note.length <= MAX_DIGEST_NOTE ? note : `${note.slice(0, MAX_DIGEST_NOTE - 1)}…`;
    const last = this.#log.turns.at(-1);
    if (last !== undefined && this.#activeAt <= this.#endedAt && last.at === this.#endedAt) {
      if (last.note === undefined || record.subtype === "post_turn_summary") {
        last.note = clipped;
        this.#save();
      }
      return;
    }
    if (this.#note === undefined || record.subtype === "post_turn_summary") {
      this.#note = clipped;
    }
  }

  /** A `post_turn_summary` that says the session waits for a person: flagged at once. */
  #flag(record: Record<string, unknown>): void {
    const needs = needsActionOf(record);
    if (needs === undefined) {
      this.#flagged = undefined;
      return;
    }
    if (this.on && needs !== this.#flagged) {
      this.#flagged = needs;
      this.#host.post(clip(needs), "flag");
    }
  }

  #arm(): void {
    this.#cancel();
    if (!((this.on && this.#turns > 0) || this.#digestWanted !== undefined)) {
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

  /** The idle wait is over: a digest that waits, else a brief, if nothing stands in the way. */
  #due(): void {
    if (this.#pending !== undefined) {
      return;
    }
    if (this.#activeAt > this.#endedAt || !this.#host.idle()) {
      // The session went on: the end of what runs now arms it again.
      return;
    }
    if (this.#digestWanted !== undefined) {
      this.#digestDue();
      return;
    }
    if (!this.on || this.#turns === 0) {
      return;
    }
    if (this.#nearLimit) {
      this.#host.log("near the rate limit: no brief this time");
      return;
    }
    if (this.#host.submit()) {
      this.#pending = "brief";
    }
  }

  /** The session is idle and a digest waits: its recap, or the digest without one. */
  #digestDue(): void {
    if (this.#nearLimit) {
      // The turns are worth having all the same; the recap would cost what is left.
      this.#postDigest(undefined, "near the rate limit");
      return;
    }
    if (this.#host.submit()) {
      this.#pending = "digest";
      return;
    }
    // claude can't take it now (a message waits, it is starting or stopping): later.
    this.#arm();
  }

  /** Posts the digest of the turns kept, and starts the next one from now. */
  #postDigest(recap: string | undefined, noRecap: string | undefined): void {
    this.#digestWanted = undefined;
    const caps = this.#caps;
    const now = this.#host.now();
    const turns = this.#log.turns.filter(
      (turn) => caps === undefined || turn.at >= now - caps.maxAgeMs,
    );
    let uncovered = this.#log.dropped + this.#log.turns.length - turns.length;
    const render = (): string =>
      digestText({
        since: this.#log.since,
        recap: recap === undefined ? undefined : clip(recap),
        ...(noRecap !== undefined && { noRecap }),
        turns,
        uncovered,
      });
    let text = render();
    while (text.length > MAX_SANDBOX_DIGEST && turns.length > 0) {
      turns.shift();
      uncovered += 1;
      text = render();
    }
    this.#log = { since: now, turns: [], dropped: 0 };
    if (recap !== undefined) {
      // The digest's recap says what a brief would.
      this.#turns = 0;
    }
    this.#save();
    this.#host.post(text, "digest");
    this.#arm();
  }

  #save(): void {
    this.#host.persist({
      ...(this.#on !== undefined && { on: this.#on }),
      turns: this.#turns,
      ...(this.#caps !== undefined && { digest: this.#log }),
    });
  }
}

/** A brief, a flag or a digest as the owner sees it. */
export function briefText(text: string, kind: "brief" | "flag" | "digest"): string {
  if (kind === "digest") {
    return `🗞 Digest: ${text}`;
  }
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
