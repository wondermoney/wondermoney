/**
 * Benchmark returns chain market movements. A trade changes invested capital,
 * dividends paid out count as return, and a missing valuation combines the
 * intervening movements at the next usable snapshot.
 *
 * The reference multiplies rational growth factors from integer ledger units.
 * The oracle reads the benchmark index and the rounded period return.
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import {
  calculateTimeWeightedReturn,
  type PeriodCashFlow,
  periodReturnsOf,
  type TimeWeightedReturn,
} from '../portfolio-period-performance';

interface History {
  opening: 'empty' | null | number;
  steps: Step[];
}

interface Outcome {
  benchmark: TimeWeightedReturn;
  published: null | number;
}

interface Step {
  close: null | number;
  days: number;
  dividend: number;
  offsettingTrades: boolean;
  repeat: boolean;
  trade: null | number;
}

const RETURNS = 'the benchmark accumulates market returns independently of cash movements';
const unit = 10_000;
const day = (offset: number) => new Date(Date.UTC(2026, 2, offset + 1)).toISOString().slice(0, 10);
const step = (patch: Partial<Step> = {}): Step => ({ close: 20_001, days: 1, dividend: 0, offsettingTrades: false, repeat: false, trade: 0, ...patch });

oracleProperty<History, Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'returns'
        ? { ...item, value: {
            benchmark: { index: [{ date: day(0), value: 0 }, { date: day(1), value: 0.005 }], missingDates: [], value: 0.005 },
            published: 0.01,
          } }
        : item),
      history: { constructed: 'a positive half basis point' },
      law: RETURNS,
      name: 'rounds an exact halfway return up',
    },
  ],
  check: (_history, seen, expected) =>
    differs('returns', RETURNS, seen.find((item) => item.checkpoint === 'returns')?.value, expected) ?? pass,
  driver: ({ opening, steps }, observe) => {
    try {
      const snapshots = opening === 'empty' ? [] : [{ day: day(0), value: opening === null ? null : opening / unit }];
      const flows: PeriodCashFlow[] = [{ amount: null, date: new Date(day(0)), kind: 'BUY' }];
      let offset = 0;
      for (const { close, days, dividend, offsettingTrades, repeat, trade } of steps) {
        const date = new Date(day(offset + 1));
        if (offsettingTrades) flows.push({ amount: -1e12, date, kind: 'BUY' });
        flows.push({ amount: trade === null ? null : trade / unit, date, kind: trade !== null && trade > 0 ? 'SELL' : 'BUY' });
        if (offsettingTrades) flows.push({ amount: 1e12, date, kind: 'SELL' });
        if (dividend > 0) flows.push({ amount: dividend / unit, date, kind: 'DIVIDEND' });
        offset += days;
        if (opening !== 'empty') {
          snapshots.push({ day: day(offset), value: close === null ? null : close / unit });
          if (repeat && close !== null) snapshots.push({ day: day(offset), value: (close + unit) / unit });
        }
      }
      flows.push({ amount: null, date: new Date(day(offset + 1)), kind: 'BUY' });
      const benchmark = calculateTimeWeightedReturn(snapshots, flows);
      const published = canReadPeriodReturn({ opening, steps }) ? periodReturnsOf([{ flows, snapshots }]).timeWeighted : null;
      observe('returns', {
        benchmark: {
          ...benchmark,
          index: benchmark.index.map((point) => ({ ...point, value: comparable(point.value) })),
          value: benchmark.value === null ? null : comparable(benchmark.value),
        },
        published,
      });
    } catch (error) {
      observe('returns', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      opening: fc.oneof(fc.option(fc.integer({ max: 1_000_000, min: 0 })), fc.constant('empty' as const)),
      steps: fc.array(fc.record({
        close: fc.option(fc.integer({ max: 1_000_000, min: 0 })),
        days: fc.integer({ max: 4, min: 1 }),
        dividend: fc.integer({ max: 5000, min: 0 }),
        offsettingTrades: fc.boolean(),
        repeat: fc.boolean(),
        trade: fc.option(fc.integer({ max: 100_000, min: -100_000 })),
      }), { maxLength: 6 }),
    }),
    constructed: [
      { build: () => ({ opening: 20_000, steps: [step()] }), enters: ['measured'], name: 'a positive half basis point' },
      { build: () => ({ opening: 100_000, steps: [step({ close: 99_995 })] }), enters: ['measured'], name: 'a negative half basis point' },
      { build: () => ({ opening: 200, steps: [step({ close: 201, offsettingTrades: true, trade: -1 })] }), enters: ['measured'], name: 'offsetting trades and a small purchase leave prices flat' },
      { build: () => ({ opening: 20_000, steps: [step({ close: null, trade: -500 }), step({ close: 20_100, days: 2, dividend: 200, trade: 400 })] }), enters: ['measured', 'missing valuation'], name: 'combine trades and dividends through a snapshot gap' },
      { build: () => ({ opening: 20_000, steps: [step({ close: null, days: 2 })] }), enters: ['missing valuation'], name: 'missing closing valuation' },
      { build: () => ({ opening: 20_000, steps: [step({ close: 21_000 }), step({ close: 21_000, trade: null })] }), enters: ['measured', 'unconverted trade'], name: 'keep the index before an unconverted trade' },
      { build: () => ({ opening: 0, steps: [step({ close: 1000, days: 2, trade: -1000 }), step({ close: 0, trade: 1000 })] }), enters: ['measured'], name: 'open and then liquidate without a market move' },
      { build: () => ({ opening: 0, steps: [step({ close: 1100, trade: -1000 })] }), enters: ['measured'], name: 'the first deposit earns a market gain' },
      { build: () => ({ opening: 0, steps: [step({ close: 1000 })] }), enters: ['measured'], name: 'zero opening without an invested basis' },
      { build: (): History => ({ opening: 'empty', steps: [] }), enters: ['no opening valuation'], name: 'no snapshots' },
      { build: () => ({ opening: null, steps: [step()] }), enters: ['no opening valuation'], name: 'opening valuation is unavailable' },
      { build: () => ({ opening: 20_000, steps: [] }), enters: ['measured'], name: 'one priced snapshot' },
      { build: () => ({ opening: 20_000, steps: [step({ close: 20_000, repeat: true })] }), enters: ['measured'], name: 'a repeated snapshot cannot add a day to the return' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['measured', 'missing valuation', 'no opening valuation', 'unconverted trade'],
  },
  id: 'portfolio time-weighted return uses exact cash-flow-neutral movements',
  law: {
    authority: 'Portfolio metrics explained, Time-weighted and money-weighted return. Displayed period percentages use the half-even rule in utils/money.ts.',
    limits: 'One portfolio with dated snapshots and converted cash flows at ledger precision. The oracle observes the published result when each valuation in the period is present.',
    statement: 'For every measurable interval, chain the return on value after removing deposits and adding back sales and dividends. Missing days defer measurement to the next usable snapshot, and exact halfway display values round half to even.',
  },
  model: (history) => reference(history),
  owns: ['src/services/portfolio/portfolio-period-performance.ts#calculateTimeWeightedReturn'],
  reached: ({ opening, steps }) => [
    ...(typeof opening === 'number' ? ['measured'] : ['no opening valuation']),
    ...(steps.some(({ close }) => close === null) ? ['missing valuation'] : []),
    ...(steps.some(({ trade }) => trade === null) ? ['unconverted trade'] : []),
  ],
  // Skip flows outside the period before summing them.
  work: { ratio: 1 },
});

function canReadPeriodReturn({ opening, steps }: History): boolean {
  return typeof opening === 'number' && steps.every(({ close, days, repeat }) => close !== null && days === 1 && !repeat);
}

function comparable(value: number): number {
  return Number(value.toPrecision(10));
}

function percentToDisplay(numerator: bigint, denominator: bigint): number {
  const absolute = numerator < 0n ? -numerator : numerator;
  const whole = absolute / denominator;
  const remainder = (absolute % denominator) * 2n;
  const rounded = whole + BigInt(remainder > denominator || (remainder === denominator && whole % 2n !== 0n));
  return Number(numerator < 0n ? -rounded : rounded) / 100;
}

function reference(history: History): Outcome {
  const { opening, steps } = history;
  if (typeof opening !== 'number') return { benchmark: { index: [], missingDates: [], value: null }, published: null };
  let numerator = 1n;
  let denominator = 1n;
  let offset = 0;
  let lastOffset = 0;
  let lastValue = opening;
  let priorSteps: Step[] = [];
  const index = [{ date: day(0), value: 0 }];
  const missingDates: string[] = [];
  const missingThrough = (end: number) => Array.from({ length: end - lastOffset }, (_, i) => day(lastOffset + i + 1));
  for (const entry of steps) {
    offset += entry.days;
    priorSteps.push(entry);
    if (entry.close === null) continue;
    if (priorSteps.some(({ trade }) => trade === null)) return { benchmark: { index, missingDates, value: null }, published: null };
    const paidToInvestor = priorSteps.reduce((total, { dividend, trade }) => total + (trade ?? 0) + dividend, 0);
    if (lastValue > 0) {
      numerator *= BigInt(entry.close + paidToInvestor);
      denominator *= BigInt(lastValue);
      if (entry.close > 0) missingDates.push(...missingThrough(offset - 1));
    } else if (paidToInvestor < 0) {
      numerator *= BigInt(entry.close);
      denominator *= BigInt(-paidToInvestor);
    }
    index.push({ date: day(offset), value: comparable(Number((numerator - denominator) * 100n) / Number(denominator)) });
    lastOffset = offset;
    lastValue = entry.close;
    priorSteps = [];
  }
  const value = index.at(-1)?.value ?? 0;
  const published = canReadPeriodReturn(history) ? percentToDisplay((numerator - denominator) * 10_000n, denominator) : null;
  if (offset > lastOffset) return { benchmark: { index, missingDates: [...missingDates, ...missingThrough(offset)], value: null }, published };
  return { benchmark: { index, missingDates, value }, published };
}
