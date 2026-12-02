import { Decimal } from "decimal.js";
import { money, percent } from "./quotePricing.js";

/*
 * The arithmetic behind the sales dashboard. Pure: no database — so the
 * period and bucketing rules can be unit-tested.
 *
 *  - A month is a calendar month in Kosovo, not in UTC: a quote sent at 00:30
 *    on 1 December belongs to December, although the database holds 23:30 UTC
 *    on 30 November.
 *  - "Quoted" counts a quote once per month, at the last version sent in that
 *    month: correcting an offer twice in a week does not triple what was
 *    quoted. A version sent in a later month counts again there.
 *  - Amounts are net (subtotal, excl. VAT), Decimal end to end.
 */

/** Kosovo's time zone (CET/CEST); the quote PDF dates its pages in it too. */
export const BUSINESS_TIME_ZONE = "Europe/Belgrade";

const zoned = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** What the clock on the office wall shows at that instant. */
function wallClock(instant: Date): WallClock {
  const parts = zoned.formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** How far the business time zone is ahead of UTC at that instant, in ms. */
function offsetAt(instant: Date): number {
  const wall = wallClock(instant);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant a month starts: midnight on the 1st, business time. `month` may
 * run past 12 (13 is next January), which is how a range finds its end.
 */
function monthStart(year: number, month: number): Date {
  // Midnight UTC on the 1st is within two hours of it, and the clocks change
  // on a last Sunday, never there — so the offset is the same at both.
  const guess = Date.UTC(year, month - 1, 1);
  return new Date(guess - offsetAt(new Date(guess)));
}

function toKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** The business month an instant falls in, "2026-12". */
export function monthKeyOf(instant: Date): string {
  const { year, month } = wallClock(instant);
  return toKey(year, month);
}

/** A stretch of time: from `from` up to, not including, `to`. */
export interface Period {
  from: Date;
  to: Date;
}

/** "2026-12" as the instants it runs between. */
export function monthRange(key: string): Period {
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  return { from: monthStart(year, month), to: monthStart(year, month + 1) };
}

/** The `count` months ending with the one `now` falls in, oldest first. */
export function lastMonths(now: Date, count: number): string[] {
  const { year, month } = wallClock(now);
  const latest = year * 12 + (month - 1);
  const keys: string[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const index = latest - back;
    keys.push(toKey(Math.floor(index / 12), (index % 12) + 1));
  }
  return keys;
}

export interface Quarter extends Period {
  year: number;
  /** 1 to 4. */
  quarter: number;
}

/** The calendar quarter `now` falls in. */
export function quarterOf(now: Date): Quarter {
  const { year, month } = wallClock(now);
  const quarter = Math.ceil(month / 3);
  const first = (quarter - 1) * 3 + 1;
  return { year, quarter, from: monthStart(year, first), to: monthStart(year, first + 3) };
}

/** A version that was marked Sent. */
export interface SentRevision {
  quoteId: number;
  sentAt: Date;
  subtotal: Decimal.Value;
}

/** A version the client accepted. */
export interface AcceptedRevision {
  acceptedAt: Date;
  subtotal: Decimal.Value;
  totalCost: Decimal.Value;
}

export interface MonthFigures {
  /** "2026-12" */
  month: string;
  quoted: Decimal;
  accepted: Decimal;
}

/**
 * What was quoted and what was accepted in each of `months`, in that order.
 * A month with neither is there with zeros; anything outside them is ignored.
 */
export function quotedVsAccepted(
  months: readonly string[],
  sent: readonly SentRevision[],
  accepted: readonly AcceptedRevision[],
): MonthFigures[] {
  // Per month, the last version of each quote sent in it.
  const lastSent = new Map<string, Map<number, SentRevision>>();
  for (const revision of sent) {
    const month = monthKeyOf(revision.sentAt);
    const quotes = lastSent.get(month) ?? new Map<number, SentRevision>();
    const known = quotes.get(revision.quoteId);
    if (!known || revision.sentAt.getTime() > known.sentAt.getTime()) {
      quotes.set(revision.quoteId, revision);
    }
    lastSent.set(month, quotes);
  }

  return months.map((month) => {
    let quoted = new Decimal(0);
    for (const revision of lastSent.get(month)?.values() ?? []) {
      quoted = quoted.plus(revision.subtotal);
    }
    return { month, quoted: money(quoted), accepted: acceptedIn(month, accepted).subtotal };
  });
}

export interface AcceptedTotals {
  count: number;
  subtotal: Decimal;
  totalCost: Decimal;
}

/** The versions accepted in one month, added up. */
export function acceptedIn(month: string, accepted: readonly AcceptedRevision[]): AcceptedTotals {
  let count = 0;
  let subtotal = new Decimal(0);
  let totalCost = new Decimal(0);
  for (const revision of accepted) {
    if (monthKeyOf(revision.acceptedAt) !== month) continue;
    count += 1;
    subtotal = subtotal.plus(revision.subtotal);
    totalCost = totalCost.plus(revision.totalCost);
  }
  return { count, subtotal: money(subtotal), totalCost: money(totalCost) };
}

/**
 * The markup over several quotes taken together: (subtotal − cost) / cost ×
 * 100 on their sums, the formula of one quote's overall markup. Weighted by
 * size on purpose — a mean of the percentages would let a small quote at 200%
 * hide a large one at 8%. Null when there is no cost to mark up.
 */
export function weightedMarkupPct(subtotal: Decimal.Value, totalCost: Decimal.Value): Decimal | null {
  const cost = new Decimal(totalCost);
  if (cost.isZero()) return null;
  return percent(new Decimal(subtotal).minus(cost).div(cost).times(100));
}

/**
 * Of the quotes that got their answer — accepted, declined, or none in time —
 * the share accepted. Null when none was decided.
 */
export function winRatePct(accepted: number, declined: number, expired: number): Decimal | null {
  const decided = accepted + declined + expired;
  if (decided === 0) return null;
  return percent(new Decimal(accepted).div(decided).times(100));
}

const DAY_MS = 86_400_000;

/** Whole days from `then` to `now`: a quote sent this morning has waited 0. */
export function daysSince(then: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - then.getTime()) / DAY_MS));
}
