import { afterEach, describe, expect, it } from 'vitest';

import { tradeDateOfDay, tradeDisplayDate } from '../lib/trade-date';

const systemZone = process.env.TZ;
afterEach(() => {
  if (systemZone === undefined) delete process.env.TZ;
  else process.env.TZ = systemZone;
});

const ZONES = ['Pacific/Kiritimati', 'Pacific/Auckland', 'Europe/Madrid', 'UTC', 'America/Sao_Paulo', 'Pacific/Pago_Pago'];
const shownDay = (value: Date | string) => {
  const date = tradeDisplayDate(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()];
};

describe('the day of a portfolio trade', () => {
  it.each(ZONES)('is the stored day for a trade at midnight or noon UTC, read in %s', (zone) => {
    process.env.TZ = zone;
    expect(shownDay('2026-07-17T00:00:00.000Z')).toEqual([2026, 7, 17]);
    expect(shownDay('2026-07-17T12:00:00.000Z')).toEqual([2026, 7, 17]);
    expect(shownDay(new Date('2026-01-01T12:00:00.000Z'))).toEqual([2026, 1, 1]);
  });

  it.each(ZONES)('comes back as picked after saving in %s', (zone) => {
    process.env.TZ = zone;
    expect(tradeDateOfDay(new Date(2026, 0, 1)).toISOString()).toBe('2026-01-01T12:00:00.000Z');
    expect(tradeDateOfDay(new Date(2026, 6, 17, 23, 59)).toISOString()).toBe('2026-07-17T12:00:00.000Z');
    expect(shownDay(tradeDateOfDay(new Date(2026, 11, 31)))).toEqual([2026, 12, 31]);
  });

  it('is the local day of any other time', () => {
    process.env.TZ = 'Europe/Madrid';
    // Picked as 1 January in Madrid before trades were saved at noon UTC.
    expect(shownDay('2025-12-31T23:00:00.000Z')).toEqual([2026, 1, 1]);
    process.env.TZ = 'America/New_York';
    expect(shownDay('2026-07-17T01:30:00.000Z')).toEqual([2026, 7, 16]);
    expect(shownDay('2026-07-17T12:00:00.001Z')).toEqual([2026, 7, 17]);
  });

  it('is an invalid date for a trade without one', () => {
    expect(tradeDisplayDate(null).getTime()).toBeNaN();
    expect(tradeDisplayDate('nonsense').getTime()).toBeNaN();
  });
});
