import { afterEach, describe, expect, it, vi } from 'vitest';

import { countryOfAddress, type CountryReader, reportCountryDatabase, resetCountryReader, signupCountry, signupCountryOfSession } from '@service/analytics/signup-country';

/** A stand-in for the DB-IP database: the records it would hold, in its (GeoIP2 Country) shape. */
function fakeReader(records: Record<string, unknown>): CountryReader {
  return {
    get: (address) => {
      if (address.includes('bad')) throw new Error('not an address');
      return records[address] ?? null;
    },
  };
}

describe('the country of a sign-up', () => {
  afterEach(() => { resetCountryReader(); });

  const reader = fakeReader({
    '198.51.100.7': { continent: { code: 'EU' }, country: { iso_code: 'PT' } },
    '203.0.113.9': { country: { iso_code: 'portugal' } },
    '203.0.113.10': { continent: { code: 'EU' } },
    '2001:db8::1': { country: { iso_code: 'ES' } },
  });

  it.each([
    ['an IPv4 address', '198.51.100.7', 'PT'],
    ['an IPv6 address', '2001:db8::1', 'ES'],
    ['an IPv4 address written as IPv6', '::ffff:198.51.100.7', 'PT'],
    ['an address the database does not place', '192.0.2.1', null],
    ['a record without a country', '203.0.113.10', null],
    ['a record whose country is not a two-letter code', '203.0.113.9', null],
    ['something that is not an address', 'bad', null],
    ['no address', null, null],
  ] as const)('reads %s', (_case, address, country) => {
    expect(countryOfAddress(reader, address)).toBe(country);
  });

  it('is null without the database, whatever the address', () => {
    expect(countryOfAddress(null, '198.51.100.7')).toBeNull();
    expect(signupCountry('198.51.100.7', {})).toBeNull();
    expect(signupCountry('198.51.100.7', { GEOIP_COUNTRY_DB_PATH: '/nonexistent/dbip-country-lite.mmdb' })).toBeNull();
  });

  it('asks nothing of the session without a database or while delivery is off', async () => {
    const sessionAddress = vi.fn(() => Promise.resolve('198.51.100.7'));

    expect(await signupCountryOfSession('session-1', { env: { ANALYTICS_OUTBOX_MODE: 'live' }, sessionAddress })).toBeNull();
    expect(await signupCountryOfSession('session-1', { env: { GEOIP_COUNTRY_DB_PATH: '/nonexistent/dbip.mmdb' }, sessionAddress })).toBeNull();
    expect(await signupCountryOfSession('session-1', { env: { ANALYTICS_OUTBOX_MODE: 'live', GEOIP_COUNTRY_DB_PATH: '/nonexistent/dbip.mmdb' }, sessionAddress })).toBeNull();
    expect(sessionAddress).not.toHaveBeenCalled();
  });

  it('says at startup when sign-ups will record no country, loudly when the database cannot be read', () => {
    const log = { info: vi.fn(), warn: vi.fn() };

    reportCountryDatabase({}, log);
    expect(log.info).not.toHaveBeenCalled();

    reportCountryDatabase({ ANALYTICS_OUTBOX_MODE: 'live' }, log);
    expect(log.info).toHaveBeenCalledTimes(1);

    reportCountryDatabase({ ANALYTICS_OUTBOX_MODE: 'live', GEOIP_COUNTRY_DB_PATH: '/nonexistent/dbip.mmdb' }, log);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ path: '/nonexistent/dbip.mmdb' }), expect.stringContaining('not readable'));
  });
});
