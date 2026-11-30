import { afterEach, describe, expect, it } from 'vitest';

import { countryOfAddress, type CountryReader, resetCountryReader, signupCountry } from '@service/analytics/signup-country';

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
});
