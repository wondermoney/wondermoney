/**
 * This oracle owns the flow from income to expenses in the Sankey report: the links into each expense from
 * `getSankeyReport`.
 *
 * ```ts
 * const flows = async () => (await getSankeyReport(input)).data.links.map((link) => link.value)
 * flows() // → [0.34, 0.33, 0.33] when `1.00` is spent, and earned are `100`, `100` and `100`
 * flows() // → [0.01] when `0.01` is spent, and earned are `100`, `100` and `100`: not three times nothing
 * flows() // → [0.02, 0.01] when `0.025` is spent, and earned are `200` and `100`: it shows as 0.03
 * flows() // → [] when `0.0049` is spent, and earned are `100` and `200`
 * flows() // → [] when `0.05` is spent, and nothing is earned
 * flows() // → [2, 1] when `2.5` is spent in `JPY`, and earned are `200` and `100`: it shows as 3
 * flows() // → [0.002, 0.001] when `0.0025` is spent in `KWD`, and earned are `200` and `100`
 * ```
 *
 * The laws:
 *
 * - Shares add up to the expense. Each expense is attributed proportionally across the income sources. The
 *   shares sum to the displayed expense, and what is spare goes to the largest remainders in display order.
 *   No income means no incoming links. `Money.allocate` defines the largest remainder rule.
 * - The currency's decimals. The expense and its shares are rounded to the smallest amount of the report's
 *   currency: a cent, a yen or a fils, a thousandth of a dinar.
 *
 * The model shares out whole cents, yen or fils with integers and never divides one.
 *
 * Limits. One expense category and at most eight income sources.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { Tenant } from '@entity/Tenant';

import type { ReportServiceInput } from '../report-filters';

const database = vi.hoisted(() => ({ find: vi.fn() }));
vi.mock('@app/database/di', () => ({ DI: { em: database } }));

import { getSankeyReport } from '../sankey.service';

interface History {
  currency: keyof typeof smallestAmounts;
  /** The category's expense in ten-thousandths. */
  expense: number;
  /** Positive income amounts, in hundredths, one per category. */
  income: number[];
}

interface Share {
  source: string;
  value: number;
}

const SUMS_TO_EXPENSE = 'incoming shares account for the whole displayed expense';
const EXPENSE_CATEGORY = 99;
/** The smallest amount of each currency in ten-thousandths, by ISO 4217: a cent, a yen and a fils. */
const smallestAmounts = { EUR: 100, JPY: 10_000, KWD: 10 };
const inputIn = (currency: History['currency']) => ({
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: currency }) }),
}) as ReportServiceInput;

function transaction(categoryKey: number, amount: number) {
  return {
    accountKey: { accountKey: 1, accountName: 'Checking' },
    appuserSettlementAmount: amount,
    appuserTransactionCategories: { getItems: () => [{ categoryKey: { categoryKey, name: String(categoryKey) } }] },
    reimbursedAmount: 0,
    splits: { getItems: () => [], isInitialized: () => true },
    transactionDate: new Date('2026-10-10T00:00:00Z'),
    transactionKey: categoryKey,
  };
}

