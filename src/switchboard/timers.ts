/**
 * The timers sessions set (docs/timers.md, docs/design/timers.md): kept in
 * the store, so they outlive a session's restart and the switchboard's; the
 * clock sleeps until the soonest is due and fires it.
 *
 * - A one-shot fires once and is gone; a recurring one (cron) fires at each
 *   minute its schedule names, until cancelled.
 * - Missed while the switchboard was down (or the machine asleep): each
 *   timer fires once when it is back, marked late; a recurring one once, not
 *   once per missed minute, and then keeps its schedule from now.
 * - Each fire is written to the store before it is delivered: a crash in
 *   between loses that fire rather than repeating it.
 *
 * Its log records (component `timers`): `timers.loaded` at start, then
 * `timer.set`, `timer.cancelled` and `timer.fired`. They name the timer and
 * its setter, never its note.
 */

import { nextDue, parseSchedule } from "../shared/schedule.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  parseAt,
  parseDelay,
  TimerError,
  type TimerSetSpec,
  type TimerView,
} from "../shared/timers.js";
import {
  setterKey,
  type TimerRecord,
  type TimerRoute,
  type TimerSetter,
  type TimerStore,
} from "./timer-store.js";

const MINUTE_MS = 60_000;
/** A timer that fires this long after it was due or later is late. */
export const LATE_MS = MINUTE_MS;
/** The clock wakes at least this often, so a far timer or a changed clock is never missed. */
const MAX_SLEEP_MS = 60 * MINUTE_MS;

/** How a timer fired. */
export interface TimerFire {
  scheduledFor: number;
  firedAt: number;
  late: boolean;
  /** A recurring timer: when it fires next (none: its schedule has no more). */
  next?: number;
}

export interface TimersDeps {
  store: TimerStore;
  /** Delivers a timer that fired; the store already has it advanced or removed. */
  fire: (timer: TimerRecord, fire: TimerFire) => void | Promise<void>;
  /** Where its records go: the switchboard's logger, component `timers`. */
  events: Logger;
  now?: () => number;
  /** Calls `wake` after `ms`; returns what cancels it. */
  setTimer?: (ms: number, wake: () => void) => () => void;
  /** A new timer's id. */
  newId?: () => string;
}

