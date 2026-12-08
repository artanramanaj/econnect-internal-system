import { Decimal } from "decimal.js";
import type { SettingSpec } from "../constants/settings.constants.js";
import { isLanguage } from "../i18n/languages.js";
import type { MessageKey, MessageParams } from "../i18n/index.js";

/*
 * How a setting's value is checked before it is stored, and read back after.
 * Pure — no database — so services/settingsRules.test.ts covers it whole.
 */

export type SettingCheck =
  | { ok: true; value: string }
  | { ok: false; key: MessageKey; params?: MessageParams };

/** Checked after a comma is turned into the decimal point: Albanian writes 12,5. */
const PERCENT = /^\d+(\.\d{1,2})?$/;
const WHOLE = /^\d+$/;

function oneLine(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").trim();
}

function multiline(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim();
}

function outOfRange(spec: SettingSpec, key: MessageKey): SettingCheck {
  return { ok: false, key, params: { min: spec.min ?? 0, max: spec.max } };
}

/**
 * A value typed on the screen or the command line, checked against its spec
 * and normalised to what is stored: trimmed text, "12.5" rather than "12,50".
 */
export function checkSetting(spec: SettingSpec, raw: string): SettingCheck {
  switch (spec.type) {
    case "text":
    case "multiline": {
      const value = spec.type === "text" ? oneLine(raw) : multiline(raw);
      if (spec.required && value === "") return { ok: false, key: "validation.required" };
      if (value.length > spec.max) {
        return { ok: false, key: "validation.tooLong", params: { max: spec.max } };
      }
      return { ok: true, value };
    }
    case "percent": {
      const value = raw.trim().replace(",", ".");
      if (!PERCENT.test(value)) return outOfRange(spec, "validation.settingPercent");
      const number = new Decimal(value);
      if (number.lt(spec.min ?? 0) || number.gt(spec.max)) {
        return outOfRange(spec, "validation.settingPercent");
      }
      return { ok: true, value: number.toString() };
    }
    case "integer": {
      const value = raw.trim();
      if (!WHOLE.test(value)) return outOfRange(spec, "validation.settingWholeNumber");
      const number = Number(value);
      if (number < (spec.min ?? 0) || number > spec.max) {
        return outOfRange(spec, "validation.settingWholeNumber");
      }
      return { ok: true, value: String(number) };
    }
    case "language": {
      const value = raw.trim();
      return isLanguage(value) ? { ok: true, value } : { ok: false, key: "validation.localeInvalid" };
    }
  }
}

/**
 * A stored value as it is used. A number or a language that no longer parses
 * (typed into the table by hand) must not take quoting down, so it reads as
 * the default; so does a required text left empty. Text longer than today's
 * limit is still used: it was stored, and the PDF should print it.
 */
export function readSetting(spec: SettingSpec, stored: string | undefined): string {
  if (stored === undefined) return spec.defaultValue;

  if (spec.type === "text" || spec.type === "multiline") {
    const value = spec.type === "text" ? oneLine(stored) : multiline(stored);
    return spec.required && value === "" ? spec.defaultValue : value;
  }

  const checked = checkSetting(spec, stored);
  if (checked.ok) return checked.value;
  console.error(`[settings] ${spec.key} holds an invalid value: "${stored}"`);
  return spec.defaultValue;
}
