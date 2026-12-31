import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { getBudgetRowSpending } from '@service/budget/spending';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { reportFiltersSchema } from '@validators/reports';

import { bankRow, day, type MatchWorld, matchWorld } from './match-world';

/*
 * A person's own date on a transaction the bank sent (#2051). It is the transaction's date wherever
 * a person sees it; the bank's is kept beside it, and is the only one a sync compares or changes.
 * The syncs here are the ones the app runs.
 */
describe('a date a person chooses for a bank transaction', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const iso = (offset: number) => day(offset).toISOString().slice(0, 10);
  const setDate = (world: MatchWorld, key: number, offset: null | number, as: Appuser = world.household.appuser) => http.as(as).patch(`/v1/account/transaction/${key}`).send({ transactionDate: offset === null ? null : iso(offset) });
  const keyOf = async (world: MatchWorld, id: string) => { const row = await world.byBankId(id); if (!row) throw new Error(`${id} is not stored`); return row.transactionKey; };
  /** Every live row as [key, date, bank's date while another is chosen], oldest first. */
  const dates = async (world: MatchWorld) => (await world.live()).map((row) => [row.transactionKey, row.transactionDate?.toISOString().slice(0, 10), row.bankTransactionDate?.toISOString().slice(0, 10) ?? null]);

  async function movedTo(world: MatchWorld, key: number, offset: null | number) {
    const response = await setDate(world, key, offset);
    expect(response).toMatchObject({ status: 200 });
    return response;
  }

  /** What each date edit changed, as the history has it, newest first. */
  async function dateChanges(world: MatchWorld, key: number): Promise<object[]> {
    const { body } = await http.as(world.household.appuser).get(`/v1/account/transaction/${key}/history`);
    return (body.history as { changes: object; source: string }[]).filter((entry) => entry.source === 'transaction-date-edit').map((entry) => entry.changes);
  }

  /** The opening balance the oldest settled row leaves, once every running balance follows from it and the last is the account's. */
  async function openingOf(world: MatchWorld): Promise<number> {
    const settled = (await world.live()).filter((row) => row.transactionStatusKey?.name === 'BOOKED');
    for (const [index, row] of settled.entries()) {
      const before = settled[index - 1];
      if (before) expect(row.balance).toBeCloseTo((before.balance ?? 0) + (row.settlementAmount ?? 0), 4);
    }
    expect(settled.at(-1)?.balance).toBe(await world.balance());
    return (settled[0]?.balance ?? 0) - (settled[0]?.settlementAmount ?? 0);
  }

  describe('how far it can go', () => {
    it.each([-66, -4])('takes a day 31 days from the bank\'s (%i, the bank\'s being -35)', async (offset) => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -35)]);
      const key = await keyOf(world, 'b');

      const response = await movedTo(world, key, offset);

      expect(response.body.transaction).toMatchObject({ bankTransactionDate: day(-35).toISOString(), transactionDate: day(offset).toISOString() });
      expect(await dates(world)).toEqual([[key, iso(offset), iso(-35)]]);
    });

    it.each([-67, -3])('refuses a day 32 days from the bank\'s (%i), and says why', async (offset) => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -35)]);
      const key = await keyOf(world, 'b');

      const response = await setDate(world, key, offset);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'transaction_date_too_far', message: expect.stringContaining(`31 days from the bank's date, ${iso(-35)}`) });
      expect(await dates(world)).toEqual([[key, iso(-35), null]]);
    });

    it('measures from the bank\'s date, not from the day chosen before', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -35)]);
      const key = await keyOf(world, 'b');
      await movedTo(world, key, -60);

      expect((await setDate(world, key, -70)).body.code).toBe('transaction_date_too_far');
      expect((await setDate(world, key, -10)).status).toBe(200);
    });

    it('refuses a day still to come', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -3)]);
      const key = await keyOf(world, 'b');

      const response = await setDate(world, key, 2);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'transaction_date_in_future', message: expect.stringContaining('future') });
      expect((await setDate(world, key, 0)).status).toBe(200);
    });

    it('stays refused for a row imported from a file, which keeps its one date', async () => {
      const world = await matchWorld(db);
      const key = await world.enter(-20, -10);
      await db.em().nativeUpdate(Transaction, { transactionKey: key }, { descriptionDirty: 'File text' }, { filters: false });
      expect(await setDate(world, key, -9)).toMatchObject({ body: { code: 'transaction_date_not_editable', message: 'Only transactions you entered or your bank sent can change date' }, status: 400 });
    });

    it('has no bank\'s date to go back to on a transaction entered by hand', async () => {
      const world = await matchWorld(db);
      const key = await world.enter(-20, -10);
      expect(await setDate(world, key, null)).toMatchObject({ body: { code: 'transaction_date_not_editable', message: 'This transaction has no bank date to go back to' }, status: 400 });
      expect(await dates(world)).toEqual([[key, iso(-10), null]]);
    });
  });

  it('is offered apart from the date of an entry, which the installed apps go by', async () => {
    const world = await matchWorld(db);
    const entered = await world.enter(-5, -12);
    await world.sync([bankRow('b', -20, -10)]);
    const key = await keyOf(world, 'b');
    const listed = async () => new Map((await http.as(world.household.appuser).get(`/v1/account/transaction`)).body.transactions.map((row: { transactionKey: number }) => [row.transactionKey, row]));

    expect((await listed()).get(entered)).toMatchObject({ bankTransactionDate: null, dateEditable: true, ownDateEditable: false });
    expect((await listed()).get(key)).toMatchObject({ bankTransactionDate: null, dateEditable: false, ownDateEditable: true });
    await movedTo(world, key, -14);
    expect((await listed()).get(key)).toMatchObject({ bankTransactionDate: day(-10).toISOString(), dateEditable: false, ownDateEditable: true, transactionDate: day(-14).toISOString() });
  });

  describe('across bank syncs', () => {
    it('stays when the bank sends the same payment again', async () => {
      const world = await matchWorld(db);
      const feed = [bankRow('a', -7, -20, 'Rent'), bankRow('b', -20, -10)];
      await world.sync(feed);
      const [a, b] = [await keyOf(world, 'a'), await keyOf(world, 'b')];
      await movedTo(world, b, -25);

      await world.sync(feed);
      await world.sync(feed);

      expect(await dates(world)).toEqual([[b, iso(-25), iso(-10)], [a, iso(-20), null]]);
    });

    it.each([-40, -12, 0])('stays when the bank changes the payment\'s id (chosen: %i)', async (chosen) => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      await movedTo(world, key, chosen);

      await world.sync([bankRow('renamed', -20, -10)]);
      await world.sync([bankRow('renamed', -20, -10)]);

      expect(await dates(world)).toEqual([[key, iso(chosen), iso(-10)]]);
      expect(await keyOf(world, 'renamed')).toBe(key);
    });

    it('stays when the bank changes its own date, which is the one kept beside it', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      await movedTo(world, key, -14);

      await world.sync([bankRow('b', -20, -8)]);
      expect(await dates(world)).toEqual([[key, iso(-14), iso(-8)]]);

      // It stays even on the day the bank then chooses too, and once the bank is further than a person may go.
      await world.sync([bankRow('b', -20, -14)]);
      await world.sync([bankRow('b', -20, -13)]);
      expect(await dates(world)).toEqual([[key, iso(-14), iso(-13)]]);
    });

    it('stays when a pending payment posts, under its id or another, on another day', async () => {
      for (const id of ['p', 'posted']) {
        const world = await matchWorld(db);
        await world.sync([], [bankRow('p', -20, -4)]);
        const key = await keyOf(world, 'p');
        await movedTo(world, key, -20);

        await world.sync([bankRow(id, -20, -2)]);
        await world.sync([bankRow(id, -20, -2)]);

        expect(await dates(world)).toEqual([[key, iso(-20), iso(-2)]]);
        expect((await world.row(key)).transactionStatusKey?.name).toBe('BOOKED');
      }
    });

    it('neither keeps a pending payment the bank dropped nor drops a recent one', async () => {
      const world = await matchWorld(db);
      await world.sync([], [bankRow('dropped', -20, -9), bankRow('recent', -30, -3)]);
      const [dropped, recent] = [await keyOf(world, 'dropped'), await keyOf(world, 'recent')];
      await movedTo(world, dropped, -1);
      await movedTo(world, recent, -34);

      await world.sync([], []);

      expect((await world.row(dropped)).transactionStatusKey?.name).toBe('EXPIRED');
      expect((await world.row(recent)).transactionStatusKey?.name).toBe('PENDING');
    });

    it('never hides another payment like it: one the bank sends on the chosen day is stored', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const first = await keyOf(world, 'b');
      await movedTo(world, first, -3);

      const feed = [bankRow('b', -20, -10), bankRow('c', -20, -3)];
      await world.sync(feed);
      await world.sync(feed);
      await world.sync([bankRow('b2', -20, -10), bankRow('c2', -20, -3)]);

      expect(new Map((await dates(world)).map(([key, ...rest]) => [key, rest]))).toEqual(new Map([[await keyOf(world, 'c2'), [iso(-3), null]], [first, [iso(-3), iso(-10)]]]));
    });

    it('stays when the account becomes a credit card, whose purchases the sync dates again', async () => {
      const world = await matchWorld(db);
      const purchases = ['a', 'b'].map((id, index) => bankRow(id, -20 - index, -10, `Shop ${id}`, { transactionDate: iso(-15) }));
      await world.sync(purchases);
      const [a, b] = [await keyOf(world, 'a'), await keyOf(world, 'b')];
      await movedTo(world, a, -12);
      const em = db.em();
      const card = (await em.findOne(AccountType, { description: 'CREDIT_CARD' })) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
      await em.flush();
      await em.nativeUpdate(Account, { accountKey: world.account.accountKey }, { accountTypeKey: card }, { filters: false });

      await world.sync(purchases);
      await world.sync(purchases.map((row, index) => ({ ...row, bookingDate: iso(-9), entryReference: `again-${index}` })));

      expect(await dates(world)).toEqual([[b, iso(-15), null], [a, iso(-12), iso(-15)]]);
    });

    it('keeps the household\'s rows apart: another one\'s, alike in everything, is untouched', async () => {
      const [mine, theirs] = [await matchWorld(db), await matchWorld(db)];
      for (const world of [mine, theirs]) await world.sync([bankRow('b', -20, -10)]);
      await movedTo(mine, await keyOf(mine, 'b'), -14);

      expect((await setDate(mine, await keyOf(theirs, 'b'), -14)).status).toBe(404);
      await theirs.sync([bankRow('renamed', -20, -10)]);
      expect(await dates(theirs)).toEqual([[await keyOf(theirs, 'renamed'), iso(-10), null]]);
    });
  });

  describe('going back to the bank\'s date', () => {
    it('restores the date the bank last sent, and later syncs move it again', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      await movedTo(world, key, -14);
      await world.sync([bankRow('b', -20, -8)]);

      const response = await movedTo(world, key, null);

      expect(response.body.transaction).toMatchObject({ bankTransactionDate: null, transactionDate: day(-8).toISOString() });
      await world.sync([bankRow('b', -20, -7)]);
      expect(await dates(world)).toEqual([[key, iso(-7), null]]);
    });

    it('is also what choosing the bank\'s own day does', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      await movedTo(world, key, -14);
      await movedTo(world, key, -10);
      expect(await dates(world)).toEqual([[key, iso(-10), null]]);
    });
  });

  it('moves the running balances with the transaction, and neither the account\'s balance nor its opening', async () => {
    const world = await matchWorld(db);
    const feed = [bankRow('rent', -100, -20, 'Rent'), bankRow('b', -20, -10), bankRow('pay', 300, -5, 'Work')];
    await world.sync(feed);
    const key = await keyOf(world, 'b');
    const opening = await openingOf(world);
    expect((await world.row(key)).balance).toBe(700);

    for (const offset of [-25, -2, -12, null]) {
      await movedTo(world, key, offset);
      expect(await openingOf(world)).toBe(opening);
      expect(await world.balance()).toBe(1000);
      await world.sync(feed);
      expect(await openingOf(world)).toBe(opening);
      expect(await world.balance()).toBe(1000);
    }
    expect((await world.row(key)).balance).toBe(700);
  });

  it('rebuilds only between the two days on an account that keeps the history of its first bank connection', async () => {
    const world = await matchWorld(db);
    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { legacyBankHistoryThrough: iso(-30) }, { filters: false });
    // Recorded then, and not adding up to the first new row: days between the two are missing.
    const old: Transaction[] = [];
    for (const [id, amount, offset, balance] of [['x', -10, -45, 90], ['y', -30, -40, 60], ['z', 5, -35, 65]] as const) {
      old.push(await addTransaction(db.em(), world.household, { account: world.account, amount, appuserCurrencyBalance: balance, date: day(offset), enableBankingTransactionId: id, status: 'BOOKED' }));
    }
    await world.sync([bankRow('n', -20, -10), bankRow('m', -40, -8)]);
    const [n, m] = [await keyOf(world, 'n'), await keyOf(world, 'm')];
    const balances = async () => Object.fromEntries<null | number | undefined>(await Promise.all([...old.map((row) => row.transactionKey), n, m].map(async (key): Promise<[number, null | number | undefined]> => [key, (await world.row(key)).balance])));
    const before = await balances();
    const [x, y, z] = old.map((row) => row.transactionKey) as [number, number, number];
    expect(before).toMatchObject({ [m]: 1000, [n]: 1040, [x]: 90, [y]: 60, [z]: 65 });

    await movedTo(world, y, -34);
    expect(await balances()).toEqual({ ...before, [y]: 65, [z]: 95 });
    await movedTo(world, y, null);
    expect(await balances()).toEqual(before);
    await movedTo(world, m, -12);
    expect(await balances()).toEqual({ ...before, [m]: 1020, [n]: 1000 });
    await movedTo(world, m, null);
    expect(await balances()).toEqual(before);
    expect(await world.balance()).toBe(1000);
  });

  it('counts in the budget and the report of its month', async () => {
    const world = await matchWorld(db);
    const em = db.em();
    // The first of last month and the last day of the one before: a day apart for the person, a month apart in both.
    const first = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1));
    const offsetOf = (date: Date) => Math.round((date.getTime() - day(0).getTime()) / 86_400_000);
    const before = new Date(first.getTime() - 86_400_000);
    await world.sync([bankRow('b', -20, offsetOf(first))]);
    const key = await keyOf(world, 'b');
    const groceries = await addCategory(em, world.household, 'Weekly shop', await addCategory(em, world.household, 'Food'));
    em.create(AppuserTransactionCategory, { appuserKey: world.household.appuser, categoryKey: groceries, source: Source.USER, transactionKey: await em.findOneOrFail(Transaction, { transactionKey: key }, { filters: false }) }, { partial: true });
    await em.flush();
    const { household } = world;
    const spentIn = async (date: Date) => {
      const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 1000, category: groceries, months: [date.getUTCMonth() + 1], year: date.getUTCFullYear() }] });
      const [row] = await budgetRows(db.em(), budget.budgetKey);
      const spending = await getBudgetRowSpending({ accountKeys: [world.account.accountKey], currency: household.currency, periodStartDay: 1, templateKeys: [row!.budgetTemplateCategoryKey], tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
      const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 1);
      const report = await getCashflowReport({ filters: reportFiltersSchema.parse({ fromDate: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString(), toDate: end.toISOString() }), tenant: household.tenant, user: household.appuser });
      return { budget: spending.get(row!.budgetTemplateCategoryKey)?.spent, report: report.data.reduce((sum, month) => sum + month.expenses, 0) };
    };
    expect([await spentIn(before), await spentIn(first)]).toEqual([{ budget: 0, report: 0 }, { budget: 20, report: 20 }]);

    await movedTo(world, key, offsetOf(before));

    expect([await spentIn(before), await spentIn(first)]).toEqual([{ budget: 20, report: 20 }, { budget: 0, report: 0 }]);
  });

  describe('what follows the date, as for a transaction entered by hand', () => {
    it('ends and makes the pairs of transfers', async () => {
      const world = await matchWorld(db);
      const savings = await addAccount(db.em(), world.household, { name: 'Savings' });
      const arrived = await addTransaction(db.em(), world.household, { account: savings, amount: 20, date: day(-10), enableBankingTransactionId: 'in', status: 'BOOKED', type: await db.em().findOneOrFail(TransactionType, { name: 'DEPOSIT' }) });
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      const pair = async () => [(await world.row(key)).transferCounterpartKey?.transactionKey ?? null, (await world.row(arrived.transactionKey)).transactionTypeKey?.name];

      await movedTo(world, key, -12);
      expect(await pair()).toEqual([arrived.transactionKey, 'TRANSFER_IN']);
      await movedTo(world, key, -20);
      expect(await pair()).toEqual([null, 'DEPOSIT']);
      await movedTo(world, key, null);
      expect(await pair()).toEqual([arrived.transactionKey, 'TRANSFER_IN']);
    });

    it('dates the loan repayment it is, which a sync then leaves', async () => {
      const world = await matchWorld(db);
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      const paidOn = await world.repayLoan(key);

      await movedTo(world, key, -14);
      expect(await paidOn()).toEqual(day(-14));
      await world.sync([bankRow('b', -20, -9)]);
      expect(await paidOn()).toEqual(day(-14));
      await movedTo(world, key, null);
      expect(await paidOn()).toEqual(day(-9));
    });

    it('converts to the member\'s currency at the rate of the chosen day, and back at the bank\'s', async () => {
      const world = await matchWorld(db);
      const em = db.em();
      const usd = await currencyFor(em, 'USD');
      for (const [offset, rate] of [[-10, 1.1], [-14, 1.2]] as const) em.create(ExchangeRate, { date: day(offset), fromCurrency: world.household.currency, rate, toCurrency: usd }, { partial: true });
      world.household.appuser.currencyKey = usd;
      await em.persist(world.household.appuser).flush();
      await world.sync([bankRow('b', -20, -10)]);
      const key = await keyOf(world, 'b');
      const converted = async () => { const row = await world.row(key); return [row.settlementAmount, row.appuserSettlementAmount, row.fxStatus]; };
      expect(await converted()).toEqual([-20, -22, FxStatus.EXACT]);

      await movedTo(world, key, -14);
      expect(await converted()).toEqual([-20, -24, FxStatus.EXACT]);
      await world.sync([bankRow('b', -20, -9)]);
      expect(await converted()).toEqual([-20, -24, FxStatus.EXACT]);
      await movedTo(world, key, null);
      expect(await converted()).toEqual([-20, -22, FxStatus.EXACT]);
    });
  });

  it('is in the history when it goes back to the bank\'s though the bank has moved to the same day, and only then', async () => {
    const world = await matchWorld(db);
    await world.sync([bankRow('b', -20, -10)]);
    const key = await keyOf(world, 'b');
    await movedTo(world, key, -14);
    await world.sync([bankRow('b', -20, -14)]);
    expect(await dates(world)).toEqual([[key, iso(-14), iso(-14)]]);
    await movedTo(world, key, null);
    await movedTo(world, key, null);

    expect(await dates(world)).toEqual([[key, iso(-14), null]]);
    expect(await dateChanges(world, key)).toEqual([
      { bankTransactionDate: { from: day(-14).toISOString(), to: null } },
      { bankTransactionDate: { from: null, to: day(-10).toISOString() }, transactionDate: { from: day(-10).toISOString(), to: day(-14).toISOString() } },
    ]);
  });

  it('is in the history, whichever way it changed', async () => {
    const world = await matchWorld(db);
    await world.sync([bankRow('b', -20, -10)]);
    const key = await keyOf(world, 'b');
    await movedTo(world, key, -14);
    await movedTo(world, key, -15);
    await movedTo(world, key, null);

    const change = (from: null | number, to: null | number) => ({ from: from === null ? null : day(from).toISOString(), to: to === null ? null : day(to).toISOString() });
    expect(await dateChanges(world, key)).toEqual([
      { bankTransactionDate: change(-10, null), transactionDate: change(-15, -10) },
      { transactionDate: change(-14, -15) },
      { bankTransactionDate: change(null, -10), transactionDate: change(-10, -14) },
    ]);
  });

  it('is only for who can change the account', async () => {
    const world = await matchWorld(db);
    await world.sync([bankRow('b', -20, -10)]);
    const key = await keyOf(world, 'b');
    const viewer = await addPartner(db.em(), world.household, { role: HouseholdRole.VIEWER });
    const reader = await addPartner(db.em(), world.household);
    expect((await setDate(world, key, -14, viewer)).status).toBe(403);

    await db.em().nativeUpdate(Account, { accountKey: world.account.accountKey }, { isPrivate: true }, { filters: false });
    expect((await setDate(world, key, -14, reader)).status).toBe(404);
    await addShare(db.em(), world.household, world.account, reader, 'read');
    expect((await setDate(world, key, -14, reader)).status).toBe(403);
    expect((await setDate(world, key, null, reader)).status).toBe(403);
    expect(await dates(world)).toEqual([[key, iso(-10), null]]);
  });
});
