import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { SETTING_KEYS, settingSpec } from "../constants/settings.constants.js";
import { checkSetting, readSetting } from "../services/settingsRules.js";

/**
 * Reads or sets an app_settings value from the command line; the System
 * Settings screen (/settings) does the same for a super admin.
 *   npm run setting                                   (list every known key)
 *   npm run setting -- company.iban "XK05 1212 0123 4567 8906"
 *   npm run setting -- company.website ""             (empty: not printed)
 *
 * Only known keys are accepted (constants/settings.constants.ts), so a typo
 * cannot create a setting nothing reads, and each value is checked as the
 * screen checks it.
 */
const [key, value] = process.argv.slice(2);
const spec = key === undefined ? undefined : settingSpec(key);

if (key === undefined) {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: [...SETTING_KEYS] } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  console.table(
    SETTING_KEYS.map((name) => ({
      key: name,
      value: stored.has(name) ? stored.get(name) : `(not set: ${readSetting(settingSpec(name)!, undefined) || "empty"})`,
    })),
  );
} else if (!spec) {
  console.error(`Unknown setting "${key}". Known: ${SETTING_KEYS.join(", ")}`);
  process.exitCode = 1;
} else if (value === undefined) {
  console.error(`Give a value: npm run setting -- ${key} "<value>"`);
  process.exitCode = 1;
} else {
  const checked = checkSetting(spec, value);
  if (!checked.ok) {
    console.error(`Invalid value for ${key}: ${checked.key} ${JSON.stringify(checked.params ?? {})}`);
    process.exitCode = 1;
  } else {
    // updatedById left null: the screen's "last changed by" names people, not scripts.
    await prisma.appSetting.upsert({
      where: { key },
      update: { value: checked.value, updatedById: null },
      create: { key, value: checked.value },
    });
    console.log(`${key} = "${checked.value}"`);
  }
}

await prisma.$disconnect();
