import {
  COMPANY_PLACEHOLDERS,
  COMPANY_SETTINGS,
  DEFAULT_MIN_MARKUP_PCT,
  DEFAULT_PDF_LANGUAGE,
  DEFAULT_QUOTE_MARKUP_PCT,
  DEFAULT_VALIDITY_DAYS,
  QUOTE_DEFAULT_SETTINGS,
  SETTING_MIN_MARKUP_PCT,
  TERMS_SETTINGS,
  type CompanyDetails,
} from "./quote.constants.js";

/**
 * Every app_settings key EMS knows, with how its value is checked and what it
 * reads as when the table has no row for it. The one list behind the System
 * Settings screen (GET/PATCH /api/settings), `npm run setting`, the seed and
 * the readers in services/settingsService.ts. A key not listed here cannot be
 * set: a typo must not create a setting nothing reads.
 */

/** The sections of the System Settings screen. */
export const SETTING_GROUPS = ["company", "approval", "quoteDefaults"] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

/**
 * How a value is checked and normalised before it is stored
 * (services/settingsRules.ts):
 *   text       one line, trimmed, at most `max` characters
 *   multiline  line breaks kept, trimmed, at most `max` characters
 *   percent    a number from `min` to `max`, at most 2 decimals
 *   integer    a whole number from `min` to `max`
 *   language   sq | en
 */
export type SettingType = "text" | "multiline" | "percent" | "integer" | "language";

export interface SettingSpec {
  key: string;
  group: SettingGroup;
  type: SettingType;
  /** What a key missing from the table reads as, and what the seed writes. */
  defaultValue: string;
  /** Text: the longest value. Numbers: the largest. */
  max: number;
  /** Numbers only: the smallest value. */
  min?: number;
  /** Text only: may not be left empty. */
  required?: boolean;
}

/** Lengths for eConnect's own details, as printed on the quote PDF. */
const COMPANY_MAX: Record<keyof CompanyDetails, number> = {
  legalName: 160,
  address: 255,
  city: 100,
  fiscalNumber: 40,
  vatNumber: 40,
  phone: 50,
  email: 120,
  website: 120,
  bankName: 120,
  iban: 50,
  swift: 20,
};

const companySpecs: SettingSpec[] = (
  Object.keys(COMPANY_SETTINGS) as (keyof CompanyDetails)[]
).map((field) => ({
  key: COMPANY_SETTINGS[field],
  group: "company",
  type: "text",
  defaultValue: COMPANY_PLACEHOLDERS[field],
  max: COMPANY_MAX[field],
  // A quote PDF without the company's name would not say who offers it.
  ...(field === "legalName" ? { required: true } : {}),
}));

export const SETTINGS: readonly SettingSpec[] = [
  ...companySpecs,
  {
    key: SETTING_MIN_MARKUP_PCT,
    group: "approval",
    type: "percent",
    defaultValue: DEFAULT_MIN_MARKUP_PCT,
    min: 0,
    max: 100,
  },
  {
    key: QUOTE_DEFAULT_SETTINGS.markupPct,
    group: "quoteDefaults",
    type: "percent",
    defaultValue: DEFAULT_QUOTE_MARKUP_PCT,
    min: 0,
    max: 1000,
  },
  {
    key: QUOTE_DEFAULT_SETTINGS.validityDays,
    group: "quoteDefaults",
    type: "integer",
    defaultValue: DEFAULT_VALIDITY_DAYS,
    min: 0,
    max: 365,
  },
  {
    key: QUOTE_DEFAULT_SETTINGS.pdfLanguage,
    group: "quoteDefaults",
    type: "language",
    defaultValue: DEFAULT_PDF_LANGUAGE,
    max: 2,
  },
  {
    key: TERMS_SETTINGS.sq,
    group: "quoteDefaults",
    type: "multiline",
    defaultValue: "",
    max: 4000,
  },
  {
    key: TERMS_SETTINGS.en,
    group: "quoteDefaults",
    type: "multiline",
    defaultValue: "",
    max: 4000,
  },
];

export const SETTING_KEYS: readonly string[] = SETTINGS.map((spec) => spec.key);

export function settingSpec(key: string): SettingSpec | undefined {
  return SETTINGS.find((spec) => spec.key === key);
}
