import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  calculatePeriodMoneyWeightedReturn,
  calculateTimeWeightedReturn,
  combineReturnSeries,
  combineValuedReturnSeries,
  combineValuedReturnSeriesFrom,
  type PeriodCashFlow,
  periodReturnSeries,
  periodReturnsOf,
  type SnapshotPoint,
} from '../portfolio-period-performance';

const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
const buy = (day: string, amount: number): PeriodCashFlow => ({ amount: -amount, date: at(day), kind: 'BUY' });
const sell = (day: string, amount: number): PeriodCashFlow => ({ amount, date: at(day), kind: 'SELL' });
const dividend = (day: string, amount: number): PeriodCashFlow => ({ amount, date: at(day), kind: 'DIVIDEND' });
const partial = (flow: PeriodCashFlow): PeriodCashFlow => ({ ...flow, holdsAfter: true });
const unconverted = (flow: PeriodCashFlow): PeriodCashFlow => ({ ...flow, amount: null });
const point = (day: string, value: null | number): SnapshotPoint => ({ day, value });

describe('calculateTimeWeightedReturn', () => {
  // Each row is a portfolio's daily values; the first opens the period.
  it.each([
    {
      expected: 5,
      flows: [],
      name: 'no flows: the simple return (end - start) / start',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 1050)],
    },
    {
      expected: 0,
      flows: [buy('2026-03-03', 1000)],
      name: 'doubling the money mid-period at an unchanged price',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000), point('2026-03-03', 2000), point('2026-03-04', 2000)],
    },
    {
      // +10% on day 2 and +10% on day 4, with or without the deposit: 1.1 * 1.1 - 1.
      expected: 21,
      flows: [buy('2026-03-03', 1100)],
      name: 'a mid-period deposit between two +10% days',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 2200), point('2026-03-04', 2420)],
    },
    {
      expected: 21,
      flows: [],
      name: 'the same two +10% days without the deposit',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 1100), point('2026-03-04', 1210)],
    },
    {
      expected: 21,
      flows: [sell('2026-03-03', 550)],
      name: 'a mid-period withdrawal between two +10% days',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 550), point('2026-03-04', 605)],
    },
    {
      expected: 0,
      flows: [sell('2026-03-03', 500)],
      name: 'a withdrawal at an unchanged price',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000), point('2026-03-03', 500), point('2026-03-04', 500)],
    },
    {
      // A dividend leaves the portfolio for the investor: 10 on 1000 is 1%.
      expected: 1,
      flows: [dividend('2026-03-02', 10)],
      name: 'a dividend paid out counts as return',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000)],
    },
    {
      // Bought 1000 on the first day and it closed at 1010.
      expected: 1,
      flows: [buy('2026-03-02', 1000)],
      name: 'a portfolio opened in the period starts from its first buy',
      snapshots: [point('2026-03-01', 0), point('2026-03-02', 1010), point('2026-03-03', 1010)],
    },
    {
      expected: 10,
      flows: [buy('2026-02-27', 999), buy('2026-03-01', 999)],
      name: 'trades the start value already holds are not flows',
      snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100)],
    },
  ])('$name', ({ expected, flows, snapshots }) => {
    const result = calculateTimeWeightedReturn(snapshots, flows);

    expect(result.value).toBeCloseTo(expected, 10);
    expect(result.missingDates).toEqual([]);
  });

  it('gives the cumulative return at each snapshot, starting from 0', () => {
    const result = calculateTimeWeightedReturn(
      [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 2200), point('2026-03-04', 2420)],
      [buy('2026-03-03', 1100)],
    );

    expect(result.index.map((entry) => entry.date)).toEqual(['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04']);
    expect(result.index.map((entry) => Number(entry.value.toFixed(10)))).toEqual([0, 10, 10, 21]);
  });

  describe('a day with no snapshot', () => {
    it('carries the last value over it and reports it, rather than reading it as zero', () => {
      const result = calculateTimeWeightedReturn([point('2026-03-01', 1000), point('2026-03-04', 1100)], []);

      expect(result.value).toBeCloseTo(10, 10);
      expect(result.missingDates).toEqual(['2026-03-02', '2026-03-03']);
      expect(result.index.map((entry) => entry.date)).toEqual(['2026-03-01', '2026-03-04']);
    });

    it('counts a flow on the missing day at the next snapshot', () => {
      // 1000 held, 500 put in on the missing day, 1650 at the next snapshot: (1650 - 500) / 1000 - 1.
      const result = calculateTimeWeightedReturn([point('2026-03-01', 1000), point('2026-03-03', 1650)], [buy('2026-03-02', 500)]);

      expect(result.value).toBeCloseTo(15, 10);
      expect(result.missingDates).toEqual(['2026-03-02']);
    });

    it('treats a snapshot that could not be converted as missing', () => {
      const result = calculateTimeWeightedReturn([point('2026-03-01', 1000), point('2026-03-02', null), point('2026-03-03', 1100)], []);

      expect(result.value).toBeCloseTo(10, 10);
      expect(result.missingDates).toEqual(['2026-03-02']);
      expect(result.index.map((entry) => entry.date)).toEqual(['2026-03-01', '2026-03-03']);
    });

    it('does not report the days after everything was sold, which have no snapshot because nothing was held', () => {
      // Sold for 1100 what was worth 1000, then held nothing until the end.
      const result = calculateTimeWeightedReturn([point('2026-03-01', 1000), point('2026-03-05', 0)], [sell('2026-03-02', 1100)]);

      expect(result.value).toBeCloseTo(10, 10);
      expect(result.missingDates).toEqual([]);
    });
  });

  it('is unknown when the start value is', () => {
    expect(calculateTimeWeightedReturn([point('2026-03-01', null), point('2026-03-02', 1000)], []).value).toBeNull();
  });

  it('is unknown when the end value is', () => {
    expect(calculateTimeWeightedReturn([point('2026-03-01', 1000), point('2026-03-02', null)], []).value).toBeNull();
  });

  it('stops at a flow with no amount in the viewer\'s currency, keeping the days before it', () => {
    const result = calculateTimeWeightedReturn(
      [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 1700)],
      [unconverted(buy('2026-03-03', 500))],
    );

    expect(result.value).toBeNull();
    expect(result.index.map((entry) => entry.date)).toEqual(['2026-03-01', '2026-03-02']);
  });

  it('measures nothing without a snapshot', () => {
    expect(calculateTimeWeightedReturn([], [])).toEqual({ index: [], missingDates: [], value: null });
  });
});

