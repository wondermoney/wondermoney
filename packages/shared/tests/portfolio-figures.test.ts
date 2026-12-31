import { describe, expect, it } from 'vitest';

import { allocationDriftStatus, upcomingDividends } from '../lib/portfolio-figures';

describe('allocationDriftStatus', () => {
  it('is on target up to and including two points either way', () => {
    expect([0, 2, -2, 1.99].map(allocationDriftStatus)).toEqual(['on-target', 'on-target', 'on-target', 'on-target']);
  });

  it('is off without a name for it from two to five points', () => {
    expect([2.01, 5, -2.01, -5].map(allocationDriftStatus)).toEqual(['near', 'near', 'near', 'near']);
  });

  it('names the side past five points', () => {
    expect([5.01, 40, -5.01, -40].map(allocationDriftStatus)).toEqual(['overweight', 'overweight', 'underweight', 'underweight']);
  });
});

describe('upcomingDividends', () => {
  const now = new Date('2026-12-31T23:30:00.000Z');

  it("keeps today's and later ones, soonest first, without changing the list", () => {
    const events = [
      { date: '2027-02-01', symbol: 'C' },
      { date: '2026-12-30', symbol: 'PAST' },
      { date: '2026-12-31', symbol: 'A' },
      { date: '2027-01-15', symbol: 'B' },
    ];
    expect(upcomingDividends(events, now).map(({ symbol }) => symbol)).toEqual(['A', 'B', 'C']);
    expect(events[0].symbol).toBe('C');
  });

  it('keeps the first ten', () => {
    const events = Array.from({ length: 12 }, (_, index) => ({ date: `2027-01-${String(12 - index).padStart(2, '0')}`, symbol: String(index) }));
    const kept = upcomingDividends(events, now);
    expect(kept).toHaveLength(10);
    expect(kept[0].date).toBe('2027-01-01');
    expect(kept[9].date).toBe('2027-01-10');
  });

  it('is empty when nothing is scheduled', () => {
    expect(upcomingDividends([], now)).toEqual([]);
  });
});
