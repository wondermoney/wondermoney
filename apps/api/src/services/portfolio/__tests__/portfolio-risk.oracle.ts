/**
 * This oracle owns a portfolio's two risk figures: `calculateVolatility` and `calculateMaxDrawdown`, from
 * its daily snapshots and trades.
 *
 * ```ts
 * const day = (n) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10)
 * const values = (count, valueOn, gap = 1) =>
 *   Array.from({ length: count }, (_, i) => ({ day: day(1 + i * gap), totalValue: valueOn(i) }))
 * const deposit = [{ amount: -20.52, date: new Date(day(2)), kind: 'BUY' }]
 * calculateVolatility(values(90, (i) => i === 0 ? 1005.16 : 1025.68), deposit) // → 0: money came in, prices didn't move
 * calculateMaxDrawdown(values(30, (i) => i === 0 ? 100 : 90), []) // → 10
 * calculateMaxDrawdown(values(29, (i) => i === 0 ? 100 : 90), []) // → null: under 30 snapshots
 * calculateVolatility(values(89, () => 100), []) // → null: under 90
 * calculateMaxDrawdown(values(90, () => 100, 2), []) // → null: no two days in a row, so nothing was measured
 * ```
 *
 * Volatility and maximum drawdown depend on price movement between measurable
 * consecutive days. These tests build positions from exact price movements,
 * buys, sales and dividends, then observe the public risk measures.
 *
 * A deposit can change the recorded value without moving the market. That day
 * has a measured return of zero. A history without a comparable day has no
 * return from which to calculate either risk measure.
 *
 * The law:
 *
 * - Only price movement counts. For every eligible consecutive day, only the movement left after removing
 *   buys and sales enters volatility and maximum drawdown, and a history with no eligible days has
 *   neither. "Portfolio metrics explained" states both measures.
 *
 * The check accepts a difference below 1e-8, except from zero, which must be exact.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import {
  calculateMaxDrawdown,
  calculateVolatility,
  type InvestmentCashFlow,
  type PortfolioValueSnapshot,
} from '../portfolio-metrics.utils';

interface History {
  count: number;
  gap: number;
  opening: number;
  steps: Step[];
}

interface Risk {
  drawdown: null | number;
  volatility: null | number;
}

interface Step {
  buy: number;
  dividend: number;
  move: number;
  sell: number;
  skip: boolean;
}

const RISK = 'portfolio risk measures only actual price changes between consecutive days';
const unit = 10_000;
const day = (offset: number) => new Date(Date.UTC(2026, 0, offset + 1));
const flat: Step = { buy: 0, dividend: 0, move: 0, sell: 0, skip: false };

oracleProperty<History, Risk>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'risk measures'
        ? { ...item, value: { drawdown: 0, volatility: 2.12e-14 } }
        : item),
      history: { constructed: 'a decimal deposit in a flat market' },
      law: RISK,
      name: 'decimal noise produces a nonzero volatility',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'risk measures'
        ? { ...item, value: { drawdown: 0, volatility: null } }
        : item),
      history: { constructed: 'no snapshots have consecutive dates' },
      law: RISK,
      name: 'no measured returns are reported as zero drawdown',
    },
  ],
  check: (_history, seen, expected) => {
    const actual = seen.find((item) => item.checkpoint === 'risk measures')?.value;
    if (actual && typeof actual === 'object' && 'drawdown' in actual && 'volatility' in actual) {
      if (agrees(actual.drawdown, expected.drawdown) && agrees(actual.volatility, expected.volatility)) return pass;
    }
    return differs('risk measures', RISK, actual, expected) ?? pass;
  },
  driver: (history, observe) => {
    const snapshots: PortfolioValueSnapshot[] = [];
    const flows: InvestmentCashFlow[] = [];
    for (const { buy, closing, dividend, offset, sell } of timeline(history)) {
      const date = day(offset);
      snapshots.push({ day: date.toISOString().slice(0, 10), totalValue: closing / unit });
      if (buy > 0) flows.push({ amount: -buy / unit, date, kind: 'BUY' });
      if (sell > 0) flows.push({ amount: sell / unit, date, kind: 'SELL' });
      if (dividend > 0) flows.push({ amount: dividend / unit, date, kind: 'DIVIDEND' });
    }
    try {
      observe('risk measures', {
        drawdown: calculateMaxDrawdown(snapshots, flows),
        volatility: calculateVolatility(snapshots, flows),
      });
    } catch (error) {
      observe('risk measures', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      count: fc.integer({ max: 110, min: 0 }),
      gap: fc.integer({ max: 3, min: 1 }),
      opening: fc.integer({ max: 20_000_000, min: 0 }),
      steps: fc.array(fc.record({
        buy: fc.integer({ max: 300_000, min: 0 }),
        dividend: fc.integer({ max: 10_000, min: 0 }),
        move: fc.integer({ max: 10_000, min: -10_000 }),
        sell: fc.integer({ max: 300_000, min: 0 }),
        skip: fc.boolean(),
      }), { maxLength: 10 }),
    }),
    constructed: [
      { build: () => ({ count: 90, gap: 1, opening: 10_051_600, steps: [{ ...flat, buy: 205_200 }] }), enters: ['daily history'], name: 'a decimal deposit in a flat market' },
      { build: () => ({ count: 90, gap: 1, opening: 10_051_600, steps: [{ ...flat, buy: 205_200, sell: 205_200 }] }), enters: ['daily history'], name: 'a purchase and sale offset each other on one day' },
      { build: () => ({ count: 90, gap: 2, opening: 1_000_000, steps: [{ ...flat, move: -100 }] }), enters: ['no comparable days'], name: 'no snapshots have consecutive dates' },
      { build: () => ({ count: 90, gap: 1, opening: 0, steps: [] }), enters: ['daily history', 'no comparable days'], name: 'every snapshot has zero holdings' },
      { build: () => ({ count: 29, gap: 1, opening: 1_000_000, steps: [{ ...flat, move: -1000 }] }), enters: ['short history'], name: 'just below the drawdown threshold' },
      { build: () => ({ count: 30, gap: 1, opening: 1_000_000, steps: [{ ...flat, move: -1000 }] }), enters: ['daily history', 'short history'], name: 'first measurable drawdown' },
      { build: () => ({ count: 89, gap: 1, opening: 1_000_000, steps: [{ ...flat, move: -1000 }] }), enters: ['daily history', 'short history'], name: 'just below the volatility threshold' },
      { build: () => ({ count: 90, gap: 1, opening: 1_000_000, steps: [{ ...flat, move: -6500, skip: true }, { ...flat, buy: 100, move: 1500 }, { ...flat, dividend: 50, move: -4500, sell: 100 }] }), enters: ['daily history'], name: 'a gap, then gains and losses with trades and a dividend' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['daily history', 'no comparable days', 'short history'],
  },
  id: 'portfolio risk ignores financing flows and requires a measurable price move',
  law: {
    authority: 'Portfolio metrics explained, Volatility and risk level and Max drawdown. Snapshot amounts are stored to four decimal places.',
    limits: 'Nonnegative daily valuations in a common currency and converted buys, sales and dividends at the same precision.',
    statement: 'For every eligible consecutive day, only movement in the value after removing buys and sales enters portfolio volatility and maximum drawdown. A history with no eligible days has neither metric.',
  },
  model: (history) => {
    const measured = timeline(history).flatMap(({ gap, move, opening }) => gap === 1 && opening > 0 ? [move / opening] : []);
    if (measured.length === 0) return { drawdown: null, volatility: null };
    // Compare every peak candidate to every later observation rather than
    // carrying a moving peak.
    let maxDecline = 0;
    for (let start = 0; start < measured.length; start++) {
      let growth = 1;
      for (const rate of measured.slice(start)) {
        growth *= 1 + rate;
        maxDecline = Math.max(maxDecline, 1 - growth);
      }
    }
    const pairDistance = measured.reduce((total, a, index) =>
      total + measured.slice(index + 1).reduce((sum, b) => sum + (a - b) ** 2, 0), 0);
    return {
      drawdown: history.count < 30 ? null : maxDecline * 100,
      volatility: history.count < 90 ? null : Math.sqrt(pairDistance * 365) * 100 / measured.length,
    };
  },
  owns: [
    'src/services/portfolio/portfolio-risk.utils.ts#calculateMaxDrawdown',
    'src/services/portfolio/portfolio-risk.utils.ts#calculateVolatility',
  ],
  reached: (history) => [
    ...(history.gap === 1 && history.count >= 30 ? ['daily history'] : []),
    ...(timeline(history).every(({ gap, opening }) => gap !== 1 || opening <= 0) ? ['no comparable days'] : []),
    ...(history.count < 90 ? ['short history'] : []),
  ],
});

function agrees(actual: unknown, expected: null | number): boolean {
  if (actual === expected) return true;
  return typeof actual === 'number' && expected !== null && expected !== 0 && Math.abs(actual - expected) < 1e-8;
}

function timeline({ count, gap, opening, steps }: History) {
  let balance = opening;
  let offset = 0;
  return Array.from({ length: count }, (_, index) => {
    const step = index === 0 ? flat : steps[index - 1] ?? flat;
    const openingBalance = balance;
    const sell = Math.min(step.sell, openingBalance);
    const move = Math.max(step.move, sell - openingBalance - step.buy);
    const gapDays = index === 0 ? 0 : gap + Number(step.skip);
    offset += gapDays;
    balance += step.buy - sell + move;
    return { buy: step.buy, closing: balance, dividend: step.dividend, gap: gapDays, move, offset, opening: openingBalance, sell };
  });
}