describe('calculatePeriodMoneyWeightedReturn', () => {
  // Expected values come from an independent solve of the same flows (Newton's method from 10%,
  // confirmed by bisection, in Python), the convention of spreadsheet XIRR: years are days / 365
  // from the first date. For a period under a year the annual rate r is turned into the period's,
  // (1 + r) ^ (days / 365) - 1.
  it('matches spreadsheet XIRR for a period of a year or more, annualised', () => {
    // XIRR({-10000, -5000, 2000, 150, 14500}, {2024-01-01, 2024-04-01, 2024-09-15, 2024-11-01, 2025-01-01}) = 12.547976%.
    const result = calculatePeriodMoneyWeightedReturn(
      point('2024-01-01', 10_000),
      point('2025-01-01', 14_500),
      [buy('2024-04-01', 5000), sell('2024-09-15', 2000), dividend('2024-11-01', 150)],
    );

    expect(result.annualized).toBe(true);
    expect(result.value).toBeCloseTo(12.547976, 4);
  });

  it('gives the period rate, not an annual one, for a period under a year', () => {
    // XIRR({-10000, -1000, 11500}, {2025-01-01, 2025-02-15, 2025-04-01}) = 20.775916% a year,
    // which over the 90 days is 1.20775916 ^ (90 / 365) - 1 = 4.764545%.
    const result = calculatePeriodMoneyWeightedReturn(point('2025-01-01', 10_000), point('2025-04-01', 11_500), [buy('2025-02-15', 1000)]);

    expect(result.annualized).toBe(false);
    expect(result.value).toBeCloseTo(4.764545, 4);
  });

  it('starts from the first buy of a portfolio opened in the period', () => {
    // XIRR({-2000, -1000, 3300}, {2025-03-10, 2025-06-10, 2026-03-10}) = 10.956653%.
    const result = calculatePeriodMoneyWeightedReturn(point('2025-03-09', 0), point('2026-03-10', 3300), [buy('2025-03-10', 2000), buy('2025-06-10', 1000)]);

    expect(result.annualized).toBe(true);
    expect(result.value).toBeCloseTo(10.956653, 4);
  });

  it('leaves out trades the start value already holds and trades after the end', () => {
    const result = calculatePeriodMoneyWeightedReturn(
      point('2025-01-01', 10_000),
      point('2025-04-01', 11_500),
      [buy('2024-12-20', 777), buy('2025-01-01', 777), buy('2025-02-15', 1000), buy('2025-04-02', 777)],
    );

    expect(result.value).toBeCloseTo(4.764545, 4);
  });

  it('is unknown when the start, the end or a flow has no value', () => {
    const flows = [buy('2025-02-15', 1000)];
    expect(calculatePeriodMoneyWeightedReturn(point('2025-01-01', null), point('2025-04-01', 11_500), flows).value).toBeNull();
    expect(calculatePeriodMoneyWeightedReturn(point('2025-01-01', 10_000), point('2025-04-01', null), flows).value).toBeNull();
    expect(calculatePeriodMoneyWeightedReturn(point('2025-01-01', 10_000), point('2025-04-01', 11_500), [unconverted(buy('2025-02-15', 1000))]).value).toBeNull();
  });

  it('is unknown with nothing invested', () => {
    expect(calculatePeriodMoneyWeightedReturn(point('2025-01-01', 0), point('2025-04-01', 0), []).value).toBeNull();
  });
});

