import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus, Transaction } from '@entity/Transaction';
import { BadRequestError } from '@utils/errors';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { updateTransaction } from '../transactions';

type Handler = (req: Request, res: Response, next: (error?: unknown) => void) => Promise<unknown>;

/*
 * A user can correct a transaction's amount. The edit replaces the amount the balances and totals
 * read, zero included.
 */
describe('editing a transaction amount', () => {
  const db = useTestDatabase();

  async function attemptEdit(household: Household, transactionKey: number, updatedAmount: number | string): Promise<unknown> {
    const next = vi.fn();
    const res = { json: () => res, status: () => res } as unknown as Response;
    const req = { body: { updatedAmount }, headers: {}, params: { transactionId: String(transactionKey) }, query: {}, tenant: household.tenant, user: household.appuser } as unknown as Request;
    await (updateTransaction as Handler)(req, res, next);
    return next.mock.calls[0]?.[0];
  }

  async function edit(household: Household, transactionKey: number, updatedAmount: number | string) {
    expect(await attemptEdit(household, transactionKey, updatedAmount)).toBeUndefined();
  }

  async function stored(household: Household, transactionKey: number) {
    const em = db.em();
    const transaction = await em.findOneOrFail(Transaction, { transactionKey }, { filters: false });
    const account = await em.findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false });
    return { accountBalance: account.balance, amount: transaction.appuserSettlementAmount, balance: transaction.balance };
  }

  async function seedCharge() {
    const em = db.em();
    const household = await seedHousehold(em);
    const charge = await addTransaction(em, household, { amount: -100, appuserCurrencyBalance: 900, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED' });
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 900, balance: 900 });
    return { charge, household };
  }

  it('edits an amount to zero', async () => {
    const { charge, household } = await seedCharge();

    await edit(household, charge.transactionKey, 0);

    await expect(stored(household, charge.transactionKey)).resolves.toEqual({ accountBalance: 1000, amount: 0, balance: 1000 });
  });

  it('moves a manual transaction across a month and rebuilds the running balances', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 950, balance: 950, openingBalance: 1000 });
    const charge = await addTransaction(em, household, { amount: -100, appuserCurrencyBalance: 900, date: new Date('2026-07-30'), status: 'BOOKED' });
    const deposit = await addTransaction(em, household, { amount: 50, appuserCurrencyBalance: 950, date: new Date('2026-07-31'), status: 'BOOKED' });
    const next = vi.fn();
    const res = { json: () => res } as unknown as Response;
    const req = { body: { transactionDate: '2026-08-01' }, headers: {}, params: { transactionId: String(charge.transactionKey) }, query: {}, tenant: household.tenant, user: household.appuser } as unknown as Request;

    await (updateTransaction as Handler)(req, res, next);

    expect(next).not.toHaveBeenCalled();
    const moved = await db.em().findOneOrFail(Transaction, { transactionKey: charge.transactionKey });
    expect(moved.transactionDate?.toISOString()).toBe('2026-08-01T00:00:00.000Z');
    await expect(stored(household, charge.transactionKey)).resolves.toMatchObject({ accountBalance: 950, balance: 950 });
    await expect(stored(household, deposit.transactionKey)).resolves.toMatchObject({ balance: 1050 });
  });

  it('edits nothing when the date of a bank-synced transaction is refused beside its amount', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const charge = await addTransaction(em, household, { amount: -100, date: new Date('2026-07-30'), enableBankingTransactionId: 'provider-entry', status: 'BOOKED' });
    const res = { json: () => res } as unknown as Response;
    const req = { body: { transactionDate: '2026-09-01', updatedAmount: -50 }, headers: {}, params: { transactionId: String(charge.transactionKey) }, query: {}, tenant: household.tenant, user: household.appuser } as unknown as Request;

    const next = vi.fn();
    await (updateTransaction as Handler)(req, res, next);
    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(BadRequestError);

    const unchanged = await db.em().findOneOrFail(Transaction, { transactionKey: charge.transactionKey });
    expect(unchanged.transactionDate?.toISOString()).toBe('2026-07-30T00:00:00.000Z');
    expect(unchanged.settlementAmount).toBe(-100);
  });

  it('corrects an edit back towards the amount the bank charged', async () => {
    const { charge, household } = await seedCharge();
    await edit(household, charge.transactionKey, -10);

    await edit(household, charge.transactionKey, -90);

    await expect(stored(household, charge.transactionKey)).resolves.toEqual({ accountBalance: 910, amount: -90, balance: 910 });
  });

  it('restores the amount the bank charged after an edit', async () => {
    const { charge, household } = await seedCharge();
    await edit(household, charge.transactionKey, -10);

    await edit(household, charge.transactionKey, -100);

    await expect(stored(household, charge.transactionKey)).resolves.toEqual({ accountBalance: 900, amount: -100, balance: 900 });
  });

  it('still refuses an edited amount larger than the bank charged', async () => {
    const { charge, household } = await seedCharge();
    await edit(household, charge.transactionKey, -10);

    expect(await attemptEdit(household, charge.transactionKey, -110)).toMatchObject({
      code: 'transaction_amount_above_original', details: { currency: 'EUR', max: '100' }, message: 'Amount cannot be greater than the original amount', status: 400,
    });

    await expect(stored(household, charge.transactionKey)).resolves.toEqual({ accountBalance: 990, amount: -10, balance: 990 });
  });

  it('bounds an edit of a manual transaction by the amount it was entered with', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const manual = await addTransaction(em, household, { amount: -100, appuserCurrencyBalance: 900, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED' });
    // A manual row entered without an original amount stores none.
    await em.nativeUpdate(Transaction, { transactionKey: manual.transactionKey }, { originalAmount: null, originalCurrencyKey: null });
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 900, balance: 900 });
    await edit(household, manual.transactionKey, -10);

    await edit(household, manual.transactionKey, -95);
    expect(await attemptEdit(household, manual.transactionKey, -101)).toBeInstanceOf(BadRequestError);

    await expect(stored(household, manual.transactionKey)).resolves.toEqual({ accountBalance: 905, amount: -95, balance: 905 });
  });

  describe('sent with the opposite sign', () => {
    async function seedRow(amount: number, edited?: number) {
      const em = db.em();
      const household = await seedHousehold(em);
      const current = edited ?? amount;
      const row = await addTransaction(em, household, { amount: current, appuserCurrencyBalance: 1000 + current, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED' });
      if (edited !== undefined) await em.nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { editedSettlementAmount: edited, uneditedSettlementAmount: amount });
      await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 1000 + current, balance: 1000 + current });
      return { household, key: row.transactionKey };
    }

    // The mobile app shows an amount without its sign, and its released versions send it back so.
    it.each([
      { amount: -50, name: 'an expense', sent: '45', written: -45 },
      { amount: 50, name: 'income', sent: '-45', written: 45 },
      { amount: 50, name: 'income sent as shown', sent: '45', written: 45 },
      { amount: -50, name: 'an expense edited to zero', sent: '-0', written: 0 },
    ])('keeps the direction of $name', async ({ amount, sent, written }) => {
      const { household, key } = await seedRow(amount);

      await edit(household, key, sent);

      await expect(stored(household, key)).resolves.toEqual({ accountBalance: 1000 + written, amount: written, balance: 1000 + written });
      const row = await db.em().findOneOrFail(Transaction, { transactionKey: key }, { filters: false });
      expect(row).toMatchObject({ editedSettlementAmount: written, settlementAmount: written, uneditedSettlementAmount: amount });
    });

    it.each([{ amount: -50, sent: 50.01 }, { amount: -50, sent: -50.01 }, { amount: 50, sent: -50.01 }, { amount: 50, sent: 50.01 }])('refuses $sent for a row of $amount', async ({ amount, sent }) => {
      const { household, key } = await seedRow(amount);

      expect(await attemptEdit(household, key, sent)).toBeInstanceOf(BadRequestError);

      await expect(stored(household, key)).resolves.toMatchObject({ accountBalance: 1000 + amount, amount });
    });

    it.each([45, -45])('puts back an expense an earlier edit turned into income, sent as %s', async (sent) => {
      const { household, key } = await seedRow(-50, 45);

      await edit(household, key, sent);

      await expect(stored(household, key)).resolves.toEqual({ accountBalance: 955, amount: -45, balance: 955 });
    });

    it('keeps the direction of an expense that was edited to zero', async () => {
      const { household, key } = await seedRow(-50);
      await edit(household, key, 0);

      await edit(household, key, '45');

      await expect(stored(household, key)).resolves.toEqual({ accountBalance: 955, amount: -45, balance: 955 });
    });

    it.each(['40', '-40'])('follows the bank when it reversed an edited expense, sent as %s', async (sent) => {
      // A sync keeps the edit and refreshes the bank's amount beside it.
      const { household, key } = await seedRow(50, -45);

      await edit(household, key, sent);

      await expect(stored(household, key)).resolves.toEqual({ accountBalance: 1040, amount: 40, balance: 1040 });
    });

    it('writes the amount as sent for a row that had none', async () => {
      const { household, key } = await seedRow(0);

      await edit(household, key, 45);

      await expect(stored(household, key)).resolves.toEqual({ accountBalance: 1045, amount: 45, balance: 1045 });
    });
  });

  describe('on a row in another currency', () => {
    async function seedForeignCharge(rate?: number) {
      const em = db.em();
      const household = await seedHousehold(em);
      const usd = await currencyFor(em, 'USD');
      if (rate !== undefined) em.create(ExchangeRate, { date: new Date('2026-07-09T00:00:00Z'), fromCurrency: usd, rate, toCurrency: household.currency }, { partial: true });
      await em.flush();
      const charge = await addTransaction(em, household, { amount: -100, appuserCurrencyBalance: 900, currency: usd, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED' });
      // Settled in dollars, counted in the owner's euros.
      await em.nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { appuserCurrencyKey: household.currency, appuserSettlementAmount: -90, fxStatus: FxStatus.EXACT });
      await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 900, balance: 1000 });
      return { charge, household };
    }

    it('converts the edited amount at the rate for the row date, exactly', async () => {
      const { charge, household } = await seedForeignCharge(0.9);

      await edit(household, charge.transactionKey, -33.33);

      const row = await db.em().findOneOrFail(Transaction, { transactionKey: charge.transactionKey }, { filters: false });
      expect(row).toMatchObject({ appuserSettlementAmount: -29.997, fxStatus: FxStatus.EXACT });
    });

    it('keeps the conversion the row already has when no rate exists for its day', async () => {
      const { charge, household } = await seedForeignCharge();

      await edit(household, charge.transactionKey, -50);

      const row = await db.em().findOneOrFail(Transaction, { transactionKey: charge.transactionKey }, { filters: false });
      expect(row).toMatchObject({ appuserSettlementAmount: -45, balance: 955, originalAmount: -100, settlementAmount: -45 });
    });

    it('stores no converted amount when nothing converts it, and counts the row in no balance', async () => {
      const { charge, household } = await seedForeignCharge();
      await db.em().nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING });
      await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, { openingBalance: 1000 });

      await edit(household, charge.transactionKey, -50);

      const row = await db.em().findOneOrFail(Transaction, { transactionKey: charge.transactionKey }, { filters: false });
      expect(row).toMatchObject({ appuserCurrencyBalance: 1000, appuserSettlementAmount: null, balance: 1000, fxStatus: FxStatus.MISSING, settlementAmount: -50 });
    });
  });
});
