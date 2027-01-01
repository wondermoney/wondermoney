/**
 * This oracle owns the daily value of several portfolios together, which the benchmark comparison reads:
 * the snapshots that `combineReturnSeries` returns.
 *
 * ```ts
 * const priced = { flows: [], snapshots: ['2026-03-01', '2026-03-02', '2026-03-03'].map((day) => ({ day, value: 1000 })) }
 * const sale = { amount: 100, date: new Date('2026-03-02'), kind: 'SELL' }
 * const opening = { day: '2026-03-01', value: 1000 }
 * const sold = { flows: [{ ...sale, holdsAfter: false }], snapshots: [opening] }
 * combineReturnSeries([priced, sold], '2026-03-01').snapshots.map(({ value }) => value) // → [2000, 1000, 1000]
 * const partlySold = { flows: [{ ...sale, holdsAfter: true }], snapshots: [opening] }
 * combineReturnSeries([priced, partlySold], '2026-03-01').snapshots.map(({ value }) => value) // → [2000]
 * const unpriced = { flows: [sale], snapshots: [opening, { day: '2026-03-02', value: null }] }
 * combineReturnSeries([priced, unpriced], '2026-03-01').snapshots.map(({ value }) => value) // → [2000]
 * ```
 *
 * The benchmark's combined daily series requires a value for every portfolio.
 * The oracle reads that series from combineReturnSeries with one fully priced
 * portfolio and one with gaps, trades, and independently dated snapshots.
 *
 * A snapshot whose value is unavailable leaves a gap through the next usable
 * valuation. A sale during that gap does not establish a value of zero.
 *
 * The law:
 *
 * - No total without every value. For every date on the combined series, a total is reported only when
 *   both portfolio values can be determined, and an unavailable valuation stays unavailable until a newer
 *   observation provides a value. "Portfolio metrics explained", Missing days, states it.
 *
 * A portfolio is worth nothing before its first snapshot, after a snapshot of zero, and after a sale that
 * left no holdings. When the sale doesn't say what is left, it is read as the last one if
 * the next snapshot is zero or there is none.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { combineReturnSeries, type SnapshotPoint } from '../portfolio-period-performance';

interface History {
  holdsAfter?: boolean;
  sales: number[];
  start: number;
  valuations: Valuation[];
}

interface Valuation {
  day: number;
  value: null | number;
}

const DAILY_VALUE = 'the combined daily series preserves unavailable valuations';
const END = 7;
const day = (offset: number) => `2026-03-0${offset}`;
const valuation = (offset: number, value: null | number): Valuation => ({ day: offset, value });

oracleProperty<History, SnapshotPoint[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'combined valuations'
        ? { ...item, value: [{ day: day(1), value: 2000 }, { day: day(3), value: 1000 }] }
        : item),
      history: { constructed: 'a sale before an unavailable valuation' },
      law: DAILY_VALUE,
      name: 'reads an unavailable portfolio as empty after a sale',
    },
  ],
  check: (_history, seen, expected) =>
    differs('combined valuations', DAILY_VALUE, seen.find((item) => item.checkpoint === 'combined valuations')?.value, expected) ?? pass,
  driver: ({ holdsAfter, sales, start, valuations }, observe) => {
    try {
      const { snapshots } = combineReturnSeries([
        { flows: [], snapshots: Array.from({ length: END - start + 1 }, (_, index) => ({ day: day(start + index), value: 1000 })) },
        {
          flows: sales.map((offset) => ({ amount: 100, date: new Date(day(offset)), holdsAfter, kind: 'SELL' })),
          snapshots: valuations.toSorted((a, b) => a.day - b.day).map((point) => ({ day: day(point.day), value: point.value })),
        },
      ], day(start));
      observe('combined valuations', snapshots);
    } catch (error) {
      observe('combined valuations', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      holdsAfter: fc.boolean(),
      sales: fc.uniqueArray(fc.integer({ max: END, min: 1 }), { maxLength: 4 }),
      start: fc.integer({ max: 4, min: 1 }),
      valuations: fc.uniqueArray(fc.record({
        day: fc.integer({ max: END, min: 1 }),
        value: fc.oneof(fc.constant(0), fc.option(fc.integer({ max: 3000, min: 1 }))),
      }), { maxLength: END, selector: (point) => point.day }),
    }, { requiredKeys: ['sales', 'start', 'valuations'] }),
    constructed: [
      { build: () => ({ holdsAfter: false, sales: [3], start: 1, valuations: [valuation(1, 1000), valuation(7, 1000)] }), enters: ['priced valuation'], name: 'a sale confirms zero before the next priced holding' },
      { build: () => ({ holdsAfter: true, sales: [3], start: 1, valuations: [valuation(1, 1000)] }), enters: ['priced valuation'], name: 'a partial sale leaves holdings without a price' },
      { build: () => ({ sales: [3], start: 1, valuations: [valuation(1, 1000), valuation(3, null)] }), enters: ['unavailable valuation'], name: 'a sale before an unavailable valuation' },
      { build: () => ({ sales: [3], start: 1, valuations: [valuation(1, 1000), valuation(3, null), valuation(7, 1000)] }), enters: ['unavailable valuation'], name: 'a valuation recovers after a gap' },
      { build: () => ({ sales: [3], start: 1, valuations: [valuation(1, 1000), valuation(7, 0)] }), enters: ['confirmed zero'], name: 'a sale before a confirmed zero' },
      { build: () => ({ sales: [3], start: 1, valuations: [valuation(1, 1000)] }), enters: ['priced valuation'], name: 'the portfolio stops publishing after a sale' },
      { build: () => ({ sales: [], start: 1, valuations: [] }), enters: ['no opening valuation yet'], name: 'no snapshots have been recorded' },
      { build: () => ({ sales: [], start: 1, valuations: [valuation(2, 1000)] }), enters: ['no opening valuation yet'], name: 'the portfolio opens after the chart begins' },
      { build: () => ({ sales: [], start: 3, valuations: [valuation(1, 1000), valuation(7, 1100)] }), enters: ['priced valuation'], name: 'carry an older valuation to the chart opening' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['confirmed zero', 'no opening valuation yet', 'priced valuation', 'unavailable valuation'],
  },
  id: 'portfolio benchmark preserves gaps in constituent valuations',
  law: {
    authority: 'Portfolio metrics explained, Missing days, and the daily valuation rules in combineReturnSeries.',
    limits: 'One fully priced portfolio plus a portfolio with daily snapshots and sales. The oracle observes the input to the benchmark return index.',
    statement: 'For every date on the combined series, report a total only when both portfolio values can be determined. An explicit unavailable valuation remains unavailable until a newer observation provides a value.',
  },
  model: ({ holdsAfter, sales, start, valuations }) => {
    const result: SnapshotPoint[] = [];
    for (let date = start; date <= END; date++) {
      // Look up each day afresh. A missing observation can invalidate earlier
      // knowledge even when the flow history alone looks like a sale to zero.
      const past = valuations.filter((point) => point.day <= date).toSorted((a, b) => b.day - a.day)[0];
      if (!past) {
        result.push({ day: day(date), value: 1000 });
        continue;
      }
      if (past.value === null) continue;
      if (past.day === date || date === start || past.value === 0) {
        result.push({ day: day(date), value: 1000 + past.value });
        continue;
      }
      const future = valuations.filter((point) => point.day > date).toSorted((a, b) => a.day - b.day)[0];
      const saleSinceValuation = sales.some((trade) => trade > past.day && trade <= date);
      const empty = holdsAfter === undefined ? future === undefined || future.value === 0 : !holdsAfter;
      if (saleSinceValuation && empty) result.push({ day: day(date), value: 1000 });
    }
    return result;
  },
  owns: ['src/services/portfolio/portfolio-period-performance.ts#dailyValue'],
  reached: ({ start, valuations }) => [
    ...(valuations.every((point) => point.day > start) ? ['no opening valuation yet'] : []),
    ...(valuations.some((point) => point.value === null) ? ['unavailable valuation'] : []),
    ...(valuations.some((point) => point.value === 0) ? ['confirmed zero'] : []),
    ...(valuations.some((point) => point.value !== null && point.value > 0) ? ['priced valuation'] : []),
  ],
});
