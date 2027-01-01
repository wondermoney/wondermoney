import { loadavg } from 'node:os';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Category } from '@entity/Category';
import type { Currency } from '@entity/Currency';
import budgetRoutes from '@route/budget';

const CATEGORIES = 30;
const TRANSACTIONS = 20_000;
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025];
const READS = 5;

/*
 * A budget's year, its year to date and a month, over six years of rollover with 30 categories and
 * 20,000 transactions, each answered in time. Half the spending in two other currencies, converted
 * at each day's rate, is the slowest case.
 *
 * A perf test (`pnpm test:perf`), outside the default run: its timing only means something on a
 * machine that is not also running other suites. It prints each read's times and the machine's load.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('reading a budget with a long rollover history', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  it.each([
    { budgetMs: 1000, foreign: false, rolloverEnabled: true },
    { budgetMs: 600, foreign: false, rolloverEnabled: false },
    { budgetMs: 2000, foreign: true, rolloverEnabled: true },
  ])('answers within $budgetMs ms (rollover $rolloverEnabled, other currencies $foreign)', { timeout: 300_000 }, async ({ budgetMs, foreign, rolloverEnabled }) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const accounts = [household.account, await addAccount(em, household), await addAccount(em, household)];
    const parent = await addCategory(em, household, 'Everything');
    const categories: Category[] = [];
    for (let index = 0; index < CATEGORIES; index += 1) categories.push(await addCategory(em, household, `Category ${index}`, parent));
    const { budget } = await addBudget(em, household, { lines: categories.flatMap((category) => YEARS.map((year) => ({ accounts, amount: 50, category, rolloverEnabled, year }))) });
    await addHistory(em, household, categories, foreign ? [household.currency, household.currency, await currencyFor(em, 'USD'), await currencyFor(em, 'GBP')] : [household.currency]);

    for (const read of ['2025', '2025/until/3', '2025/12']) {
      const times: number[] = [];
      for (let attempt = 0; attempt <= READS; attempt += 1) {
        const start = performance.now();
        await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/${read}`).expect(200);
        times.push(Math.round(performance.now() - start));
      }
      // The first read warms the caches.
      const sorted = times.slice(1).toSorted((left, right) => left - right);
      const median = sorted[Math.floor(READS / 2)]!;
      process.stdout.write(`${read}: median ${median} ms (${sorted.join(' ')}), load ${loadavg()[0]!.toFixed(1)}\n`);
      expect(median).toBeLessThan(budgetMs);
    }
  });
});

/** `TRANSACTIONS` copies of one transaction, spread over the years before 2026, the categories and `currencies`, with a rate for every day. */
async function addHistory(em: EntityManager, household: Household, categories: Category[], currencies: Currency[]) {
  const { transactionKey } = await addTransaction(em, household, { amount: -10, category: categories[0]!, date: new Date('2024-05-05'), status: 'BOOKED' });
  const connection = em.getConnection();
  const columnsOf = async (table: string, own: string[]) => (await connection.execute<{ name: string }[]>(
    `select quote_ident(column_name) as name from information_schema.columns where table_schema = 'public' and table_name = ? and is_generated = 'NEVER' and not column_name = any(string_to_array(?, ','))`, [table, own.join(',')],
  )).map(({ name }) => name).join(', ');
  const copied = await columnsOf('transaction', ['transaction_key', 'transaction_date', 'internal_transaction_id', 'appuser_currency_key', 'settlement_currency_key']);
  const link = await columnsOf('appuser_transaction_category', ['appuser_transaction_category_key', 'transaction_key', 'category_key']);
  const pick = (keys: number[], by: string) => `(array[${keys.join(',')}])[1 + (${by}) % ${keys.length}]`;
  const currency = pick(currencies.map(({ currencyKey }) => currencyKey), 'copy / 7');
  const minutes = Math.floor((YEARS.length * 365 * 1440) / TRANSACTIONS);

  await connection.execute(`insert into "transaction" (${copied}, transaction_date, internal_transaction_id, appuser_currency_key, settlement_currency_key)
    select ${copied}, timestamptz '${YEARS[0]}-01-01 00:00Z' + copy * interval '${minutes} minutes', 'copy-' || copy, ${currency}, ${currency}
    from "transaction", generate_series(1, ${TRANSACTIONS}) copy where transaction_key = ${transactionKey}`);
  await connection.execute(`insert into appuser_transaction_category (${link}, transaction_key, category_key)
    select ${link.split(', ').map((column) => `source.${column}`).join(', ')}, copy.transaction_key, ${pick(categories.map(({ categoryKey }) => categoryKey), 'copy.transaction_key')}
    from appuser_transaction_category source, "transaction" copy where source.transaction_key = ${transactionKey} and copy.transaction_key <> ${transactionKey}`);
  for (const from of new Set(currencies.filter((candidate) => candidate !== household.currency))) {
    await connection.execute(`insert into exchange_rate (from_currency_key, to_currency_key, date, rate)
      select ${from.currencyKey}, ${household.currency.currencyKey}, day, 0.5 + extract(day from day) / 100
      from generate_series(timestamptz '${YEARS[0]! - 1}-12-01 00:00Z', timestamptz '2026-01-01 00:00Z', interval '1 day') day`);
  }
  await connection.execute('vacuum analyze');
}
