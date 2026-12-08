/**
 * The System Settings screen (GET/PATCH /api/settings). The server owns the
 * list of keys, their limits and their defaults
 * (back/constants/settings.constants.ts); the screen only lays them out and
 * words them.
 */

export type SettingGroup = 'company' | 'approval' | 'quoteDefaults';

/**
 *   text       one line
 *   multiline  line breaks kept
 *   percent    a number from min to max, at most 2 decimals, comma or dot
 *   integer    a whole number from min to max
 *   language   sq | en
 */
export type SettingType = 'text' | 'multiline' | 'percent' | 'integer' | 'language';

export interface Setting {
  /** "company.iban", "quote.min_markup_pct", … */
  key: string;
  group: SettingGroup;
  type: SettingType;
  /** As in force: the stored value, else the default. */
  value: string;
  /** Text: the longest value. Numbers: the largest. */
  max: number;
  /** Numbers only. */
  min?: number;
  /** Text only: may not be left empty. */
  required?: boolean;
  /** Null until someone first changes it on this screen. */
  updatedAt: string | null;
  updatedBy: { id: number; name: string } | null;
}

export interface SettingsResponse {
  settings: Setting[];
  /** admin.settings: may save. Without it (admin.settings.view) the screen is read-only. */
  canEdit: boolean;
}

export interface SettingsSaveResponse extends SettingsResponse {
  message: string;
}
