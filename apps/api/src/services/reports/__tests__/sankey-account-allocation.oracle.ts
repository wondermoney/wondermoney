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
 * flows() // → [1] when spending is, in `JPY`, `food 0.4 from A`, `food 0.4 from B` and `food 0.4 from C`
 * flows() // → [0.001, 0.001] when spending is, in `KWD`, `food 0.0005 from A` and `rent 0.0005 from A`
 * ```
 *
 * Three accounts that each paid 0.004 of one expense paid the cent it shows. Rounding each link gives
 * three times nothing, and the cent disappears between the columns.
 *
 * The law:
 *
 * - Links share the rounded amount. Each expense node shows all of its spending, rounded half up to the
 *   decimals of the report's currency: two for euros, none for yen, three for dinars. Its links distribute
 *   the rounded account-linked portion in proportion to the exact spending from each displayed account, and
 *   each account node shows the sum of the links it receives. The Sankey README of the web app defines a
 *   node as its total flow.
 *
 * The spare cents, yen or fils go to the largest remainders, as in `Money.allocate`. Past eight accounts or
 * twelve categories, the rest is grouped under Other before anything is shared out.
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

type CurrencyCode = keyof typeof smallestAmounts;

interface Expense {
  account: null | number;
  category: number;
  /** A posted expense in ten-thousandths. */
  units: number;
}

interface Flow {
  source: string;
  target: string;
  value: number;
}

interface History {
  currency: CurrencyCode;
  rows: Expense[];
}

interface NodeTotal {
  id: string;
  value: number;
}

interface Outcome {
  accounts: NodeTotal[];
  expenses: NodeTotal[];
  links: Flow[];
}

const ACCOUNT_FLOW = 'account links preserve the rounded expense attributed to accounts';
/** The smallest amount of each currency in ten-thousandths, by ISO 4217: a cent, a yen and a fils. */
const smallestAmounts = { EUR: 100, JPY: 10_000, KWD: 10 };
const inputIn = (currency: CurrencyCode) => ({
  filters: { includePending: false, includeTransfers: false, timezone: 'UTC' },
  tenant: entityFixture(Tenant, { tenantKey: 123 }),
  user: entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: currency }) }),
}) as ReportServiceInput;

const expense = (category: number, account: null | number, units: number): Expense => ({ account, category, units });
const inEuros = (rows: Expense[]): History => ({ currency: 'EUR', rows });
const inYen = (rows: Expense[]): History => ({ currency: 'JPY', rows });
const inDinars = (rows: Expense[]): History => ({ currency: 'KWD', rows });
const linkOrder = (a: Flow, b: Flow) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target);
const nodeOrder = (a: NodeTotal, b: NodeTotal) => a.id.localeCompare(b.id);

oracleProperty<History, Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'account flow'
        ? {
            ...item,
            value: {
              accounts: [1, 2, 3].map((id) => ({ id: `account-${id}`, value: 0 })),
              expenses: [{ id: 'expense-1', value: 0.01 }],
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
    const rows = history.rows.map(({ account, category, units }, index) => ({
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
      const { data } = await getSankeyReport(inputIn(history.currency));
      const readTotals = (kind: 'account' | 'expense') => data.nodes.filter((node) => node.kind === kind)
        .map(({ id, value }) => ({ id, value: value ?? Number.NaN }))
        .toSorted(nodeOrder);
      const links = data.links.map(({ source, target, value }) => ({ source, target, value })).toSorted(linkOrder);
      observe('account flow', { accounts: readTotals('account'), expenses: readTotals('expense'), links });
    } catch (error) {
      observe('account flow', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      currency: fc.constantFrom('EUR', 'JPY', 'KWD'),
      rows: fc.array(fc.record({
        account: fc.option(fc.integer({ max: 11, min: 1 })),
        category: fc.integer({ max: 15, min: 1 }),
        units: fc.oneof(fc.integer({ max: 200, min: 1 }), fc.integer({ max: 20_000, min: 1 }), fc.integer({ max: 2_000_000, min: 1 })),
      }), { maxLength: 32, minLength: 1 }),
    }),
    constructed: [
      { build: () => inEuros([expense(1, 1, 40), expense(1, 2, 40), expense(1, 3, 40)]), enters: ['has account'], name: 'three sub-cent accounts fund a one-cent expense' },
      { build: () => inEuros([expense(1, 1, 50), expense(2, 1, 50)]), enters: ['has account'], name: 'an account totals the displayed expense links' },
      { build: () => inEuros([expense(1, 1, 40), expense(1, null, 70)]), enters: ['no account'], name: 'an accountless expense never flows to an account' },
      { build: () => inEuros([expense(1, null, 100)]), enters: ['no account'], name: 'there are no linked accounts' },
      {
        build: () => inEuros([...Array.from({ length: 8 }, (_, i) => expense(1, i + 1, 10_000)), expense(1, 9, 40), expense(1, 10, 40)]),
        enters: ['overflow'],
        name: 'multiple fractions combine under Other accounts',
      },
      {
        build: () => inEuros([...Array.from({ length: 12 }, (_, i) => expense(i + 1, 1, 10_000)), expense(13, 1, 40), expense(14, 1, 40)]),
        enters: ['overflow'],
        name: 'multiple fractions combine under Other expenses',
      },
      { build: () => inYen([expense(1, 1, 4000), expense(1, 2, 4000), expense(1, 3, 4000)]), enters: ['has account', 'no decimals'], name: 'three accounts below half a yen fund an expense of one yen' },
      { build: () => inYen([expense(1, 1, 5000), expense(2, 1, 5000)]), enters: ['has account', 'no decimals'], name: 'an account totals the yen its links show' },
      { build: () => inDinars([expense(1, 1, 4), expense(1, 2, 4), expense(1, 3, 4)]), enters: ['has account', 'three decimals'], name: 'three accounts below half a fils fund an expense of one fils' },
      { build: () => inDinars([expense(1, 1, 5), expense(2, 1, 5)]), enters: ['has account', 'three decimals'], name: 'an account totals the fils its links show' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 64,
    states: ['has account', 'no account', 'no decimals', 'overflow', 'three decimals'],
  },
  id: 'Sankey accounts receive the amounts shown flowing to them',
  law: {
    authority: 'Nodes encode total flow in apps/web/components/reports/sankey/README.md. The report groups category and account spending, and the income leg already allocates the displayed total using largest remainders. The shared report rounding contract in csv.ts rounds half up. ISO 4217 for the decimals of each currency.',
    limits: 'Posted expenses in a report currency with none, two or three decimals, including fractions of its smallest amount, the Other buckets, and rows with no associated account.',
    statement: 'Each expense node shows all of its spending rounded half up to the decimals of the report currency. Its links distribute the rounded account-linked portion proportionally to the exact spend mapped to each displayed account. Each account node shows the sum of the links it receives.',
  },
  model: ({ currency, rows }) => {
    const smallest = smallestAmounts[currency];
    const shown = (units: number) => Math.floor((units + smallest / 2) / smallest);
    const amountOf = (count: number) => count / (10_000 / smallest);
    const categoryOrder = rankedKeys(rows.map(({ category, units }) => [category, units]));
    const accountKeys = rankedKeys(rows.flatMap(({ account, units }) => account === null ? [] : [[account, units]]));
    const categoryId = (key: number) => categoryOrder.indexOf(key) < 12 ? `expense-${key}` : '__other_expense';
    const accountId = (key: number) => accountKeys.indexOf(key) < 8 ? `account-${key}` : '__other_account';
    const mapped = rows.flatMap(({ account, category, units }) => account === null ? [] : [{ source: categoryId(category), target: accountId(account), units }]);
    const targets = [...new Set(accountKeys.map(accountId))];
    const sources = [...new Set(categoryOrder.map(categoryId))];
    const links = sources.flatMap((source) => {
      const amounts = targets.map((target) => mapped.reduce((sum, cell) => cell.source === source && cell.target === target ? sum + cell.units : sum, 0));
      const total = amounts.reduce((sum, amount) => sum + amount, 0);
      if (total === 0) return [];
      const whole = shown(total);
      const shares = amounts.map((amount, index) => ({
        count: Math.floor(whole * amount / total),
        index,
        remainder: whole * amount % total,
        target: targets[index]!,
      }));
      const extra = whole - shares.reduce((sum, share) => sum + share.count, 0);
      const toppedUp = new Set(shares.toSorted((a, b) => b.remainder - a.remainder || a.index - b.index).slice(0, extra).map((share) => share.index));
      return shares.map(({ count, index, target }) => ({ count: count + Number(toppedUp.has(index)), source, target })).filter((link) => link.count > 0);
    });
    const accounts = targets.map((id) => ({ id, value: amountOf(links.reduce((sum, link) => link.target === id ? sum + link.count : sum, 0)) }));
    const expenses = sources.map((id) => ({
      id,
      value: amountOf(shown(rows.reduce((sum, row) => categoryId(row.category) === id ? sum + row.units : sum, 0))),
    }));
    return {
      accounts: accounts.toSorted(nodeOrder),
      expenses: expenses.toSorted(nodeOrder),
      links: links.map(({ count, source, target }) => ({ source, target, value: amountOf(count) })).toSorted(linkOrder),
    };
  },
  owns: ['src/services/reports/sankey.service.ts#allocateAccountLinks'],
  reached: ({ currency, rows }) => [
    ...(rows.some(({ account }) => account !== null) ? ['has account'] : []),
    ...(rows.some(({ account }) => account === null) ? ['no account'] : []),
    ...(new Set(rows.flatMap(({ account }) => account === null ? [] : [account])).size > 8 || new Set(rows.map(({ category }) => category)).size > 12 ? ['overflow'] : []),
    ...(currency === 'JPY' ? ['no decimals'] : []),
    ...(currency === 'KWD' ? ['three decimals'] : []),
  ],
});

function rankedKeys(entries: [number, number][]): number[] {
  const sums = new Map<number, number>();
  for (const [key, units] of entries) sums.set(key, (sums.get(key) ?? 0) + units);
  return [...sums].sort((a, b) => b[1] - a[1]).map(([key]) => key);
}
