/**
 * This oracle owns the flow from expenses to accounts in the Sankey report: the links and the account and
 * expense totals of `getSankeyReport`.
 *
 * ```ts
 * const flows = async () => (await getSankeyReport(input)).data.links.map(({ value }) => value)
 * const accounts = async () =>
 *   (await getSankeyReport(input)).data.nodes.filter(({ kind }) => kind === 'account').map(({ value }) => value)
 * flows() // → [0.01] when spending is `food 0.004 from A`, `food 0.004 from B` and `food 0.004 from C`
 * accounts() // → [0.01, 0, 0] when spending is `food 0.004 from A`, `food 0.004 from B` and `food 0.004 from C`
 * accounts() // → [0.02] when spending is `food 0.005 from A` and `rent 0.005 from A`: two links of a cent
 * flows() // → [] when spending is `food 0.004 from A` and `food 0.007`: the cent has no account
 * ```
 *
 * Three accounts that each paid 0.004 of one expense paid the cent it shows. Rounding each link gives
 * three times nothing, and the cent disappears between the columns.
 *
 * The law:
 *
 * - Links share the rounded amount. Each expense node shows all of its spending rounded to cents. Its links
 *   distribute the rounded account-linked portion in proportion to the exact spending from each displayed
 *   account, and each account node shows the sum of the links it receives. The Sankey README of the web app
 *   defines a node as its total flow.
 *
 * The spare cents go to the largest remainders, as in `Money.allocate`. Past eight accounts or twelve
 * categories, the rest is grouped under Other before anything is shared out.
 *
 * Limits. Posted expenses in euros. In another currency its own smallest amount replaces the cent.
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

interface Expense {
  account: null | number;
  category: number;
  /** A posted expense in ten-thousandths. */
  units: number;
}

interface Flow {
  cents: number;
  source: string;
  target: string;
}

interface NodeTotal {
  cents: number;
  id: string;
}

interface Outcome {
  accounts: NodeTotal[];
  expenses: NodeTotal[];
  links: Flow[];
}

const ACCOUNT_FLOW = 'account links preserve the rounded expense attributed to accounts';
const input = {
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }),
} as ReportServiceInput;

const expense = (category: number, account: null | number, units: number): Expense => ({ account, category, units });
const displayCents = (units: number) => Math.floor((units + 50) / 100);
const linkOrder = (a: Flow, b: Flow) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target);
const nodeOrder = (a: NodeTotal, b: NodeTotal) => a.id.localeCompare(b.id);

