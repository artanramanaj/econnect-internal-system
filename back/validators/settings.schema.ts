import { z } from "zod";
import { SETTINGS } from "../constants/settings.constants.js";
import { checkSetting } from "../services/settingsRules.js";

/**
 * PATCH /api/settings: { "<key>": "<value>", … }, any subset of the known keys
 * (constants/settings.constants.ts), every value a string. Each value comes
 * out checked and normalised; a key nobody knows is refused, by name.
 */
const shape = Object.fromEntries(
  SETTINGS.map((spec) => [
    spec.key,
    z
      .string()
      .transform((raw, ctx) => {
        const checked = checkSetting(spec, raw);
        if (checked.ok) return checked.value;
        ctx.addIssue({ code: "custom", message: checked.key, params: checked.params });
        return z.NEVER;
      })
      .optional(),
  ]),
);

export const saveSettingsSchema = z
  .strictObject(shape)
  .refine((body) => Object.keys(body).length > 0, { message: "validation.nothingToUpdate" });

export type SaveSettingsInput = Record<string, string>;
