/**
 * Quoting constants: document numbering and the settings key for the approval
 * threshold.
 */

/** document_sequences.doc_type values and their prefixes. */
export const QUOTE_SEQUENCE = { docType: "QUOTE", prefix: "EC" } as const;
/** Project numbers (PRJ-2026-0001) restart every year, like quote numbers. */
export const PROJECT_SEQUENCE = { docType: "PROJECT", prefix: "PRJ" } as const;
/** Partner numbers never restart, hence year 0. */
export const PARTNER_SEQUENCE = { docType: "PARTNER", prefix: "P", year: 0 } as const;

/**
 * app_settings key: a quote whose overall markup is below this percentage
 * needs an admin's approval before it can be sent.
 */
export const SETTING_MIN_MARKUP_PCT = "quote.min_markup_pct";

/**
 * What the seed writes for that setting, and what is used on a database that
 * was never seeded. The stored value always wins.
 */
export const DEFAULT_MIN_MARKUP_PCT = "10";

/**
 * app_settings keys for eConnect's own details, printed in the quote PDF's
 * header and footer. Seeded with placeholders (the legal name only) and filled
 * in with `npm run setting -- <key> "<value>"`; a key left empty is simply not
 * printed.
 */
export const COMPANY_SETTINGS = {
  legalName: "company.legalName",
  address: "company.address",
  city: "company.city",
  fiscalNumber: "company.fiscalNumber",
  vatNumber: "company.vatNumber",
  phone: "company.phone",
  email: "company.email",
  website: "company.website",
  bankName: "company.bankName",
  iban: "company.iban",
} as const;

export type CompanyDetails = Record<keyof typeof COMPANY_SETTINGS, string>;

/** What the seed writes; a real value set later is never overwritten. */
export const COMPANY_PLACEHOLDERS: CompanyDetails = {
  legalName: "eConnect Sh.p.k.",
  address: "",
  city: "",
  fiscalNumber: "",
  vatNumber: "",
  phone: "",
  email: "",
  website: "",
  bankName: "",
  iban: "",
};

/** A quote longer than this is refused; the editor is not built for more. */
export const MAX_QUOTE_LINES = 300;

/** Decimal(14, 2): the largest total a column can hold is below this. */
export const MAX_TOTAL = "1000000000000";
