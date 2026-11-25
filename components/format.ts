/** Display helpers for YYYY-MM-DD calendar dates (KTD5). Dates are read as UTC days. */
import { displayDate } from "@/convex/lib/dates";

function toDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** "Wed 10 Mar" */
export const formatDay = displayDate;

/** "Wed 10 – Fri 12 Mar", or one day when start and end match. */
export function formatRange(start: string, end: string): string {
  if (start === end) return formatDay(start);
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const first = sameMonth ? formatDay(start).replace(/ \S+$/, "") : formatDay(start);
  return `${first} – ${formatDay(end)}`;
}

/** Whole days from `a` to `b` (negative when b is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}

/** Inclusive length of a range: a one-day loan is 1 day. */
export function rangeLength(start: string, end: string): number {
  return daysBetween(start, end) + 1;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Today in the browser's time zone. The server re-checks with APP_TIME_ZONE. */
export function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "12 Feb 2027" for a timestamp. */
export function formatDate(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(ms);
}

/** "just now", "5 min ago", "3 h ago", then the day ("Tue 2 Mar"). */
export function timeAgo(ms: number, now = Date.now()): string {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return formatStampDay(ms);
}

const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "Tue 2 Mar, 08:15" for a timestamp, in the browser's time zone. */
export function formatStamp(ms: number): string {
  return `${formatStampDay(ms)}, ${timeFormat.format(ms)}`;
}

/** "Tue 2 Mar" for a timestamp, in the browser's time zone. */
export function formatStampDay(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(ms);
}

/** Days a picked-up loan is past its end date, counted from the browser's today. */
export function daysLate(end: string): number {
  return Math.max(daysBetween(end, localToday()), 1);
}
