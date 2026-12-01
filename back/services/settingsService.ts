import { Decimal } from "decimal.js";
import { prisma } from "../lib/prisma.js";
import {
  COMPANY_PLACEHOLDERS,
  COMPANY_SETTINGS,
  DEFAULT_MIN_MARKUP_PCT,
  SETTING_MIN_MARKUP_PCT,
  type CompanyDetails,
} from "../constants/quote.constants.js";

/**
 * eConnect's own details for the quote PDF, in one query. A key missing from
 * the table falls back to its placeholder; values are trimmed, and an empty
 * one is not printed.
 */
export async function getCompanyDetails(): Promise<CompanyDetails> {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: Object.values(COMPANY_SETTINGS) } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value.trim()]));

  const details = { ...COMPANY_PLACEHOLDERS };
  for (const [field, key] of Object.entries(COMPANY_SETTINGS) as [keyof CompanyDetails, string][]) {
    details[field] = stored.get(key) ?? details[field];
  }
  return details;
}

/**
 * The overall markup (percent) below which a quote needs approval. Read from
 * app_settings on every call: it is one primary-key lookup, and a change made
 * by an admin applies to the very next save.
 */
export async function getMinMarkupPct(): Promise<Decimal> {
  const row = await prisma.appSetting.findUnique({
    where: { key: SETTING_MIN_MARKUP_PCT },
    select: { value: true },
  });

  try {
    return new Decimal(row?.value ?? DEFAULT_MIN_MARKUP_PCT);
  } catch {
    // A value someone mistyped into the table must not take quoting down.
    console.error(`[settings] ${SETTING_MIN_MARKUP_PCT} is not a number: "${row?.value}"`);
    return new Decimal(DEFAULT_MIN_MARKUP_PCT);
  }
}
