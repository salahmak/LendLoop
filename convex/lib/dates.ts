/**
 * Calendar dates are plain `YYYY-MM-DD` strings (KTD5). "Today" depends on
 * APP_TIME_ZONE, never on the server clock's zone.
 */
export function appTimeZone(): string {
  return process.env.APP_TIME_ZONE || "UTC";
}

/** The calendar date of `instant` in `timeZone`, as YYYY-MM-DD. */
export function calendarDate(instant: number, timeZone = appTimeZone()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

export function today(timeZone = appTimeZone()): string {
  return calendarDate(Date.now(), timeZone);
}

/** Adds whole days to a YYYY-MM-DD date (negative days go back). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  return utc.toISOString().slice(0, 10);
}
