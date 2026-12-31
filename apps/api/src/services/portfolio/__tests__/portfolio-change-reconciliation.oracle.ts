/**
 * This oracle owns the row a portfolio gets for a period: the opening and closing value, contributions,
 * dividends and gain from `measurePortfolioPeriod`, and the household's gain from
 * `combinePeriodMeasures`.
 *
 * ```ts
 * const period = (open, bought, close) => ({ end: { day: '2026-03-04', kind: 'snapshot', value: close },
 *   flows: [{ amount: bought, date: new Date('2026-03-02T12:00:00Z'), kind: 'BUY' }],
 *   fromDate: new Date('2026-03-02'), startSnapshot: { day: '2026-03-01', value: open } })
 * measurePortfolioPeriod(period(1.0049, -0.01, 1.0051)).change // → 0: 1.01 less 1.00 less 0.01, as displayed
 * measurePortfolioPeriod(period(1000, null, 1100)).change // → null: a purchase with no known amount
 * measurePortfolioPeriod({ ...period(0, -100, 100), startSnapshot: null }).change // → 0: it held nothing before
 * measurePortfolioPeriod({ ...period(10.4, -1, 10.6), currency: 'JPY' }).change // → 0: 11 less 10 less 1
 * measurePortfolioPeriod({ ...period(1.0004, 0, 1.0016), currency: 'KWD' }).change // → 0.002: a dinar has three decimals
 * ```
 *
 * The performance report defines gain as closing value minus opening value and
 * net contributions. The disclosed amounts have their currency's decimals, so their difference
 * must reproduce the disclosed gain: rounding the exact figures last would show a loss of 0.01 beside
 * amounts that add up to none. The household summary also reduces to the
 * same result when it contains one portfolio.
 *
 * The laws:
 *
 * - The displayed amounts add up. For every measured period, the displayed amounts determine the gain and
 *   its percentage, also for a household with one portfolio. An unknown valuation or contribution makes
 *   the gain unknown. `PortfolioPerformanceRow` defines the gain.
 * - The currency's decimals. An amount rounds once, half to even, to the decimals of its currency: none for
 *   yen, three for dinars, two for euros and when no currency is named. The percentage always has two.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import {
  combinePeriodMeasures,
  measurePortfolioPeriod,
  type PeriodCashFlow,
  type PeriodEnd,
  type PortfolioPeriodMeasure,
} from '../portfolio-period-performance';

type Close =
  | { kind: 'live'; units: number }
  | { kind: 'snapshot'; units: null | number }
  | { kind: 'unknown' };

interface Flow {
  kind: TradeKind;
  slot: number;
  units: null | number;
}

interface History {
  close: Close;
  /** Null names no currency, which has two decimals. */
  currency: keyof typeof smallestAmounts | null;
  flows: Flow[];
  open: 'no snapshot' | null | number;
}

interface Outcome {
  aggregate: Pick<PortfolioPeriodMeasure, 'change' | 'changePercent'>;
  portfolio: PortfolioPeriodMeasure;
}

type TradeKind = PeriodCashFlow['kind'];

/** The smallest amount of each currency in ten-thousandths, by ISO 4217: a cent, a yen and a fils. */
const smallestAmounts = { EUR: 100, JPY: 10_000, KWD: 10 };
const RECONCILES = 'portfolio changes reconcile with the displayed amounts';
const dates = [
  '2026-02-28T12:00:00Z',
  '2026-03-01T23:59:00Z',
  '2026-03-02T11:59:00Z',
  '2026-03-02T12:00:00Z',
  '2026-03-04T12:00:00Z',
  '2026-03-04T12:01:00Z',
  '2026-03-05T00:00:00Z',
];
const amount = (units: null | number) => units === null ? null : units / 10_000;
const signed = ({ kind, units }: Flow) => units === null ? null : kind === 'SELL' ? -units : units;
const snapshot = (units: null | number): Close => ({ kind: 'snapshot', units });
const buy = (slot: number, units: null | number): Flow => ({ kind: 'BUY', slot, units });
const units = fc.oneof(
  { arbitrary: fc.integer({ max: 1_000_000, min: 0 }), weight: 3 },
  // Halves, which are ties in yen.
  { arbitrary: fc.integer({ max: 200, min: 0 }).map((halves) => halves * 5000), weight: 1 },
);