oracleProperty<Expense[], Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'account flow'
        ? {
            ...item,
            value: {
              accounts: [1, 2, 3].map((id) => ({ cents: 0, id: `account-${id}` })),
              expenses: [{ cents: 1, id: 'expense-1' }],
              links: [],
            },
          }
        : item),
      history: { constructed: 'three sub-cent accounts fund a one-cent expense' },
      law: ACCOUNT_FLOW,
      name: 'loses a cent between accounts',
    },
  ],
  check: (_history, seen, expected) =>
    differs('account flow', ACCOUNT_FLOW, seen.find((item) => item.checkpoint === 'account flow')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    const rows = history.map(({ account, category, units }, index) => ({
      accountKey: account === null ? null : { accountKey: account, accountName: `Account ${account}` },
      appuserSettlementAmount: -units / 10_000,
      appuserTransactionCategories: { getItems: () => [{ categoryKey: { categoryKey: category, name: String(category) } }] },
      reimbursedAmount: 0,
      splits: { getItems: () => [], isInitialized: () => true },
      transactionDate: new Date('2026-10-10T00:00:00Z'),
      transactionKey: index + 1,
    }));
    database.find.mockImplementation((entity: { name: string }) => Promise.resolve(entity.name === 'Transaction' ? rows : []));
    try {
      const { data } = await getSankeyReport(input);
      const readTotals = (kind: 'account' | 'expense') => data.nodes.filter((node) => node.kind === kind)
        .map(({ id, value }) => ({ cents: Math.round((value ?? Number.NaN) * 100), id }))
        .toSorted(nodeOrder);
      const links = data.links.map(({ source, target, value }) => ({ cents: Math.round(value * 100), source, target }))
        .toSorted(linkOrder);
      observe('account flow', { accounts: readTotals('account'), expenses: readTotals('expense'), links });
    } catch (error) {
      observe('account flow', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.array(fc.record({
      account: fc.option(fc.integer({ max: 11, min: 1 })),
      category: fc.integer({ max: 15, min: 1 }),
      units: fc.oneof(fc.integer({ max: 200, min: 1 }), fc.integer({ max: 20_000, min: 1 })),
    }), { maxLength: 32, minLength: 1 }),
    constructed: [
      { build: () => [expense(1, 1, 40), expense(1, 2, 40), expense(1, 3, 40)], enters: ['has account'], name: 'three sub-cent accounts fund a one-cent expense' },
      { build: () => [expense(1, 1, 50), expense(2, 1, 50)], enters: ['has account'], name: 'an account totals the displayed expense links' },
      { build: () => [expense(1, 1, 40), expense(1, null, 70)], enters: ['no account'], name: 'an accountless expense never flows to an account' },
      { build: () => [expense(1, null, 100)], enters: ['no account'], name: 'there are no linked accounts' },
      {
        build: () => [...Array.from({ length: 8 }, (_, i) => expense(1, i + 1, 10_000)), expense(1, 9, 40), expense(1, 10, 40)],
        enters: ['overflow'],
        name: 'multiple fractions combine under Other accounts',
      },
      {
        build: () => [...Array.from({ length: 12 }, (_, i) => expense(i + 1, 1, 10_000)), expense(13, 1, 40), expense(14, 1, 40)],
        enters: ['overflow'],
        name: 'multiple fractions combine under Other expenses',
      },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['has account', 'no account', 'overflow'],
  },
  id: 'Sankey accounts receive the cents shown flowing to them',
  law: {
    authority: 'Nodes encode total flow in apps/web/components/reports/sankey/README.md. The report groups category and account spending, and the income leg already allocates the displayed total using largest remainders.',
    limits: 'Posted expenses in the report currency, including fractional cents, the Other buckets, and rows with no associated account.',
    statement: 'Each expense node shows all of its spending rounded to cents. Its links distribute the rounded account-linked portion proportionally to the exact spend mapped to each displayed account. Each account node shows the sum of the links it receives.',
  },
  model: (rows) => {
    const categoryOrder = rankedKeys(rows.map(({ category, units }) => [category, units]));
    const accountKeys = rankedKeys(rows.flatMap(({ account, units }) => account === null ? [] : [[account, units]]));
    const categoryId = (key: number) => categoryOrder.indexOf(key) < 12 ? `expense-${key}` : '__other_expense';
    const accountId = (key: number) => accountKeys.indexOf(key) < 8 ? `account-${key}` : '__other_account';
    const mapped = rows.flatMap(({ account, category, units }) => account === null ? [] : [{ source: categoryId(category), target: accountId(account), units }]);
    const targets = [...new Set(accountKeys.map(accountId))];
    const sources = [...new Set(categoryOrder.map(categoryId))];
    const links = sources.flatMap((source): Flow[] => {
      const amounts = targets.map((target) => mapped.reduce((sum, cell) => cell.source === source && cell.target === target ? sum + cell.units : sum, 0));
      const total = amounts.reduce((sum, amount) => sum + amount, 0);
      if (total === 0) return [];
      const cents = displayCents(total);
      const shares = amounts.map((amount, index) => ({
        cents: Math.floor(cents * amount / total),
        index,
        remainder: cents * amount % total,
        target: targets[index]!,
      }));
      const extra = cents - shares.reduce((sum, share) => sum + share.cents, 0);
      const toppedUp = new Set(shares.toSorted((a, b) => b.remainder - a.remainder || a.index - b.index).slice(0, extra).map((share) => share.index));
      return shares.map(({ cents, index, target }) => ({ cents: cents + Number(toppedUp.has(index)), source, target })).filter((link) => link.cents > 0);
    });
    const accounts = targets.map((id) => ({ cents: links.reduce((sum, link) => link.target === id ? sum + link.cents : sum, 0), id }));
    const expenses = sources.map((id) => ({
      cents: displayCents(rows.reduce((sum, row) => categoryId(row.category) === id ? sum + row.units : sum, 0)),
      id,
    }));
    return { accounts: accounts.toSorted(nodeOrder), expenses: expenses.toSorted(nodeOrder), links: links.toSorted(linkOrder) };
  },
  owns: ['src/services/reports/sankey.service.ts#allocateAccountLinks'],
  reached: (rows) => [
    ...(rows.some(({ account }) => account !== null) ? ['has account'] : []),
    ...(rows.some(({ account }) => account === null) ? ['no account'] : []),
    ...(new Set(rows.flatMap(({ account }) => account === null ? [] : [account])).size > 8 || new Set(rows.map(({ category }) => category)).size > 12 ? ['overflow'] : []),
  ],
});

function rankedKeys(entries: [number, number][]): number[] {
  const sums = new Map<number, number>();
  for (const [key, units] of entries) sums.set(key, (sums.get(key) ?? 0) + units);
  return [...sums].sort((a, b) => b[1] - a[1]).map(([key]) => key);
}
