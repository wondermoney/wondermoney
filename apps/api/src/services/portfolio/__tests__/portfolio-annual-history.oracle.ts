/**
 * This oracle owns when a portfolio has a yearly return at all, and what it is: the lifetime yield from
 * `calculateMoneyWeightedAnnualYield`, whose flows `annualCashFlows` selects.
 *
 * ```ts
 * const buy = { amount: -1000, date: new Date('2026-01-01'), kind: 'BUY' }
 * calculateMoneyWeightedAnnualYield([buy], 2000, new Date('2027-01-01')) // → 100
 * calculateMoneyWeightedAnnualYield([buy], 2000, new Date('2026-12-31')) // → null: 364 days
 * const old = new Date('2024-11-27')
 * const roundTrip = [{ amount: -500, date: old, kind: 'BUY' }, { amount: 500, date: old, kind: 'SELL' }]
 * calculateMoneyWeightedAnnualYield([...roundTrip, buy], 1100, new Date('2026-01-03')) // → null: invested for two days
 * annualCashFlows([{ amount: -500, time: 0 }, { amount: 500, time: 0 }]) // → []
 * ```
 *
 * The lifetime yield is available only when the cash flows that change the
 * invested balance span a year. Same-time offsets cannot lengthen that span. With the old round trip
 * counted, 10% in two days would become a yearly return of billions of percent.
 *
 * The law:
 *
 * - A year of net investment. For every two-flow investment, the annual yield is unavailable until the
 *   net opening and closing cash flows span at least 365 days. Exactly offsetting flows affect neither
 *   the span nor the yield. "Portfolio metrics explained", Annual yield, states the year.
 *
 * The model uses a single investment and a single eventual payout with an
 * independent closed-form annual rate. The check accepts a rate within a millionth of a percentage
 * point.
 *
 * Limits. One net investment and its payout. An amount or date that is not a number makes the yield
 * unavailable.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { annualCashFlows } from '../portfolio-cashflows.utils';
import { calculateMoneyWeightedAnnualYield, type InvestmentCashFlow } from '../portfolio-metrics.utils';

interface History {
  closed: boolean;
  days: number;
  hours: number;
  invalid: 'amount' | 'date' | 'none';
  opening: number;
  payout: number;
  priorOffset: number;
  trailingOffset: number;
}

interface Yield {
  flowCount: number;
  rate: null | number;
}

const ACTIVE_HISTORY = 'annual yield requires a year of net investment history';
const hour = 60 * 60 * 1000;
const start = Date.UTC(2026, 0, 1);
const fixture = (patch: Partial<History> = {}): History => ({
  closed: false, days: 2, hours: 0, invalid: 'none', opening: 100_100, payout: 110_100, priorOffset: 50_000, trailingOffset: 0, ...patch,
});
const unavailable: Yield = { flowCount: 0, rate: null };

oracleProperty<History, Yield>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'annual yield'
        ? { ...item, value: { flowCount: 2, rate: 3_523_437_401 } }
        : item),
      history: { constructed: 'old offsetting trades and a two-day investment' },
      law: ACTIVE_HISTORY,
      name: 'extends a short investment with an old zero-net flow',
    },
  ],
  check: (_history, seen, expected) => {
    const actual = seen.find((item) => item.checkpoint === 'annual yield')?.value;
    if (actual && typeof actual === 'object' && 'flowCount' in actual && 'rate' in actual
      && actual.flowCount === expected.flowCount && typeof actual.rate === 'number'
      && expected.rate !== null && Math.abs(actual.rate - expected.rate) < 0.000001) return pass;
    return differs('annual yield', ACTIVE_HISTORY, actual, expected) ?? pass;
  },
  driver: ({ closed, days, hours, invalid, opening, payout, priorOffset, trailingOffset }, observe) => {
    const close = start + (24 * days + hours) * hour;
    const afterClose = close + 400 * 24 * hour;
    const trade = (time: number, cents: number, kind: 'BUY' | 'SELL'): InvestmentCashFlow =>
      ({ amount: cents / 100, date: new Date(time), kind });
    const offsets = (time: number, cents: number) => [trade(time, -cents, 'BUY'), trade(time, cents, 'SELL')];
    const flows = [
      ...offsets(start - 400 * 24 * hour, priorOffset),
      trade(invalid === 'date' ? Number.NaN : start, invalid === 'amount' ? Number.NaN : -opening, 'BUY'),
      ...(closed ? [trade(close, payout, 'SELL'), ...offsets(afterClose, trailingOffset)] : []),
    ];
    try {
      const currentValue = closed ? 0 : payout / 100;
      const asOf = new Date(closed ? afterClose : close);
      const timed = flows.map(({ amount, date }) => ({ amount, time: date.getTime() }));
      if (currentValue > 0) timed.push({ amount: currentValue, time: asOf.getTime() });
      observe('annual yield', {
        flowCount: annualCashFlows(timed).length,
        rate: calculateMoneyWeightedAnnualYield(flows, currentValue, asOf),
      });
    } catch (error) {
      observe('annual yield', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      closed: fc.boolean(),
      days: fc.integer({ max: 900, min: 1 }),
      hours: fc.integer({ max: 1, min: -1 }),
      invalid: fc.constantFrom<History['invalid']>('none', 'amount', 'date'),
      opening: fc.integer({ max: 500_000, min: 0 }),
      payout: fc.integer({ max: 500_000, min: 0 }),
      priorOffset: fc.integer({ max: 100_000, min: 0 }),
      trailingOffset: fc.integer({ max: 100_000, min: 0 }),
    }),
    constructed: [
      { build: () => fixture(), enters: ['short span'], name: 'old offsetting trades and a two-day investment' },
      { build: () => fixture({ closed: true, priorOffset: 0, trailingOffset: 50_000 }), enters: ['short span'], name: 'a post-sale offset cannot lengthen the history' },
      { build: () => fixture({ days: 365, hours: -1 }), enters: ['short span'], name: 'one hour before a complete year' },
      { build: () => fixture({ days: 365 }), enters: ['measurable span'], name: 'a complete year permits a rate' },
      { build: () => fixture({ closed: true, days: 730, payout: 90_000, trailingOffset: 80_000 }), enters: ['measurable span'], name: 'two years of invested history followed by offsets' },
      { build: () => fixture({ days: 500, opening: 0, payout: 0 }), enters: ['no investment or payout'], name: 'all recorded flows cancel' },
      { build: () => fixture({ days: 500, payout: 0 }), enters: ['no investment or payout'], name: 'no money ever came back' },
      { build: () => fixture({ days: 365, invalid: 'amount' }), enters: ['unusable input'], name: 'an unavailable amount cannot enter a return' },
      { build: () => fixture({ days: 365, invalid: 'date' }), enters: ['unusable input'], name: 'an invalid date cannot establish a history' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['measurable span', 'no investment or payout', 'short span', 'unusable input'],
  },
  id: 'portfolio annual yield starts and ends at net investment flows',
  law: {
    authority: 'Portfolio metrics explained, Annual yield, and calculateMoneyWeightedAnnualYield. The calculator requires a year of investment before it annualizes the dated flows.',
    limits: 'One net investment and its payout, with optional exactly offsetting flows recorded on the same instant. An unusable amount or date makes the result unavailable.',
    statement: 'For every two-flow investment, its annual yield is unavailable until the net opening and closing cash flows span at least 365 days. Exactly offsetting flows do not affect either the span or the annual yield.',
  },
  model: ({ days, hours, invalid, opening, payout }) => {
    const elapsed = days + hours / 24;
    if (invalid !== 'none' || elapsed < 365 || opening === 0 || payout === 0) return unavailable;
    return { flowCount: 2, rate: Math.expm1(Math.log(payout / opening) * 365 / elapsed) * 100 };
  },
  owns: ['src/services/portfolio/portfolio-cashflows.utils.ts#annualCashFlows'],
  reached: ({ days, hours, invalid, opening, payout }) => [
    invalid !== 'none' ? 'unusable input' : opening === 0 || payout === 0 ? 'no investment or payout' : days + hours / 24 < 365 ? 'short span' : 'measurable span',
  ],
});
