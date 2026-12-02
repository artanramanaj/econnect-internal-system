/*
 * Wording for the dashboard's periods and figures. Each takes the locale, so a
 * component calls it from its template and a language switch re-renders it.
 */

/** "2026-12" as a date in that month. UTC, so no time zone can move it. */
function monthDate(key: string): Date {
  return new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1));
}

/** "2026-12" as "Dec", or as "December 2026" when `long`. */
export function formatMonth(key: string, locale: string, long = false): string {
  return monthDate(key).toLocaleDateString(
    locale,
    long ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { month: 'short', timeZone: 'UTC' },
  );
}

/** A headline amount in whole euros: "€186,420". The cents are in the lists below it. */
export function wholeEuros(value: string, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

/** A count or a quantity with the locale's grouping: "18,400", "2.5". */
export function formatNumber(value: string | number, locale: string, maxDecimals = 0): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: maxDecimals }).format(Number(value));
}
