/**
 * The timers sessions set (docs/timers.md, docs/design/timers.md): setting,
 * listing and cancelling them in the store. The jobs clock (jobs.ts) fires
 * them, beside the config's scheduled jobs; this tells it when what it keeps
 * changed. Records under the clock's component (`jobs`): `timer.set` and
 * `timer.cancelled`, naming the timer and its setter, never its note.
 */

import { nextDue, parseSchedule } from "../shared/schedule.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  parseAt,
  parseDelay,
  setterLabel,
  type TimerDo,
  TimerError,
  type TimerSetSpec,
  type TimerSetterRef,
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

export interface TimersDeps {
  store: TimerStore;
  /** Where its records go: the switchboard's logger, component `jobs`. */
  events: Logger;
  /** Tells the clock the timers changed (jobs.ts `rescheduled`). */
  changed?: () => void;
  now?: () => number;
  /** A new timer's id. */
  newId?: () => string;
}

function randomId(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return `tm-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

const iso = (time: number): string => new Date(time).toISOString();

/** Where a timer's event goes, in words. */
export function routeWords(route: TimerRoute | undefined, setter?: TimerSetter): string {
  if (route === undefined) {
    return setter?.kind === "code" ? "this program" : "this session";
  }
  return route.kind === "role" ? `role ${route.role}` : `session ${route.name}`;
}

/** Who set a timer, as listings and fired timers show it. */
export function setterRef(setter: TimerSetter): TimerSetterRef {
  return setter.kind === "session"
    ? { kind: "session", identity: setter.identity, name: setter.name }
    : { kind: "code", program: setter.program, name: setter.name };
}

/** A timer as listings show it. */
export function timerView(timer: TimerRecord): TimerView {
  const { spec } = timer;
  return {
    id: timer.id,
    ...(timer.name !== undefined && { name: timer.name }),
    ...(spec.note !== undefined && { note: spec.note }),
    setBy: setterRef(spec.by),
    setAt: timer.setAt,
    next: timer.due,
    ...("cron" in spec.when && { cron: spec.when.cron }),
    ...("cron" in spec.when &&
      spec.when.timezone !== undefined && { timezone: spec.when.timezone }),
    route: routeWords(spec.route, spec.by),
    ...(timer.firedAt !== undefined && { firedAt: timer.firedAt }),
    ...(spec.do !== undefined && { do: spec.do }),
    ...(spec.data !== undefined && { data: spec.data }),
  };
}

export class Timers {
  readonly #deps: TimersDeps;
  readonly #now: () => number;

  constructor(deps: TimersDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** How many timers are kept. */
  count(): number {
    return this.#deps.store.count();
  }

  /**
   * Sets a timer for `setter`; a timer of its with the same name is
   * replaced. `route`: where its event goes, already resolved and allowed
   * (unset: the setter); `action`: an action timer's action, its chat filled
   * in and allowed. Throws a TimerError when its time can't be read.
   */
  set(
    setter: TimerSetter,
    spec: TimerSetSpec,
    route?: TimerRoute,
    action?: TimerDo,
    data?: unknown,
    attribution?: WorkAttribution,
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
        ...(action !== undefined && { do: action }),
        ...(data !== undefined && { data }),
        ...(attribution !== undefined && { for: attribution }),
      },
    };
    const replaced = this.#deps.store.put(timer);
    this.#deps.events.info(
      "timer.set",
      `timer ${timer.id} set by ${setterLabel(setterRef(setter))}`,
      {
        timer: timer.id,
        ...(timer.name !== undefined && { name: timer.name }),
        setter: timer.setter,
        due: iso(due),
        ...("cron" in when && { cron: when.cron }),
        route: routeWords(route, setter),
        ...(action !== undefined && { action: action.kind }),
        ...(replaced !== undefined && { replaced: replaced.id }),
      },
    );
    this.#deps.changed?.();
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
      this.#deps.changed?.();
    }
    return removed;
  }
}
