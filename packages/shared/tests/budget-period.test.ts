import { afterEach, describe, expect, it } from 'vitest';

import { daysLeftInBudgetPeriod } from '../lib/budget-period';

const december = { firstDay: '2026-11-25', lastDay: '2026-12-24' };
const january = { firstDay: '2026-12-25', lastDay: '2027-01-24' };

describe('daysLeftInBudgetPeriod', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  it('counts the days after today, so the last day has none', () => {
    expect(daysLeftInBudgetPeriod(december, new Date('2026-12-23T12:00:00Z'))).toBe(1);
    expect(daysLeftInBudgetPeriod(december, new Date('2026-12-24T23:59:59Z'))).toBe(0);
    expect(daysLeftInBudgetPeriod(december, new Date('2026-11-25T00:00:00Z'))).toBe(29);
  });

  it('counts a calendar month, short and leap ones too', () => {
    expect(daysLeftInBudgetPeriod({ firstDay: '2027-02-01', lastDay: '2027-02-28' }, new Date('2027-02-01T12:00:00Z'))).toBe(27);
    expect(daysLeftInBudgetPeriod({ firstDay: '2028-02-01', lastDay: '2028-02-29' }, new Date('2028-02-28T12:00:00Z'))).toBe(1);
    // The latest start day, across a short month.
    expect(daysLeftInBudgetPeriod({ firstDay: '2027-02-28', lastDay: '2027-03-27' }, new Date('2027-02-28T12:00:00Z'))).toBe(27);
  });

  it.each(['America/Los_Angeles', 'Pacific/Auckland', 'UTC'])('reads the day as the API does, in %s', (timeZone) => {
    process.env.TZ = timeZone;
    // One second apart: the last of December's budget month, then the first of January's.
    expect(daysLeftInBudgetPeriod(december, new Date('2026-12-24T23:59:59Z'))).toBe(0);
    expect(daysLeftInBudgetPeriod(january, new Date('2026-12-25T00:00:00Z'))).toBe(30);
  });

  it('stays inside the month when the clock and the month disagree', () => {
    expect(daysLeftInBudgetPeriod(december, new Date('2026-12-26T12:00:00Z'))).toBe(0);
    expect(daysLeftInBudgetPeriod(january, new Date('2026-12-24T12:00:00Z'))).toBe(30);
  });
});
