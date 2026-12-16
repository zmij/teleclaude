/**
 * The front desk's notices (`front-desk-changed`) as the plugin hands them to
 * its session. The switchboard sends one the moment the role moves, but the
 * session reads it only when it is idle: after the turn it is in, or after a
 * restart of its own. By then the role may have moved again (the session
 * that left came back and took it, say), and a notice that names the wrong
 * front desk only misleads. So the plugin keeps the latest notice per bot
 * while a turn runs and, as the notice's own turn starts (its `prompt.submit`
 * hook), asks the switchboard who holds the role now: a notice that is no longer
 * true is dropped.
 *
 * Pure; the plugin asks the switchboard (`ctl sessions`) and submits the prompt.
 */

/** Who held the role, or holds it (the `front-desk` event's `from` and `to`). */
export interface FrontDeskHolder {
  session: string;
  name: string;
}

/** The `front-desk` session event, as the bridge hands it to the plugin. */
export interface FrontDeskNotice {
  front: boolean;
  note: string;
  reason?: string;
  from?: FrontDeskHolder;
  to?: FrontDeskHolder;
}

/** An attached session as `ctl sessions` lists it: the fields this check reads. */
export interface ListedSession {
  identity?: string;
  frontDesk: boolean;
  self?: boolean;
}

/**
 * Why a notice is no longer true, given the sessions attached now (from the
 * switchboard), or undefined when it still is (or the switchboard could not say).
 *
 * - `front: true` says this session holds the role: stale when it does not.
 * - `front: false` says it does not, and names who does (`to`, none: nobody):
 *   stale when this session holds it again, or the one it names no longer does.
 * - `shown`: what the session was last shown about the role on this bot, by
 *   this plugin; a notice that would only repeat that it does not hold the
 *   role (the one saying it did was dropped) is not worth a turn either.
 */
export function staleFrontDeskNotice(
  notice: FrontDeskNotice,
  sessions: readonly ListedSession[] | undefined,
  shown?: boolean,
): string | undefined {
  if (!notice.front && shown === false) {
    return "this session was not shown it held the role";
  }
  if (sessions === undefined) {
    return undefined;
  }
  const front = sessions.find((session) => session.frontDesk);
  const selfFront = front?.self === true;
  if (notice.front) {
    return selfFront ? undefined : "this session no longer holds the role";
  }
  if (selfFront) {
    return "this session holds the role again";
  }
  if (notice.to === undefined) {
    return front === undefined ? undefined : "a session holds the role now";
  }
  return front !== undefined && front.identity === notice.to.session
    ? undefined
    : `${notice.to.name} no longer holds the role`;
}

/**
 * The notices waiting for the session to be idle, one per bot: a newer one
 * replaces an older one (the role moved again before the session read it).
 */
export class PendingFrontDeskNotices<T extends FrontDeskNotice = FrontDeskNotice> {
  readonly #pending = new Map<string, T>();
  /** What the session was last shown per bot: `true` when it was told it holds the role. */
  readonly #shown = new Map<string, boolean>();

  /** Keeps a notice for a bot, over any older one. */
  add(bot: string, notice: T): void {
    this.#pending.set(bot, notice);
  }

  /** Takes every waiting notice, oldest bot first. */
  take(): [string, T][] {
    const all = [...this.#pending];
    this.#pending.clear();
    return all;
  }

  /** Forgets what waits for a bot (the session left it). */
  drop(bot: string): void {
    this.#pending.delete(bot);
    this.#shown.delete(bot);
  }

  /** What the session was last shown about the role on a bot; undefined: nothing yet. */
  shown(bot: string): boolean | undefined {
    return this.#shown.get(bot);
  }

  /** The session was shown a notice. */
  markShown(bot: string, front: boolean): void {
    this.#shown.set(bot, front);
  }
}
