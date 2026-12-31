/**
 * This oracle owns when a household has a return for a period: `periodReturnsOf` needs an opening and a
 * closing value for each of its portfolios.
 *
 * ```ts
 * const portfolio = (open, close, flows = []) =>
 *   ({ flows, snapshots: [{ day: '2026-03-01', value: open }, { day: '2026-03-02', value: close }] })
 * const soldAll = [{ amount: 500, date: new Date('2026-03-02'), kind: 'SELL' }]
 * periodReturnsOf([portfolio(1000, 1000), portfolio(1000, 0, soldAll)])
 * // → { missingSnapshotDates: [], moneyWeighted: -25, moneyWeightedAnnualized: false, timeWeighted: -25 }
 * periodReturnsOf([portfolio(1000, 1000), portfolio(1000, null, soldAll)])
 * // → { missingSnapshotDates: [], moneyWeighted: null, moneyWeightedAnnualized: false, timeWeighted: null }
 * periodReturnsOf([portfolio(1000, 1000), portfolio(null, 1000)]).timeWeighted // → null
 * periodReturnsOf([portfolio(1000, 1000), { flows: soldAll, snapshots: [] }]).timeWeighted // → null: no snapshots at all
 * ```
 *
 * Household period returns require a usable opening and closing valuation for
 * each portfolio. The oracle observes the public period returns for two
 * portfolios with a closing-day trade and a gap in their daily snapshots.
 *
 * A numeric zero is a complete valuation. A missing valuation can coexist with
 * a reported sale or purchase and gives no basis for a household return: reading it as zero would show
 * the same 25% loss as a portfolio that really was sold off.
 *
 * The law:
 *
 * - Complete at both ends. For every household period in this scenario, both returns are unavailable if
 *   any portfolio lacks an opening or closing valuation, and a numeric zero permits a measured return.
 *   "Portfolio metrics explained", Missing days, and `periodReturnsOf` state it.
 *
 * Limits. Two portfolios whose only cash flow is at the close, so both returns are the same figure.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { type PeriodReturns, periodReturnsOf } from '../portfolio-period-performance';

interface History {
  closing: null | number;
  earlierOpening: boolean;
  opening: 'no history' | null | number;
  trade: number;
}

const VALUATIONS = 'household period returns require complete opening and closing valuations';
const MISSING_DAYS = Array.from({ length: 30 }, (_, index) => `2026-03-${String(index + 2).padStart(2, '0')}`);
const UNAVAILABLE = {
  missingSnapshotDates: [],
  moneyWeighted: null,
  moneyWeightedAnnualized: false,
  timeWeighted: null,
};

oracleProperty<History, PeriodReturns>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'household returns'
        ? { ...item, value: { ...UNAVAILABLE, moneyWeighted: -25, timeWeighted: -25 } }
        : item),
      history: { constructed: 'a sale with an unknown closing valuation' },
      law: VALUATIONS,
      name: 'shows a loss after substituting zero for missing holdings',
    },
  ],
  check: (_history, seen, expected) =>
    differs('household returns', VALUATIONS, seen.find((item) => item.checkpoint === 'household returns')?.value, expected) ?? pass,
  driver: ({ closing, earlierOpening, opening, trade }, observe) => {
    const from = '2026-03-01';
    const to = '2026-04-01';
    const openingValue = opening === 'no history' ? null : opening;
    const openingSnapshots = earlierOpening
      ? [{ day: '2026-02-25', value: openingValue }, { day: '2026-02-28', value: openingValue ?? 1000 }]
      : [{ day: from, value: openingValue }];
    try {
      observe('household returns', periodReturnsOf([
        { flows: [], snapshots: [{ day: from, value: 1000 }, { day: to, value: 1000 }] },
        {
          flows: [{ amount: trade, date: new Date(to), kind: trade < 0 ? 'BUY' : 'SELL' }],
          snapshots: opening === 'no history' ? [] : [...openingSnapshots, { day: to, value: closing }],
        },
      ]));
    } catch (error) {
      observe('household returns', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      closing: fc.option(fc.integer({ max: 2000, min: 0 })),
      earlierOpening: fc.boolean(),
      opening: fc.constantFrom<History['opening']>(null, 0, 1000, 1500, 'no history'),
      trade: fc.integer({ max: 500, min: -500 }),
    }),
    constructed: [
      { build: () => ({ closing: null, earlierOpening: false, opening: 1000, trade: 500 }), enters: ['missing close'], name: 'a sale with an unknown closing valuation' },
      { build: () => ({ closing: null, earlierOpening: false, opening: 0, trade: -500 }), enters: ['missing close'], name: 'a purchase with an unknown closing valuation' },
      { build: () => ({ closing: 1000, earlierOpening: true, opening: null, trade: 500 }), enters: ['missing opening'], name: 'the opening valuation was unavailable before a later recovery' },
      { build: (): History => ({ closing: 1000, earlierOpening: false, opening: 'no history', trade: 500 }), enters: ['missing opening'], name: 'a portfolio has no recorded valuations' },
      { build: () => ({ closing: 0, earlierOpening: false, opening: 1000, trade: 500 }), enters: ['complete', 'zero valuation'], name: 'a valuation confirms that a portfolio closed at zero' },
      { build: () => ({ closing: 250, earlierOpening: false, opening: 0, trade: -300 }), enters: ['complete', 'zero valuation'], name: 'an empty portfolio receives a purchase' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['complete', 'missing close', 'missing opening', 'zero valuation'],
  },
  id: 'household returns preserve missing portfolio valuations',
  law: {
    authority: 'Portfolio metrics explained, Missing days, and the opening and closing requirements on periodReturnsOf.',
    limits: 'Two portfolios over a short period. Their only cash flow is at the close, so both measures use the same return.',
    statement: 'For every household period in this scenario, both returns are unavailable if any portfolio lacks an opening or closing valuation. A numeric zero permits a measured return.',
  },
  model: ({ closing, opening, trade }) => {
    if (closing === null || opening === null || opening === 'no history') return UNAVAILABLE;
    const value = (closing + trade - opening) * 100 / (1000 + opening);
    return {
      missingSnapshotDates: MISSING_DAYS,
      moneyWeighted: value,
      moneyWeightedAnnualized: false,
      timeWeighted: value,
    };
  },
  owns: [
    'src/services/portfolio/portfolio-period-performance.ts#hasOpeningValuation',
    'src/services/portfolio/portfolio-period-performance.ts#dailyValue',
  ],
  reached: ({ closing, opening }) => [
    ...(opening === null || opening === 'no history' ? ['missing opening'] : []),
    ...(closing === null ? ['missing close'] : []),
    ...(opening !== null && opening !== 'no history' && closing !== null ? ['complete'] : []),
    ...(opening === 0 || closing === 0 ? ['zero valuation'] : []),
  ],
});