describe('combineReturnSeries', () => {
  it('adds a portfolio opened later from its first day, its buy a flow rather than a gain', () => {
    const combined = combineReturnSeries([
      { flows: [], snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1100), point('2026-03-03', 1100)] },
      { flows: [buy('2026-03-02', 500)], snapshots: [point('2026-03-02', 500), point('2026-03-03', 550)] },
    ], '2026-03-01');

    expect(combined.snapshots).toEqual([point('2026-03-01', 1000), point('2026-03-02', 1600), point('2026-03-03', 1650)]);
    // +10% on 1000, then 50 on 1600.
    expect(calculateTimeWeightedReturn(combined.snapshots, combined.flows).value).toBeCloseTo((1.1 * (1650 / 1600) - 1) * 100, 10);
  });

  it('counts a portfolio as empty from the day it was sold out, not as a missing snapshot', () => {
    const combined = combineReturnSeries([
      { flows: [], snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000), point('2026-03-03', 1000), point('2026-03-04', 1000)] },
      { flows: [sell('2026-03-03', 1000)], snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000)] },
    ], '2026-03-01');

    expect(combined.snapshots.map((entry) => entry.value)).toEqual([2000, 2000, 1000, 1000]);
    const result = calculateTimeWeightedReturn(combined.snapshots, combined.flows);
    expect(result.value).toBeCloseTo(0, 10);
    expect(result.missingDates).toEqual([]);
  });

  it('leaves out a day one portfolio has no snapshot for, so the household carries it as missing', () => {
    const combined = combineReturnSeries([
      { flows: [], snapshots: [point('2026-03-01', 1000), point('2026-03-02', 1000), point('2026-03-03', 1100)] },
      { flows: [], snapshots: [point('2026-03-01', 1000), point('2026-03-03', 1100)] },
    ], '2026-03-01');

    expect(combined.snapshots.map((entry) => entry.day)).toEqual(['2026-03-01', '2026-03-03']);
    const result = calculateTimeWeightedReturn(combined.snapshots, combined.flows);
    expect(result.value).toBeCloseTo(10, 10);
    expect(result.missingDates).toEqual(['2026-03-02']);
  });

  it('carries a start snapshot older than the household\'s start, counting its later trades in the first step', () => {
    // The second portfolio's latest snapshot before the period is from 2026-02-20; 500 was put in since.
    const combined = combineReturnSeries([
      { flows: [], snapshots: [point('2026-02-28', 1000), point('2026-03-01', 1000)] },
      { flows: [buy('2026-02-25', 500)], snapshots: [point('2026-02-20', 1000), point('2026-03-01', 1500)] },
    ], '2026-02-28');

    expect(combined.snapshots).toEqual([point('2026-02-28', 2000), point('2026-03-01', 2500)]);
    expect(calculateTimeWeightedReturn(combined.snapshots, combined.flows).value).toBeCloseTo(0, 10);
  });
});