oracleProperty<History, Share[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'shares' ? { ...item, value: [] } : item),
      history: { constructed: 'a cent among three income sources' },
      law: SUMS_TO_EXPENSE,
      name: 'drops a cent by rounding each share separately',
    },
  ],
  check: (_history, seen, expected) =>
    differs('shares', SUMS_TO_EXPENSE, seen.find((item) => item.checkpoint === 'shares')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    const rows = [
      ...history.income.map((hundredths, index) => transaction(index + 1, hundredths / 100)),
      transaction(EXPENSE_CATEGORY, -history.expense / 10_000),
    ];
    database.find.mockImplementation((entity: { name: string }) => Promise.resolve(entity.name === 'Transaction' ? rows : []));
    try {
      const { data } = await getSankeyReport(inputIn(history.currency));
      const incoming = data.links.filter((link) => link.target === `expense-${EXPENSE_CATEGORY}`);
      observe('shares', incoming.map(({ source, value }) => ({ source, value }))
        .toSorted((a, b) => a.source.localeCompare(b.source)));
    } catch (error) {
      observe('shares', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      currency: fc.constantFrom('EUR', 'JPY', 'KWD'),
      expense: fc.oneof(fc.integer({ max: 1_000_000, min: 1 }), fc.integer({ max: 100_000_000, min: 1 })),
      income: fc.array(fc.integer({ max: 50_000, min: 1 }), { maxLength: 8 }),
    }),
    constructed: [
      { build: () => ({ currency: 'EUR', expense: 100, income: [10_000, 10_000, 10_000] }), enters: ['has income'], name: 'a cent among three income sources' },
      { build: () => ({ currency: 'EUR', expense: 200, income: [10_000, 10_000, 10_000] }), enters: ['has income'], name: 'two cents among three income sources' },
      { build: () => ({ currency: 'EUR', expense: 250, income: [10_000, 20_000, 30_000] }), enters: ['has income'], name: 'an expense with a fractional cent' },
      { build: () => ({ currency: 'EUR', expense: 49, income: [10_000, 20_000] }), enters: ['has income'], name: 'an expense below the displayed precision' },
      { build: () => ({ currency: 'EUR', expense: 500, income: [] }), enters: ['no income'], name: 'an expense with no income' },
      { build: () => ({ currency: 'JPY', expense: 20_000, income: [10_000, 10_000, 10_000] }), enters: ['has income', 'no decimals'], name: 'two yen among three income sources' },
      { build: () => ({ currency: 'JPY', expense: 25_000, income: [10_000, 20_000, 30_000] }), enters: ['has income', 'no decimals'], name: 'an expense with half a yen' },
      { build: () => ({ currency: 'JPY', expense: 4999, income: [10_000, 20_000] }), enters: ['has income', 'no decimals'], name: 'an expense below half a yen' },
      { build: () => ({ currency: 'KWD', expense: 20, income: [10_000, 10_000, 10_000] }), enters: ['has income', 'three decimals'], name: 'two fils among three income sources' },
      { build: () => ({ currency: 'KWD', expense: 25, income: [10_000, 20_000, 30_000] }), enters: ['has income', 'three decimals'], name: 'an expense with half a fils' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 64,
    states: ['has income', 'no decimals', 'no income', 'three decimals'],
  },
  id: 'Sankey distributes each displayed expense proportionally',
  law: {
    authority: 'Sankey income links allocate each expense across income sources proportionally, as documented in sankey.service.ts. Money.allocate defines the largest remainder rule for preserving the rounded total. The shared report rounding contract in csv.ts rounds half up. ISO 4217 for the decimals of each currency.',
    limits: 'One expense category, at most eight income sources, and readable transactions in a report currency with none, two or three decimals.',
    statement: 'Each expense is attributed proportionally across the income sources. The displayed expense is rounded half up to the smallest amount of the report currency. The shares are whole numbers of that amount that sum to the displayed expense, and what is spare goes to the largest remainders in display order. No income means no incoming links.',
  },
  model: ({ currency, expense, income }) => {
    if (income.length === 0) return [];
    const smallest = smallestAmounts[currency];
    const whole = Math.floor((expense + smallest / 2) / smallest);
    const total = income.reduce((sum, weight) => sum + weight, 0);
    const portions = income.map((weight, index) => ({
      count: Math.floor(whole * weight / total),
      index,
      remainder: whole * weight % total,
      weight,
    }));
    const remaining = whole - portions.reduce((sum, portion) => sum + portion.count, 0);
    const roundedUp = new Set(portions
      .toSorted((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index)
      .slice(0, remaining)
      .map((portion) => portion.index));
    return portions.map((portion) => ({
      source: `income-${portion.index + 1}`,
      value: (portion.count + Number(roundedUp.has(portion.index))) / (10_000 / smallest),
    })).filter((share) => share.value > 0);
  },
  owns: ['src/services/reports/sankey.service.ts#allocateIncomeLinks'],
  reached: ({ currency, income }) => [
    income.length === 0 ? 'no income' : 'has income',
    ...(currency === 'JPY' ? ['no decimals'] : []),
    ...(currency === 'KWD' ? ['three decimals'] : []),
  ],
});
