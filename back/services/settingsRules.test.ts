import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  QUOTE_DEFAULT_SETTINGS,
  SETTING_MIN_MARKUP_PCT,
  TERMS_SETTINGS,
} from "../constants/quote.constants.js";
import { SETTINGS, settingSpec, type SettingSpec } from "../constants/settings.constants.js";
import { saveSettingsSchema } from "../validators/settings.schema.js";
import { checkSetting, readSetting } from "./settingsRules.js";

/*
 * What a setting accepts, how it is stored, and how a stored value is read
 * back. The System Settings screen, `npm run setting` and every reader go
 * through these two functions.
 */

const spec = (key: string): SettingSpec => settingSpec(key)!;
const threshold = spec(SETTING_MIN_MARKUP_PCT);
const markup = spec(QUOTE_DEFAULT_SETTINGS.markupPct);
const validity = spec(QUOTE_DEFAULT_SETTINGS.validityDays);
const language = spec(QUOTE_DEFAULT_SETTINGS.pdfLanguage);
const terms = spec(TERMS_SETTINGS.en);
const legalName = spec("company.legalName");
const iban = spec("company.iban");

describe("the settings registry", () => {
  it("knows each key once, and every default passes its own check", () => {
    const keys = SETTINGS.map((s) => s.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const s of SETTINGS) {
      assert.deepEqual(checkSetting(s, s.defaultValue), { ok: true, value: s.defaultValue }, s.key);
    }
  });

  it("ships today's behaviour: 10% threshold, 20% markup, no validity, Albanian, no terms", () => {
    assert.equal(threshold.defaultValue, "10");
    assert.equal(markup.defaultValue, "20");
    assert.equal(validity.defaultValue, "0");
    assert.equal(language.defaultValue, "sq");
    assert.equal(terms.defaultValue, "");
  });
});

describe("checking a value", () => {
  it("takes a percentage with up to 2 decimals, a comma for the point, within its bounds", () => {
    assert.deepEqual(checkSetting(threshold, " 12,50 "), { ok: true, value: "12.5" });
    assert.deepEqual(checkSetting(threshold, "0"), { ok: true, value: "0" });
    assert.deepEqual(checkSetting(threshold, "100"), { ok: true, value: "100" });
    assert.deepEqual(checkSetting(markup, "250"), { ok: true, value: "250" });
    for (const bad of ["100.01", "-1", "1.234", "ten", "", "1e2"]) {
      const checked = checkSetting(threshold, bad);
      assert.equal(checked.ok, false, bad);
      assert.deepEqual(checked.ok ? null : checked.params, { min: 0, max: 100 });
    }
  });

  it("takes a whole number of days from 0 to 365", () => {
    assert.deepEqual(checkSetting(validity, "030"), { ok: true, value: "30" });
    for (const bad of ["366", "1.5", "-3", "", "a"]) {
      assert.equal(checkSetting(validity, bad).ok, false, bad);
    }
  });

  it("takes only a language the PDF speaks", () => {
    assert.deepEqual(checkSetting(language, "en"), { ok: true, value: "en" });
    assert.deepEqual(checkSetting(language, "de"), { ok: false, key: "validation.localeInvalid" });
  });

  it("trims text to one line, and refuses it too long or a required one empty", () => {
    assert.deepEqual(checkSetting(iban, "  XK05 1212\n0123  "), { ok: true, value: "XK05 1212 0123" });
    assert.deepEqual(checkSetting(iban, ""), { ok: true, value: "" });
    assert.deepEqual(checkSetting(iban, "X".repeat(51)), {
      ok: false,
      key: "validation.tooLong",
      params: { max: 50 },
    });
    assert.deepEqual(checkSetting(legalName, "   "), { ok: false, key: "validation.required" });
  });

  it("keeps the line breaks of the terms", () => {
    assert.deepEqual(checkSetting(terms, "\r\nOne.\r\nTwo.\n"), { ok: true, value: "One.\nTwo." });
    assert.equal(checkSetting(terms, "x".repeat(4001)).ok, false);
  });
});

describe("reading a stored value", () => {
  it("reads a missing key as its default", () => {
    assert.equal(readSetting(threshold, undefined), "10");
  });

  it("reads a number typed into the table by hand as the default, never as a crash", () => {
    const logged = console.error;
    console.error = () => undefined;
    try {
      assert.equal(readSetting(threshold, "ten"), "10");
      assert.equal(readSetting(language, "fr"), "sq");
    } finally {
      console.error = logged;
    }
  });

  it("keeps a stored text even past today's limit, and an empty legal name reads as the placeholder", () => {
    assert.equal(readSetting(iban, "X".repeat(60)), "X".repeat(60));
    assert.equal(readSetting(legalName, ""), "eConnect Sh.p.k.");
  });
});

describe("the PATCH body", () => {
  it("normalises the values it is sent", () => {
    const parsed = saveSettingsSchema.parse({ [SETTING_MIN_MARKUP_PCT]: "12,5", "company.city": " Prishtinë " });
    assert.deepEqual(parsed, { [SETTING_MIN_MARKUP_PCT]: "12.5", "company.city": "Prishtinë" });
  });

  it("refuses an unknown key, a wrong value with its bounds, and an empty body", () => {
    const unknown = saveSettingsSchema.safeParse({ "company.logo": "x" });
    assert.equal(unknown.success, false);
    assert.equal(unknown.error?.issues[0]?.code, "unrecognized_keys");

    const wrong = saveSettingsSchema.safeParse({ [QUOTE_DEFAULT_SETTINGS.validityDays]: "400" });
    assert.equal(wrong.success, false);
    const issue = wrong.error!.issues[0]!;
    assert.equal(issue.message, "validation.settingWholeNumber");
    assert.deepEqual(issue.path, [QUOTE_DEFAULT_SETTINGS.validityDays]);
    assert.deepEqual((issue as { params?: unknown }).params, { min: 0, max: 365 });

    assert.equal(saveSettingsSchema.safeParse({}).success, false);
    assert.equal(saveSettingsSchema.safeParse({ [SETTING_MIN_MARKUP_PCT]: 12 }).success, false);
  });
});
