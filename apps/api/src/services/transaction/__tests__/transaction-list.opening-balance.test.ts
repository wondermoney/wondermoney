import { describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import type { Account } from '@entity/Account';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { CategorizationConfidence, FxStatus } from '@entity/Transaction';

import { recalculateChainFromAccountBalance } from '../balance-chain.service';
import { listTransactions, type TransactionListRequest } from '../transaction-list.service';

/*
 * An account's own list ends on what it held before its oldest settled transaction, so its running
 * balances have a visible start. The row is no transaction: no total counts it.
 */
describe("an account's opening balance in its own list", () => {
  const db = useTestDatabase();
  const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

  const list = (household: Household, account: Account, overrides: Partial<TransactionListRequest> = {}) =>
    listTransactions({ filters: {}, householdRole: HouseholdRole.OWNER, limit: 100, scope: { accountKey: account.accountKey }, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey, ...overrides });

  const keys = (page: Awaited<ReturnType<typeof list>>) => page.transactions.map((row) => row.transactionKey);

  /** 100 before anything: -30 on the 1st leaves 70, +50 on the 2nd leaves 120. */
  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    const { account } = household;
    const oldest = await addTransaction(em, household, { amount: -30, appuserCurrencyBalance: 70, date: day('2026-07-01'), status: 'BOOKED' });
    const newest = await addTransaction(em, household, { amount: 50, appuserCurrencyBalance: 120, date: day('2026-07-02'), status: 'BOOKED' });
    return { account, em, household, newest, oldest };
  }

  it('follows the oldest transaction with the balance before it, and is in no total', async () => {
    const { account, household, newest, oldest } = await seed();

    const page = await list(household, account);

    expect(keys(page)).toEqual([newest.transactionKey, oldest.transactionKey, -account.accountKey]);
    expect(page.transactions.at(-1)).toMatchObject({ appuserCurrencyBalance: 100, appuserSettlementAmount: 100, balance: 100, bankSynced: false, settlementAmount: 100, transactionDate: oldest.transactionDate });
    expect(page).toMatchObject({ hasMore: false, moneyIn: 50, moneyOut: 30, nextCursor: null, total: 2, totalAmount: 20 });
  });

  it('shows when the all-accounts list is narrowed to that one account, not among several', async () => {
    const { account, em, household } = await seed();
    const other = await addAccount(em, household);
    await addTransaction(em, household, { account: other, amount: -5, appuserCurrencyBalance: 5, date: day('2026-07-01'), status: 'BOOKED' });

    expect(keys(await list(household, account, { filters: { accountKeys: [account.accountKey] }, scope: 'all-accounts' }))).toContain(-account.accountKey);
    for (const filters of [{}, { accountKeys: [account.accountKey, other.accountKey] }]) {
      expect(keys(await list(household, account, { filters, scope: 'all-accounts' })).filter((key) => (key ?? 0) < 0)).toEqual([]);
    }
  });

  it.each([1, 2, 3, 4, 5])('comes once, last, when same-day rows span pages of %i', async (limit) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const rows = [];
    for (const balance of [90, 80, 70, 60]) rows.push(await addTransaction(em, household, { amount: -10, appuserCurrencyBalance: balance, date: day('2026-07-01'), status: 'BOOKED' }));

    const seen: (number | undefined)[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const page = await list(household, household.account, { cursor, limit });
      seen.push(...keys(page));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }

    expect(seen).toEqual([...rows.map((row) => row.transactionKey).reverse(), -household.account.accountKey]);
  });

  it('counts a hidden oldest transaction, since its money moved, and says there is more until it is reached', async () => {
    const { account, em, household, newest, oldest } = await seed();
    const hidden = await addTransaction(em, household, { amount: -900, appuserCurrencyBalance: 100, date: day('2026-06-01'), hidden: true, status: 'BOOKED' });

    expect(hidden.transactionKey).toBeGreaterThan(oldest.transactionKey);
    expect((await list(household, account)).transactions.at(-1)).toMatchObject({ balance: 1000, transactionKey: -account.accountKey });

    const first = await list(household, account, { limit: 2 });
    expect(keys(first)).toEqual([newest.transactionKey, oldest.transactionKey]);
    expect(first).toMatchObject({ hasMore: true, total: 2 });
    expect(keys(await list(household, account, { cursor: first.nextCursor ?? undefined, limit: 2 }))).toEqual([-account.accountKey]);
  });

  it('starts from the oldest settled transaction, not from a pending or cancelled one', async () => {
    const { account, em, household } = await seed();
    await addTransaction(em, household, { amount: -7, date: day('2026-06-01'), status: 'PENDING' });
    await addTransaction(em, household, { amount: -8, date: day('2026-06-02'), status: 'EXPIRED' });

    expect((await list(household, account)).transactions.find((row) => row.transactionKey === -account.accountKey)).toMatchObject({ balance: 100 });
  });

  it('is left out when the oldest transaction has no balance, and nothing else is either', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const row = await addTransaction(em, household, { amount: -30, date: day('2026-07-01'), status: 'BOOKED' });

    expect(keys(await list(household, household.account))).toEqual([row.transactionKey]);
  });

  it('shows only while the date range reaches the oldest transaction, by calendar day', async () => {
    const { account, household } = await seed();
    const shown = async (filters: TransactionListRequest['filters']) => keys(await list(household, account, { filters })).includes(-account.accountKey);

    expect(await shown({ fromDate: day('2026-07-02') })).toBe(false);
    expect(await shown({ toDate: day('2026-06-30') })).toBe(false);
    expect(await shown({ fromDate: day('2026-07-01') })).toBe(true);
    // Midnight in New York is 04:00 UTC: the bank's 1 July is still in a range that starts on 1 July there.
    expect(await shown({ fromDate: new Date('2026-07-01T04:00:00.000Z'), timeZone: 'America/New_York' })).toBe(true);
  });

  it('is left out of a list narrowed by anything else', async () => {
    const { account, household } = await seed();
    const filters: TransactionListRequest['filters'][] = [
      { categoryKeys: { includeUncategorized: true, keys: [] } },
      { categoryKeys: { includeUncategorized: false, keys: [4] } },
      { confidence: CategorizationConfidence.LOW },
      { direction: 'in' },
      { excludeTransfers: true },
      { merchantSearch: 'a' },
      { tagKeys: [1] },
      { transactionTypes: ['card_payment'] },
      { unreviewedOnly: true },
    ];
    for (const filter of filters) expect(keys(await list(household, account, { filters: filter }))).not.toContain(-account.accountKey);
  });

  it("is marked as the bank's on a bank account", async () => {
    const { account, em, household } = await seed();
    account.enableBankingConnectionKey = em.create(EnableBankingConnection, { appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Example Bank', state: 'opening-balance', tenantKey: household.tenant }, { partial: true });
    await em.flush();

    expect((await list(household, account)).transactions.at(-1)).toMatchObject({ balance: 100, bankSynced: true, transactionKey: -account.accountKey });
  });

  it("moves on a bank account when an older row is imported, while the bank's balance stands", async () => {
    const { account, em, household, newest, oldest } = await seed();
    account.enableBankingConnectionKey = em.create(EnableBankingConnection, { appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Example Bank', state: 'older-import', tenantKey: household.tenant }, { partial: true });
    Object.assign(account, { appuserCurrencyBalance: 120, balance: 120 });
    const imported = await addTransaction(em, household, { amount: 65, date: day('2026-06-01'), status: 'BOOKED' });
    await recalculateChainFromAccountBalance(em, account);
    await em.flush();

    const page = await list(household, account);

    expect(keys(page)).toEqual([newest.transactionKey, oldest.transactionKey, imported.transactionKey, -account.accountKey]);
    expect(page.transactions.at(-1)).toMatchObject({ balance: 35 });
    expect(page.transactions.reduce((sum, row) => sum + (row.settlementAmount ?? 0), 0)).toBe(120);
    expect(account.balance).toBe(120);
  });

  it.each([
    { converted: { amount: -27, balance: 63 }, expected: { appuserCurrencyBalance: 90, fxStatus: 'exact' }, status: FxStatus.EXACT, title: 'in both currencies' },
    { converted: { amount: null, balance: null }, expected: { appuserCurrencyBalance: null, fxStatus: 'missing' }, status: FxStatus.MISSING, title: 'with no converted amount when the oldest transaction has none' },
  ])('is given $title', async ({ converted, expected, status }) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const account = await addAccount(em, household, { balance: 70, currency: await currencyFor(em, 'USD') });
    const row = await addTransaction(em, household, { account, amount: -30, appuserCurrencyBalance: 70, currency: account.currencyKey, date: day('2026-07-01'), status: 'BOOKED' });
    Object.assign(row, { appuserCurrencyBalance: converted.balance, appuserCurrencyKey: household.currency, appuserSettlementAmount: converted.amount, fxStatus: status });
    await em.flush();

    expect((await list(household, account)).transactions.at(-1)).toMatchObject({ ...expected, appuserCurrencyKey: { code: 'EUR' }, balance: 100, settlementAmount: 100, settlementCurrencyKey: { code: 'USD' }, transactionKey: -account.accountKey });
  });
});