describe('combineValuedReturnSeries', () => {
  const every = days('2026-03-01', '2026-03-08');
  const steadyAt = (value: number) => ({ flows: [], snapshots: every.map((day) => point(day, value)) });
  const falling = { flows: [], snapshots: every.map((day) => point(day, day < '2026-03-05' ? 1000 : 750)) };
  const line = (series: Parameters<typeof combineValuedReturnSeries>[0], from = false) => {
    const combined = (from ? combineValuedReturnSeriesFrom : combineValuedReturnSeries)(series, '2026-03-01');
    return calculateTimeWeightedReturn(combined.snapshots, combined.flows).index;
  };
  const last = (series: Parameters<typeof combineValuedReturnSeries>[0]) => line(series).at(-1)?.value;

  it.each([
    { name: 'every day is valued', other: { flows: [buy('2026-03-03', 100), dividend('2026-03-06', 20)], snapshots: every.map((day) => point(day, day < '2026-03-03' ? 400 : 510)) } },
    { name: 'the other opens later', other: { flows: [buy('2026-03-03', 400)], snapshots: every.slice(2).map((day) => point(day, 410)) } },
    { name: 'the other is sold out', other: { flows: [sell('2026-03-04', 390)], snapshots: every.slice(0, 3).map((day) => point(day, 400)) } },
  ])('is the line of the sum when $name', ({ other }) => {
    const sum = combineReturnSeries([falling, other], '2026-03-01');
    const expected = calculateTimeWeightedReturn(sum.snapshots, sum.flows).index;
    expect(line([falling, other]).map(({ date, value }) => [date, value.toFixed(8)])).toEqual(expected.map(({ date, value }) => [date, value.toFixed(8)]));
  });

  it('counts a missed snapshot on the day after it, with the value from before', () => {
    const missed = { flows: [], snapshots: [point('2026-03-01', 400), point('2026-03-03', 440), ...every.slice(3).map((day) => point(day, 440))] };
    expect(line([steadyAt(1000), missed]).slice(0, 3).map(({ value }) => value)).toEqual([0, 0, expect.closeTo(40 / 1400 * 100, 8)]);
  });

  it('goes on when only one portfolio has a row on the last day', () => {
    expect(last([falling, { flows: [], snapshots: every.slice(0, -1).map((day) => point(day, 400)) }])).toBeCloseTo(-250 / 1400 * 100, 8);
  });

  it('counts a first price after a purchase from the price paid', () => {
    const bought = { flows: [buy('2026-03-03', 400)], snapshots: [point('2026-03-01', 0), point('2026-03-06', 500)] };
    expect(last([steadyAt(1000), bought])).toBeCloseTo(100 / 1400 * 100, 8);
  });

  it('opens on the price paid when the portfolio beside it buys something unpriced the same day', () => {
    const first = { flows: [buy('2026-03-03', 1000)], snapshots: every.map((day) => point(day, day < '2026-03-03' ? 0 : 1100)) };
    const unpriced = { flows: [buy('2026-03-03', 400)], snapshots: [point('2026-03-01', 0), point('2026-03-02', 0)] };
    expect(last([first, unpriced])).toBeCloseTo(10, 8);
  });

  it('takes no return from a portfolio whose value before it was unknown', () => {
    const joining = { flows: [buy('2026-02-01', 300)], snapshots: [point('2026-03-06', 500), point('2026-03-07', 500), point('2026-03-08', 500)] };
    expect(line([steadyAt(1000), joining], true).map(({ value }) => value)).toEqual(every.map(() => 0));
  });

  it('ends at a trade with no amount of a portfolio that returns', () => {
    const other = { flows: [unconverted(buy('2026-03-03', 100))], snapshots: [point('2026-03-01', 400), point('2026-03-06', 500)] };
    expect(line([steadyAt(1000), other]).at(-1)?.date).toBe('2026-03-05');
  });

  const rows = (...values: (null | number)[]) => values.flatMap((value, index) => (value === null ? [] : [point(every[index] ?? '', value)]));
  const returns = (series: Parameters<typeof combineValuedReturnSeries>[0]) => line(series).map(({ value }) => Math.round(value * 1e6) / 1e6);
  const percent = (...factors: number[]) => Math.round((factors.reduce((product, factor) => product * factor, 1) - 1) * 1e8) / 1e6;

  it('keeps the weight of both portfolios over two gaps that overlap', () => {
    const first = { flows: [], snapshots: rows(1000, null, null, 1050, 1050) };
    const second = { flows: [], snapshots: rows(500, 500, null, null, 550) };
    expect(returns([first, second])).toEqual([0, 0, percent(1550 / 1500), percent(1600 / 1500)]);
    expect(periodReturnsOf([first, second]).timeWeighted).toBe(6.67);
  });

  it.each([
    { flows: [buy('2026-03-03', 200)], name: 'a purchase', values: [400, null, null, 700], want: [0, 0, 0, percent(1700 / 1600)] },
    { flows: [sell('2026-03-03', 200)], name: 'a sale, against the value before it', values: [400, null, null, 100], want: [0, 0, 0, percent(1300 / 1400)] },
    { flows: [sell('2026-03-03', 500)], name: 'a sale above the carried value', values: [400, null, null, 100], want: [0, 0, 0, percent(1600 / 1400)] },
    { flows: [dividend('2026-03-03', 40)], name: 'a dividend', values: [400, null, null, 400], want: [0, 0, 0, percent(1440 / 1400)] },
    { flows: [sell('2026-03-03', 380)], name: 'the sale of all of it, then a row of 0', values: [400, null, null, 0], want: [0, 0, percent(1380 / 1400), percent(1380 / 1400)] },
    { flows: [partial(sell('2026-03-02', 200)), sell('2026-03-03', 190)], name: 'the sale of all of it in two parts', values: [400, null, null, 0], want: [0, 0, percent(1390 / 1400), percent(1390 / 1400)] },
    { flows: [sell('2026-03-03', 380)], name: 'the sale of all of it and no later row', values: [400], want: [0, 0, percent(1380 / 1400), percent(1380 / 1400)] },
    { flows: [sell('2026-03-03', 400), buy('2026-03-05', 300)], name: 'a second start with no price at first', values: [400, 400, 0, 0, null, null, 330], want: [0, 0, 0, 0, 0, 0, percent(1330 / 1300)] },
    { flows: [], name: 'two gaps', values: [400, null, 420, null, 380], want: [0, 0, percent(1420 / 1400), percent(1420 / 1400), percent(1380 / 1400)] },
  ])('counts the change over a gap when the value returns, with $name', ({ flows, values, want }) => {
    const steady = { flows: [], snapshots: rows(...want.map(() => 1000)) };
    expect(returns([steady, { flows, snapshots: rows(...values) }])).toEqual(want);
  });

  it('does not let a small portfolio stand for the change of a large one that sold most of its value', () => {
    const large = { flows: [sell('2026-03-02', 9950)], snapshots: rows(10_000, null, 100.5) };
    expect(returns([{ flows: [], snapshots: rows(10, 10, 10) }, large])).toEqual([0, 0, percent(1 + 50.5 / 10_010)]);
  });

  it('takes no loss from a small sale after the last value, alone or beside another', () => {
    const sold = { flows: [partial(sell('2026-03-03', 1))], snapshots: rows(503, 503) };
    expect(returns([sold])).toEqual([0, 0]);
    expect(returns([{ flows: [], snapshots: rows(10, 10, 10, 10) }, sold])).toEqual([0, 0, 0, 0]);
    const { snapshots } = combineReturnSeries([{ flows: [], snapshots: rows(10, 10, 10, 10) }, sold], '2026-03-01');
    expect(snapshots.map(({ day }) => day)).toEqual(['2026-03-01', '2026-03-02']);
  });

  it('counts the gain on the sale and values empty days at zero before a repurchase', () => {
    const sold = {
      flows: [{ ...sell('2026-03-02', 120), holdsAfter: false }, partial(buy('2026-03-04', 100))],
      snapshots: rows(100, null, null, 100),
    };
    const series = [{ flows: [], snapshots: rows(100, 100, 100, 100) }, sold];
    expect(returns(series)).toEqual([0, 10, 10, 10]);
    expect(combineReturnSeries(series, '2026-03-01').snapshots).toEqual(rows(200, 100, 100, 200));
  });

  it('is not sold out any more once something is bought again', () => {
    const { snapshots } = combineReturnSeries([steadyAt(1000), { flows: [sell('2026-03-03', 400), partial(buy('2026-03-05', 300))], snapshots: rows(400, 400) }], '2026-03-01');
    expect(snapshots.map(({ value }) => value)).toEqual([1400, 1400, 1000, 1000]);
  });

  it('measures only the returning portfolio against what it was carried at', () => {
    // The other falls from 1,000 to 750 on the day it returns with nothing gained or lost.
    const large = { flows: [partial(sell('2026-03-03', 9900))], snapshots: rows(10_000, 10_000, null, null, 100) };
    expect(returns([falling, large]).at(-1)).toBe(percent(850 / 1100));
    // And with 50 gained on its 10,000 over the gap.
    const gained = { ...large, snapshots: rows(10_000, 10_000, null, null, 150) };
    expect(returns([falling, gained]).at(-1)).toBe(percent(1 - 250 / 1100 + 50 / 11_000));
  });

  const arbitraryHistories = fc.array(fc.record({
    opening: fc.integer({ max: 5000, min: 0 }),
    steps: fc.array(fc.record({ dividend: fc.integer({ max: 50, min: 0 }), isValued: fc.boolean(), move: fc.integer({ max: 150, min: 60 }), trade: fc.integer({ max: 3000, min: -3000 }) }), { maxLength: 7, minLength: 7 }),
  }), { maxLength: 3, minLength: 1 });

  it('never shows a gain or a loss while no price moves, whatever is traded or has no value', () => {
    fc.assert(fc.property(arbitraryHistories, (histories) => {
      const series = histories.map(({ opening, steps }) => {
        let value = opening;
        const flows: PeriodCashFlow[] = [];
        const snapshots = [point('2026-03-01', opening)];
        for (const [index, { isValued, trade }] of steps.entries()) {
          const day = every[index + 1] ?? '';
          const traded = Math.max(trade, -value);
          value += traded;
          if (traded !== 0) flows.push({ ...(traded > 0 ? buy(day, traded) : sell(day, -traded)), holdsAfter: value > 0 });
          if (isValued) snapshots.push(point(day, value));
        }
        return { flows, snapshots };
      });
      for (const { value } of line(series)) expect(value).toBeCloseTo(0, 6);
    }), { numRuns: 1000 });
  });

  it('shows from any day on what it shows from the beginning, whatever is missing beside one with a value every day', () => {
    fc.assert(fc.property(arbitraryHistories, fc.integer({ max: 7, min: 1 }), (histories, start) => {
      const others = histories.map(({ opening, steps }) => {
        let value = opening;
        const flows: PeriodCashFlow[] = [];
        const snapshots = [point('2026-03-01', opening)];
        for (const [index, step] of steps.entries()) {
          const day = every[index + 1] ?? '';
          value = Math.round(value * step.move) / 100;
          const traded = Math.max(step.trade, -value);
          if (traded !== 0) flows.push({ ...(traded > 0 ? buy(day, traded) : sell(day, -traded)), holdsAfter: value + traded > 0 });
          if (step.dividend > 0 && value > 0) flows.push(dividend(day, step.dividend));
          value += traded;
          if (step.isValued) snapshots.push(point(day, value));
        }
        return { flows, snapshots };
      });
      const series = [falling, ...others];
      const startDay = every[start] ?? '';
      const whole = new Map(line(series).map(({ date, value }) => [date, 1 + value / 100]));
      const opening = whole.get(startDay) ?? Number.NaN;
      const later = combineValuedReturnSeriesFrom(series, startDay);
      const actual = new Map(calculateTimeWeightedReturn(later.snapshots, later.flows).index.map(({ date, value }) => [date, 1 + value / 100]));
      expect([...actual.keys()]).toEqual([...whole.keys()].filter((day) => day >= startDay));
      for (const [day, value] of actual) expect(Math.abs(value - (whole.get(day) ?? Number.NaN) / opening)).toBeLessThanOrEqual(1e-6 * Math.max(1, value));
    }), { numRuns: 1000 });
  });

  it('is back on the line with no row missing once every portfolio has a value, and on the period\'s return', () => {
    fc.assert(fc.property(arbitraryHistories, (histories) => {
      const isWhole = every.map((_, index) => index === 0 || histories.every(({ steps }) => steps[index - 1]?.isValued));
      const complete = histories.map(({ opening, steps }) => {
        let value = opening;
        const flows: PeriodCashFlow[] = [];
        const snapshots = [point('2026-03-01', opening)];
        for (const [index, step] of steps.entries()) {
          const day = every[index + 1] ?? '';
          value = Math.round(value * step.move) / 100;
          if (isWhole[index + 1]) {
            const traded = Math.max(step.trade, -value);
            if (traded !== 0) flows.push(traded > 0 ? buy(day, traded) : sell(day, -traded));
            if (step.dividend > 0 && value > 0) flows.push(dividend(day, step.dividend));
            value += traded;
          }
          snapshots.push(point(day, value));
        }
        return { flows, snapshots };
      });
      const gapped = complete.map(({ flows, snapshots }, index) => ({ flows, snapshots: snapshots.filter((_, at_) => at_ === 0 || histories[index]?.steps[at_ - 1]?.isValued) }));
      const worth = (series: typeof gapped) => new Map(line(series).filter(({ date }) => isWhole[every.indexOf(date)]).map(({ date, value }) => [date, 1 + value / 100]));
      const expected = worth(complete);
      const actual = worth(gapped);
      expect([...actual.keys()]).toEqual([...expected.keys()]);
      for (const [day, value] of actual) expect(Math.abs(value - (expected.get(day) ?? Number.NaN))).toBeLessThanOrEqual(1e-9 * Math.max(1, value));
      const { timeWeighted } = periodReturnsOf(gapped);
      expect(timeWeighted !== null || !isWhole.at(-1)).toBe(true);
      // Rounded to two decimals.
      expect(isWhole.at(-1) ? Math.abs((timeWeighted ?? Number.NaN) - (line(gapped).at(-1)?.value ?? Number.NaN)) : 0).toBeLessThan(0.00501);
    }), { numRuns: 1000 });
  });
});

