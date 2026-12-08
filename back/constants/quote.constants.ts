/**
 * Quoting constants: document numbering and the app_settings keys quoting
 * reads (their limits and defaults: constants/settings.constants.ts).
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
 * app_settings keys for what a new quote starts with. Every default below is
 * what EMS did before these were settings, so nothing changes until an admin
 * edits one on the System Settings screen.
 */
export const QUOTE_DEFAULT_SETTINGS = {
  /** The markup a catalogue line gets when it is added to a quote. */
  markupPct: "quote.default_markup_pct",
  /** "Valid until" = quote date + this many days; 0 leaves it empty. */
  validityDays: "quote.default_validity_days",
  /** The PDF's language when nobody picks one (preview, Sent, the list). */
  pdfLanguage: "quote.pdf_language",
} as const;

export const DEFAULT_QUOTE_MARKUP_PCT = "20";
export const DEFAULT_VALIDITY_DAYS = "0";
export const DEFAULT_PDF_LANGUAGE = "sq";

/**
 * app_settings keys for the standard terms printed on every quote PDF, one per
 * language: the PDF prints the one in its own language. Empty: not printed.
 */
export const TERMS_SETTINGS = {
  sq: "quote.terms_sq",
  en: "quote.terms_en",
} as const;

/**
 * app_settings keys for eConnect's own details, printed in the quote PDF's
 * header and footer. Seeded with placeholders (the legal name only) and filled
 * in on the System Settings screen (or `npm run setting -- <key> "<value>"`);
 * a key left empty is simply not printed.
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
  /** For clients paying from abroad; printed after the IBAN. */
  swift: "company.swift",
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
  swift: "",
};

/** A quote longer than this is refused; the editor is not built for more. */
export const MAX_QUOTE_LINES = 300;

/** Decimal(14, 2): the largest total a column can hold is below this. */
export const MAX_TOTAL = "1000000000000";
