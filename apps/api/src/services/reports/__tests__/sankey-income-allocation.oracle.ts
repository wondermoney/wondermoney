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
 * ```
 *
 * The law:
 *
 * - Shares add up to the expense. Each expense is attributed proportionally across the income sources. The
 *   shares sum to the displayed expense, and spare cents go to the largest remainders in display order. No
 *   income means no incoming links. `Money.allocate` defines the largest remainder rule.
 *
 * The model shares out whole cents with integers and never divides a cent.
 *
 * Limits. One expense category and at most eight income sources, in euros. In another currency its own
 * smallest amount replaces the cent.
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
  /** The category's expense in ten-thousandths. */
  expense: number;
  /** Positive income amounts, in cents, one per category. */
  income: number[];
}

interface Share {
  cents: number;
  source: string;
}

const SUMS_TO_EXPENSE = 'incoming shares account for the whole displayed expense';
const EXPENSE_CATEGORY = 99;
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }),
} as ReportServiceInput;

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
      ...history.income.map((cents, index) => transaction(index + 1, cents / 100)),
      transaction(EXPENSE_CATEGORY, -history.expense / 10_000),
    ];
    database.find.mockImplementation((entity: { name: string }) => Promise.resolve(entity.name === 'Transaction' ? rows : []));
    try {
      const { data } = await getSankeyReport(input);
      const incoming = data.links.filter((link) => link.target === `expense-${EXPENSE_CATEGORY}`);
      observe('shares', incoming.map(({ source, value }) => ({ cents: Math.round(value * 100), source }))
        .toSorted((a, b) => a.source.localeCompare(b.source)));
    } catch (error) {
      observe('shares', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      expense: fc.integer({ max: 1_000_000, min: 1 }),
      income: fc.array(fc.integer({ max: 50_000, min: 1 }), { maxLength: 8 }),
    }),
    constructed: [
      { build: () => ({ expense: 100, income: [10_000, 10_000, 10_000] }), enters: ['has income'], name: 'a cent among three income sources' },
      { build: () => ({ expense: 200, income: [10_000, 10_000, 10_000] }), enters: ['has income'], name: 'two cents among three income sources' },
      { build: () => ({ expense: 250, income: [10_000, 20_000, 30_000] }), enters: ['has income'], name: 'an expense with a fractional cent' },
      { build: () => ({ expense: 49, income: [10_000, 20_000] }), enters: ['has income'], name: 'an expense below the displayed precision' },
      { build: () => ({ expense: 500, income: [] }), enters: ['no income'], name: 'an expense with no income' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['has income', 'no income'],
  },
  id: 'Sankey distributes each displayed expense proportionally',
  law: {
    authority: 'Sankey income links allocate each expense across income sources proportionally, as documented in sankey.service.ts. Money.allocate defines the largest remainder rule for preserving the rounded total.',
    limits: 'One expense category, at most eight income sources, and readable transactions in the report currency.',
    statement: 'Each expense is attributed proportionally across the income sources. The shares sum to the displayed expense and spare cents go to the largest remainders in display order. No income means no incoming links.',
  },
  model: ({ expense, income }) => {
    if (income.length === 0) return [];
    const cents = Math.floor((expense + 50) / 100);
    const total = income.reduce((sum, weight) => sum + weight, 0);
    const portions = income.map((weight, index) => ({
      cents: Math.floor(cents * weight / total),
      index,
      remainder: cents * weight % total,
      weight,
    }));
    const remaining = cents - portions.reduce((sum, portion) => sum + portion.cents, 0);
    const roundedUp = new Set(portions
      .toSorted((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index)
      .slice(0, remaining)
      .map((portion) => portion.index));
    return portions.map((portion) => ({
      cents: portion.cents + Number(roundedUp.has(portion.index)),
      source: `income-${portion.index + 1}`,
    })).filter((share) => share.cents > 0);
  },
  owns: ['src/services/reports/sankey.service.ts#allocateIncomeLinks'],
  reached: ({ income }) => [income.length === 0 ? 'no income' : 'has income'],
});
