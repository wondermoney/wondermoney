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
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { FxStatus, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { NOT_COUNTED } from '@service/transaction/balance-chain.service';
import { lockTransferMatching } from '@service/transaction/transfer-matching.service';
import logger from '@utils/logger';

/*
 * The question about an entry that can't take over its payment's new amount by itself (issue #2524). What
 * follows without one is in `paired-entry-follows.http.test.ts`.
 */
describe('asking about the entry added for a transfer when its payment\'s amount changes', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const day = (date: string) => new Date(`${date}T12:00:00Z`);

  async function world(destination: Omit<NonNullable<Parameters<typeof addAccount>[2]>, 'balance'> = {}, received?: number) {
    const em = db.em();
    const owner = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    await em.flush();
    const partner = await addPartner(em, owner);
    const savings = await addAccount(em, owner, { appuserCurrencyBalance: 100, balance: 100, name: 'Savings', ...destination });
    savings.openingBalance = 100;
    await em.flush();
    const payment = await addTransaction(em, owner, { amount: -42, appuserCurrencyBalance: 1000, date: day('2026-07-10'), status: 'BOOKED', type: await em.findOneOrFail(TransactionType, { name: 'PAYMENT' }) });
    await patch(owner.appuser, payment, { transactionType: 'TRANSFER_OUT', transferDestination: { key: savings.accountKey, type: 'account' }, transferIncoming: received === undefined ? {} : { amount: received } }).expect(200);
    const entry = await stored({ transactionKey: (await linkOf(payment)).partner ?? 0 });
    /** Send an edit that asks, and return what the refusal says. */
    const asked = async (body: Record<string, unknown>, user = owner.appuser) => {
      const { body: refusal } = await patch(user, payment, { asksAboutEntry: true, ...body }).expect(409);
      expect(refusal.code).toBe('transfer_decision_required');
      return refusal.details as { answers: string; question: string; reason: string; suggestedAmount?: string };
    };
    return { asked, entry, owner, partner, payment, savings };
  }

  const patch = (user: Appuser, { transactionKey }: Pick<Transaction, 'transactionKey'>, body: Record<string, unknown>) => http.as(user).patch(`/v1/account/transaction/${transactionKey}`).send(body);
  const stored = ({ transactionKey }: Pick<Transaction, 'transactionKey'>) => db.em().findOneOrFail(Transaction, { transactionKey }, { filters: false, populate: ['settlementCurrencyKey', 'transactionTypeKey'] });
  const linkOf = async ({ transactionKey }: Pick<Transaction, 'transactionKey'>) => {
    const [link] = await db.em().getConnection().execute<{ partner: null | number; role: null | string }[]>('select transfer_counterpart_key as partner, manual_transfer_role as role from "transaction" where transaction_key = ?', [transactionKey]);
    return link ?? { partner: null, role: null };
  };
  /** Amounts, types, rates and links of both rows, and the balance they leave on the entry's account. */
  const state = async ({ entry, payment, savings }: { entry: Transaction; payment: Transaction; savings: Account }) => {
    const rows = await Promise.all([payment, entry].map(async (row) => {
      const { categorizationReason, deletedAt, description, notes, reviewed, settlementAmount, transactionTypeKey, transferExchangeRate } = await stored(row);
      return { amount: settlementAmount, category: categorizationReason ?? null, deleted: deletedAt != null, description: description ?? null, linked: (await linkOf(row)).partner !== null, notes: notes ?? null, rate: transferExchangeRate ?? null, reviewed, type: transactionTypeKey?.name };
    }));
    return { balance: await balanceOf(savings), entry: rows[1], payment: rows[0] };
  };
  const balanceOf = async ({ accountKey }: Pick<Account, 'accountKey'>) => (await db.em().findOneOrFail(Account, { accountKey }, { filters: false })).balance;
  /** Only a payment entered with no amount, and given one since, can become money coming in. */
  const canComeIn = ({ transactionKey }: Transaction) => db.em().nativeUpdate(Transaction, { transactionKey }, { editedSettlementAmount: -42, uneditedSettlementAmount: 0 }, { filters: false });
  const refundWith = async ({ entry, owner }: { entry: Transaction; owner: Awaited<ReturnType<typeof seedHousehold>> }) => {
    const expense = await addTransaction(db.em(), owner, { amount: -42, date: day('2026-07-01'), status: 'BOOKED' });
    const em = db.em();
    em.create(TransactionReimbursement, { amount: 42, expenseTransactionKey: expense, reimbursementTransactionKey: entry, tenantKey: owner.tenant }, { partial: true });
    await em.flush();
  };

  it('asks about an entry whose own amount was edited, and saves nothing until answered', async () => {
    const one = await world();
    const category = await addCategory(db.em(), one.owner, 'Savings');
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const before = await state(one);

    const details = await one.asked({ categoryKey: String(category.categoryKey), description: 'Typed', notes: 'Typed', updatedAmount: -30 });

    expect(details).toEqual({ answers: 'update,keep', entryAmount: '41', entryCurrency: 'EUR', paymentAmount: '-30', paymentCurrency: 'EUR', question: expect.stringMatching(/^[0-9a-f]{32}$/), reason: 'amount_differs' });
    expect(await state(one)).toEqual(before);

    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, categoryKey: String(category.categoryKey), description: 'Typed', notes: 'Typed', pairedEntry: 'update', pairedEntryQuestion: details.question, updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 130, entry: { amount: 30, linked: true }, payment: { amount: -30, category: 'user_edit', description: 'Typed', linked: true, notes: 'Typed', reviewed: true } });
    // It holds the payment's amount again, so it follows the next one by itself.
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, updatedAmount: -20 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 120, entry: { amount: 20 } });
  });

  it('refuses an amount received in the payment\'s own currency, which takes the payment\'s', async () => {
    const one = await world();
    const update = { pairedEntry: 'update', pairedEntryAmount: 29, updatedAmount: -30 };
    // Also where the entry would follow without a question.
    await patch(one.owner.appuser, one.payment, update).expect(400);
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const { question } = await one.asked({ updatedAmount: -30 });
    await patch(one.owner.appuser, one.payment, { ...update, pairedEntryQuestion: question }).expect(400);
    expect(await state(one)).toMatchObject({ balance: 141, entry: { amount: 41 }, payment: { amount: -42 } });
  });

  it('keeps the entry as it is when told to, and its pair', async () => {
    const one = await world();
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const { question } = await one.asked({ updatedAmount: -30 });
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry: 'keep', pairedEntryQuestion: question, updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 141, entry: { amount: 41, linked: true }, payment: { amount: -30, linked: true } });
    // The same edit again changes nothing, so there is nothing to ask.
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, updatedAmount: -30 }).expect(200);
  });

  it('does not ask when the entry follows by itself, or already has the new amount', async () => {
    const one = await world();
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, updatedAmount: -40 }).expect(200);
    await patch(one.owner.appuser, one.entry, { updatedAmount: 30 }).expect(200);
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 130, entry: { amount: 30 }, payment: { amount: -30 } });
  });

  describe('in another currency', () => {
    it('suggests the amount at the day\'s rate, and takes the one received', async () => {
      const usd = await currencyFor(db.em(), 'USD');
      const one = await world({ currency: usd }, 50);
      const em = db.em();
      em.create(ExchangeRate, { date: new Date('2026-07-10'), fromCurrency: one.owner.currency, rate: 1.1234, toCurrency: usd }, { partial: true });
      await em.flush();

      const details = await one.asked({ updatedAmount: -30 });
      expect(details).toMatchObject({ answers: 'update,keep', entryAmount: '50', entryCurrency: 'USD', paymentAmount: '-30', paymentCurrency: 'EUR', reason: 'currency', suggestedAmount: '33.7' });

      const update = { asksAboutEntry: true, pairedEntry: 'update', pairedEntryQuestion: details.question, updatedAmount: -30 };
      const before = await state(one);
      for (const pairedEntryAmount of [undefined, 0, -33, 33.705]) await patch(one.owner.appuser, one.payment, { ...update, pairedEntryAmount }).expect(400);
      expect(await state(one)).toEqual(before);
      await patch(one.owner.appuser, one.payment, { ...update, pairedEntryAmount: 33 }).expect(200);
      expect(await state(one)).toMatchObject({ balance: 133, entry: { amount: 33, linked: true, rate: 1.1 }, payment: { amount: -30, linked: true, rate: 1.1 } });
    });

    it('refuses an amount received whose rate can\'t be stored', async () => {
      const one = await world({ currency: await currencyFor(db.em(), 'USD') }, 50);
      const { question } = await one.asked({ updatedAmount: -0.01 });
      for (const pairedEntryAmount of [9_000_000_000, 1e15]) {
        await patch(one.owner.appuser, one.payment, { pairedEntry: 'update', pairedEntryAmount, pairedEntryQuestion: question, updatedAmount: -0.01 }).expect(400);
      }
      const payment = await addTransaction(db.em(), one.owner, { amount: -0.01, date: day('2026-07-10'), status: 'BOOKED' });
      await patch(one.owner.appuser, payment, { transactionType: 'TRANSFER_OUT', transferDestination: { key: one.savings.accountKey, type: 'account' }, transferIncoming: { amount: 9_000_000_000 } }).expect(400);
      expect(await state(one)).toMatchObject({ balance: 150, entry: { amount: 50 }, payment: { amount: -42 } });
    });

    it('suggests nothing without a rate', async () => {
      const one = await world({ currency: await currencyFor(db.em(), 'USD') }, 50);
      expect(await one.asked({ updatedAmount: -30 })).not.toHaveProperty('suggestedAmount');
    });
  });

  it.each(['linked', 'account_closed', 'account_connected', 'read_only'])('offers only to keep the entry, and says why: %s', async (reason) => {
    const one = await world(reason === 'read_only' ? { isPrivate: true } : {});
    const user = reason === 'read_only' ? one.partner : one.owner.appuser;
    const em = db.em();
    const savings = await em.findOneOrFail(Account, { accountKey: one.savings.accountKey }, { filters: false });
    if (reason === 'linked') await refundWith(one);
    else if (reason === 'account_closed') savings.closed = true;
    else if (reason === 'account_connected') savings.nordigenRequisitionKey = em.create(NordigenRequisition, { appuserKey: one.owner.appuser, expiresAt: day('2027-07-10'), internalReference: 'bank', requisitionId: 'bank', status: NordigenRequisitionStatus.LN, tenantKey: one.owner.tenant }, { partial: true });
    else {
      await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
      await addShare(em, one.owner, savings, one.partner);
    }
    await em.flush();
    const before = await state(one);

    const { answers, question, reason: said } = await one.asked({ updatedAmount: -30 }, user);

    expect([answers, said]).toEqual(['keep', reason]);
    const answer = (pairedEntry: string) => patch(user, one.payment, { asksAboutEntry: true, pairedEntry, pairedEntryQuestion: question, updatedAmount: -30 });
    for (const refused of ['update', 'delete']) await answer(refused).expect(409);
    expect(await state(one)).toEqual(before);
    await answer('keep').expect(200);
    expect(await state(one)).toEqual({ ...before, payment: { ...before.payment, amount: -30 } });
  });

  describe.each([['zero', 0], ['money in', 42]])('when the payment becomes %s', (_case, amount) => {
    const ending = async (destination?: Parameters<typeof world>[0]) => {
      const one = await world(destination);
      if (amount > 0) await canComeIn(one.payment);
      return one;
    };

    it('ends the transfer and keeps the entry as a deposit, or deletes it', async () => {
      for (const pairedEntry of ['keep', 'delete']) {
        const one = await ending();
        const { answers, question, reason } = await one.asked({ updatedAmount: amount });
        expect([answers, reason]).toEqual(['keep,delete', 'transfer_ends']);
        expect((await state(one)).entry).toMatchObject({ linked: true, type: 'TRANSFER_IN' });
        await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry, pairedEntryQuestion: question, updatedAmount: amount }).expect(200);
        const now = await state(one);
        // 42 had left the payment's account.
        expect(await balanceOf(one.owner.account)).toBe(1042 + amount);
        expect(now.entry).toMatchObject({ amount: 42, deleted: pairedEntry === 'delete', linked: false, ...(pairedEntry === 'keep' ? { type: 'DEPOSIT' } : {}) });
        expect(now.balance).toBe(pairedEntry === 'keep' ? 142 : 100);
        expect(now.payment).toMatchObject({ amount, linked: false, type: 'PAYMENT' });
        expect((await stored(one.payment)).transferDestinationAccountKey ?? null).toBeNull();
      }
    });

    it('ends it also when the request names the type and destination the payment has', async () => {
      for (const same of [() => ({}), ({ savings }: { savings: Account }) => ({ transferDestination: { key: savings.accountKey, type: 'account' } })]) {
        const one = await ending();
        const edit = { asksAboutEntry: true, transactionType: 'TRANSFER_OUT', updatedAmount: amount, ...same(one) };
        const { question } = await one.asked(edit);
        await patch(one.owner.appuser, one.payment, { ...edit, pairedEntry: 'keep', pairedEntryQuestion: question }).expect(200);
        expect(await state(one)).toMatchObject({ balance: 142, entry: { linked: false, type: 'DEPOSIT' }, payment: { amount, linked: false, type: 'PAYMENT' } });
        expect((await stored(one.payment)).transferDestinationAccountKey ?? null).toBeNull();
      }
    });

    it('shows a member who can\'t see the entry what undoing a transfer without one shows', async () => {
      // Without keys, times and the fixture's numbered descriptions.
      const seen = async (edit: (one: Awaited<ReturnType<typeof world>>) => Promise<unknown>): Promise<unknown> => {
        const one = await ending({ isPrivate: true });
        await edit(one);
        const { transactionKey } = one.payment;
        const { body: list } = await http.as(one.partner).get('/v1/account/transaction').expect(200);
        const row = (list.transactions as Record<string, unknown>[]).find((listed) => listed['transactionKey'] === transactionKey);
        const { body: { history } } = await http.as(one.partner).get(`/v1/account/transaction/${transactionKey}/history`).expect(200);
        expect(row).toBeDefined();
        return JSON.parse(JSON.stringify({ history, row }, (key, value: unknown) => (/(?:Key|At|Id|^description)$/.test(key) && typeof value !== 'object' ? undefined : value)));
      };
      const ended = await seen(async (one) => {
        const { question } = await one.asked({ updatedAmount: amount });
        await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry: 'keep', pairedEntryQuestion: question, updatedAmount: amount }).expect(200);
      });
      const undone = await seen(async (one) => {
        await db.em().nativeUpdate(Transaction, { transactionKey: { $in: [one.payment.transactionKey, one.entry.transactionKey] } }, { manualTransferRole: null, transferCounterpartKey: null }, { filters: false });
        await patch(one.owner.appuser, one.payment, { transactionType: 'PAYMENT', updatedAmount: amount }).expect(200);
      });
      expect(ended).toEqual(undone);
    });

    it('does not offer to delete an entry that something counts on, or that the member can\'t change', async () => {
      const linked = await ending();
      await refundWith(linked);
      expect(await linked.asked({ updatedAmount: amount })).toMatchObject({ answers: 'keep', reason: 'transfer_ends' });
      const lent = await ending({ isPrivate: true });
      await addShare(db.em(), lent.owner, lent.savings, lent.partner);
      expect(await lent.asked({ updatedAmount: amount }, lent.partner)).toMatchObject({ answers: 'keep', reason: 'transfer_ends' });
    });
  });

  it('ends the transfer with a 0 in the account\'s currency for a payment not converted yet', async () => {
    const usd = await currencyFor(db.em(), 'USD');
    for (const type of [{}, { transactionType: 'TRANSFER_OUT' }]) {
      const one = await world();
      await db.em().nativeUpdate(Transaction, { transactionKey: one.payment.transactionKey }, { appuserSettlementAmount: null, fxStatus: FxStatus.MISSING, originalCurrencyKey: usd, settlementCurrencyKey: usd, settlementExchangeRate: NOT_COUNTED }, { filters: false });
      const edit = { asksAboutEntry: true, settlementCurrency: 'EUR', updatedAmount: 0, ...type };
      const { question, reason } = await one.asked(edit);
      expect(reason).toBe('transfer_ends');
      await patch(one.owner.appuser, one.payment, { ...edit, pairedEntry: 'keep', pairedEntryQuestion: question }).expect(200);
      expect(await state(one)).toMatchObject({ balance: 142, entry: { amount: 42, linked: false, type: 'DEPOSIT' }, payment: { amount: 0, linked: false, type: 'PAYMENT' } });
      expect((await stored(one.payment)).settlementCurrencyKey?.code).toBe('EUR');
      // It counted nothing while it waited for a rate.
      expect(await balanceOf(one.owner.account)).toBe(1000);
    }
  });

  // Transfer matching ends such a pair, but only when it runs.
  it.each([[0, 42], [42, 0]])('ends a transfer that still stands at %i when the payment becomes %i', async (amount, updatedAmount) => {
    const one = await world();
    await db.em().nativeUpdate(Transaction, { transactionKey: one.payment.transactionKey }, { appuserSettlementAmount: amount, editedSettlementAmount: amount, settlementAmount: amount, uneditedSettlementAmount: 0 }, { filters: false });
    const { question, reason } = await one.asked({ updatedAmount });
    expect(reason).toBe('transfer_ends');
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry: 'keep', pairedEntryQuestion: question, updatedAmount }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 142, entry: { amount: 42, linked: false, type: 'DEPOSIT' }, payment: { amount: updatedAmount, linked: false, type: 'PAYMENT' } });
    expect(await balanceOf(one.owner.account)).toBe(1000 - amount + updatedAmount);
  });

  it('counts an amount given after a 0 as spent, beside the entry that became income', async () => {
    const one = await world();
    const { question } = await one.asked({ updatedAmount: 0 });
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry: 'keep', pairedEntryQuestion: question, updatedAmount: 0 }).expect(200);
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 142, entry: { linked: false, type: 'DEPOSIT' }, payment: { amount: -30, linked: false, type: 'PAYMENT' } });
    const { body } = await http.as(one.owner.appuser).get('/v1/account/transaction').query({ excludeTransfers: true }).expect(200);
    expect((body.transactions as { transactionKey: number }[]).map((row) => row.transactionKey)).toEqual(expect.arrayContaining([one.payment.transactionKey, one.entry.transactionKey]));
  });

  it('asks again when the entry or the payment changed after the question', async () => {
    const one = await world();
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const first = await one.asked({ updatedAmount: -30 });
    const answer = (question: string, updatedAmount = -30) => ({ pairedEntry: 'update', pairedEntryQuestion: question, updatedAmount });

    // Another amount than the one asked about.
    await one.asked(answer(first.question, -29));
    await patch(one.owner.appuser, one.entry, { updatedAmount: 40 }).expect(200);
    const second = await one.asked(answer(first.question));
    expect(second).toMatchObject({ entryAmount: '40' });
    await patch(one.owner.appuser, one.payment, { updatedAmount: -35 }).expect(200);
    const third = await one.asked(answer(second.question));
    await refundWith(one);
    const fourth = await one.asked(answer(third.question));

    expect(fourth).toMatchObject({ answers: 'keep', reason: 'linked' });
    expect(new Set([first, second, third, fourth].map(({ question }) => question)).size).toBe(4);
    expect(await state(one)).toMatchObject({ balance: 140, entry: { amount: 40 }, payment: { amount: -35 } });
  });

  it.each([['keep', 42], ['update', 30]])('does what was answered when the entry could follow by itself by then: %s', async (pairedEntry, amount) => {
    const one = await world();
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const { question } = await one.asked({ updatedAmount: -30 });
    await patch(one.owner.appuser, one.entry, { updatedAmount: 42 }).expect(200);
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: true, pairedEntry, pairedEntryQuestion: question, updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 100 + amount, entry: { amount, linked: true }, payment: { amount: -30, linked: true } });
  });

  it('lets an entry follow whatever a member who can\'t see it answers', async () => {
    const one = await world({ isPrivate: true });
    await patch(one.partner, one.payment, { pairedEntry: 'keep', pairedEntryQuestion: 'x', updatedAmount: -30 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 130, entry: { amount: 30 } });
  });

  it('asks for a new date that works the amount out again', async () => {
    const one = await world();
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    for (const [date, rate] of [['2026-07-03', 0.8], ['2026-07-10', 0.84]] as const) em.create(ExchangeRate, { date: new Date(date), fromCurrency: usd, rate, toCurrency: one.owner.currency }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Transaction, { transactionKey: one.payment.transactionKey }, { originalAmount: -50, originalCurrencyKey: usd, settlementBasis: SettlementBasis.EXACT, settlementExchangeRate: 0.84 }, { filters: false });
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const { question } = await one.asked({ transactionDate: '2026-07-03' });
    expect((await stored(one.payment)).transactionDate).toEqual(day('2026-07-10'));
    await patch(one.owner.appuser, one.payment, { pairedEntry: 'update', pairedEntryQuestion: question, transactionDate: '2026-07-03' }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 140, entry: { amount: 40 }, payment: { amount: -40 } });
  });

  it('saves the edit and leaves the entry for a client that can\'t ask', async () => {
    const one = await world();
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    await patch(one.owner.appuser, one.payment, { pairedEntry: 'keep', updatedAmount: -30 }).expect(200);
    await patch(one.owner.appuser, one.payment, { asksAboutEntry: false, updatedAmount: -29 }).expect(200);
    expect(await state(one)).toMatchObject({ balance: 141, entry: { amount: 41 }, payment: { amount: -29 } });
  });

  it.skipIf(!process.env['TEST_POSTGRES_URL'])('answers alike for a transfer with and without an entry while transfers are being matched', async () => {
    const edits = [
      { asksAboutEntry: true, pairedEntry: 'keep', pairedEntryQuestion: 'x', updatedAmount: -30 },
      { transactionType: 'TRANSFER_OUT' },
      { transactionType: 'PAYMENT' },
      null,
    ];
    const pairs = [];
    for (const edit of edits) {
      const { owner, partner, payment } = await world({ isPrivate: true });
      const type = (await stored(payment)).transactionTypeKey;
      const plain = await addTransaction(db.em(), owner, { amount: -42, date: day('2026-07-10'), status: 'BOOKED', type: type ?? undefined });
      pairs.push({ edit, owner, partner, rows: [payment, plain] });
    }
    const blockers = pairs.map(() => db.em());
    try {
      for (const [index, blocker] of blockers.entries()) {
        await blocker.begin();
        await lockTransferMatching(blocker, pairs[index]?.owner.tenant.tenantKey ?? 0);
      }
      const answers = await Promise.all(pairs.map(({ edit, partner, rows }) => Promise.all(rows.map(async (row) => {
        const { body, status } = await (edit ? patch(partner, row, edit) : http.as(partner).delete(`/v1/account/transaction/${row.transactionKey}`));
        return [status, (body as { code?: string }).code];
      }))));
      for (const [withEntry, without] of answers) expect(withEntry).toEqual(without);
      // The delete of one transaction says it with a 400: released phone apps take a 409 there for a transaction the bank sent.
      expect(answers.map(([withEntry]) => withEntry)).toEqual(edits.map((edit) => [edit ? 409 : 400, 'transfer_matching_busy']));
    } finally {
      for (const blocker of blockers) await blocker.rollback();
    }
  }, 30_000);

  it.each([['the entry stays', -30], ['the pair ends', 0]])('neither asks nor logs anything for a member who can\'t see the destination: %s', async (_case, amount) => {
    const one = await world({ isPrivate: true, name: 'Hidden savings' });
    await patch(one.owner.appuser, one.entry, { updatedAmount: 41 }).expect(200);
    const written = (['debug', 'error', 'info', 'warn'] as const).map((level) => vi.spyOn(logger, level));
    // An answer from them, made up or from before a share was taken back, says no more than none.
    const { body } = await patch(one.partner, one.payment, { asksAboutEntry: true, pairedEntry: 'delete', pairedEntryAmount: 1, pairedEntryQuestion: 'x', updatedAmount: amount }).expect(200);
    const logged = JSON.stringify(written.flatMap((spy) => spy.mock.calls));
    for (const spy of written) spy.mockRestore();
    for (const text of [JSON.stringify(body), logged]) {
      expect(text).not.toContain('Hidden savings');
      expect(text).not.toMatch(new RegExp(`\\b${one.entry.transactionKey}\\b`));
    }
    expect(logged).not.toContain('transfer_decision_required');
    expect(await state(one)).toMatchObject({ balance: 141, entry: { amount: 41, deleted: false }, payment: { amount } });
  });
});
