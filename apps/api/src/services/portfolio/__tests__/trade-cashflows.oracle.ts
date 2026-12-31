/**
 * This oracle owns the cash flow of a recorded trade: what a buy costs and what a sale brings, fees
 * included. The promise is owed on `portfolioHoldingsService.getInvestmentCashFlows`, which signs each
 * trade with the two functions below.
 *
 * ```ts
 * buyCashFlowAmount(3, 0.1, 0) // → -0.3: as doubles, 3 × 0.1 is 0.30000000000000004
 * buyCashFlowAmount(0.25, 0.2, 0.0125) // → -0.0625: a fee adds to the cost
 * saleCashFlowAmount(0.3, 0.1) // → 0.2: and comes off the proceeds
 * saleCashFlowAmount(0.05, 0.09) // → -0.04: which it can exceed
 * const flows = [{ amount: -0.3, time: Date.UTC(2024, 0, 1) }, { amount: 0.3, time: Date.UTC(2024, 0, 1) },
 *   { amount: -100, time: Date.UTC(2025, 10, 1) }, { amount: 105, time: Date.UTC(2026, 0, 1) }]
 * annualCashFlows(flows) // → []: the first two cancel out, and two months are too short for a yearly return
 * ```
 *
 * A buy and a sale of the same 0.30 at the same time must cancel to exactly zero. A residue of 5.6e-17
 * would make a two-month-old investment look two years old, and give it a yearly return.
 *
 * The law:
 *
 * - Exact signed amounts. For every recorded buy, the flow is minus the price times the quantity and its
 *   fee; for every sale it is the proceeds less its fee. Trades at the same time that exactly offset do
 *   not extend the usable history. The Portfolio Performance report defines both amounts.
 *
 * The model multiplies integers. The driver reads the flows from rows as the database returns them, in
 * the viewer's currency when the trade was converted and in the settlement currency otherwise.
 *
 * Limits. Fees are already in the currency of the trade's amount.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';

const { em } = vi.hoisted(() => ({ em: { getKysely: vi.fn() } }));
vi.mock('@app/app', () => ({ DI: { em } }));

import { annualCashFlows } from '../portfolio-cashflows.utils';
import portfolioHoldingsService from '../portfolio-holdings.service';
import type { InvestmentCashFlow } from '../portfolio-metrics.utils';

interface Outcome {
  annual: boolean | null;
  flows: (Omit<InvestmentCashFlow, 'date'> & { date: string })[];
}

interface Trade {
  converted: null | number;
  day: 'early' | 'recent';
  fee: number;
  kind: 'BUY' | 'SELL';
  native: number;
  nativeCurrency: 'EUR' | 'USD' | null;
  quantity: number;
}

const TRADE_PRICING = 'the signed trade cash flow follows its decimal price, quantity and fee';
const UNIT = 10_000;
const EARLY = new Date('2024-01-01T00:00:00Z');
const RECENT = new Date('2025-11-01T00:00:00Z');
const END = new Date('2026-01-01T00:00:00Z');
const viewer = entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR', currencyKey: 2 }) });
const trade = (patch: Partial<Trade> = {}): Trade => ({
  converted: 1000, day: 'early', fee: 0, kind: 'BUY', native: 2000, nativeCurrency: 'USD', quantity: 3 * UNIT, ...patch,
});
const flowsAfterTrade = (earlier: Trade[]): Trade[] => [
  ...earlier, trade({ converted: 100 * UNIT, day: 'recent', quantity: UNIT }),
];
const roundTrip = () => flowsAfterTrade([trade(), trade({ converted: 3000, kind: 'SELL', quantity: -3 * UNIT })]);
const date = (day: Trade['day']): Date => day === 'early' ? EARLY : RECENT;
const currency = ({ converted, nativeCurrency }: Trade) => converted === null ? nativeCurrency : 'EUR';

function qualifies(flows: InvestmentCashFlow[]): boolean | null {
  if (flows.some(({ currencyCode }) => currencyCode !== 'EUR')) return null;
  return annualCashFlows([
    ...flows.map(({ amount, date }) => ({ amount, time: date.getTime() })),
    { amount: 105, time: END.getTime() },
  ]).length > 0;
}

oracleProperty<Trade[], Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'cash flows'
        ? {
            ...item,
            value: {
              annual: true,
              flows: [
                { amount: -0.30000000000000004, currencyCode: 'EUR', date: EARLY.toISOString(), kind: 'BUY' },
                { amount: 0.3, currencyCode: 'EUR', date: EARLY.toISOString(), kind: 'SELL' },
                { amount: -100, currencyCode: 'EUR', date: RECENT.toISOString(), kind: 'BUY' },
              ],
            },
          }
        : item),
      history: { constructed: 'a fractional-unit round trip does not age a newer investment' },
      law: TRADE_PRICING,
      name: 'leaves a residual when a buy and sale should cancel',
    },
  ],
  check: (_history, seen, expected) =>
    differs('cash flows', TRADE_PRICING, seen.find((item) => item.checkpoint === 'cash flows')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    const rows = history.map((entry, index) => {
      const converted = entry.converted === null ? null : entry.converted / UNIT;
      const native = entry.native / UNIT;
      return {
        appuser_currency_code: 'EUR',
        appuser_settlement_amount: entry.kind === 'SELL' ? converted : null,
        appuser_unit_amount: entry.kind === 'BUY' ? converted : null,
        fee_amount: entry.fee / UNIT,
        fee_currency_code: currency(entry),
        financial_asset_key: 1,
        financial_transaction_type_key: FINANCIAL_TRANSACTION_TYPES[entry.kind],
        portfolio_key: 1,
        quantity: entry.quantity / UNIT,
        settlement_amount: entry.kind === 'SELL' ? native : null,
        settlement_currency_code: entry.nativeCurrency,
        settlement_unit_amount: entry.kind === 'BUY' ? native : null,
        transaction_date: date(entry.day),
        transaction_key: index + 1,
      };
    });
    em.getKysely.mockReturnValue(kyselyDouble(({ sql }) =>
      sql.includes('inner join "financial_asset" as "fa"') ? rows : []).db);
    try {
      const flows = await portfolioHoldingsService.getInvestmentCashFlows(viewer);
      observe('cash flows', {
        annual: qualifies(flows),
        flows: flows.map((flow) => ({ ...flow, amount: flow.amount + 0, date: flow.date.toISOString() })),
      });
    } catch (error) {
      observe('cash flows', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.array(fc.record({
      converted: fc.option(fc.nat(1_000_000)),
      day: fc.constantFrom('early', 'recent'),
      fee: fc.nat(10_000),
      kind: fc.constantFrom('BUY', 'SELL'),
      native: fc.integer({ max: 1_000_000, min: -1_000_000 }),
      nativeCurrency: fc.constantFrom('EUR', 'USD', null),
      quantity: fc.integer({ max: 1_000_000, min: -1_000_000 }),
    }), { maxLength: 9, minLength: 1 }),
    constructed: [
      { build: roundTrip, enters: ['buy', 'sale'], name: 'a fractional-unit round trip does not age a newer investment' },
      { build: () => [trade({ converted: null, fee: 125, quantity: 2500 })], enters: ['buy'], name: 'an unconverted buy includes a fee in the settlement currency' },
      { build: () => [trade({ converted: null, fee: 100, kind: 'SELL', native: -1800 })], enters: ['sale'], name: 'an unconverted sale deducts its fee from the settlement proceeds' },
      { build: () => [trade({ converted: null, kind: 'SELL', nativeCurrency: null })], enters: ['sale'], name: 'a sale with no currency stays unconverted' },
      { build: () => [trade({ converted: 500, fee: 900, kind: 'SELL' })], enters: ['sale'], name: 'a sale can cost more in fees than it returns' },
      { build: () => [trade({ converted: 3000, fee: 1000, kind: 'SELL' })], enters: ['sale'], name: 'a sale deducts a decimal fee exactly' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['buy', 'sale'],
  },
  id: 'recorded investment trades produce decimal cash flows',
  law: {
    authority: 'Portfolio Performance defines buy contributions with fees and sale withdrawals net of fees. Portfolio metrics explained defines annual yield only after a year of net cash-flow history.',
    limits: 'Recorded buys and sales at decimal accounting prices, with fees already in the accounting currency. The annual-history observation uses one currency and an example dated terminal valuation.',
    statement: 'For every recorded buy debit the price times the quantity and its fee. For every sale credit the proceeds less its fee. Trades at the same time that exactly offset do not extend the usable investment history.',
  },
  model: (history) => {
    const multiplier = UNIT ** 2;
    let early = 0;
    const flows = history.map((entry) => {
      const base = entry.converted ?? entry.native;
      const currencyCode = currency(entry);
      const fee = currencyCode === null ? 0 : entry.fee * UNIT;
      const signed = entry.kind === 'BUY' ? -(base * Math.abs(entry.quantity) + fee) : Math.abs(base) * UNIT - fee;
      if (entry.day === 'early') early += signed;
      return { amount: signed / multiplier + 0, currencyCode, date: date(entry.day).toISOString(), kind: entry.kind };
    });
    const singleCurrency = flows.every(({ currencyCode }) => currencyCode === 'EUR');
    return { annual: singleCurrency ? early !== 0 : null, flows: flows.toSorted((a, b) => a.date.localeCompare(b.date)) };
  },
  owns: [
    'src/services/portfolio/portfolio-cashflows.utils.ts#buyCashFlowAmount',
    'src/services/portfolio/portfolio-cashflows.utils.ts#saleCashFlowAmount',
  ],
  reached: (history) => [...new Set(history.map(({ kind }) => kind === 'BUY' ? 'buy' : 'sale'))],
});
