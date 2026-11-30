import { readFileSync } from 'node:fs';

import { Reader } from 'mmdb-lib';

import logger from '@utils/logger';

/**
 * The country an account is created from, for product analytics (`Appuser.signupCountry`, sent as
 * the person's `country` on their service events). Read offline from DB-IP's "IP to Country
 * Lite" database (CC BY 4.0, https://db-ip.com), which the API image downloads when it is built
 * (`Dockerfile`, the `geoip` stage) and names in `GEOIP_COUNTRY_DB_PATH`. Nothing is asked of
 * any service when someone signs up, and only the two-letter code is kept: never the address.
 *
 * Without the file (a development server, the tests, a self-hoster's own build) every lookup is
 * null, and so is the country.
 */
export interface CountryReader {
  get(address: string): unknown;
}

const ISO_COUNTRY_CODE = /^[A-Z]{2}$/u;
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/iu;

let loaded: undefined | { path: string; reader: CountryReader | null };

/** The database at `path`, read once per process; null when it is missing or unreadable. */
export function countryReaderAt(path: string | undefined): CountryReader | null {
  const wanted = path?.trim();
  if (!wanted) return null;
  if (loaded?.path === wanted) return loaded.reader;
  let reader: CountryReader | null = null;
  try {
    reader = new Reader(readFileSync(wanted));
  } catch (error) { // no-excuse-ok: catch -- a missing database means no country, never a failed sign-up
    logger.warn({ error: error instanceof Error ? error.message : String(error) }, 'Country database not readable: sign-ups record no country');
  }
  loaded = { path: wanted, reader };
  return reader;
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

/** The sign-up's country from the configured database, or null. */
export function signupCountry(address: null | string | undefined, env: NodeJS.ProcessEnv = process.env): null | string {
  return countryOfAddress(countryReaderAt(env['GEOIP_COUNTRY_DB_PATH']), address);
}

/** Test seam: forgets the database this process read. */
export function resetCountryReader(): void {
  loaded = undefined;
}
