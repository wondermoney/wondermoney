/**
 * This oracle owns the percentages in three reports: the share of spending by category, the budget used and
 * the change between two months. All three come from `reportPercentage`.
 *
 * ```ts
 * reportPercentage(2.76, 2400) // → 0.12: exactly 0.115, which divides to a hair less as a double
 * reportPercentage(-2.76, 2400) // → -0.12: away from zero
 * reportPercentage(0.03, 200) // → 0.02: exactly 0.015
 * reportPercentage(0.03, 200.0001) // → 0.01: a ten-thousandth more spending is below the tie
 * ```
 *
 * The law:
 *
 * - Rounded once, from the exact ratio. A percentage rounds only after computing the exact ratio, with
 *   midpoint values moving away from zero. A zero baseline yields zero for budget use and no percentage
 *   for month change. The three reports use the rounding in `csv.ts`.
 *
 * The driver asks for the three reports, `getSpendingByCategoryReport`, `getBudgetVsActualReport` and
 * `getMonthComparisonReport`, with the same spending, so a report that rounds its amounts first is caught.
 * The model divides integers.
 */

import { RawQueryFragment } from '@mikro-orm/core';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { Tenant } from '@entity/Tenant';

import type { ReportServiceInput } from '../report-filters';

const database = vi.hoisted(() => ({ budgetSpent: 0, find: vi.fn() }));
vi.mock('@app/database/di', () => ({ DI: { em: database } }));
// Budget vs actual reads each budget row's spending from the budget page's query: the one row spent category 1's amount.
vi.mock('@service/budget/spending', () => ({
  measureBudgetRows: ({ templateKeys }: { templateKeys: number[] }) =>
    Promise.resolve({ spent: new Map(templateKeys.map((key) => [key, database.budgetSpent])), unconverted: [] }),
}));

import { getBudgetVsActualReport } from '../budgetVsActual.service';
import { getMonthComparisonReport } from '../monthComparison.service';
import { getSpendingByCategoryReport } from '../spendingByCategory.service';

interface History {
  baselineCents: number;
  deltaCents: number;
  extraSpendingUnits: number;
}

interface Percentages {
  budgetUsed: number;
  monthChange: null | number;
  spendingShare: null | number;
}

const PERCENTAGES = 'displayed percentages round once from the exact ratio';
const input = {
  filters: { fromDate: '2026-08-01T00:00:00.000Z', includePending: false, includeTransfers: false, timezone: 'UTC', toDate: '2026-08-31T23:59:59.999Z' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }),
} as ReportServiceInput;

const category = (key: number) => ({ categoryKey: key, name: String(key) });
const rows = (month: string, ...amounts: number[]) =>
  amounts.map((units, index) => ({
    appuserSettlementAmount: -units / 10_000,
    appuserTransactionCategories: { getItems: () => [{ categoryKey: category(index + 1) }] },
    reimbursedAmount: 0,
    splits: { getItems: () => [], isInitialized: () => true },
    transactionDate: new Date(`${month}-11T00:00:00Z`),
    transactionKey: index + 1,
  })).filter((row) => row.appuserSettlementAmount < 0);