oracleProperty<History, Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'period figures'
        ? { ...item, value: {
            aggregate: { change: 0, changePercent: 0 },
            portfolio: { change: -0.01, changePercent: -0.99, dividends: 0, endValue: 1.01, hadActivity: true, netContributions: 0.01, startValue: 1 },
          } }
        : item),
      history: { constructed: 'the displayed balances already account for the contribution' },
      law: RECONCILES,
      name: 'shows a loss despite unchanged value after the contribution',
    },
  ],
  check: (_history, seen, expected) =>
    differs('period figures', RECONCILES, seen.find((item) => item.checkpoint === 'period figures')?.value, expected) ?? pass,
  driver: ({ close, currency, flows, open }, observe) => {
    try {
      const named = currency ?? undefined;
      const end: PeriodEnd = close.kind === 'live' ? { kind: 'live', value: close.units / 10_000 }
        : close.kind === 'snapshot' ? { day: '2026-03-04', kind: 'snapshot', value: amount(close.units) }
          : { kind: 'unknown', toDate: new Date(dates[4]!) };
      const portfolio = measurePortfolioPeriod({
        currency: named,
        end,
        flows: flows.map(({ kind, slot, units }) => ({
          amount: units === null ? null : (kind === 'BUY' ? -units : units) / 10_000,
          date: new Date(dates[slot]!),
          kind,
        })),
        fromDate: new Date(dates[3]!),
        startSnapshot: open === 'no snapshot' ? null : { day: '2026-03-01', value: amount(open) },
      });
      observe('period figures', { aggregate: combinePeriodMeasures([portfolio], named), portfolio });
    } catch (error) {
      observe('period figures', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      close: fc.oneof(
        fc.record({ kind: fc.constant('live' as const), units }),
        fc.record({ kind: fc.constant('snapshot' as const), units: fc.option(units) }),
        fc.record({ kind: fc.constant('unknown' as const) }),
      ),
      currency: fc.constantFrom(null, 'EUR', 'JPY', 'KWD'),
      flows: fc.array(fc.record({
        kind: fc.constantFrom<TradeKind>('BUY', 'SELL', 'DIVIDEND'),
        slot: fc.integer({ max: dates.length - 1, min: 0 }),
        units: fc.option(units),
      }), { maxLength: 10 }),
      open: fc.oneof(fc.option(units), fc.constant('no snapshot' as const)),
    }),
    constructed: [
      { build: () => ({ close: snapshot(10_051), currency: null, flows: [buy(3, 100)], open: 10_049 }), enters: ['snapshot close'], name: 'the displayed balances already account for the contribution' },
      { build: () => ({ close: snapshot(251), currency: null, flows: [], open: 149 }), enters: ['snapshot close'], name: 'percentage follows the displayed gain and invested value' },
      { build: (): History => ({ close: { kind: 'live', units: 15_050 }, currency: null, flows: [buy(1, 2000), buy(6, 51)], open: 10_050 }), enters: ['live close'], name: 'live closing after trades outside the snapshot date' },
      { build: (): History => ({ close: { kind: 'unknown' }, currency: null, flows: [buy(4, 170), buy(5, 550)], open: 'no snapshot' }), enters: ['unknown close', 'no opening snapshot'], name: 'holdings without a closing snapshot cannot be valued' },
      { build: (): History => ({ close: { kind: 'unknown' }, currency: null, flows: [buy(5, 550)], open: 'no snapshot' }), enters: ['unknown close', 'no opening snapshot'], name: 'an empty portfolio has zero value before its first trade' },
      { build: (): History => ({ close: snapshot(1000), currency: null, flows: [buy(2, 200), buy(3, null)], open: 'no snapshot' }), enters: ['snapshot close', 'no opening snapshot'], name: 'a pre-period holding and an unconverted trade' },
      { build: (): History => ({ close: snapshot(1000), currency: null, flows: [buy(3, 500)], open: 'no snapshot' }), enters: ['snapshot close', 'no opening snapshot'], name: 'the first purchase is exactly at the start' },
      { build: () => ({ close: snapshot(1000), currency: null, flows: [{ kind: 'DIVIDEND' as const, slot: 5, units: null }], open: 1000 }), enters: ['snapshot close'], name: 'an unconverted dividend cannot change the measured gain' },
      { build: () => ({ close: snapshot(106_000), currency: 'JPY', flows: [buy(3, 10_000)], open: 104_000 }), enters: ['no decimals', 'snapshot close'], name: 'the displayed yen already account for the contribution' },
      { build: () => ({ close: snapshot(35_000), currency: 'JPY', flows: [buy(3, 10_000)], open: 25_000 }), enters: ['no decimals', 'snapshot close'], name: 'half a yen goes to the even one, and the percentage keeps two decimals' },
      { build: () => ({ close: snapshot(10_006), currency: 'KWD', flows: [buy(3, 10)], open: 10_004 }), enters: ['snapshot close', 'three decimals'], name: 'the displayed fils already account for the contribution' },
      { build: () => ({ close: snapshot(135), currency: 'KWD', flows: [], open: 125 }), enters: ['snapshot close', 'three decimals'], name: 'half a fils goes to the even one' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 200,
    states: ['live close', 'no decimals', 'no opening snapshot', 'snapshot close', 'three decimals', 'unknown close'],
  },
  id: 'portfolio change reconciles with the opening value, contributions and closing value',
  law: {
    authority: 'PortfolioPerformanceRow defines gain as closing value minus opening value and net contributions, and the CSV displays the same amounts to the decimals of their currency. The money utils use half-even rounding for these amounts. ISO 4217 for the decimals of each currency.',
    limits: 'Nonnegative valuations and signed trading cash flows at the four-decimal amount scale, in currencies with none, two and three decimals, including missing snapshots and conversions.',
    statement: 'For every measured period, the displayed amounts determine the gain and its percentage, including when a household has one portfolio. Unknown valuations or contributions cause an unknown gain. Each amount is rounded once, half to even, to the decimals of its currency (two when none is named), and the percentage to two decimals.',
  },
  model: ({ close, currency, flows, open }) => {
    const smallest = smallestAmounts[currency ?? 'EUR'];
    const stated = (exact: null | number) => exact === null ? null : halfEven(exact, smallest);
    const amountOf = (count: null | number) => count === null ? null : count / (10_000 / smallest);
    const opening = open === 'no snapshot'
      ? flows.some((flow) => flow.slot < 3 && flow.kind !== 'DIVIDEND') ? null : 0
      : open;
    const closing = close.kind === 'unknown'
      ? flows.some((flow) => flow.slot <= 4 && flow.kind !== 'DIVIDEND') ? null : 0
      : close.units;
    const matchesClose = { live: 6, snapshot: 5, unknown: 4 }[close.kind];
    const selected = flows.filter((flow) => flow.slot >= (open === 'no snapshot' ? 3 : 2) && flow.slot <= matchesClose);
    const netContributions = stated(knownSum(selected.filter((flow) => flow.kind !== 'DIVIDEND')));
    const dividends = stated(knownSum(selected.filter((flow) => flow.kind === 'DIVIDEND')));
    const startValue = stated(opening);
    const endValue = stated(closing);
    const gain = endValue === null || startValue === null || netContributions === null ? null : endValue - startValue - netContributions;
    const invested = (startValue ?? 0) + (netContributions ?? 0);
    const change = amountOf(gain);
    const changePercent = gain === null || invested <= 0 ? null : halfEven(gain * 10_000, invested) / 100;
    return {
      aggregate: { change, changePercent },
      portfolio: { change, changePercent, dividends: amountOf(dividends), endValue: amountOf(endValue), hadActivity: selected.length > 0, netContributions: amountOf(netContributions), startValue: amountOf(startValue) },
    };
  },
  owns: ['src/services/portfolio/portfolio-period-performance.ts#measurePortfolioPeriod'],
  reached: ({ close, currency, open }) => [
    `${close.kind} close`,
    ...(open === 'no snapshot' ? ['no opening snapshot'] : []),
    ...(currency === 'JPY' ? ['no decimals'] : []),
    ...(currency === 'KWD' ? ['three decimals'] : []),
  ],
});

function halfEven(numerator: number, denominator: number): number {
  const magnitude = Math.abs(numerator);
  const whole = Math.floor(magnitude / denominator);
  const doubleRemainder = (magnitude % denominator) * 2;
  const extra = Number(doubleRemainder > denominator || (doubleRemainder === denominator && whole % 2 !== 0));
  return whole + extra === 0 ? 0 : Math.sign(numerator) * (whole + extra);
}

function knownSum(flows: Flow[]): null | number {
  const amounts = flows.map(signed);
  return amounts.includes(null) ? null : amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}
