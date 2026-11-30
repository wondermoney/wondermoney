import { readFileSync } from 'node:fs';

import { Reader } from 'mmdb-lib';

import { isAnalyticsOutboxEnabled } from '@service/analytics/analytics-outbox.service';
import logger from '@utils/logger';

/**
 * The country an account is created from, for product analytics (`Appuser.signupCountry`, sent as
 * the person's `country` on their service events). Read offline from DB-IP's "IP to Country
 * Lite" database (CC BY 4.0, https://db-ip.com), which the API image downloads when it is built
 * (`Dockerfile`, the `geoip` stage) and names in `GEOIP_COUNTRY_DB_PATH`. Nothing is asked of
 * any service when someone signs up, and only the two-letter code is kept: never the address.
 *
 * Without the file (a development server, the tests, a build that could not download it) every
 * lookup is null, and so is the country; `reportCountryDatabase` says so once, at startup.
 */
export interface CountryReader {
  get(address: string): unknown;
}

const ISO_COUNTRY_CODE = /^[A-Z]{2}$/u;
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/iu;

let loaded: undefined | { error?: string; path: string; reader: CountryReader | null };

function load(path: string): NonNullable<typeof loaded> {
  if (loaded?.path === path) return loaded;
  try {
    loaded = { path, reader: new Reader(readFileSync(path)) };
  } catch (error) { // no-excuse-ok: catch -- a missing database means no country, never a failed sign-up
    loaded = { error: error instanceof Error ? error.message : String(error), path, reader: null };
  }
  return loaded;
}

/** The database at `path`, read once per process; null when it is unset, missing or unreadable. */
export function countryReaderAt(path: string | undefined): CountryReader | null {
  const wanted = path?.trim();
  return wanted ? load(wanted).reader : null;
}

/** The two-letter country of `address`, or null for an address the database does not place. */
export function countryOfAddress(reader: CountryReader | null, address: null | string | undefined): null | string {
  if (!reader || !address) return null;
  const plain = IPV4_MAPPED.exec(address.trim())?.[1] ?? address.trim();
  let record: unknown;
  try {
    record = reader.get(plain);
  } catch { // no-excuse-ok: catch -- an address the reader cannot parse has no country
    return null;
  }
  const code = (record as null | undefined | { country?: { iso_code?: unknown } })?.country?.iso_code;
  return typeof code === 'string' && ISO_COUNTRY_CODE.test(code) ? code : null;
}

/** The country of `address` from the configured database, or null. */
export function signupCountry(address: null | string | undefined, env: NodeJS.ProcessEnv = process.env): null | string {
  return countryOfAddress(countryReaderAt(env['GEOIP_COUNTRY_DB_PATH']), address);
}

/**
 * A new account's country, from the address its better-auth session was created from: the client
 * address the API resolved for that request (`middleware/client-ip.ts`, the rate limiters'
 * address), so the person's own device even when the auth callback itself comes from the web
 * server (the Google and OIDC sign-in completion). Only while analytics delivery is on and a
 * database is loaded; a failed lookup is no country, never a failed sign-up.
 */
export async function signupCountryOfSession(
  sessionId: string | undefined,
  options: Readonly<{ env?: NodeJS.ProcessEnv; sessionAddress?: (sessionId: string) => Promise<null | string> }> = {},
): Promise<null | string> {
  const env = options.env ?? process.env;
  if (!sessionId || !isAnalyticsOutboxEnabled(env)) return null;
  const reader = countryReaderAt(env['GEOIP_COUNTRY_DB_PATH']);
  if (!reader) return null;
  try {
    const sessionAddress = options.sessionAddress ?? (await import('@service/auth/better-auth')).authSessionIpAddress;
    return countryOfAddress(reader, await sessionAddress(sessionId));
  } catch (error) { // no-excuse-ok: catch -- analytics must never fail the sign-up
    logger.warn({ error: error instanceof Error ? error.message : String(error) }, 'Sign-up country not read');
    return null;
  }
}

/**
 * At API startup: whether sign-ups will record a country. Says so once, loudly when the database
 * is configured but cannot be read, and only while analytics delivery is on, the one case it is
 * used.
 */
export function reportCountryDatabase(env: NodeJS.ProcessEnv = process.env, log: Pick<typeof logger, 'info' | 'warn'> = logger): void {
  if (!isAnalyticsOutboxEnabled(env)) return;
  const path = env['GEOIP_COUNTRY_DB_PATH']?.trim();
  if (!path) {
    log.info('No country database (GEOIP_COUNTRY_DB_PATH): sign-ups record no country');
    return;
  }
  const { error } = load(path);
  if (error) log.warn({ error, path }, 'Country database not readable: sign-ups record no country');
  else log.info({ path }, 'Country database loaded: sign-ups record their country');
}

/** Test seam: forgets the database this process read. */
export function resetCountryReader(): void {
  loaded = undefined;
}
