/**
 * When a scheduled job runs (docs/jobs.md): a cron expression of five fields
 * (minute, hour, day of the month, month, day of the week) read on the wall
 * clock of a time zone. Pure: the switchboard's job clock asks, once a
 * minute, whether that minute matches.
 */

export interface Schedule {
  /** As written, for messages. */
  text: string;
  /** An IANA time zone, such as Europe/Paris; unset: the host's. */
  timezone?: string;
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  days: ReadonlySet<number>;
  months: ReadonlySet<number>;
  /** 0 is Sunday. */
  weekdays: ReadonlySet<number>;
  /** Cron's rule: with both day fields restricted, either one matching is enough. */
  eitherDay: boolean;
}

export class ScheduleError extends Error {}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** The most days a month has (February in a leap year). */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

interface Field {
  name: string;
  min: number;
  max: number;
  /** Names for the values, the first standing for `min`. */
  names?: readonly string[];
}

const FIELDS: readonly Field[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of the month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS },
  // 7 is Sunday too.
  { name: "day of the week", min: 0, max: 7, names: WEEKDAYS },
];

function numberOf(text: string, field: Field): number {
  const named = field.names?.indexOf(text.toLowerCase()) ?? -1;
  const value = named >= 0 ? named + field.min : /^\d{1,2}$/.test(text) ? Number(text) : Number.NaN;
  if (!(value >= field.min && value <= field.max)) {
    throw new ScheduleError(
      `the ${field.name} field takes ${field.min} to ${field.max}, not "${text}"`,
    );
  }
  return value;
}

function parseField(text: string, field: Field): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const [range, step, ...extra] = part.split("/");
    if (range === undefined || range === "" || extra.length > 0) {
      throw new ScheduleError(`the ${field.name} field can't be read: "${text}"`);
    }
    const every = step === undefined ? 1 : /^\d{1,2}$/.test(step) ? Number(step) : 0;
    if (every < 1) {
      throw new ScheduleError(`the ${field.name} field's step must be 1 or more, not "${step}"`);
    }
    let from: number;
    let to: number;
    if (range === "*") {
      from = field.min;
      to = field.max;
    } else {
      const [first, last, ...more] = range.split("-");
      if (more.length > 0) {
        throw new ScheduleError(`the ${field.name} field can't be read: "${text}"`);
      }
      from = numberOf(first as string, field);
      // `5/10`: from 5 on, every 10.
      to = last !== undefined ? numberOf(last, field) : step !== undefined ? field.max : from;
      if (to < from) {
        throw new ScheduleError(`the ${field.name} field's range goes backwards: "${range}"`);
      }
    }
    for (let value = from; value <= to; value += every) {
      values.add(value);
    }
  }
  return values;
}

/** Parses a cron expression; throws a ScheduleError that says what is wrong. */
export function parseSchedule(text: string, timezone?: string): Schedule {
  const fields = text.trim().split(/\s+/);
  if (fields.length !== FIELDS.length) {
    throw new ScheduleError(
      `"${text}" must have five fields: minute, hour, day of the month, month, day of the week`,
    );
  }
  if (timezone !== undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw new ScheduleError(`"${timezone}" is not a time zone such as Europe/Paris or UTC`);
    }
  }
  const [minutes, hours, days, months, weekdays] = fields.map((field, index) =>
    parseField(field, FIELDS[index] as Field),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (weekdays.delete(7)) {
    weekdays.add(0);
  }
  const anyDay = fields[2]?.startsWith("*") === true;
  const anyWeekday = fields[4]?.startsWith("*") === true;
  if (anyWeekday) {
    const first = Math.min(...days);
    if ([...months].every((month) => (MONTH_DAYS[month - 1] as number) < first)) {
      throw new ScheduleError(`"${text}" names a day that never comes`);
    }
  }
  return {
    text: fields.join(" "),
    ...(timezone !== undefined && { timezone }),
    minutes,
    hours,
    days,
    months,
    weekdays,
    eitherDay: !anyDay && !anyWeekday,
  };
}

const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(timezone: string | undefined): Intl.DateTimeFormat {
  const key = timezone ?? "";
  let format = formats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      ...(timezone !== undefined && { timeZone: timezone }),
      hourCycle: "h23",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
    });
    formats.set(key, format);
  }
  return format;
}

interface WallClock {
  minute: number;
  hour: number;
  /** Whether the schedule names this date (the month and day fields). */
  dateMatches: boolean;
}

/** The wall clock of the schedule's time zone at `at`. */
function wallClock(schedule: Schedule, at: number): WallClock {
  const parts = new Map(
    formatOf(schedule.timezone)
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const day = schedule.days.has(Number(parts.get("day")));
  const weekday = schedule.weekdays.has(
    WEEKDAYS.indexOf((parts.get("weekday") ?? "").toLowerCase()),
  );
  return {
    minute: Number(parts.get("minute")),
    hour: Number(parts.get("hour")),
    dateMatches:
      schedule.months.has(Number(parts.get("month"))) &&
      (schedule.eitherDay ? day || weekday : day && weekday),
  };
}

/** Whether the schedule names the minute that contains `at`. */
export function matches(schedule: Schedule, at: number): boolean {
  const clock = wallClock(schedule, at);
  return clock.dateMatches && schedule.hours.has(clock.hour) && schedule.minutes.has(clock.minute);
}

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/**
 * The start of the first minute at or after `from` that the schedule names,
 * looking no further than `withinMs` ahead; undefined when none comes by then.
 * For telling when a job is due next (the log), not for running it. Skips the
 * days and hours that can't match, a day's skip stopping an hour short of
 * midnight so that a summer-time change never jumps over a minute.
 */
export function nextDue(
  schedule: Schedule,
  from: number,
  withinMs = 10 * 366 * DAY_MINUTES * MINUTE_MS,
): number | undefined {
  let at = Math.ceil(from / MINUTE_MS) * MINUTE_MS;
  const end = from + withinMs;
  while (at <= end) {
    const clock = wallClock(schedule, at);
    const toMidnight = DAY_MINUTES - (clock.hour * 60 + clock.minute);
    if (!clock.dateMatches && toMidnight > 60) {
      at += (toMidnight - 60) * MINUTE_MS;
    } else if (!clock.dateMatches || !schedule.hours.has(clock.hour)) {
      at += (60 - clock.minute) * MINUTE_MS;
    } else if (!schedule.minutes.has(clock.minute)) {
      at += MINUTE_MS;
    } else {
      return at;
    }
  }
  return undefined;
}
