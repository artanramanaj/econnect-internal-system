/*
 * Calendar days. DATE columns hold a day, not an instant: they are written as
 * midnight UTC and read back in UTC, and compared as "2026-12-01" text.
 */

/** Today's calendar day on the server, "2026-12-01" — comparable as text. */
export function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "2026-12-01" → the value a DATE column stores for that day. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** A DATE column as the calendar day it holds. */
export function dateToDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
