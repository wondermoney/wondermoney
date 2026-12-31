/**
 * The money-weighted return balances the opening value, dated cash flows, and
 * closing value over the selected period. This oracle observes that return and
 * its annualization flag from calculatePeriodMoneyWeightedReturn.
 *
 * ```ts
 * calculatePeriodMoneyWeightedReturn({ day: '2026-01-01', value: 10000 }, { day: '2026-01-02', value: 5000 }, [])
 * // → { annualized: false, value: -50 }
 * calculatePeriodMoneyWeightedReturn({ day: '2026-01-01', value: 10000 }, { day: '2027-01-01', value: 12500 }, [])
 * // → { annualized: true, value: 25 }
 * ```
 *
 * The portfolio metrics guide specifies a period rate below one year and a
 * yearly rate from one year onward. A snapshot owns its closing day, so only
 * flows after the opening day and through the closing day enter the return.
 *
 * Generated histories use cash flows halfway through the period or on closing
 * day. A quadratic gives the exact growth factor for these schedules without
 * using an iterative root finder. The histories distinguish missing values
 * from a measured zero and include a decline too large to express as a
 * representable annual rate. Equal and opposite flows at the same time share
 * a discount factor and leave the equation unchanged. The modeled schedules
 * have at most one valid root whenever their net cash flows determine a rate.
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import {
  calculatePeriodMoneyWeightedReturn,
  type MoneyWeightedReturn,
  type PeriodCashFlow,
} from '../portfolio-period-performance';

interface Period {
  close: null | number;
  contribution: null | number;
  days: number;
  open: null | number;
  payout: null | number;
  roundTrip: number;
}

const RETURN = 'money-weighted return balances the cash flows at the stated horizon';
const day = (offset: number) => new Date(Date.UTC(2026, 0, offset + 1)).toISOString().slice(0, 10);
const contributionDay = (days: number) => days % 2 === 0 ? days / 2 : days;
const money = (max: number) => fc.option(fc.integer({ max, min: 0 }));
const defaultPeriod = { close: 900_000, contribution: 0, days: 1, open: 1_000_000, payout: 0, roundTrip: 0 };
const period = (patch: Partial<Period> = {}): Period => ({ ...defaultPeriod, ...patch });

oracleProperty<Period, MoneyWeightedReturn>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'period return'
        ? { ...item, value: { annualized: false, value: null } }
        : item),
      history: { constructed: 'one-day loss' },
      law: RETURN,
      name: 'loses a measurable return when annual compounding underflows',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'period return'
        ? { ...item, value: { annualized: true, value: 928_269_758_623.87 } }
        : item),
      history: { fixed: 'a cent returns almost a thousand' },
      law: RETURN,
      name: 'a very large rate is off by one part in a million',
    },
  ],
  check: (_history, seen, expected) => {
    // A double has about 16 digits, so a rate in the billions of percent can't be right to 0.00001:
    // there the two may differ by 1e-12 of the rate.
    const observed = seen.find((item) => item.checkpoint === 'period return')?.value;
    if (observed && typeof observed === 'object' && 'value' in observed && 'annualized' in observed) {
      if (observed.annualized === expected.annualized && typeof observed.value === 'number' && expected.value !== null && Math.abs(observed.value - expected.value) < Math.max(0.00001, Math.abs(expected.value) * 1e-12)) {
        return pass;
      }
    }
    return differs('period return', RETURN, observed, expected) ?? pass;
  },
  driver: ({ close, contribution, days, open, payout, roundTrip }, observe) => {
    const flow = (offset: number, amount: null | number, kind: PeriodCashFlow['kind']): PeriodCashFlow =>
      ({ amount: amount === null ? null : amount / 100, date: new Date(day(offset)), kind });
    const flows = [
      flow(0, null, 'BUY'),
      flow(contributionDay(days), contribution === null ? null : -contribution, 'BUY'),
      flow(days, payout, 'DIVIDEND'),
      flow(contributionDay(days), -roundTrip, 'BUY'),
      flow(contributionDay(days), roundTrip, 'SELL'),
      flow(days + 1, null, 'SELL'),
    ];
    try {
      observe('period return', calculatePeriodMoneyWeightedReturn(
        { day: day(0), value: open === null ? null : open / 100 },
        { day: day(days), value: close === null ? null : close / 100 },
        flows,
      ));
    } catch (error) {
      observe('period return', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      close: money(2_000_000),
      contribution: money(250_000),
      days: fc.integer({ max: 900, min: -2 }),
      open: money(2_000_000),
      payout: money(250_000),
      roundTrip: fc.integer({ max: 100_000_000_000_000, min: 0 }),
    }),
    constructed: [
      { build: () => period(), enters: ['period rate'], name: 'one-day loss' },
      { build: () => period({ close: 10000, contribution: 250_000, days: 2 }), enters: ['period rate'], name: 'loss with a mid-period purchase' },
      { build: () => period({ days: 364 }), enters: ['period rate'], name: 'one day shy of annualization' },
      { build: () => period({ days: 365, payout: 10_000 }), enters: ['annual rate'], name: 'a cash payout on the last day of a full year' },
      { build: () => period({ days: 730 }), enters: ['annual rate'], name: 'a two-year decline' },
      { build: () => period({ contribution: 5000, days: 2, open: 0 }), enters: ['period rate'], name: 'a first purchase during the period' },
      { build: () => period({ contribution: null, days: 2 }), enters: ['missing amount', 'period rate'], name: 'a purchase has no conversion' },
      { build: () => period({ open: null }), enters: ['missing amount', 'period rate'], name: 'an opening valuation is missing' },
      { build: () => period({ close: null }), enters: ['missing amount', 'period rate'], name: 'a closing valuation is missing' },
      { build: () => period({ days: 0 }), enters: ['empty period'], name: 'both valuations come from one day' },
      { build: () => period({ close: 0 }), enters: ['period rate'], name: 'no money comes back' },
      { build: () => period({ close: 0, days: 30, open: 0, roundTrip: 10_000 }), enters: ['period rate', 'same-time offsets'], name: 'only same-day offsetting flows' },
      { build: () => period({ close: 200, days: 365, open: 100, roundTrip: 100_000_000_000_000 }), enters: ['annual rate', 'same-time offsets'], name: 'same-day offsets dwarf a measured gain' },
    ],
    fixed: [{ history: period({ close: 0, contribution: 1, days: 366, open: 0, payout: 99_424 }), name: 'a cent returns almost a thousand' }],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['annual rate', 'empty period', 'missing amount', 'period rate', 'same-time offsets'],
  },
  id: 'portfolio money-weighted return uses the selected horizon',
  law: {
    authority: 'Portfolio metrics explained, Time-weighted and money-weighted return. The snapshot bounds and missing-amount contract are documented in portfolio-period-performance.ts.',
    limits: 'Nonnegative opening and closing values with a purchase halfway through or on the closing day, a closing-day payout, and optional equal opposing flows at the same time.',
    statement: 'For every measurable single-root schedule, the money-weighted return balances the dated cash flows using the period rate through 364 days and the 365-day rate thereafter. Missing values and schedules with no valid rate give no return.',
  },
  model: ({ close, contribution, days, open, payout }) => {
    const annualized = days >= 365;
    const unknown = { annualized, value: null };
    if (days <= 0 || close === null || contribution === null || open === null || payout === null) return unknown;
    const halfway = days % 2 === 0;
    const incoming = close + payout - (halfway ? 0 : contribution);
    if (incoming <= 0) return unknown;

    // Future value at the close gives open × x² + purchase × x = closing
    // proceeds, where x is the growth factor for half the period.
    const purchase = halfway ? contribution : 0;
    if (open === 0 && purchase === 0) return unknown;
    const growth = 2 * incoming / (purchase + Math.sqrt(purchase ** 2 + 4 * open * incoming));
    const exponent = annualized ? 730 / days : 2;
    return { annualized, value: Math.expm1(exponent * Math.log(growth)) * 100 };
  },
  owns: ['src/services/portfolio/portfolio-period-performance.ts#calculatePeriodMoneyWeightedReturn'],
  reached: ({ close, contribution, days, open, payout, roundTrip }) => [
    days <= 0 ? 'empty period' : days < 365 ? 'period rate' : 'annual rate',
    ...(close === null || contribution === null || open === null || payout === null ? ['missing amount'] : []),
    ...(roundTrip > 0 && days > 0 ? ['same-time offsets'] : []),
  ],
  // An unavailable endpoint stops the calculation before it reads the flows.
  work: { ratio: 1 },
});
