import { AxiosError } from 'axios';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addCategory, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { SCHEDULED_SYNC_WINDOW } from '@service/bank-sync/sync-window';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

import { EnableBankingProvider } from '../enable-banking.provider';

/*
 * What a person did to a payment, and what the bank was asked, across scheduled syncs. The stubbed
 * client answers as the bank does: only the rows of the days it is asked for.
 */

interface RawRow {
  booking_date?: string;
  credit_debit_indicator: 'CRDT' | 'DBIT';
  creditor?: { name?: string };
  entry_reference?: string;
  remittance_information?: string[];
  status: 'BOOK' | 'CNCL' | 'PDNG';
  transaction_amount: { amount: string; currency: string };
  transaction_id?: string;
  value_date?: string;
}

function daysAgo(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

/** A card payment as the bank lists it: pending while `booked` is not given, booked on that day otherwise. */
function payment(input: { amount: string; booked?: string; date: string; name: string; reference?: string; transactionId?: string }): RawRow {
  return {
    ...(input.booked ? { booking_date: input.booked } : {}),
    ...(input.reference ? { entry_reference: input.reference } : {}),
    ...(input.transactionId ? { transaction_id: input.transactionId } : {}),
    credit_debit_indicator: 'DBIT',
    creditor: { name: input.name },
    remittance_information: [`COMPRA 4321 ${input.name.toUpperCase()}`],
    status: input.booked ? 'BOOK' : 'PDNG',
    transaction_amount: { amount: input.amount, currency: 'EUR' },
    value_date: input.date,
  };
}

describe('Enable Banking syncs after a person or the bank changed a payment', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  let feed: RawRow[] = [];
  let askedFrom: string[] = [];
  let refusesBefore: string | undefined;
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: [] }),
    getAccountTransactions: (_accountId: string, params: { dateFrom?: string }) => {
      const from = params.dateFrom ?? '';
      askedFrom.push(from);
      if (refusesBefore && from < refusesBefore) return Promise.reject(new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED'));
      return Promise.resolve({ transactions: feed.filter((row) => (row.booking_date ?? row.value_date ?? '') >= from) });
    },
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });

  async function linkedBank() {
    feed = [];
    askedFrom = [];
    refusesBefore = undefined;
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const session = `session-${household.tenant.tenantKey}`;
    const accessValidUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: household.appuser, externalId: session, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBankingConnection = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: session, state: `state-${session}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    // Refreshed just now, so a scheduled sync asks for its shortest window.
    const account = em.create(Account, { accountId: `eb-${session}`, accountName: 'Checking', accountOwnerAppuserKey: household.appuser, balance: 1000, bankConnectionKey: connection, closed: false, currencyKey: household.currency, enableBankingConnectionKey: enableBankingConnection, isPrivate: false, tenantKey: household.tenant, transactionsRefreshedAt: new Date() }, { partial: true });
    await em.flush();
    return { account, connection, household, session };
  }
  type Bank = Awaited<ReturnType<typeof linkedBank>>;

  async function sync(bank: Bank, rows: RawRow[], window: { fetchWindowDays: number; maxFetchWindowDays?: number } = SCHEDULED_SYNC_WINDOW) {
    feed = rows;
    askedFrom = [];
    return accountInitialSyncTransactionService.syncTransactionsForRequisition({
      connection: { appuserId: bank.household.appuser.appuserKey, bankConnectionKey: bank.connection.bankConnectionKey, externalId: bank.session, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: bank.household.tenant.tenantKey },
      ...window,
    }, { em: db.em().fork(), provider });
  }

  async function stored(bank: Bank) {
    const rows = await db.em().fork().find(Transaction, { accountKey: bank.account }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionMerchantKey', 'transactionStatusKey'] });
    return rows.map((row) => ({ amount: Number(row.settlementAmount), date: row.transactionDate?.toISOString().slice(0, 10), key: row.transactionKey, merchant: row.transactionMerchantKey?.name, status: row.transactionStatusKey?.name }));
  }

  describe('a pending payment whose amount a person edited', () => {
    async function editedPending(bank: Bank) {
      await sync(bank, [payment({ amount: '30.00', date: daysAgo(2), name: 'Pingo Doce', transactionId: 'p-0' })]);
      const [pending] = await stored(bank);
      if (!pending) throw new Error('nothing stored');
      const response = await http.as(bank.household.appuser).patch(`/v1/account/transaction/${pending.key}`).send({ notes: 'Half is for a friend', updatedAmount: -15 });
      expect(response.status).toBe(200);
      return pending.key;
    }

    it('books that row, keeping the edited amount, the note, the category and the split', async () => {
      const bank = await linkedBank();
      const key = await editedPending(bank);
      const em = db.em();
      const [food, home] = [await addCategory(em, bank.household, 'Food'), await addCategory(em, bank.household, 'Home')];
      const paid = await em.findOneOrFail(Transaction, { transactionKey: key });
      em.create(AppuserTransactionCategory, { appuserKey: bank.household.appuser, categoryKey: food, source: Source.USER, transactionKey: paid }, { partial: true });
      await em.flush();
      await setTransactionSplits(db.em(), { appuserKey: bank.household.appuser.appuserKey, tenantKey: bank.household.tenant.tenantKey }, key, [{ amount: -10, categoryKey: food.categoryKey }, { amount: -5, categoryKey: home.categoryKey }]);

      const booked = [payment({ amount: '30.00', booked: daysAgo(1), date: daysAgo(2), name: 'Pingo Doce', reference: 'ER-1', transactionId: 'b-0' })];
      await sync(bank, booked);
      await sync(bank, booked);

      expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -15, key, status: 'BOOKED' })]);
      const row = await db.em().fork().findOneOrFail(Transaction, { transactionKey: key }, { filters: false });
      expect(row).toMatchObject({ editedSettlementAmount: -15, notes: 'Half is for a friend', uneditedSettlementAmount: -30 });
      const categories = await db.em().fork().find(AppuserTransactionCategory, { transactionKey: { transactionKey: key } }, { filters: false });
      expect(categories.filter((category) => !category.deletedAt).map((category) => category.source)).toEqual([Source.USER]);
      const lines = await db.em().fork().find(TransactionSplit, { deletedAt: null, transactionKey: { transactionKey: key } }, { filters: false, orderBy: { position: 'ASC' } });
      expect(lines.map((line) => line.amount)).toEqual([-10, -5]);
    });

    it('keeps the edit when the bank books another amount, and records what the bank booked', async () => {
      const bank = await linkedBank();
      const key = await editedPending(bank);

      await sync(bank, [payment({ amount: '33.00', booked: daysAgo(1), date: daysAgo(2), name: 'Pingo Doce', reference: 'ER-1' })]);

      expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -15, key, status: 'BOOKED' })]);
      expect(await db.em().fork().findOneOrFail(Transaction, { transactionKey: key }, { filters: false })).toMatchObject({ uneditedSettlementAmount: -33 });
    });

    it('is not taken by another payment of the edited amount', async () => {
      const bank = await linkedBank();
      const key = await editedPending(bank);

      await sync(bank, [
        payment({ amount: '30.00', date: daysAgo(2), name: 'Pingo Doce', transactionId: 'p-0' }),
        payment({ amount: '15.00', booked: daysAgo(1), date: daysAgo(1), name: 'Pingo Doce', reference: 'ER-2' }),
      ]);

      const rows = await stored(bank);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.key === key)?.status).toBe('PENDING');
    });
  });

  it('books the payment left as the bank sent it when an edited one is alike', async () => {
    const bank = await linkedBank();
    const pending = (id: string) => payment({ amount: '30.00', date: daysAgo(2), name: 'Pingo Doce', transactionId: id });
    await sync(bank, [pending('p-0'), pending('p-1')]);
    const [edited, plain] = await stored(bank);
    await http.as(bank.household.appuser).patch(`/v1/account/transaction/${edited?.key}`).send({ updatedAmount: -15 });

    await sync(bank, [pending('p-0'), payment({ amount: '30.00', booked: daysAgo(1), date: daysAgo(2), name: 'Pingo Doce', reference: 'ER-1' })]);
    expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -15, key: edited?.key, status: 'PENDING' }), expect.objectContaining({ amount: -30, key: plain?.key, status: 'BOOKED' })]);
  });

  describe('two holds of one amount at one shop', () => {
    const hold = (age = 2) => payment({ amount: '30.00', date: daysAgo(age), name: 'Pingo Doce' });
    const bookedHold = (n: number, reference: boolean, age = 1) => payment({ amount: '30.00', booked: daysAgo(age), date: daysAgo(2), name: 'Pingo Doce', ...(reference ? { reference: `ER-${n}` } : {}) });
    const statuses = async (bank: Bank) => (await stored(bank)).map((row) => row.status);
    const available = async (bank: Bank) => {
      const response = await http.as(bank.household.appuser).get('/v1/account');
      expect(response.status).toBe(200);
      return (response.body.accounts as { accountKey: number; availableBalance: number }[]).find((account) => account.accountKey === bank.account.accountKey)?.availableBalance;
    };

    describe.each([{ name: 'an entry_reference', reference: true }, { name: 'no reference', reference: false }])('booked with $name', ({ reference }) => {
      const [first, second] = [bookedHold(1, reference), bookedHold(2, reference)];

      it.each<{ fetches: RawRow[][]; how: string }>([
        { fetches: [[hold(), first], [first, second]], how: 'one after the other' },
        { fetches: [[hold(), first], [hold(), first], [second, first]], how: 'the second after two syncs' },
        { fetches: [[first, second]], how: 'together' },
        { fetches: [[first], [first], [first, second]], how: 'after a sync that lists the second in neither state' },
      ])('become those two rows booked $how', async ({ fetches }) => {
        const bank = await linkedBank();
        await sync(bank, [hold(), hold()]);
        const keys = (await stored(bank)).map((row) => row.key);
        expect(keys).toHaveLength(2);

        for (const rows of fetches) {
          await sync(bank, rows);
          const now = await stored(bank);
          expect(now.map((row) => row.key)).toEqual(keys);
          expect(now.filter((row) => row.status === 'BOOKED')).toHaveLength(rows.filter((row) => row.status === 'BOOK').length);
        }
        expect(await statuses(bank)).toEqual(['BOOKED', 'BOOKED']);
        await sync(bank, [first, second]);
        expect(await statuses(bank)).toEqual(['BOOKED', 'BOOKED']);
      });
    });

    it('count once each in the available balance, booked or not', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(), hold()]);
      expect(await available(bank)).toBe(940);

      await db.em().nativeUpdate(Account, { accountKey: bank.account.accountKey }, { balance: 970 }, { filters: false });
      await sync(bank, [hold(), bookedHold(1, true)]);
      expect(await available(bank)).toBe(940);
    });

    it('book the one the bank stopped listing when they are from different days', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(3), hold(2)]);
      const [older, newer] = await stored(bank);
      await db.em().nativeUpdate(Account, { accountKey: bank.account.accountKey }, { balance: 970 }, { filters: false });

      await sync(bank, [hold(2), bookedHold(1, true)]);

      expect((await stored(bank)).map(({ key, status }) => ({ key, status }))).toEqual([{ key: older?.key, status: 'BOOKED' }, { key: newer?.key, status: 'PENDING' }]);
      expect(await available(bank)).toBe(940);
    });

    it('leave one of them to expire when the first was stored beside both holds, still listed', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(), hold()]);
      await sync(bank, [hold(), hold(), bookedHold(1, true)]);
      expect(await statuses(bank)).toEqual(['PENDING', 'PENDING', 'BOOKED']);

      const both = [bookedHold(1, true), bookedHold(2, true)];
      for (const rows of [[hold(), bookedHold(1, true)], both, both]) await sync(bank, rows);
      expect((await statuses(bank)).sort()).toEqual(['BOOKED', 'BOOKED', 'PENDING']);
    });

    it('stay when one of three books, another is stored beside them, and a sync lists the last in neither state', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(), hold(), hold()]);
      const booked = [bookedHold(1, true), bookedHold(2, true)];
      await sync(bank, [hold(), hold(), ...booked]);
      await sync(bank, [hold(), ...booked]);
      const before = await stored(bank);
      await sync(bank, booked);
      expect(await stored(bank)).toEqual(before);
    });

    it('book the visible one when the person hid the other', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(), hold()]);
      const [first, second] = await stored(bank);
      await db.em().nativeUpdate(Transaction, { transactionKey: second?.key }, { hidden: true }, { filters: false });

      await sync(bank, [bookedHold(1, true)]);

      expect((await stored(bank)).map(({ key, status }) => ({ key, status }))).toEqual([{ key: first?.key, status: 'BOOKED' }, { key: second?.key, status: 'PENDING' }]);
    });

    it.each([{ gives: 'still gives', refused: undefined }, { gives: 'refuses', refused: 4 }])('keep a later payment in sight when the hidden one is left over and the bank $gives the days the first booked', async ({ refused }) => {
      const bank = await linkedBank();
      const booking = (n: number, age: number, date: number) => payment({ amount: '30.00', booked: daysAgo(age), date: daysAgo(date), name: 'Pingo Doce', reference: `ER-${n}` });
      await sync(bank, [hold(6), hold(6)], { fetchWindowDays: 10 });
      const [first, second] = await stored(bank);
      await db.em().nativeUpdate(Transaction, { transactionKey: second?.key }, { hidden: true }, { filters: false });
      await sync(bank, [booking(1, 5, 6)], { fetchWindowDays: 10 });
      if (refused) refusesBefore = daysAgo(refused);
      await sync(bank, [booking(1, 5, 6), booking(2, 2, 2)], { fetchWindowDays: 4 });

      const rows = await db.em().fork().find(Transaction, { accountKey: bank.account, hidden: false }, { filters: false, orderBy: { transactionKey: 'ASC' } });
      expect(rows.map((row) => row.enableBankingEntryReference)).toEqual(['ER-1', 'ER-2']);
      expect(rows[0]?.transactionKey).toBe(first?.key);
    });

    it('stay when a sync lists them in neither state, beside payments the bank sent booked', async () => {
      const bank = await linkedBank();
      const direct = [payment({ amount: '30.00', booked: daysAgo(4), date: daysAgo(4), name: 'Pingo Doce', reference: 'ER-8' }), payment({ amount: '30.00', booked: daysAgo(3), date: daysAgo(3), name: 'Pingo Doce', reference: 'ER-9' })];
      await sync(bank, direct);
      await sync(bank, [...direct, hold(2), hold(1)]);
      await sync(bank, direct);
      expect(await statuses(bank)).toEqual(['BOOKED', 'BOOKED', 'PENDING', 'PENDING']);

      await sync(bank, [...direct, bookedHold(1, true)]);
      await sync(bank, [...direct, bookedHold(1, true)]);
      expect(await statuses(bank)).toEqual(['BOOKED', 'BOOKED', 'PENDING', 'PENDING', 'BOOKED']);
    });

    it('stay when an older payment, sent only as booked, arrives beside them', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(1), hold(1)]);
      await sync(bank, [hold(1), hold(1), payment({ amount: '30.00', booked: daysAgo(4), date: daysAgo(4), name: 'Pingo Doce', reference: 'ER-9' })]);
      expect(await statuses(bank)).toEqual(['PENDING', 'PENDING', 'BOOKED']);
    });

    it('stay when another payment books beside one already stored and the bank still lists the hold', async () => {
      const bank = await linkedBank();
      const direct = (n: number, age: number) => payment({ amount: '30.00', booked: daysAgo(age), date: daysAgo(age), name: 'Pingo Doce', reference: `ER-${n}` });
      await sync(bank, [direct(1, 2)]);
      await sync(bank, [direct(1, 2), hold(2)]);
      await sync(bank, [direct(1, 2), hold(2), direct(2, 1)]);
      expect(await statuses(bank)).toEqual(['BOOKED', 'PENDING', 'BOOKED']);
    });

    // Purchases alike in amount and shop, each listed as pending, in neither state, then booked, or
    // sent only as booked, over a few syncs. The numbers seed the order of events.
    it.each(Array.from({ length: 30 }, (_, seed) => seed + 1))('never lose, hide or merge a booked payment, whatever the order (%i)', async (seed) => {
      let state = seed * 7919;
      const pick = (n: number) => { state = (state * 48271) % 2147483647; return state % n; };
      const purchases = Array.from({ length: 2 + pick(3) }, (_, n) => {
        const age = 1 + pick(4);
        const pendingFrom = pick(3); const missing = pick(3) === 0 ? 1 : 0; const bookedFrom = pendingFrom + 1 + pick(3) + missing;
        const direct = pick(4) === 0;
        const row = (booked: boolean) => payment({ amount: '30.00', date: daysAgo(age), name: 'Pingo Doce', ...(booked ? { booked: daysAgo(pick(age + 1)), reference: `ER-${n}` } : {}) });
        const booking = row(true);
        return { at: (step: number) => (step >= bookedFrom ? booking : direct || step < pendingFrom || step >= bookedFrom - missing ? undefined : row(false)), reference: `ER-${n}` };
      });
      const bank = await linkedBank();
      const booked = new Set<string>();
      for (let step = 0; step < 8; step++) {
        const rows = purchases.flatMap((purchase) => purchase.at(step) ?? []);
        for (const row of rows) if (row.entry_reference) booked.add(row.entry_reference);
        await sync(bank, rows);
        const kept = await db.em().fork().find(Transaction, { accountKey: bank.account, hidden: false, transactionStatusKey: { name: 'BOOKED' } }, { filters: false });
        expect(kept.map((row) => row.enableBankingEntryReference).sort()).toEqual([...booked].sort());
      }
      expect(booked.size).toBe(purchases.length);
    });
  });

  it('records an amount in the account\'s currency as the bank\'s word, over an estimate the row held, and none for another currency', async () => {
    const bank = await linkedBank();
    const rows = [
      payment({ amount: '90.00', booked: daysAgo(1), date: daysAgo(1), name: 'Bookshop', reference: 'ER-1' }),
      { ...payment({ amount: '20.00', booked: daysAgo(1), date: daysAgo(1), name: 'Diner', reference: 'ER-2' }), transaction_amount: { amount: '20.00', currency: 'USD' } },
    ];
    await currencyFor(db.em(), 'USD');
    const bases = async () => (await db.em().find(Transaction, { accountKey: bank.account }, { filters: false, orderBy: { transactionKey: 'ASC' } })).map((row) => [Number(row.settlementAmount), row.settlementBasis]);
    await sync(bank, rows);
    expect(await bases()).toEqual([[-90, 'stated'], [-20, null]]);
    await db.em().nativeUpdate(Transaction, { settlementAmount: -90 }, { settlementAmount: -80, settlementBasis: SettlementBasis.ESTIMATED }, { filters: false });
    await sync(bank, rows);
    expect(await bases()).toEqual([[-90, 'stated'], [-20, null]]);
  });

  it('still books the other payments when looking up one of them fails', async () => {
    const bank = await linkedBank();
    const [shop, cafe] = [{ amount: '30.00', date: daysAgo(2), name: 'Pingo Doce' }, { amount: '4.50', date: daysAgo(2), name: 'Cafe Central' }];
    await sync(bank, [payment(shop), payment(cafe)]);
    const [, second] = await stored(bank);
    const lookup = vi.spyOn(accountInitialSyncTransactionService as unknown as { findStoredBookedRow: () => Promise<unknown> }, 'findStoredBookedRow').mockRejectedValueOnce(new Error('connection lost'));
    try {
      await sync(bank, [payment({ ...shop, booked: daysAgo(1), reference: 'ER-1' }), payment({ ...cafe, booked: daysAgo(1), reference: 'ER-2' })]);
    } finally {
      lookup.mockRestore();
    }
    expect((await stored(bank)).find((row) => row.key === second?.key)?.status).toBe('BOOKED');
  });

  describe('a pending hold older than the days a scheduled sync asks for', () => {
    const hold = (age: number) => payment({ amount: '200.00', date: daysAgo(age), name: 'Hotel Sol' });
    const statusOf = async (bank: Bank) => (await stored(bank)).map((row) => row.status);

    it('stays while the bank still lists it, and then books as the same row', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(9)], { fetchWindowDays: 30 });
      const [pending] = await stored(bank);

      await sync(bank, [hold(9)]);
      expect(await statusOf(bank)).toEqual(['PENDING']);
      expect(askedFrom).toEqual([daysAgo(10)]);

      await sync(bank, [{ ...payment({ amount: '200.00', booked: daysAgo(6), date: daysAgo(6), name: 'Hotel Sol', reference: 'ER-H' }) }]);
      expect(await stored(bank)).toEqual([expect.objectContaining({ key: pending?.key, status: 'BOOKED' })]);
    });

    it('is asked about on the bank\'s date, whatever date a person gave it', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(9)], { fetchWindowDays: 30 });
      const [pending] = await stored(bank);
      expect((await http.as(bank.household.appuser).patch(`/v1/account/transaction/${pending?.key}`).send({ transactionDate: daysAgo(1) })).status).toBe(200);

      await sync(bank, [hold(9)]);

      expect(askedFrom).toEqual([daysAgo(10)]);
      expect(await stored(bank)).toEqual([expect.objectContaining({ date: daysAgo(1), key: pending?.key, status: 'PENDING' })]);
    });

    it('expires once the bank no longer lists it', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(9)], { fetchWindowDays: 30 });
      await sync(bank, []);
      expect(await statusOf(bank)).toEqual(['EXPIRED']);
    });

    it('stays when the bank could answer only for the recent days, without making the next sync catch up', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(9)], { fetchWindowDays: 30 });
      refusesBefore = daysAgo(6);
      const before = Date.now();

      await sync(bank, [hold(9)]);

      expect(askedFrom.length).toBeGreaterThan(1);
      expect(await statusOf(bank)).toEqual(['PENDING']);
      const account = await db.em().fork().findOneOrFail(Account, { accountKey: bank.account.accountKey }, { filters: false });
      expect(account.transactionsRefreshedAt?.getTime()).toBeGreaterThanOrEqual(before);
    });

    it.each([
      { asked: [21, 14], caughtUp: true, serves: 15, why: 'the catch-up is all it can answer' },
      { asked: [21, 14, 5], caughtUp: false, serves: 6, why: 'it can answer only the recent days' },
    ])('asks for the normal catch-up before the recent days when $why', async ({ asked, caughtUp, serves }) => {
      const bank = await linkedBank();
      await sync(bank, [hold(20)], { fetchWindowDays: 30 });
      const refreshed = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000 + 60_000);
      await db.em().nativeUpdate(Account, { accountKey: bank.account.accountKey }, { transactionsRefreshedAt: refreshed }, { filters: false });
      refusesBefore = daysAgo(serves);

      await sync(bank, [hold(20), payment({ amount: '7.00', booked: daysAgo(10), date: daysAgo(10), name: 'Galp', reference: 'ER-9' })]);

      expect(askedFrom).toEqual(asked.map(daysAgo));
      expect((await stored(bank)).map((row) => row.status)).toEqual(caughtUp ? ['PENDING', 'BOOKED'] : ['PENDING']);
      const account = await db.em().fork().findOneOrFail(Account, { accountKey: bank.account.accountKey }, { filters: false });
      expect((account.transactionsRefreshedAt?.getTime() ?? 0) > refreshed.getTime()).toBe(caughtUp);
    });

    it('is never widened for by a hold on another household\'s account', async () => {
      const other = await linkedBank();
      await sync(other, [hold(20)], { fetchWindowDays: 30 });
      const bank = await linkedBank();

      await sync(bank, []);

      expect(askedFrom).toEqual([daysAgo(5)]);
      expect(await statusOf(other)).toEqual(['PENDING']);
    });

    it('expires past 30 days even when the sync did not ask for its day, and never widens the sync for it', async () => {
      const bank = await linkedBank();
      await sync(bank, [hold(40)], { fetchWindowDays: 60 });
      expect(await statusOf(bank)).toEqual(['PENDING']);

      await sync(bank, []);

      expect(askedFrom).toEqual([daysAgo(5)]);
      expect(await statusOf(bank)).toEqual(['EXPIRED']);
    });
  });

  describe('an entry_reference the bank used before', () => {
    const older = payment({ amount: '30.00', booked: daysAgo(20), date: daysAgo(20), name: 'Pingo Doce', reference: '1' });
    const newer = payment({ amount: '12.40', booked: daysAgo(3), date: daysAgo(3), name: 'Continente', reference: '1' });
    const both = [
      expect.objectContaining({ amount: -30, date: daysAgo(20), merchant: 'Pingo Doce', status: 'BOOKED' }),
      expect.objectContaining({ amount: -12.4, date: daysAgo(3), merchant: 'Continente', status: 'BOOKED' }),
    ];

    it('is a new transaction when amount, date and counterparty all differ, stored once however often it syncs', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });

      await sync(bank, [newer]);
      expect(await stored(bank)).toEqual(both);
      await sync(bank, [newer]);
      // Both in one fetch, then the newer alone again: the rows keep their identity through each.
      await sync(bank, [older, newer], { fetchWindowDays: 30 });
      await sync(bank, [newer]);
      await sync(bank, [older, newer], { fetchWindowDays: 30 });

      expect(await stored(bank)).toEqual(both);
    });

    it('keeps updating the new row when the bank then moves its date', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });
      await sync(bank, [newer]);
      const [, second] = await stored(bank);

      await sync(bank, [payment({ amount: '12.40', booked: daysAgo(1), date: daysAgo(1), name: 'Continente', reference: '1' })]);

      expect(await stored(bank)).toEqual([both[0], expect.objectContaining({ date: daysAgo(1), key: second?.key })]);
    });

    it.each(['NOTPROVIDED', 'CARTAO'])('never overwrites an older payment when the bank gives every row the reference %s', async (reference) => {
      const row = (name: string, amount: string, age: number) => payment({ amount, booked: daysAgo(age), date: daysAgo(age), name, reference });
      const first = [row('Continente', '30.00', 20), row('Galp', '8.00', 19)];
      const kept = [expect.objectContaining({ amount: -30, date: daysAgo(20), merchant: 'Continente' }), expect.objectContaining({ amount: -8, date: daysAgo(19), merchant: 'Galp' })];
      for (const next of [
        [row('Continente', '12.40', 3), row('Lidl', '5.00', 2)],
        [row('Continente', '12.40', 3), row('Lidl', '8.00', 2)],
        [row('Continente', '12.40', 3)],
        [row('Continente', '30.00', 3)],
      ]) {
        const bank = await linkedBank();
        await sync(bank, first, { fetchWindowDays: 30 });
        await sync(bank, next);
        await sync(bank, next);
        const rows = await stored(bank);
        expect(rows.slice(0, 2)).toEqual(kept);
        expect(rows.slice(2).map((stored) => [stored.merchant, stored.amount])).toEqual(next.map((raw) => [raw.creditor?.name, -Number(raw.transaction_amount.amount)]));
      }
    });

    it('keeps the same coffee on two days apart under a reference that names nothing', async () => {
      const bank = await linkedBank();
      const coffee = (age: number) => payment({ amount: '1.20', booked: daysAgo(age), date: daysAgo(age), name: 'Cafe Central', reference: 'NotProvided' });
      await sync(bank, [coffee(3)]);
      await sync(bank, [coffee(3), coffee(1)]);
      await sync(bank, [coffee(1)], { fetchWindowDays: 2 });
      expect((await stored(bank)).map((row) => row.date)).toEqual([daysAgo(3), daysAgo(1)]);
    });

    describe('a row an earlier version stored under NOTPROVIDED', () => {
      async function legacyRow(bank: Bank, row: RawRow) {
        await sync(bank, [{ ...row, entry_reference: 'LEGACY' }], { fetchWindowDays: 30 });
        await db.em().nativeUpdate(Transaction, { accountKey: bank.account }, { enableBankingEntryReference: 'NOTPROVIDED', enableBankingTransactionId: 'NOTPROVIDED' }, { filters: false });
        return (await stored(bank))[0]?.key;
      }
      const row = (amount: string, age: number, name = 'Continente') => payment({ amount, booked: daysAgo(age), date: daysAgo(age), name, reference: 'NOTPROVIDED' });

      it('is that row again, alone or beside others, and no other payment takes it', async () => {
        const bank = await linkedBank();
        const key = await legacyRow(bank, row('30.00', 4));

        await sync(bank, [row('30.00', 4)]);
        expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -30, key })]);
        await sync(bank, [row('12.40', 2)]);
        await sync(bank, [row('30.00', 4), row('12.40', 2)]);
        await sync(bank, [row('30.00', 4)]);

        expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -30, date: daysAgo(4), key }), expect.objectContaining({ amount: -12.4, date: daysAgo(2) })]);
      });

      it('is that row again when the bank names nobody', async () => {
        const bank = await linkedBank();
        const nameless = { ...row('30.00', 4), creditor: {}, remittance_information: [] };
        const key = await legacyRow(bank, nameless);
        await sync(bank, [nameless]);
        expect(await stored(bank)).toEqual([expect.objectContaining({ key })]);
      });

      it('stays pending while the bank lists it, and books in place', async () => {
        const bank = await linkedBank();
        const pending = payment({ amount: '200.00', date: daysAgo(9), name: 'Hotel Sol', reference: 'NOTPROVIDED' });
        const key = await legacyRow(bank, pending);
        await sync(bank, [pending]);
        expect(await stored(bank)).toEqual([expect.objectContaining({ key, status: 'PENDING' })]);
        await sync(bank, [payment({ amount: '200.00', booked: daysAgo(7), date: daysAgo(7), name: 'Hotel Sol', reference: 'NOTPROVIDED' })]);
        expect(await stored(bank)).toEqual([expect.objectContaining({ key, status: 'BOOKED' })]);
      });
    });

    it.each([
      ['the amount', { amount: '31.00' }],
      ['the date', { booked: daysAgo(3), date: daysAgo(3) }],
      ['the counterparty', { name: 'Mercado Central' }],
      ['the amount and the date', { amount: '31.00', booked: daysAgo(3), date: daysAgo(3) }],
      ['the amount and the counterparty', { amount: '31.00', name: 'Mercado Central' }],
      ['the date and the counterparty', { booked: daysAgo(3), date: daysAgo(3), name: 'Mercado Central' }],
    ])('updates the same row when the bank corrects %s', async (_what, correction) => {
      const bank = await linkedBank();
      const original = { amount: '30.00', booked: daysAgo(4), date: daysAgo(4), name: 'Pingo Doce', reference: '1' };
      await sync(bank, [payment(original)]);
      const [before] = await stored(bank);

      const corrected = { ...original, ...correction };
      await sync(bank, [payment(corrected)]);
      await sync(bank, [payment(corrected)]);

      expect(await stored(bank)).toEqual([expect.objectContaining({ amount: -Number(corrected.amount), date: corrected.date, key: before?.key, merchant: corrected.name })]);
    });

    it('books a pending payment under the reused reference without touching the older one', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });

      await sync(bank, [payment({ amount: '12.40', date: daysAgo(4), name: 'Continente', reference: '1' })]);
      await sync(bank, [newer]);

      expect(await stored(bank)).toEqual(both);
    });

    it('stores one row when the bank lists the pending and the booked version together under the reused reference', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });
      const listed = [payment({ amount: '12.40', date: daysAgo(4), name: 'Continente', reference: '1' }), newer];

      await sync(bank, listed);
      await sync(bank, listed);

      expect(await stored(bank)).toEqual(both);
    });

    it('stays deleted when the person deleted the new transaction, and the older one stays as it was', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });
      await sync(bank, [newer]);
      const second = (await stored(bank)).find((row) => row.merchant === 'Continente');
      await db.em().nativeUpdate(Transaction, { transactionKey: second?.key }, { deletedAt: new Date() }, { filters: false });

      await sync(bank, [newer]);
      await sync(bank, [newer]);

      const rows = await db.em().fork().find(Transaction, { accountKey: bank.account, deletedAt: null }, { filters: false });
      expect(rows.map((row) => Number(row.settlementAmount))).toEqual([-30]);
    });

    it('is no reuse when only another household\'s bank gave the reference before', async () => {
      const other = await linkedBank();
      await sync(other, [older], { fetchWindowDays: 30 });
      const bank = await linkedBank();

      await sync(bank, [newer]);

      expect(await stored(bank)).toEqual([both[1]]);
      expect(await stored(other)).toEqual([both[0]]);
      const [row] = await db.em().fork().find(Transaction, { accountKey: bank.account }, { filters: false });
      expect(row?.enableBankingTransactionId).toBe('1');
    });

    it('never retracts the older transaction when the bank cancels another one under its reference', async () => {
      const bank = await linkedBank();
      await sync(bank, [older], { fetchWindowDays: 30 });

      await sync(bank, [{ ...newer, status: 'CNCL' }]);

      expect(await stored(bank)).toEqual([both[0]]);
    });

    it.each(['NOTPROVIDED', 'CARTAO'])('cancels only the payment the bank cancelled when every row has the reference %s', async (reference) => {
      const bank = await linkedBank();
      const row = (name: string, amount: string, age: number) => payment({ amount, booked: daysAgo(age), date: daysAgo(age), name, reference });
      await sync(bank, [row('Continente', '30.00', 20), row('Galp', '8.00', 19), row('Lidl', '5.00', 3)], { fetchWindowDays: 30 });

      await sync(bank, [{ ...row('Continente', '12.40', 3), status: 'CNCL' }]);
      expect((await stored(bank)).map((stored) => stored.status)).toEqual(['BOOKED', 'BOOKED', 'BOOKED']);
      await sync(bank, [{ ...row('Lidl', '5.00', 3), status: 'CNCL' }]);
      expect((await stored(bank)).map((stored) => stored.status)).toEqual(['BOOKED', 'BOOKED', 'EXPIRED']);
    });
  });
});
