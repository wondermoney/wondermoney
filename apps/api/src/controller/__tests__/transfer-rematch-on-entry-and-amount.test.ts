import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
// Transfer matching reads account audiences first: a test can make that read fail, so matching fails.
const matching = vi.hoisted(() => ({ fail: false }));
vi.mock('@service/account/account-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/account/account-access')>();
  return {
    ...original,
    loadAccountAudiences: (...args: Parameters<typeof original.loadAccountAudiences>) => (matching.fail ? Promise.reject(new Error('matching unavailable')) : original.loadAccountAudiences(...args)),
  };
});

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { retryPendingTransferMatches } from '@service/transaction/transfer-matching-retry.service';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';

type TypeName = 'DEPOSIT' | 'PAYMENT' | 'TRANSFER_IN' | 'TRANSFER_OUT';

/*
 * A deposit the bank synced counts as income until the money is matched to the same amount leaving
 * another of the household's accounts. Entering that other half by hand, confirming it from a
 * receipt, or correcting an amount or a date so two rows now agree (or no longer do) runs transfer
 * matching over the row's days at once, so the deposit leaves or rejoins income with the change,
 * not at the next bank sync. Matching is best-effort: when it fails, the entry or the edit still
 * stands and the next run catches up.
 */
describe('transfer matching after a transaction is entered or its amount or date changes', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const JULY_2 = new Date('2026-07-02T00:00:00Z');
  const JULY_3 = new Date('2026-07-03T00:00:00Z');
  let sequence = 0;

  async function type(em: EntityManager, name: TypeName): Promise<TransactionType> {
    return (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
  }

  async function seed() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const types = { DEPOSIT: await type(em, 'DEPOSIT'), PAYMENT: await type(em, 'PAYMENT'), TRANSFER_IN: await type(em, 'TRANSFER_IN'), TRANSFER_OUT: await type(em, 'TRANSFER_OUT') };
    await em.flush();
    const savings = await addAccount(em, owner, { name: 'Savings' });
    return { owner, savings, types };
  }

  type Types = Awaited<ReturnType<typeof seed>>['types'];

  /** A row as the bank sync stores it: DEPOSIT for money in, PAYMENT for money out. */
  function synced(household: Household, types: Types, input: { account?: Account; amount: number; date: Date }) {
    return addTransaction(db.em(), household, { account: input.account, amount: input.amount, date: input.date, enableBankingTransactionId: `eb-entry-${++sequence}`, status: 'BOOKED', type: input.amount < 0 ? types.PAYMENT : types.DEPOSIT });
  }

  /** A row a person entered, with the type they gave it. */
  function manual(household: Household, input: { account?: Account; amount: number; date: Date; type: TransactionType }) {
    return addTransaction(db.em(), household, { account: input.account, amount: input.amount, date: input.date, status: 'BOOKED', type: input.type });
  }

  async function stored(...keys: number[]) {
    const found = await db.em().fork().find(Transaction, { transactionKey: { $in: keys } }, { filters: false, populate: ['transactionTypeKey'] });
    const byKey = new Map(found.map((row) => [row.transactionKey, row]));
    return keys.map((key) => {
      const row = byKey.get(key);
      return { amount: row?.settlementAmount, counterpart: row?.transferCounterpartKey?.transactionKey ?? null, date: row?.transactionDate?.toISOString().slice(0, 10), type: row?.transactionTypeKey?.name };
    });
  }

  async function typesOf(...keys: number[]) {
    return (await stored(...keys)).map((row) => row.type);
  }

  /** The row a person entered last on `account`. */
  async function lastEntered(account: Account): Promise<Transaction> {
    const [row] = await db.em().fork().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, limit: 1, orderBy: { transactionKey: 'desc' } });
    if (!row) throw new Error('expected a transaction on the account');
    return row;
  }

  function enterByHand(household: Household, account: Account, input: { amount: string; date: Date; type: TransactionType }) {
    return http.as(household.appuser).post(`/v1/account/${account.accountKey}/transaction`).send({
      settlementAmount: input.amount,
      settlementCurrencyId: String(household.currency.currencyKey),
      transactionDate: input.date.toISOString(),
      transactionMerchantName: 'Own transfer',
      transactionTypeId: String(input.type.transactionTypeKey),
    });
  }

  async function confirmReceipt(household: Household, account: Account, input: { amount: number; date: Date; type: TransactionType }) {
    const em = db.em();
    const receipt = em.create(TransactionOCRImport, { appuserKey: household.appuser, fileUrl: 'receipt.jpg', status: TransactionOCRImportStatus.STARTED, tenantKey: household.tenant, tokensSpent: 0 }, { partial: true });
    await em.flush();
    return http.as(household.appuser).put(`/v1/account/transaction/ocr/${receipt.transactionOCRImportKey}/confirm`).send({
      accountId: account.accountKey,
      settlementAmount: String(input.amount),
      settlementCurrencyId: household.currency.currencyKey,
      transactionDate: input.date.toISOString(),
      transactionMerchantName: 'Own transfer',
      transactionTypeId: input.type.transactionTypeKey,
    });
  }

  function patch(household: Household, transaction: Transaction, body: Record<string, unknown>) {
    return http.as(household.appuser).patch(`/v1/account/transaction/${transaction.transactionKey}`).send(body);
  }

  async function withMatchingFailing<T>(run: () => Promise<T>): Promise<T> {
    matching.fail = true;
    try {
      return await run();
    } finally {
      matching.fail = false;
    }
  }

  function reconcile(household: Household) {
    return reconcileTransfers(db.em().fork(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'transfer-matching', tenantKey: household.tenant.tenantKey });
  }

  describe('a transaction entered by hand', () => {
    it('dissolves the live half of a distant person-typed pair after deleting its other half', async () => {
    const { owner, savings, types } = await seed();
    const sent = await manual(owner, { amount: -80, date: JULY_3, type: types.TRANSFER_OUT });
    const received = await synced(owner, types, { account: savings, amount: 80, date: JULY_3 });
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYSTEM, apply: true, source: 'test', tenantKey: owner.tenant.tenantKey });
    // Bank drift preserves person-typed pairs; deletion must nevertheless reach the distant half.
    await db.em().nativeUpdate(Transaction, { transactionKey: received.transactionKey }, { transactionDate: new Date('2026-09-25T00:00:00Z') });

    const response = await http.as(owner.appuser).delete(`/v1/account/transaction/${sent.transactionKey}`);

    expect(response.status).toBe(204);
    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: received.transactionKey }, { populate: ['transactionTypeKey'] });
    expect(stored.transferCounterpartKey).toBeNull();
    expect(stored.transactionTypeKey?.name).toBe('DEPOSIT');
  });

  it('keeps an amount and category edit committed when matching and recording its retry both fail', async () => {
    const { owner, types } = await seed();
    const sent = await manual(owner, { amount: -80, date: JULY_3, type: types.TRANSFER_OUT });
    const category = await addCategory(db.em(), owner, 'Savings');
    // A real persistence failure inside the amount edit's transaction: only the retry savepoint
    // must roll back. The temporary constraint belongs to this file's disposable database.
    await db.em().getConnection().execute("alter table background_operation add constraint reject_matching_retry check (operation_type <> 'transfer.match')");
    matching.fail = true;
    try {
      const response = await http.as(owner.appuser).patch(`/v1/account/transaction/${sent.transactionKey}`).send({ categoryKey: String(category.categoryKey), updatedAmount: -70 });
      expect(response.status).toBe(200);
      expect((await db.em().findOneOrFail(Transaction, { transactionKey: sent.transactionKey })).settlementAmount).toBe(-70);
    } finally {
      matching.fail = false;
      await db.em().getConnection().execute('alter table background_operation drop constraint reject_matching_retry');
    }
  });

  it('retries failed date matching after the edit has committed and gives the former deposit its income type back', async () => {
    const { owner, savings, types } = await seed();
    const sent = await manual(owner, { amount: -80, date: JULY_3, type: types.TRANSFER_OUT });
    const received = await synced(owner, types, { account: savings, amount: 80, date: JULY_3 });
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYSTEM, apply: true, source: 'test', tenantKey: owner.tenant.tenantKey });

    matching.fail = true;
    try {
      const response = await http.as(owner.appuser).patch(`/v1/account/transaction/${sent.transactionKey}`).send({ transactionDate: '2026-07-25' });
      expect(response.status).toBe(200);
    } finally { matching.fail = false; }
    expect((await db.em().findOneOrFail(Transaction, { transactionKey: sent.transactionKey })).transactionDate).toEqual(new Date('2026-07-25T00:00:00Z'));

    const result = await retryPendingTransferMatches(db.em());

    expect(result.completed).toBe(1);
    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: received.transactionKey }, { populate: ['transactionTypeKey'] });
    expect(stored.transferCounterpartKey).toBeNull();
    expect(stored.transactionTypeKey?.name).toBe('DEPOSIT');
    expect((await retryPendingTransferMatches(db.em())).completed).toBe(0);
  });

  it('pairs with the synced deposit it sent, so the deposit stops counting as income', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      // The same deposit in another household never takes part.
      const other = await seedHousehold(db.em());
      const elsewhere = await synced(other, types, { amount: 500, date: JULY_3 });

      const response = await enterByHand(owner, owner.account, { amount: '500', date: JULY_2, type: types.TRANSFER_OUT });

      expect(response.status).toBe(201);
      const sent = await lastEntered(owner.account);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        { amount: -500, counterpart: deposit.transactionKey, date: '2026-07-02', type: 'TRANSFER_OUT' },
        { amount: 500, counterpart: sent.transactionKey, date: '2026-07-03', type: 'TRANSFER_IN' },
      ]);
      expect(await typesOf(elsewhere.transactionKey)).toEqual(['DEPOSIT']);
    });

    it('pairs when it is confirmed from a scanned receipt', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });

      const response = await confirmReceipt(owner, owner.account, { amount: 500, date: JULY_2, type: types.TRANSFER_OUT });

      expect(response.status).toBe(201);
      const sent = await lastEntered(owner.account);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -500, counterpart: deposit.transactionKey, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ amount: 500, counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });

    it('is still created when matching fails, and pairs on the next run', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });

      const response = await withMatchingFailing(() => enterByHand(owner, owner.account, { amount: '500', date: JULY_2, type: types.TRANSFER_OUT }));

      expect(response.status).toBe(201);
      const sent = await lastEntered(owner.account);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'DEPOSIT']);
      await reconcile(owner);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('is still created from a receipt when matching fails', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });

      const response = await withMatchingFailing(() => confirmReceipt(owner, owner.account, { amount: 500, date: JULY_2, type: types.TRANSFER_OUT }));

      expect(response.status).toBe(201);
      const sent = await lastEntered(owner.account);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'DEPOSIT']);
    });
  });

  describe('an amount edit', () => {
    /** A synced 500 leaving the current account, paired with the 500 arriving on savings the next day. */
    async function pairedTransfer() {
      const { owner, savings, types } = await seed();
      const sent = await synced(owner, types, { amount: -500, date: JULY_2 });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      await reconcile(owner);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
      return { deposit, owner, savings, sent, types };
    }

    it('that breaks a pair dissolves it at once, and the response shows the new type', async () => {
      const { deposit, owner, sent } = await pairedTransfer();

      const response = await patch(owner, sent, { updatedAmount: -450 });

      expect(response.status).toBe(200);
      expect(response.body.transaction.transactionTypeKey).toEqual({ name: 'PAYMENT' });
      expect(response.body.transaction.settlementAmount).toBe(-450);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -450, counterpart: null, type: 'PAYMENT' }),
        expect.objectContaining({ amount: 500, counterpart: null, type: 'DEPOSIT' }),
      ]);
    });

    it('that makes a pair forms it at once, and the response shows the new type', async () => {
      // The bank charged 500 with a fee in it; 450 arrived on savings.
      const { owner, savings, types } = await seed();
      const sent = await synced(owner, types, { amount: -500, date: JULY_2 });
      const deposit = await synced(owner, types, { account: savings, amount: 450, date: JULY_3 });
      await reconcile(owner);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['PAYMENT', 'DEPOSIT']);

      const response = await patch(owner, sent, { updatedAmount: -450 });

      expect(response.status).toBe(200);
      expect(response.body.transaction.transactionTypeKey).toEqual({ name: 'TRANSFER_OUT' });
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -450, counterpart: deposit.transactionKey, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ amount: 450, counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });

    it('back to the amount of its other half pairs them again', async () => {
      const { deposit, owner, sent } = await pairedTransfer();
      await patch(owner, sent, { updatedAmount: -450 });

      const response = await patch(owner, sent, { updatedAmount: -500 });

      expect(response.status).toBe(200);
      expect(response.body.transaction.transactionTypeKey).toEqual({ name: 'TRANSFER_OUT' });
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('on a transfer entered by hand pairs it with the deposit it now matches', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      const sent = await manual(owner, { amount: -600, date: JULY_2, type: types.TRANSFER_OUT });
      await reconcile(owner);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'DEPOSIT']);

      const response = await patch(owner, sent, { updatedAmount: -500 });

      expect(response.status).toBe(200);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -500, counterpart: deposit.transactionKey, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ amount: 500, counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });

    it('still saves the amount and answers 200 when matching fails, leaving the pair to the next run', async () => {
      const { deposit, owner, sent } = await pairedTransfer();

      const response = await withMatchingFailing(() => patch(owner, sent, { updatedAmount: -450 }));

      expect(response.status).toBe(200);
      expect(response.body.transaction.settlementAmount).toBe(-450);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -450, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ amount: 500, type: 'TRANSFER_IN' }),
      ]);
      await reconcile(owner);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['PAYMENT', 'DEPOSIT']);
    });
  });

  describe('a date edit', () => {
    it('that brings a transfer entered by hand next to its other half pairs them', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      const sent = await manual(owner, { amount: -500, date: new Date('2026-07-20T00:00:00Z'), type: types.TRANSFER_OUT });

      const response = await patch(owner, sent, { transactionDate: '2026-07-02' });

      expect(response.status).toBe(200);
      expect(response.body.transaction).toMatchObject({ transactionDate: '2026-07-02T00:00:00.000Z', transactionTypeKey: { name: 'TRANSFER_OUT' } });
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ counterpart: deposit.transactionKey, date: '2026-07-02', type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });

    it('that moves a transfer entered by hand more than three days from its other half ends the pair, and matches both rows again', async () => {
      const { owner, savings, types } = await seed();
      const joint = await addAccount(db.em(), owner, { name: 'Joint' });
      const sent = await manual(owner, { amount: -500, date: new Date('2026-03-03T00:00:00Z'), type: types.TRANSFER_OUT });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: new Date('2026-03-03T00:00:00Z') });
      // What each row pairs with once apart: the same amount leaving the joint account the next
      // day, and arriving on it the day after the new date.
      const jointOut = await synced(owner, types, { account: joint, amount: -500, date: new Date('2026-03-04T00:00:00Z') });
      const jointIn = await synced(owner, types, { account: joint, amount: 500, date: new Date('2026-05-04T00:00:00Z') });
      await reconcile(owner);
      expect((await stored(sent.transactionKey, deposit.transactionKey)).map((row) => row.counterpart)).toEqual([deposit.transactionKey, sent.transactionKey]);

      const response = await patch(owner, sent, { transactionDate: '2026-05-03' });

      expect(response.status).toBe(200);
      // The hand-added row keeps the type the person gave it; the bank's row is income again until it pairs.
      expect(await stored(sent.transactionKey, deposit.transactionKey, jointOut.transactionKey, jointIn.transactionKey)).toEqual([
        expect.objectContaining({ counterpart: jointIn.transactionKey, date: '2026-05-03', type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: jointOut.transactionKey, type: 'TRANSFER_IN' }),
        expect.objectContaining({ counterpart: deposit.transactionKey, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
      // A later run keeps what the edit left.
      expect(await reconcile(owner)).toMatchObject({ rowsChanged: 0 });
    });

    it('that moves a transfer entered by hand with no other half to pair leaves it a transfer, and its bank row a deposit', async () => {
      const { owner, savings, types } = await seed();
      const sent = await manual(owner, { amount: -500, date: new Date('2026-03-03T00:00:00Z'), type: types.TRANSFER_OUT });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: new Date('2026-03-03T00:00:00Z') });
      await reconcile(owner);

      const response = await patch(owner, sent, { transactionDate: '2026-05-03' });

      expect(response.status).toBe(200);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ counterpart: null, date: '2026-05-03', type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: null, type: 'DEPOSIT' }),
      ]);
    });

    it('that keeps a transfer entered by hand within three days of its other half keeps the pair', async () => {
      const { owner, savings, types } = await seed();
      const sent = await manual(owner, { amount: -500, date: new Date('2026-03-03T00:00:00Z'), type: types.TRANSFER_OUT });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: new Date('2026-03-03T00:00:00Z') });
      await reconcile(owner);

      await patch(owner, sent, { transactionDate: '2026-03-06' });

      expect((await stored(sent.transactionKey, deposit.transactionKey)).map((row) => row.counterpart)).toEqual([deposit.transactionKey, sent.transactionKey]);
    });

    it('that sends the date the row already has changes no pair, even one whose sides the bank has since moved apart', async () => {
      const { owner, savings, types } = await seed();
      const sent = await manual(owner, { amount: -500, date: new Date('2026-03-03T00:00:00Z'), type: types.TRANSFER_OUT });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: new Date('2026-03-03T00:00:00Z') });
      await reconcile(owner);
      const em = db.em().fork();
      (await em.findOneOrFail(Transaction, { transactionKey: deposit.transactionKey }, { filters: false })).transactionDate = new Date('2026-03-12T00:00:00Z');
      await em.flush();

      const response = await patch(owner, sent, { transactionDate: '2026-03-03' });

      expect(response.status).toBe(200);
      expect((await stored(sent.transactionKey, deposit.transactionKey)).map((row) => row.counterpart)).toEqual([deposit.transactionKey, sent.transactionKey]);
    });

    it('still saves the date when matching fails', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      const sent = await manual(owner, { amount: -500, date: new Date('2026-07-20T00:00:00Z'), type: types.TRANSFER_OUT });

      const response = await withMatchingFailing(() => patch(owner, sent, { transactionDate: '2026-07-02' }));

      expect(response.status).toBe(200);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ date: '2026-07-02', type: 'TRANSFER_OUT' }),
        expect.objectContaining({ type: 'DEPOSIT' }),
      ]);
    });
  });

  describe('one edit of amount, date and category together', () => {
    it('ends with the pair the new amount and date make, and the response says so', async () => {
      const { owner, savings, types } = await seed();
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      const sent = await manual(owner, { amount: -600, date: new Date('2026-07-20T00:00:00Z'), type: types.TRANSFER_OUT });
      const transfers = await addCategory(db.em(), owner, 'Transfers');

      const response = await patch(owner, sent, { categoryKey: String(transfers.categoryKey), transactionDate: '2026-07-02', updatedAmount: -500 });

      expect(response.status).toBe(200);
      expect(response.body.transaction).toMatchObject({ settlementAmount: -500, transactionDate: '2026-07-02T00:00:00.000Z', transactionTypeKey: { name: 'TRANSFER_OUT' } });
      expect(response.body.transaction.appuserTransactionCategories).toEqual([expect.objectContaining({ categoryKey: transfers.categoryKey })]);
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ amount: -500, counterpart: deposit.transactionKey, date: '2026-07-02', type: 'TRANSFER_OUT' }),
        expect.objectContaining({ amount: 500, counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });
  });

  describe('the transfer destination in the response', () => {
    it('is not named by matching: a pair it forms or dissolves answers with none', async () => {
      const { owner, savings, types } = await seed();
      const sent = await synced(owner, types, { amount: -500, date: JULY_2 });
      await synced(owner, types, { account: savings, amount: 450, date: JULY_3 });

      const formed = await patch(owner, sent, { updatedAmount: -450 });
      expect(formed.body.transaction).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: null });

      const dissolved = await patch(owner, sent, { updatedAmount: -400 });
      expect(dissolved.body.transaction).toMatchObject({ transactionTypeKey: { name: 'PAYMENT' }, transferDestination: null });
    });

    it('keeps the account a person named while a pair dissolves and forms again', async () => {
      const { owner, savings, types } = await seed();
      const sent = await synced(owner, types, { amount: -500, date: JULY_2 });
      const deposit = await synced(owner, types, { account: savings, amount: 500, date: JULY_3 });
      const marked = await patch(owner, sent, { transactionType: 'TRANSFER_OUT', transferDestination: { key: savings.accountKey, type: 'account' } });
      expect(marked.status).toBe(200);
      expect(await typesOf(sent.transactionKey, deposit.transactionKey)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
      const destination = { key: savings.accountKey, name: 'Savings', type: 'account' };

      const dissolved = await patch(owner, sent, { updatedAmount: -450 });

      expect(dissolved.body.transaction).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: destination });
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ counterpart: null, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: null, type: 'DEPOSIT' }),
      ]);

      const formed = await patch(owner, sent, { updatedAmount: -500 });

      expect(formed.body.transaction).toMatchObject({ transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: destination });
      expect(await stored(sent.transactionKey, deposit.transactionKey)).toEqual([
        expect.objectContaining({ counterpart: deposit.transactionKey, type: 'TRANSFER_OUT' }),
        expect.objectContaining({ counterpart: sent.transactionKey, type: 'TRANSFER_IN' }),
      ]);
    });
  });
});
