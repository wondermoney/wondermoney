import { beforeEach, describe, expect, it, vi } from 'vitest';

import { balanceChainBreaks } from '@app/__tests__/__helpers__/balance-chain-breaks';
import { seededLeftToPlan } from '@app/__tests__/__helpers__/left-to-plan';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { Goal } from '@entity/Goal';
import { ManualAsset } from '@entity/ManualAsset';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { Watchlist } from '@entity/Watchlist';
import { sumMoney } from '@utils/money';

import { DatabaseSeeder } from '../DatabaseSeeder';
import { demoPersona } from '../demo/demo-fixtures';
import { ReferenceDataSeeder } from '../ReferenceDataSeeder';
import { getSeedNow } from '../../utils/seed';

// The seeded users' better-auth credentials live outside the schema under test.
vi.mock('../../utils/better-auth-user', () => ({
  createUser: ({ email }: { email: string }) => Promise.resolve({ id: `auth-${email}` }),
}));
// The full exchange-rate history and 45k-symbol catalog take minutes to insert and nothing in the
// demo data set needs: keep the EUR/USD pair and stocks the demo portfolios hold.
vi.mock('../ecb_reference_rates_20191231_20221215.json', () => ({
  default: [{ date: '2022-12-15', rates: { USD: 1.0621 } }],
}));
vi.mock('../stock_list_clean.json', async (importOriginal) => {
  const { default: stocks } = await importOriginal<{ default: { symbol: string }[] }>();
  const { demoPortfolioHoldings } = await import('../demo/demo-portfolio');
  const held = new Set<string>(demoPortfolioHoldings.map((holding) => holding.symbol));
  return { default: stocks.filter((stock) => held.has(stock.symbol)) };
});

async function seededDemoData(db: ReturnType<typeof useTestDatabase>) {
  const em = db.em();
  const demoUser = await em.findOneOrFail(Appuser, { emailAddress: demoPersona.email });
  return {
    currencies: await em.count(Currency, {}),
    demoAccounts: await em.find(Account, { accountOwnerAppuserKey: demoUser }, { populate: ['currencyKey'] }),
    demoCategories: await em.count(Category, { appuserKey: demoUser }),
    eurCurrencies: await em.count(Currency, { code: 'EUR' }),
    transactionCategories: await em.count(AppuserTransactionCategory, {}),
    goals: await em.count(Goal, { appuserKey: demoUser }),
    assets: await em.count(ManualAsset, { ownerAppuserKey: demoUser }),
    portfolioSnapshots: await em.count(PortfolioSnapshot, { portfolioKey: { portfolioOwnerAppuserKey: demoUser } }),
    recurring: await em.count(RecurringSeries, { appuserKey: demoUser }),
    watchlist: await em.count(Watchlist, { appuserKey: demoUser }),
  };
}

/*
 * `pnpm migrate:dev` loads the reference data into an empty database, and `pnpm seed:dev` then
 * adds the development data set on top of it. Both orders a developer can reach must work.
 */
describe('seeding the development data set', () => {
  const db = useTestDatabase();
  // The MikroORM CLI hands the seeders an entity manager and sets up nothing else: no `DI.em`, no
  // request context. `useTestDatabase` installs `DI.em`, so take it away again, or a seeder that
  // reaches for it passes here and crashes `pnpm seed:dev`.
  beforeEach(() => {
    DI.em = undefined as unknown as typeof DI.em;
    DI.orm = null;
  });

  it('builds on reference data that is already in the database, without inserting it again', async () => {
    await new ReferenceDataSeeder().run(db.em());
    const currenciesBefore = await db.em().count(Currency, {});

    await new DatabaseSeeder().run(db.em());

    const seeded = await seededDemoData(db);
    // Travel gets one month's income. Every seeded income is already a monthly equivalent.
    const travel = await db.em().findOneOrFail(BudgetTemplateCategory, { categoryKey: { name: 'TRAVEL' }, month: 1 }, { populate: ['budgetKey'] });
    const incomes = await db.em().find(BudgetTemplateIncome, { budgetKey: travel.budgetKey });
    expect(travel.amountBudgeted).toBe(sumMoney(incomes.map((income) => income.amount)));
    // The demo opens on a plan its income covers, goals included.
    const { tenantKey } = travel.budgetKey.tenantKey;
    const plan = await seededLeftToPlan(db.em().fork(), tenantKey, getSeedNow());
    expect(plan.goals).toBeGreaterThan(0);
    expect(plan.left).toBeGreaterThan(100);
    expect(seeded.currencies).toBe(currenciesBefore);
    expect(seeded.eurCurrencies).toBe(1);
    expect(seeded.demoAccounts.map((account) => account.currencyKey?.code).sort()).toEqual(['EUR', 'EUR', 'EUR', 'USD']);
    expect(seeded.demoCategories).toBeGreaterThan(0);
    expect(seeded.transactionCategories).toBeGreaterThan(0);
    for (const feature of ['goals', 'assets', 'recurring', 'watchlist', 'portfolioSnapshots'] as const) {
      expect(seeded[feature]).toBeGreaterThan(0);
    }
  }, 60_000);

  it('seeds the reference data too when the database has none', async () => {
    await new DatabaseSeeder().run(db.em());

    const seeded = await seededDemoData(db);
    expect(seeded.eurCurrencies).toBe(1);
    expect(seeded.demoAccounts).toHaveLength(4);
    expect(seeded.demoCategories).toBeGreaterThan(0);
    expect(seeded.transactionCategories).toBeGreaterThan(0);
  }, 60_000);

  // The web app shows these as "Balances updated ..."; a date in the future read as "in 20 years".
  it('dates the demo accounts\' last sync in the recent past', async () => {
    const before = Date.now();
    await new DatabaseSeeder().run(db.em());

    const { demoAccounts } = await seededDemoData(db);
    expect(demoAccounts).not.toHaveLength(0);
    for (const account of demoAccounts) {
      for (const syncedAt of [account.refreshedAt, account.transactionsRefreshedAt]) {
        expect(syncedAt?.getTime()).toBeLessThanOrEqual(before);
        expect(syncedAt?.getTime()).toBeGreaterThan(before - 24 * 60 * 60 * 1000);
      }
    }
  }, 60_000);

  // An edit starts from the stored balance of the row before it, so one that doesn't fit moves the
  // account by thousands. A fraction of a cent makes two reports of the same rows differ by a few.
  it('stores balances that follow from one another, over amounts in whole cents', async () => {
    await new DatabaseSeeder().run(db.em());

    const em = db.em();
    for (const tenant of await em.find(Tenant, {})) {
      expect(await balanceChainBreaks(em, tenant.tenantKey)).toEqual([]);
    }
    const amounts = (await em.find(Transaction, {})).map((row) => row.settlementAmount ?? 0);
    expect(amounts).not.toHaveLength(0);
    expect(amounts.filter((amount) => Number(amount.toFixed(2)) !== amount)).toEqual([]);
  }, 60_000);
});
