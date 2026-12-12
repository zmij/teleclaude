/**
 * A time as the owner reads it: `14:05` today, `Tue 14:05` within a week,
 * else the date. `timeZone` is for tests; the default is the machine's.
 */
export function clockText(at: number, now: number, timeZone?: string): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...zone,
  }).format(at);
  const day = (ms: number) =>
    new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...zone,
    }).format(ms);
  if (day(at) === day(now)) {
    return time;
  }
  if (at - now < 6 * 24 * 60 * 60 * 1000) {
    const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", ...zone }).format(at);
    return `${weekday} ${time}`;
  }
  return `${day(at)} ${time}`;
}
