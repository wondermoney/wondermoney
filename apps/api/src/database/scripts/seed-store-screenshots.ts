import { pathToFileURL } from 'node:url';

import { RequestContext } from '@mikro-orm/core';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import { scriptFailure } from '@app/database/utils/script-failure';
import { seedPassword } from '@app/database/utils/seed';
import {
  isStoreScreenshotLocale,
  isStoreScreenshotProfile,
  STORE_SCREENSHOT_LOCALES,
  STORE_SCREENSHOT_PROFILES,
  type StoreScreenshotLocale,
  type StoreScreenshotProfile,
} from '@service/store-screenshots/store-screenshot-fixtures';

/**
 * `pnpm screenshots:seed:dev`: create or refresh the household screenshots are taken from, on the
 * local database `DB_*` points at (see `store-screenshot-seed.service.ts`). Safe to run again.
 *
 * `--profile store|eu` (default `store`): `store` builds Ana & Rui with Portuguese banks and
 * merchants, for the pt-PT store images; `eu` builds Clara & Lukas with banks and merchants found
 * across Europe and accounts in EUR, GBP, CHF and USD, for the other store languages and for
 * social and ad images.
 * `--locale en|pt-PT|es|it|fr|de` (default `en`) names the household's own things in that
 * language. `--as-of-date YYYY-MM-DD` dates the data up to that day instead of today.
 */

export interface StoreScreenshotSeedArgs {
  asOfDate: Date;
  locale: StoreScreenshotLocale;
  profile: StoreScreenshotProfile;
}

const USAGE = `Usage: screenshots:seed:dev [--profile ${STORE_SCREENSHOT_PROFILES.join('|')}] [--locale ${STORE_SCREENSHOT_LOCALES.join('|')}] [--as-of-date YYYY-MM-DD]`;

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
        profile: args.profile,
      }),
    );
    console.log(
      `Screenshot household is ready (${args.profile}/${args.locale}): sign in as ${result.ownerEmail}; partner ${result.partnerEmail}.`,
    );
  } finally {
    await closeDatabase();
    await closeBetterAuthPool();
  }
}

export function parseStoreScreenshotSeedArgs(args: string[]): StoreScreenshotSeedArgs {
  let asOfDate = new Date();
  let locale: StoreScreenshotLocale = 'en';
  let profile: StoreScreenshotProfile = 'store';
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--') continue;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${USAGE}; got ${args.join(' ')}`);
    index += 1;
    if (flag === '--locale') {
      if (!isStoreScreenshotLocale(value)) throw new Error(`${USAGE}; unknown locale ${value}`);
      locale = value;
    } else if (flag === '--profile') {
      if (!isStoreScreenshotProfile(value)) throw new Error(`${USAGE}; unknown profile ${value}`);
      profile = value;
    } else if (flag === '--as-of-date') {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
      const parsed = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 18)) : null;
      if (parsed?.toISOString().slice(0, 10) !== value) throw new Error(`Invalid --as-of-date value: ${value}`);
      asOfDate = parsed;
    } else {
      throw new Error(`${USAGE}; got ${args.join(' ')}`);
    }
  }
  return { asOfDate, locale, profile };
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error(...scriptFailure(error));
    process.exitCode = 1;
  });
}
