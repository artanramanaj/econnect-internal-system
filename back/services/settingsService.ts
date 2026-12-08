import { Decimal } from "decimal.js";
import { prisma } from "../lib/prisma.js";
import {
  COMPANY_SETTINGS,
  QUOTE_DEFAULT_SETTINGS,
  SETTING_MIN_MARKUP_PCT,
  TERMS_SETTINGS,
  type CompanyDetails,
} from "../constants/quote.constants.js";
import {
  SETTINGS,
  settingSpec,
  type SettingGroup,
  type SettingSpec,
  type SettingType,
} from "../constants/settings.constants.js";
import type { Language } from "../i18n/languages.js";
import { personName, personSelect } from "../utils/person.js";
import { readSetting } from "./settingsRules.js";

/*
 * app_settings: read on every use — a handful of primary-key lookups — so a
 * change saved on the System Settings screen applies to the very next quote.
 * Which keys exist and how they are checked: constants/settings.constants.ts.
 */

/** The stored values of these keys, as used (services/settingsRules.ts). */
async function read(keys: readonly string[]): Promise<Map<string, string>> {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: [...keys] } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return new Map(
    keys.map((key) => {
      const spec = settingSpec(key)!;
      return [key, readSetting(spec, stored.get(key))];
    }),
  );
}

function companyFrom(values: Map<string, string>): CompanyDetails {
  const entries = Object.entries(COMPANY_SETTINGS).map(([field, key]) => [field, values.get(key)!]);
  return Object.fromEntries(entries) as CompanyDetails;
}

/**
 * What a quote PDF prints besides the quote, in one query: eConnect's own
 * details (a key missing from the table falls back to its placeholder; an
 * empty one is not printed) and the standard terms in the PDF's language.
 */
export async function getPdfSettings(lang: Language): Promise<{ company: CompanyDetails; terms: string }> {
  const termsKey = TERMS_SETTINGS[lang];
  const values = await read([...Object.values(COMPANY_SETTINGS), termsKey]);
  return { company: companyFrom(values), terms: values.get(termsKey)! };
}

/**
 * The overall markup (percent) below which a quote needs approval. A change
 * made by an admin applies to the very next save.
 */
export async function getMinMarkupPct(): Promise<Decimal> {
  const values = await read([SETTING_MIN_MARKUP_PCT]);
  return new Decimal(values.get(SETTING_MIN_MARKUP_PCT)!);
}

export interface QuoteDefaults {
  /** The markup a catalogue line starts with: "20". */
  markupPct: string;
  /** "Valid until" = quote date + this many days; 0 leaves it empty. */
  validityDays: number;
  pdfLanguage: Language;
}

/** What a new quote starts with, for the editor (GET /api/quotes/options). */
export async function getQuoteDefaults(): Promise<QuoteDefaults> {
  const values = await read(Object.values(QUOTE_DEFAULT_SETTINGS));
  return {
    markupPct: values.get(QUOTE_DEFAULT_SETTINGS.markupPct)!,
    validityDays: Number(values.get(QUOTE_DEFAULT_SETTINGS.validityDays)),
    pdfLanguage: values.get(QUOTE_DEFAULT_SETTINGS.pdfLanguage) as Language,
  };
}

/** The PDF's language when the request names none. */
export async function getDefaultPdfLanguage(): Promise<Language> {
  return (await getQuoteDefaults()).pdfLanguage;
}

// ---------- the System Settings screen ----------

export interface SettingDto {
  key: string;
  group: SettingGroup;
  type: SettingType;
  value: string;
  max: number;
  min?: number;
  required?: boolean;
  /** Null until it is first changed on the screen (the seed and the CLI do not count). */
  updatedAt: Date | null;
  updatedBy: { id: number; name: string } | null;
}

/** Every known setting, in the registry's order, with its value as used. */
export async function getAllSettings(): Promise<SettingDto[]> {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: SETTINGS.map((spec) => spec.key) } },
    select: {
      key: true,
      value: true,
      updatedAt: true,
      updatedBy: { select: { id: true, ...personSelect } },
    },
  });
  const byKey = new Map(rows.map((row) => [row.key, row]));

  return SETTINGS.map((spec: SettingSpec) => {
    const row = byKey.get(spec.key);
    const editor = row?.updatedBy ?? null;
    return {
      key: spec.key,
      group: spec.group,
      type: spec.type,
      value: readSetting(spec, row?.value),
      max: spec.max,
      ...(spec.min !== undefined ? { min: spec.min } : {}),
      ...(spec.required ? { required: true } : {}),
      // A row nobody changed on the screen carries the seed's timestamp: no news.
      updatedAt: editor ? row!.updatedAt : null,
      updatedBy: editor ? { id: editor.id, name: personName(editor) } : null,
    };
  });
}

/**
 * Stores the values that differ from what is in force, already checked and
 * normalised by validators/settings.schema.ts, in one transaction. A value
 * sent unchanged is not written, so "last changed by" stays honest. Returns
 * how many were written.
 */
export async function saveSettings(changes: Record<string, string>, userId: number): Promise<number> {
  const keys = Object.keys(changes);
  const current = await read(keys);
  const changed = keys.filter((key) => current.get(key) !== changes[key]);

  await prisma.$transaction(
    changed.map((key) =>
      prisma.appSetting.upsert({
        where: { key },
        update: { value: changes[key]!, updatedById: userId },
        create: { key, value: changes[key]!, updatedById: userId },
      }),
    ),
  );
  return changed.length;
}