oracleProperty<History, Percentages>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'report percentages'
        ? { ...item, value: { budgetUsed: 0.11, monthChange: 0.11, spendingShare: 0.11 } }
        : item),
      history: { constructed: 'positive exact halfway percentage' },
      law: PERCENTAGES,
      name: 'binary division moves a decimal tie below the midpoint',
    },
  ],
  check: (_history, seen, expected) =>
    differs('report percentages', PERCENTAGES, seen.find((item) => item.checkpoint === 'report percentages')?.value, expected) ?? pass,
  driver: async ({ baselineCents, deltaCents, extraSpendingUnits }, observe) => {
    const spent = Math.abs(deltaCents) * 100;
    const rest = Math.max(0, baselineCents * 100 - spent) + extraSpendingUnits;
    const spendRows = rows('2026-08', spent, rest);
    database.budgetSpent = spent / 10_000;
    database.find.mockImplementation((entity: { name: string }) => {
      if (entity.name === 'Transaction') return Promise.resolve(spendRows);
      if (entity.name === 'Budget') return Promise.resolve([{ currencyKey: { code: 'EUR' }, periodStartDay: 1 }]);
      if (entity.name === 'BudgetTemplateCategory') {
        return Promise.resolve([{
          accounts: { getItems: () => [{ accountKey: 1 }] }, amountBudgeted: baselineCents / 100, budgetTemplateCategoryKey: 1,
          categoryKey: { ...category(1), parentCategory: category(100) }, month: 8, year: 2026,
        }]);
      }
      return Promise.resolve([]);
    });

    try {
      const { data: spending } = await getSpendingByCategoryReport(input);
      const { data: budget } = await getBudgetVsActualReport(input);
      const monthRows = [...rows('2026-08', (baselineCents + deltaCents) * 100), ...rows('2026-07', baselineCents * 100)];
      database.find.mockImplementation((entity: { name: string }, where: object) => {
        if (entity.name !== 'Transaction') return Promise.resolve([]);
        const dates = Object.getOwnPropertySymbols(where)
          .flatMap((key) => RawQueryFragment.getKnownFragment(key)?.params ?? [])
          .filter((param) => param instanceof Date);
        const from = dates[0];
        const to = dates.at(-1);
        if (!from || !to) throw new Error('The report did not request a bounded month');
        return Promise.resolve(monthRows.filter((row) => row.transactionDate >= from && row.transactionDate <= to));
      });
      const { data: comparison } = await getMonthComparisonReport(input, { base: '2026-08', compare: '2026-07' });
      observe('report percentages', {
        budgetUsed: budget[0]?.percentUsed,
        monthChange: comparison.categories.find((row) => row.categoryKey === '1')?.deltaPct ?? null,
        spendingShare: spending.find((row) => row.categoryKey === '1')?.percentOfTotal ?? null,
      });
    } catch (error) {
      observe('report percentages', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.oneof(
      fc.record({
        baselineCents: fc.integer({ max: 1_000_000, min: 0 }),
        deltaCents: fc.integer({ max: 1_000_000, min: -1_000_000 }),
        extraSpendingUnits: fc.integer({ max: 99, min: 0 }),
      }).filter(({ baselineCents, deltaCents }) => baselineCents + deltaCents >= 0),
      fc.record({
        midpoint: fc.integer({ max: 9999, min: 0 }),
        multiplier: fc.integer({ max: 20, min: 1 }),
        sign: fc.constantFrom(1, -1),
      }).map(({ midpoint, multiplier, sign }) => ({
        baselineCents: 20_000 * multiplier,
        deltaCents: sign * (midpoint * 2 + 1) * multiplier,
        extraSpendingUnits: 0,
      })),
    ),
    constructed: [
      { build: () => ({ baselineCents: 240_000, deltaCents: 276, extraSpendingUnits: 0 }), enters: ['positive change'], name: 'positive exact halfway percentage' },
      { build: () => ({ baselineCents: 240_000, deltaCents: -276, extraSpendingUnits: 0 }), enters: ['negative change'], name: 'negative exact halfway percentage' },
      { build: () => ({ baselineCents: 20_000, deltaCents: 3, extraSpendingUnits: 1 }), enters: ['positive change'], name: 'fractional cent moves the spending share below the midpoint' },
      { build: () => ({ baselineCents: 0, deltaCents: 5, extraSpendingUnits: 0 }), enters: ['zero baseline'], name: 'spending with no budget or previous month spending' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['positive change', 'negative change', 'zero baseline'],
  },
  id: 'report percentages use exact decimal ratios',
  law: {
    authority: 'Spending by category, budget versus actual, and month comparison use ratios rounded by the report’s half-away rule in csv.ts.',
    limits: 'Category spending before cent rounding, budget use and signed changes between months with cent-denominated amounts.',
    statement: 'A percentage rounds only after computing the exact ratio, with midpoint values moving away from zero. A zero baseline yields zero for budget use and no percentage for month change.',
  },
  model: ({ baselineCents, deltaCents, extraSpendingUnits }) => {
    const spent = Math.abs(deltaCents) * 100;
    const total = Math.max(baselineCents * 100, spent) + extraSpendingUnits;
    return {
      budgetUsed: baselineCents === 0 ? 0 : percent(Math.abs(deltaCents), baselineCents),
      monthChange: baselineCents === 0 ? null : percent(deltaCents, baselineCents),
      spendingShare: spent === 0 ? null : percent(spent, total),
    };
  },
  owns: ['src/services/reports/csv.ts#reportPercentage'],
  reached: ({ baselineCents, deltaCents }) => {
    if (baselineCents === 0) return ['zero baseline'];
    if (deltaCents < 0) return ['negative change'];
    return deltaCents > 0 ? ['positive change'] : [];
  },
});

function percent(numerator: number, denominator: number): number {
  const scaled = Math.abs(numerator) * 10_000;
  const whole = Math.floor(scaled / denominator);
  const roundUp = scaled % denominator * 2 >= denominator;
  return Math.sign(numerator) * (whole + Number(roundUp)) / 100;
}