function systemTimer(ms: number, wake: () => void): () => void {
  const timer = setTimeout(wake, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

function randomId(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return `tm-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

const iso = (time: number): string => new Date(time).toISOString();

/** Where a timer's event goes, in words. */
export function routeWords(route: TimerRoute | undefined): string {
  if (route === undefined) {
    return "this session";
  }
  return route.kind === "role" ? `role ${route.role}` : `session ${route.name}`;
}

/** A timer as listings show it. */
export function timerView(timer: TimerRecord): TimerView {
  const { spec } = timer;
  return {
    id: timer.id,
    ...(timer.name !== undefined && { name: timer.name }),
    ...(spec.note !== undefined && { note: spec.note }),
    setBy: { kind: "session", identity: spec.by.identity, name: spec.by.name },
    setAt: timer.setAt,
    next: timer.due,
    ...("cron" in spec.when && { cron: spec.when.cron }),
    ...("cron" in spec.when &&
      spec.when.timezone !== undefined && { timezone: spec.when.timezone }),
    route: routeWords(spec.route),
    ...(timer.firedAt !== undefined && { firedAt: timer.firedAt }),
  };
}

export class Timers {
  readonly #deps: TimersDeps;
  readonly #now: () => number;
  #cancel: (() => void) | undefined;
  #started = false;
  #stopped = false;
  #waking = false;

  constructor(deps: TimersDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Fires what is due (what was missed while down, once each, late), then keeps time. */
  start(): void {
    this.#started = true;
    const timers = this.#deps.store.list();
    const next = this.#deps.store.next();
    this.#deps.events.info(
      "timers.loaded",
      timers.length === 0 ? "no timers" : `${timers.length} timer(s) kept`,
      {
        timers: timers.length,
        ...(next !== undefined && { next_due: iso(next) }),
      },
    );
    this.#wake();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = undefined;
  }

  /** How many timers are kept. */
  count(): number {
    return this.#deps.store.count();
  }

  /**
   * Sets a timer for `setter`; a timer of its with the same name is
   * replaced. `route`: where its event goes, already resolved and allowed
   * (unset: the setter). Throws a TimerError when its time can't be read.
   */
  set(
    setter: TimerSetter,
    spec: TimerSetSpec,
    route?: TimerRoute,
  ): { timer: TimerRecord; replaced?: TimerRecord } {
    const now = this.#now();
    let when: TimerRecord["spec"]["when"];
    let due: number;
    if (spec.cron !== undefined) {
      const schedule = parseSchedule(spec.cron, spec.timezone);
      const first = nextDue(schedule, now);
      if (first === undefined) {
        throw new TimerError(`"${spec.cron}" never comes`);
      }
      when = {
        cron: schedule.text,
        ...(spec.timezone !== undefined && { timezone: spec.timezone }),
      };
      due = first;
    } else {
      const at =
        spec.at !== undefined
          ? parseAt(spec.at, spec.timezone)
          : now + parseDelay(spec.in as string);
      if (at < now - MINUTE_MS) {
        throw new TimerError(`${iso(at)} has passed`);
      }
      when = { at };
      due = at;
    }
    const timer: TimerRecord = {
      id: (this.#deps.newId ?? randomId)(),
      setter: setterKey(setter),
      ...(spec.name !== undefined && { name: spec.name }),
      due,
      setAt: now,
      spec: {
        by: setter,
        when,
        ...(spec.note !== undefined && { note: spec.note }),
        ...(route !== undefined && { route }),
      },
    };
    const replaced = this.#deps.store.put(timer);
    this.#deps.events.info("timer.set", `timer ${timer.id} set by ${setter.name}`, {
      timer: timer.id,
      ...(timer.name !== undefined && { name: timer.name }),
      setter: timer.setter,
      due: iso(due),
      ...("cron" in when && { cron: when.cron }),
      route: routeWords(route),
      ...(replaced !== undefined && { replaced: replaced.id }),
    });
    this.#rearm();
    return { timer, ...(replaced !== undefined && { replaced }) };
  }

  /** A setter's timers (by its key; none: every timer), the soonest first. */
  list(setter?: string): TimerRecord[] {
    return this.#deps.store.list(setter);
  }

  get(id: string): TimerRecord | undefined {
    return this.#deps.store.get(id);
  }

  /** A setter's timer by its name. */
  named(setter: string, name: string): TimerRecord | undefined {
    return this.#deps.store.named(setter, name);
  }

  /** Cancels a timer; whether it was kept. `by`: who, for the log. */
  cancel(timer: TimerRecord, by: string): boolean {
    const removed = this.#deps.store.remove(timer.id);
    if (removed) {
      this.#deps.events.info("timer.cancelled", `timer ${timer.id} cancelled by ${by}`, {
        timer: timer.id,
        ...(timer.name !== undefined && { name: timer.name }),
        setter: timer.setter,
        by,
      });
      this.#rearm();
    }
    return removed;
  }

  #rearm(): void {
    if (!this.#started || this.#stopped || this.#waking) {
      return;
    }
    this.#cancel?.();
    this.#cancel = undefined;
    this.#sleep();
  }

  #sleep(): void {
    if (this.#stopped) {
      return;
    }
    const next = this.#deps.store.next();
    if (next === undefined) {
      return;
    }
    const wait = Math.min(Math.max(next - this.#now(), 0), MAX_SLEEP_MS);
    this.#cancel = (this.#deps.setTimer ?? systemTimer)(wait, () => {
      this.#cancel = undefined;
      this.#wake();
    });
  }

  #wake(): void {
    if (this.#stopped) {
      return;
    }
    this.#waking = true;
    try {
      const now = this.#now();
      for (const timer of this.#deps.store.due(now)) {
        this.#fire(timer, now);
      }
    } catch (error) {
      this.#deps.events.error("timers.failed", `firing timers failed: ${(error as Error).message}`);
    } finally {
      this.#waking = false;
    }
    this.#sleep();
  }

  #fire(timer: TimerRecord, now: number): void {
    const { when } = timer.spec;
    let next: number | undefined;
    if ("cron" in when) {
      // From the minute after this one: never twice in a minute, never each missed one.
      const schedule = parseSchedule(when.cron, when.timezone);
      next = nextDue(schedule, (Math.floor(now / MINUTE_MS) + 1) * MINUTE_MS);
      if (next === undefined) {
        this.#deps.store.remove(timer.id);
      } else {
        this.#deps.store.advance(timer.id, next, now);
      }
    } else {
      this.#deps.store.remove(timer.id);
    }
    const late = now - timer.due >= LATE_MS;
    this.#deps.events.info("timer.fired", `timer ${timer.id} fired${late ? ", late" : ""}`, {
      timer: timer.id,
      ...(timer.name !== undefined && { name: timer.name }),
      setter: timer.setter,
      scheduled: iso(timer.due),
      ...(late && { late: true }),
      ...(next !== undefined && { next_due: iso(next) }),
    });
    const fire: TimerFire = {
      scheduledFor: timer.due,
      firedAt: now,
      late,
      ...(next !== undefined && { next }),
    };
    try {
      const done = this.#deps.fire(timer, fire);
      if (done instanceof Promise) {
        done.catch((error: unknown) => this.#failed(timer, error));
      }
    } catch (error) {
      this.#failed(timer, error);
    }
  }

  #failed(timer: TimerRecord, error: unknown): void {
    this.#deps.events.warn(
      "timer.failed",
      `delivering timer ${timer.id} failed: ${(error as Error).message}`,
      { timer: timer.id, setter: timer.setter },
    );
  }
}