describe('periodReturnsOf', () => {
  it('gives both returns for one portfolio, net of a deposit', () => {
    const returns = periodReturnsOf([{ flows: [buy('2025-02-15', 10_000)], snapshots: [point('2025-01-01', 10_000), point('2025-02-15', 20_000), point('2025-04-01', 20_000)] }]);

    expect(returns.timeWeighted).toBeCloseTo(0, 10);
    expect(returns.moneyWeighted).toBeCloseTo(0, 6);
    expect(returns.moneyWeightedAnnualized).toBe(false);
    expect(returns.missingSnapshotDates).toEqual(days('2025-01-02', '2025-03-31').filter((day) => day !== '2025-02-15'));
  });

  it.each([
    { name: 'has a snapshot when the period starts', next: [point('2026-03-02', 550), point('2026-03-03', 550)] },
    { name: 'gets its first one days later', next: [point('2026-03-03', 550)] },
  ])('counts a purchase from before the start, on a day with no snapshot, once the portfolio $name', ({ next }) => {
    // Empty at its last snapshot, then 500 put in; the other opens the period later.
    const returns = periodReturnsOf([
      { flows: [], snapshots: [point('2026-02-28', 1000), point('2026-03-01', 1000), point('2026-03-02', 1000), point('2026-03-03', 1000)] },
      { flows: [buy('2026-02-25', 500)], snapshots: [point('2026-02-20', 0), ...next] },
    ]);
    expect(returns.timeWeighted).toBeCloseTo(5, 10);
  });

  it('is unknown with no portfolio', () => {
    expect(periodReturnsOf([])).toEqual({ missingSnapshotDates: [], moneyWeighted: null, moneyWeightedAnnualized: false, timeWeighted: null });
  });
});

