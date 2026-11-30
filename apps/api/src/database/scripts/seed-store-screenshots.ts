import { pathToFileURL } from 'node:url';

import { RequestContext } from '@mikro-orm/core';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import { seedPassword } from '@app/database/utils/seed';
import {
  isStoreScreenshotLocale,
  STORE_SCREENSHOT_LOCALES,
  type StoreScreenshotLocale,
} from '@service/store-screenshots/store-screenshot-fixtures';

/**
 * `pnpm screenshots:seed:dev`: create or refresh the household the App Store and Google Play
 * screenshots are taken from, on the local database `DB_*` points at (see
 * `store-screenshot-seed.service.ts`). Safe to run again.
 *
 * `--locale en|pt-PT|es|it` (default `en`) names the household's own things in that language; rerun
 * it with each store language before capturing that language's set. `--as-of-date YYYY-MM-DD` dates
 * the data up to that day instead of today. Both people sign in with `SEED_SCREENSHOTS_PASSWORD`, or
 * the development seed's default password.
 */

export interface StoreScreenshotSeedArgs {
  asOfDate: Date;
  locale: StoreScreenshotLocale;
}

const USAGE = `Usage: screenshots:seed:dev [--locale ${STORE_SCREENSHOT_LOCALES.join('|')}] [--as-of-date YYYY-MM-DD]`;

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const args = parseStoreScreenshotSeedArgs(argv);
  const { seedStoreScreenshots } = await import('@service/store-screenshots/store-screenshot-seed.service');
  const { closeBetterAuthPool } = await import('@service/auth/better-auth');
  await connectDatabase();
  try {
    const result = await RequestContext.create(DI.em, () =>
      seedStoreScreenshots({
        asOfDate: args.asOfDate,
        em: DI.em,
        locale: args.locale,
        password: seedPassword('SCREENSHOTS'),
      }),
    );
    console.log(`Store screenshot household is ready (${args.locale}): sign in as ${result.ownerEmail}; partner ${result.partnerEmail}.`);
  } finally {
    await closeDatabase();
    await closeBetterAuthPool();
  }
}

export function parseStoreScreenshotSeedArgs(args: string[]): StoreScreenshotSeedArgs {
  let asOfDate = new Date();
  let locale: StoreScreenshotLocale = 'en';
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--') continue;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${USAGE}; got ${args.join(' ')}`);
    index += 1;
    if (flag === '--locale') {
      if (!isStoreScreenshotLocale(value)) throw new Error(`${USAGE}; unknown locale ${value}`);
      locale = value;
    } else if (flag === '--as-of-date') {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
      const parsed = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 18)) : null;
      if (parsed?.toISOString().slice(0, 10) !== value) throw new Error(`Invalid --as-of-date value: ${value}`);
      asOfDate = parsed;
    } else {
      throw new Error(`${USAGE}; got ${args.join(' ')}`);
    }
  }
  return { asOfDate, locale };
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
