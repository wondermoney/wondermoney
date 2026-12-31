import { describe, expect, it } from 'vitest';

import { allocationDriftStatus, allocationGuidance, hasDividendSource, upcomingDividends } from '../lib/portfolio-figures';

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

describe('allocationGuidance', () => {
  const rows = (drifts: Record<string, number>) => Object.entries(drifts).map(([assetClass, driftPts]) => ({ assetClass, driftPts }));

  it('has nothing to say while no class is called underweight', () => {
    expect(allocationGuidance([])).toBeNull();
    expect(allocationGuidance(rows({ Equities: 40, 'Fixed Income': -5 }))).toBeNull();
  });

  it('names one or two underweight classes, the furthest below its target first', () => {
    expect(allocationGuidance(rows({ Equities: 6, 'Fixed Income': -6 }))).toEqual({ kind: 'one', assetClass: 'Fixed Income' });
    expect(allocationGuidance(rows({ Crypto: -7, Equities: 20, 'Fixed Income': -13 }))).toEqual({ kind: 'two', first: 'Fixed Income', second: 'Crypto' });
  });

  it('names none of three or more', () => {
    expect(allocationGuidance(rows({ Alternatives: -6, Crypto: -7, Equities: 26, 'Fixed Income': -13 }))).toEqual({ kind: 'several' });
  });
});

describe('hasDividendSource', () => {
  it('follows what the server says its providers can be asked', () => {
    expect(hasDividendSource({ marketData: true, marketDataCapabilities: ['quote', 'dividends'] })).toBe(true);
    expect(hasDividendSource({ marketData: true, marketDataCapabilities: ['quote'] })).toBe(false);
    expect(hasDividendSource({ marketData: false, marketDataCapabilities: [] })).toBe(false);
  });

  it('goes by market data alone on a server too old to list capabilities', () => {
    expect(hasDividendSource({ marketData: true })).toBe(true);
    expect(hasDividendSource({ marketData: false })).toBe(false);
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
    expect(events[0]?.symbol).toBe('C');
  });

  it('keeps the first ten', () => {
    const events = Array.from({ length: 12 }, (_, index) => ({ date: `2027-01-${String(12 - index).padStart(2, '0')}`, symbol: String(index) }));
    expect(upcomingDividends(events, now).map(({ date }) => date)).toEqual(
      ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map((day) => `2027-01-${day}`),
    );
  });

  it('is empty when nothing is scheduled', () => {
    expect(upcomingDividends([], now)).toEqual([]);
  });
});