function days(from: string, through: string): string[] {
  const out: string[] = [];
  for (let time = Date.parse(`${from}T00:00:00Z`); time <= Date.parse(`${through}T00:00:00Z`); time += 86_400_000) {
    out.push(new Date(time).toISOString().slice(0, 10));
  }
  return out;
}

describe('a live end with a trade whose UTC day is still tomorrow', () => {
  // 08:00 on 4 March in Auckland is still 3 March in UTC.
  const now = new Date('2026-03-03T19:00:00.000Z');
  const snapshots = [point('2026-03-01', 1000), point('2026-03-02', 1000)];
  const measured = (value: number, flow: PeriodCashFlow, opening = snapshots) =>
    periodReturnsOf([periodReturnSeries({ end: { kind: 'live', value }, flows: [flow], fromDate: new Date('2026-03-01T00:00:00Z'), now, snapshots: opening, startSnapshot: opening[0] ?? null })]);

  it.each([
    { flow: buy('2026-03-04', 1000), name: 'buy', value: 2000 },
    { flow: sell('2026-03-04', 500), name: 'sale', value: 500 },
  ])('counts the $name on the last day, as the live value does', ({ flow, value }) => {
    expect(measured(value, flow)).toMatchObject({ moneyWeighted: 0, timeWeighted: 0 });
  });

  it('counts a dividend as return, not as nothing', () => {
    expect(measured(1000, dividend('2026-03-04', 100))).toMatchObject({ moneyWeighted: 10, timeWeighted: 10 });
  });

  it('still leaves a later trade out of a period that has ended', () => {
    const series = periodReturnSeries({ end: { ...point('2026-03-02', 1000), kind: 'snapshot' }, flows: [buy('2026-03-04', 1000)], fromDate: new Date('2026-03-01T00:00:00Z'), now, snapshots, startSnapshot: point('2026-03-01', 1000) });
    expect(periodReturnsOf([series])).toMatchObject({ moneyWeighted: 0, timeWeighted: 0 });
  });
});
