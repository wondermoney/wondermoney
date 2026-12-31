import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Loan } from '@entity/Loan';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import loanRoutes from '@route/loan';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { addedEntryOf } from '@service/transaction/transaction-lock';
import logger from '@utils/logger';

/*
 * Marking a payment as a transfer to a manual account adds the other side there. When the payment's
 * amount changes, that entry follows it while nobody has changed it, and otherwise stays as it is. The
 * other rules of the pair are in `mark-as-transfer.test.ts`, a bank's changes in
 * `paired-entry-bank.test.ts`.
 */
describe('the entry added for a transfer follows its payment', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const day = (date: string) => new Date(`${date}T12:00:00Z`);

  async function world(destination: Omit<NonNullable<Parameters<typeof addAccount>[2]>, 'balance'> = {}) {
    const em = db.em();
    const owner = await seedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const types = { DEPOSIT: await type('DEPOSIT'), PAYMENT: await type('PAYMENT'), TRANSFER_IN: await type('TRANSFER_IN'), TRANSFER_OUT: await type('TRANSFER_OUT') };
    await em.flush();
    const partner = await addPartner(em, owner);
    const savings = await addAccount(em, owner, { appuserCurrencyBalance: 100, balance: 100, name: 'Savings', ...destination });
    savings.openingBalance = 100;
    await em.flush();
    const pay = (date = '2026-07-10', input: Partial<Parameters<typeof addTransaction>[2]> = {}) => addTransaction(db.em(), owner, { amount: -42, date: day(date), status: 'BOOKED', type: types.PAYMENT, ...input });
    /** A payment whose other side the owner added to `savings`. */
    const paid = async (date?: string, input?: Parameters<typeof pay>[1], received?: number) => {
      const payment = await pay(date, input);
      await patch(owner.appuser, payment, pair(savings, received)).expect(200);
      return { entry: await entryOf(payment), payment };
    };
    return { owner, paid, partner, pay, savings, types };
  }

  const pair = (account: Account, amount?: number) => ({ transactionType: 'TRANSFER_OUT', transferDestination: { key: account.accountKey, type: 'account' }, transferIncoming: amount === undefined ? {} : { amount } });
  const patch = (user: Appuser, { transactionKey }: Transaction, body: Record<string, unknown>) => http.as(user).patch(`/v1/account/transaction/${transactionKey}`).send(body);
  const stored = ({ transactionKey }: Transaction) => db.em().findOneOrFail(Transaction, { transactionKey }, { filters: false, populate: ['settlementCurrencyKey', 'transactionTypeKey'] });
  const amounts = async (...rows: Transaction[]) => Promise.all(rows.map(async (row) => (await stored(row)).settlementAmount));
  const account = ({ accountKey }: Account) => db.em().findOneOrFail(Account, { accountKey }, { filters: false });
  const balanceOf = async (one: Account) => (await account(one)).balance;
  const auditsOf = ({ transactionKey }: Transaction) => db.em().find(TransactionAuditLog, { transactionKey: { transactionKey } }, { filters: false, orderBy: { transactionAuditLogKey: 'ASC' }, populate: ['actorAppuserKey'] });
  /** The link as stored: an entity read under a member's view shows none to an account they cannot see. */
  const linkOf = async ({ transactionKey }: Transaction) => (await db.em().getConnection().execute<{ partner: null | number; role: null | string }[]>(
    'select transfer_counterpart_key as partner, manual_transfer_role as role from "transaction" where transaction_key = ?', [transactionKey]))[0];
  const entryOf = async (payment: Transaction) => db.em().findOneOrFail(Transaction, { transactionKey: (await linkOf(payment))?.partner ?? 0 }, { filters: false });

  it('takes the new amount, with the balances of its account and its history', async () => {
    const { owner, paid, savings } = await world();
    const first = await paid('2026-07-05');
    const second = await paid('2026-07-10');
    expect(await balanceOf(savings)).toBe(184);

    await patch(owner.appuser, first.payment, { updatedAmount: -30.5 }).expect(200);

    expect(await stored(first.entry)).toMatchObject({ appuserCurrencyBalance: 130.5, appuserSettlementAmount: 30.5, balance: 130.5, editedSettlementAmount: null, settlementAmount: 30.5, uneditedSettlementAmount: null });
    expect(await stored(second.entry)).toMatchObject({ appuserCurrencyBalance: 172.5, balance: 172.5, settlementAmount: 42 });
    expect(await account(savings)).toMatchObject({ appuserCurrencyBalance: 172.5, balance: 172.5 });
    const [audit, ...others] = (await auditsOf(first.entry)).filter((row) => row.source === 'paired-entry');
    expect(others).toHaveLength(0);
    expect(audit).toMatchObject({ actorAppuserKey: { appuserKey: owner.appuser.appuserKey }, actorType: TransactionAuditActorType.USER, changes: { balance: { from: 142, to: 130.5 }, settlementAmount: { from: 42, to: 30.5 } } });
    expect((await linkOf(first.payment))?.partner).toBe(first.entry.transactionKey);
  });

  it('changes nothing more when the same edit is sent again, and goes back with the payment', async () => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid();
    for (const amount of [-30, -30]) await patch(owner.appuser, payment, { updatedAmount: amount }).expect(200);
    expect([await amounts(entry), await balanceOf(savings)]).toEqual([[30], 130]);
    expect((await auditsOf(entry)).filter((row) => row.source === 'paired-entry')).toHaveLength(1);
    await patch(owner.appuser, payment, { updatedAmount: -42 }).expect(200);
    expect([await amounts(entry), await balanceOf(savings)]).toEqual([[42], 142]);
  });

  it('lets the entry be edited as if it had been added with the new amount', async () => {
    const { owner, paid } = await world();
    const { entry, payment } = await paid();
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    await patch(owner.appuser, entry, { updatedAmount: 31 }).expect(400);
    await patch(owner.appuser, entry, { updatedAmount: 29 }).expect(200);
    expect(await amounts(payment, entry)).toEqual([-30, 29]);
  });

  it('stays once its own amount was edited, and follows again from the payment\'s', async () => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid();
    await patch(owner.appuser, entry, { updatedAmount: 41 }).expect(200);
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    expect([await amounts(entry), await balanceOf(savings)]).toEqual([[41], 141]);
    expect((await linkOf(payment))?.partner).toBe(entry.transactionKey);

    await patch(owner.appuser, entry, { updatedAmount: 30 }).expect(200);
    await patch(owner.appuser, payment, { updatedAmount: -20 }).expect(200);
    expect([await amounts(entry), await balanceOf(savings)]).toEqual([[20], 120]);
  });

  it('stays in another currency, also when the numbers are the same', async () => {
    const usd = await currencyFor(db.em(), 'USD');
    const { owner, paid, savings } = await world({ currency: usd });
    const { entry, payment } = await paid('2026-07-10', {}, 42);
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    expect([await amounts(entry), await balanceOf(savings)]).toEqual([[42], 142]);
  });

  it('follows an amount stated as charged for a purchase in another currency, also upwards', async () => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid();
    const em = db.em();
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { originalAmount: -50, originalCurrencyKey: await currencyFor(em, 'USD') }, { filters: false });
    await patch(owner.appuser, payment, { settlementCurrency: 'EUR', updatedAmount: -43.2 }).expect(200);
    expect([await amounts(payment, entry), await balanceOf(savings)]).toEqual([[-43.2, 43.2], 143.2]);
  });

  it('follows an amount that a new date works out again', async () => {
    const { owner, paid, savings } = await world();
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    for (const [date, rate] of [['2026-07-03', 0.8], ['2026-07-10', 0.84]] as const) em.create(ExchangeRate, { date: new Date(date), fromCurrency: usd, rate, toCurrency: owner.currency }, { partial: true });
    await em.flush();
    const { entry, payment } = await paid();
    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { originalAmount: -50, originalCurrencyKey: usd, settlementBasis: SettlementBasis.EXACT, settlementExchangeRate: 0.84 }, { filters: false });
    await patch(owner.appuser, payment, { transactionDate: '2026-07-03' }).expect(200);
    expect([await amounts(payment, entry), await balanceOf(savings)]).toEqual([[-40, 40], 140]);
  });

  it.each([['zero', 0], ['money in', 42]])('stays when the payment becomes %s, which ends the pair', async (_case, amount) => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid();
    // Entered with no amount and given one since: only such a row can change direction.
    if (amount > 0) await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { editedSettlementAmount: -42, uneditedSettlementAmount: 0 }, { filters: false });
    await patch(owner.appuser, payment, { updatedAmount: amount }).expect(200);
    expect(await amounts(payment, entry)).toEqual([amount, 42]);
    expect(await balanceOf(savings)).toBe(142);
    expect([await linkOf(payment), await linkOf(entry)]).toEqual([{ partner: null, role: null }, { partner: null, role: null }]);
  });

  it('leaves a deposit that was there before the transfer alone', async () => {
    const { owner, pay, savings, types } = await world();
    const deposit = await addTransaction(db.em(), owner, { account: savings, amount: 42, date: day('2026-07-10'), status: 'BOOKED', type: types.DEPOSIT });
    const payment = await pay();
    await patch(owner.appuser, payment, pair(savings)).expect(200);
    expect((await linkOf(payment))?.partner).toBe(deposit.transactionKey);
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    expect(await amounts(deposit)).toEqual([42]);
  });

  it.each(['closed', 'deleted', 'connected to a bank'])('stays on an account that is %s', async (state) => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid();
    const em = db.em();
    const own = await em.findOneOrFail(Account, { accountKey: savings.accountKey }, { filters: false });
    if (state === 'closed') own.closed = true;
    else if (state === 'deleted') own.deletedAt = new Date();
    else own.nordigenRequisitionKey = em.create(NordigenRequisition, { appuserKey: owner.appuser, expiresAt: day('2027-07-10'), internalReference: 'bank', requisitionId: 'bank', status: NordigenRequisitionStatus.LN, tenantKey: owner.tenant }, { partial: true });
    await em.flush();
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    expect([await amounts(payment, entry), await balanceOf(savings)]).toEqual([[-30, 42], 142]);
  });

  it('stays when it is linked as the refund of an expense, which counts on its amount', async () => {
    const { owner, paid, pay } = await world();
    const { entry, payment } = await paid();
    const expense = await pay('2026-07-01');
    const em = db.em();
    em.create(TransactionReimbursement, { amount: 42, expenseTransactionKey: expense, reimbursementTransactionKey: entry, tenantKey: owner.tenant }, { partial: true });
    await em.flush();
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    expect(await amounts(entry)).toEqual([42]);
  });

  it('rescales the entry\'s own split with it', async () => {
    const { owner, paid } = await world();
    const { entry, payment } = await paid();
    const em = db.em();
    const [one, two] = [await addCategory(em, owner, 'One'), await addCategory(em, owner, 'Two')];
    for (const [amount, category] of [[21, one], [21, two]] as const) em.create(TransactionSplit, { amount, categoryKey: category, position: category === one ? 0 : 1, tenantKey: owner.tenant, transactionKey: entry }, { partial: true });
    await em.flush();
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);
    const lines = await db.em().find(TransactionSplit, { transactionKey: { transactionKey: entry.transactionKey } }, { filters: false });
    expect(lines.map((line) => line.amount)).toEqual([15, 15]);
  });

  it('is undone with an edit that is refused after it', async () => {
    const { owner, paid, savings } = await world();
    const { entry, payment } = await paid('2026-06-01', { amount: -1400 });
    const em = db.em();
    const loan = em.create(Loan, { amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: owner.currency, includeInNetWorth: true, name: 'Car', openingBalanceDate: new Date('2026-01-01T00:00:00Z'), openingPrincipalBalance: 1000, ownerAppuserKey: owner.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: owner.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    await em.flush();
    const api = loans.as(owner.appuser);
    await api.post(`/v1/loan/${loan.loanKey}/adjustments`).send({ amount: 500, effectiveDate: '2026-05-15', type: 'PRINCIPAL_INCREASE' }).expect(201);
    await api.post(`/v1/loan/${loan.loanKey}/repayments/link?transactionKey=${payment.transactionKey}`).send({ feeAmount: 0, interestAmount: 0, principalAmount: 1300, totalPaymentAmount: 1300 }).expect(201);

    const refused = await patch(owner.appuser, payment, { transactionDate: '2026-05-01', updatedAmount: -1350 }).expect(400);

    expect(refused.body.code).toBe('transaction_has_loan_repayment');
    expect([await amounts(payment, entry), await balanceOf(savings)]).toEqual([[-1400, 1400], 1500]);
    await patch(owner.appuser, payment, { updatedAmount: -1350 }).expect(200);
    expect([await amounts(payment, entry), await balanceOf(savings)]).toEqual([[-1350, 1350], 1450]);
  });

  describe('changed by a member who', () => {
    /** An answer without what is different about any two payments. */
    const comparable = ({ body, status }: { body: Record<string, unknown>; status: number }) => {
      const { transactionKey: _key, ...transaction } = body['transaction'] as Record<string, unknown>;
      return { ...body, status, transaction };
    };

    it('can only read the destination: the entry follows, in their name', async () => {
      const { owner, paid, partner, savings } = await world({ isPrivate: true });
      const { entry, payment } = await paid();
      await addShare(db.em(), owner, savings, partner);
      await patch(partner, payment, { updatedAmount: -30 }).expect(200);
      expect([await amounts(entry), await balanceOf(savings)]).toEqual([[30], 130]);
      expect((await auditsOf(entry)).at(-1)?.actorAppuserKey?.appuserKey).toBe(partner.appuserKey);
    });

    it.each(['follows', 'stays'] as const)('cannot see the destination: an entry that %s changes nothing of the answer, and is not logged', async (outcome) => {
      const { owner, paid, partner, pay, savings, types } = await world({ isPrivate: true, name: 'Hidden savings' });
      const { entry, payment } = await paid('2026-07-10', { appuserCurrencyBalance: 900 });
      const plain = await pay('2026-07-10', { appuserCurrencyBalance: 900, type: types.TRANSFER_OUT });
      for (const row of [payment, plain]) await db.em().nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { description: 'Payment' }, { filters: false });
      if (outcome === 'stays') await patch(owner.appuser, entry, { updatedAmount: 41 }).expect(200);
      const written = (['debug', 'error', 'info', 'warn'] as const).map((level) => vi.spyOn(logger, level));

      const answer = await patch(partner, payment, { updatedAmount: -30 });
      const logged = JSON.stringify(written.flatMap((spy) => spy.mock.calls));
      const calls = written.map((spy) => spy.mock.calls.length);
      const expected = await patch(partner, plain, { updatedAmount: -30 });

      expect(written.map((spy) => spy.mock.calls.length)).toEqual(calls.map((count) => count * 2));
      for (const spy of written) spy.mockRestore();
      expect(answer.status).toBe(200);
      const [one, other] = [comparable(answer), comparable(expected)];
      // Two rows of one account can't hold the same running balance.
      for (const { transaction } of [one, other]) for (const field of ['balance', 'appuserCurrencyBalance']) Reflect.deleteProperty(transaction, field);
      expect(one).toEqual(other);
      expect(logged).not.toContain('Hidden savings');
      expect(logged).not.toContain(String(entry.transactionKey));
      expect([await amounts(entry), await balanceOf(savings)]).toEqual(outcome === 'follows' ? [[30], 130] : [[41], 141]);
    });
  });

  it('stays, unseen, once nobody can see both accounts any more', async () => {
    const { owner, partner, pay } = await world();
    const em = db.em();
    const lent = await addAccount(em, owner, { appuserCurrencyBalance: 500, balance: 500, isPrivate: true, name: 'Lent' });
    const theirs = await addAccount(em, owner, { appuserCurrencyBalance: 100, balance: 100, isPrivate: true, name: 'Theirs', owner: partner });
    const share = await addShare(em, owner, lent, partner, 'write');
    // Someone of another household never counts, whatever is stored for them.
    const neighbour = await seedHousehold(em);
    for (const one of [lent, theirs]) await addShare(em, owner, one, neighbour.appuser);
    const payment = await pay('2026-07-10', { account: lent });
    await patch(partner, payment, pair(theirs)).expect(200);
    const entry = await entryOf(payment);
    // The owner can't see the entry, but the member who made the transfer sees both sides.
    await patch(owner.appuser, payment, { updatedAmount: -40 }).expect(200);
    expect(await amounts(entry)).toEqual([40]);

    share.deletedAt = new Date();
    await em.flush();
    await patch(owner.appuser, payment, { updatedAmount: -30 }).expect(200);

    expect([await amounts(payment, entry), await balanceOf(theirs)]).toEqual([[-30, 40], 140]);
    expect((await auditsOf(entry)).filter((row) => row.source === 'paired-entry')).toHaveLength(1);
  });

  it('finds the entry only within the household', async () => {
    const { owner, paid } = await world();
    const { entry, payment } = await paid();
    const neighbour = await seedHousehold(db.em());
    expect(await addedEntryOf(db.em(), owner.tenant.tenantKey, payment.transactionKey)).toEqual({ accountKey: entry.accountKey?.accountKey, transactionKey: entry.transactionKey });
    expect(await addedEntryOf(db.em(), neighbour.tenant.tenantKey, payment.transactionKey)).toBeNull();
    expect(await addedEntryOf(db.em(), owner.tenant.tenantKey, entry.transactionKey)).toBeNull();
  });

  it.skipIf(!process.env['TEST_POSTGRES_URL'])('keeps both sides together under edits at the same time', async () => {
    const { owner, paid, savings } = await world();
    const pairs: Awaited<ReturnType<typeof paid>>[] = [];
    for (const date of ['2026-07-05', '2026-07-10', '2026-07-15']) pairs.push(await paid(date));
    const answers = await Promise.all(pairs.flatMap(({ entry, payment }) => [
      patch(owner.appuser, payment, { updatedAmount: -30 }), patch(owner.appuser, payment, { updatedAmount: -20 }), patch(owner.appuser, entry, { notes: 'Seen' }),
    ]));
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200));
    let total = 100;
    for (const { entry, payment } of pairs) {
      const [sent, received] = await amounts(payment, entry);
      expect(received).toBe(-(sent ?? 0));
      total += received ?? 0;
    }
    expect(await balanceOf(savings)).toBe(total);
  });
});
