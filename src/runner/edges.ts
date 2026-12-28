/**
 * The runner's sessions at a restart or a stop (docs/design/headless-runner.md#restarts-and-stops):
 * once one is pending, no session starts a turn, and each one's claude ends at its own edge, the
 * end of its turn or its next tool call (held before it runs, and made again after the restart),
 * once no background work of its runs (that would end with claude). The runner restarts, or exits, once every session's claude has ended. A stop is bounded by the
 * stop timeout: a session still short of its edge then (a single long tool call) has its turn
 * cut, as before, and the owner is offered to go on with it at the next start.
 */

/** A session as a restart or stop sees it. */
export interface EdgeSession {
  readonly name: string;
  /** Its claude has ended at its edge (or never ran) and doesn't start again in this run. */
  readonly ended: boolean;
  /** A restart or stop is pending: no new turn; its claude ends at its edge. */
  drain(): void;
  /** Ends its claude now, cutting its turn: the stop timeout passed. */
  cut(): void;
}

export interface EdgesDeps {
  sessions(): Iterable<EdgeSession>;
  setTimer(ms: number, run: () => void): { cancel(): void };
  log(line: string): void;
}

/** The drain of the runner's sessions toward their edges, for a restart or a stop. */
export class Edges {
  readonly #deps: EdgesDeps;
  #draining = false;
  /** A stop under way: what to do once every session ended, and its timer. */
  #stop: { done: () => void; timer: { cancel(): void }; cut: boolean } | undefined;

  constructor(deps: EdgesDeps) {
    this.#deps = deps;
  }

  /** Whether a restart or stop is pending. */
  get draining(): boolean {
    return this.#draining;
  }

  /** Whether a stop is under way. */
  get stopping(): boolean {
    return this.#stop !== undefined;
  }

  /** Every session drains toward its edge (once; those started later drain as they start). */
  drain(): void {
    if (this.#draining) {
      return;
    }
    this.#draining = true;
    for (const session of this.#deps.sessions()) {
      session.drain();
    }
  }

  /** A session started: it drains at once when a restart or stop is pending. */
  started(session: EdgeSession): void {
    if (this.#draining) {
      session.drain();
    }
  }

  /** Whether every session's claude has ended at its edge. */
  get allEnded(): boolean {
    for (const session of this.#deps.sessions()) {
      if (!session.ended) {
        return false;
      }
    }
    return true;
  }

  /**
   * A stop (SIGTERM, SIGINT): the sessions drain, and `done` is called once every one's claude
   * has ended. Past `timeoutMs`, those still short of their edge are cut.
   */
  stop(timeoutMs: number, done: () => void): void {
    if (this.#stop !== undefined) {
      return;
    }
    const timer = this.#deps.setTimer(timeoutMs, () => this.#timedOut(timeoutMs));
    this.#stop = { done, timer, cut: false };
    this.drain();
    this.check();
  }

  /** A session's claude ended (or a session went): a stop whose sessions all ended is done. */
  check(): void {
    const stop = this.#stop;
    if (stop === undefined || !this.allEnded) {
      return;
    }
    this.#stop = undefined;
    stop.timer.cancel();
    if (!stop.cut) {
      this.#deps.log("every session stopped at its edge: no turn was cut");
    }
    stop.done();
  }

  #timedOut(timeoutMs: number): void {
    const stop = this.#stop;
    if (stop === undefined) {
      return;
    }
    stop.cut = true;
    for (const session of this.#deps.sessions()) {
      if (!session.ended) {
        this.#deps.log(
          `the stop timeout (${Math.round(timeoutMs / 1000)} s) passed before session ${session.name} reached its edge (its turn still runs: a long tool call, or something waits for the owner): cutting its turn; it is offered at the next start`,
        );
        session.cut();
      }
    }
    this.check();
  }
}
