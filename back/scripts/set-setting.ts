import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { COMPANY_SETTINGS, SETTING_MIN_MARKUP_PCT } from "../constants/quote.constants.js";

/**
 * Reads or sets an app_settings value until there is a settings screen.
 *   npm run setting                                   (list every known key)
 *   npm run setting -- company.iban "XK05 1212 0123 4567 8906"
 *   npm run setting -- company.website ""             (empty: not printed)
 *
 * Only known keys are accepted, so a typo cannot create a setting nothing reads.
 */
const KNOWN_KEYS: readonly string[] = [SETTING_MIN_MARKUP_PCT, ...Object.values(COMPANY_SETTINGS)];

const [key, value] = process.argv.slice(2);

if (key === undefined) {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: [...KNOWN_KEYS] } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  console.table(KNOWN_KEYS.map((name) => ({ key: name, value: stored.get(name) ?? "(not set)" })));
} else if (!KNOWN_KEYS.includes(key)) {
  console.error(`Unknown setting "${key}". Known: ${KNOWN_KEYS.join(", ")}`);
  process.exitCode = 1;
} else if (value === undefined) {
  console.error(`Give a value: npm run setting -- ${key} "<value>"`);
  process.exitCode = 1;
} else {
  await prisma.appSetting.upsert({
    where: { key },
    update: { value: value.trim() },
    create: { key, value: value.trim() },
  });
  console.log(`${key} = "${value.trim()}"`);
}

await prisma.$disconnect();
