import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import logger from '@utils/logger';

import { EnableBankingProvider } from '../enable-banking.provider';

/*
 * Enable Banking documents `transaction_id` as an id that "may change if the list of transactions is
 * retrieved again"; only `entry_reference` is a stable identity, and many banks assign it at booking.
 * These tests feed the real provider, adapter and sync Enable Banking's own row shapes through a
 * stubbed client (never the network) and check that a transaction is stored once however its
 * `transaction_id` moves between fetches.
 */

const ACCOUNT_UID = 'eb-account-ids';

interface RawRow {
  booking_date?: string;
  credit_debit_indicator: 'CRDT' | 'DBIT';
  creditor?: { name?: string };
  debtor?: { name?: string };
  entry_reference?: string;
  remittance_information?: string[];
  status: 'BOOK' | 'PDNG';
  transaction_amount: { amount: string; currency: string };
  transaction_date?: string;
  transaction_id?: string;
  value_date?: string;
}

/** An ISO day `n` days before today, so pendings stay inside their grace window and every row inside the fetch window. */
function daysAgo(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

/** The −30 € card purchase at Pingo Doce, as the bank lists it while it is pending. */
const pendingPurchase = (overrides: Partial<RawRow> = {}): RawRow => ({
  credit_debit_indicator: 'DBIT',
  creditor: { name: 'Pingo Doce' },
  remittance_information: ['COMPRA 4321 PINGO DOCE LISBOA'],
  status: 'PDNG',
  transaction_amount: { amount: '30.00', currency: 'EUR' },
  value_date: daysAgo(2),
  ...overrides,
});

/** The same purchase once booked. */
const bookedPurchase = (overrides: Partial<RawRow> = {}): RawRow => ({
  booking_date: daysAgo(1),
  credit_debit_indicator: 'DBIT',
  creditor: { name: 'Pingo Doce' },
  remittance_information: ['COMPRA 4321 PINGO DOCE LISBOA'],
  status: 'BOOK',
  transaction_amount: { amount: '30.00', currency: 'EUR' },
  value_date: daysAgo(2),
  ...overrides,
});

describe('an Enable Banking transaction whose transaction_id changes between fetches', () => {
  const db = useTestDatabase();
  let feed: RawRow[] = [];
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: [] }),
    getAccountTransactions: () => Promise.resolve({ transactions: feed }),
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });

  async function linkedBank() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const connection = em.create(BankConnection, { accessValidUntil: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, externalId: 'session-ids', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBankingConnection = em.create(EnableBankingConnection, { accessValidUntil: connection.accessValidUntil, appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: 'session-ids', state: 'state-ids', status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const account = em.create(Account, { accountId: ACCOUNT_UID, accountName: 'Checking', accountOwnerAppuserKey: household.appuser, balance: 1000, bankConnectionKey: connection, closed: false, currencyKey: household.currency, enableBankingConnectionKey: enableBankingConnection, isPrivate: false, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return { account, connection, household };
  }

  async function sync(bank: { connection: BankConnection; household: Household }, rows: RawRow[]) {
    feed = rows;
    return accountInitialSyncTransactionService.syncTransactionsForRequisition({
      connection: { appuserId: bank.household.appuser.appuserKey, bankConnectionKey: bank.connection.bankConnectionKey, externalId: 'session-ids', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: bank.household.tenant.tenantKey },
      fetchWindowDays: 30,
    }, { em: db.em().fork(), provider });
  }

  /** The account's rows, deleted ones included, oldest first. */
  async function stored(account: Account) {
    const rows = await db.em().fork().find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionStatusKey'] });
    return rows.map((row) => ({ amount: Number(row.settlementAmount), deleted: Boolean(row.deletedAt), key: row.transactionKey, status: row.transactionStatusKey?.name }));
  }

  it('keeps a pending as one row while its transaction_id changes on every sync, and books that row', async () => {
    const bank = await linkedBank();

    await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
    await sync(bank, [pendingPurchase({ transaction_id: 'p-1' })]);
    await sync(bank, [pendingPurchase({ transaction_id: 'p-2' })]);
    const [pending, ...others] = await stored(bank.account);
    expect(others).toEqual([]);
    expect(pending).toMatchObject({ amount: -30, status: 'PENDING' });

    await sync(bank, [bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);

    expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('keeps a pending as one row when the bank also moves its date on every sync', async () => {
    const bank = await linkedBank();

    await sync(bank, [pendingPurchase({ booking_date: daysAgo(2), transaction_id: 'p-0' })]);
    await sync(bank, [pendingPurchase({ booking_date: daysAgo(1), transaction_id: 'p-1' })]);
    await sync(bank, [pendingPurchase({ booking_date: daysAgo(0), transaction_id: 'p-2' })]);

    expect((await stored(bank.account)).map((row) => row.status)).toEqual(['PENDING']);
  });

  it('books the pending when the booked version carries no entry_reference either', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
    await sync(bank, [pendingPurchase({ transaction_id: 'p-1' })]);
    const [pending] = await stored(bank.account);

    await sync(bank, [bookedPurchase({ transaction_id: 'b-0' })]);
    await sync(bank, [bookedPurchase({ transaction_id: 'b-1' })]);

    expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('keeps a booked row fetched under two transaction_ids as one row', async () => {
    const bank = await linkedBank();

    const first = await sync(bank, [bookedPurchase({ transaction_id: 'tx-v1' })]);
    const second = await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    expect(first.transactionsCreated).toBe(1);
    expect(second.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((row) => row.status)).toEqual(['BOOKED']);
  });

  it('re-keys a row an earlier version stored under its transaction_id instead of storing it again', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce' }, { partial: true });
    await em.flush();
    const legacy = await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-v1', merchant, status: 'BOOKED' });

    // The first sync after the upgrade still sees the old transaction_id, the next a new one.
    await sync(bank, [bookedPurchase({ transaction_id: 'tx-v1' })]);
    await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    expect((await stored(bank.account)).map((row) => row.key)).toEqual([legacy.transactionKey]);
    const rekeyed = await db.em().fork().findOneOrFail(Transaction, { transactionKey: legacy.transactionKey }, { filters: false });
    expect(rekeyed.enableBankingTransactionId).not.toBe('tx-v1');
  });

  it('finds a row an earlier version stored under a transaction_id the bank has since changed', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce' }, { partial: true });
    await em.flush();
    const legacy = await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-v1', merchant, status: 'BOOKED' });

    const result = await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    expect(result.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((row) => row.key)).toEqual([legacy.transactionKey]);
  });

  it('promotes a pending without a creditor name when its booked version names the merchant', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ creditor: undefined, transaction_id: 'p-0' })]);
    const [pending] = await stored(bank.account);

    await sync(bank, [bookedPurchase({ entry_reference: 'ER-1', remittance_information: ['PINGO DOCE LISBOA 4321'], transaction_id: 'b-0' })]);

    expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('stores every row whose ids are empty strings', async () => {
    const bank = await linkedBank();
    const blank = { entry_reference: '', transaction_id: '' };
    const rows: RawRow[] = [
      bookedPurchase({ ...blank, transaction_amount: { amount: '5.00', currency: 'EUR' } }),
      bookedPurchase({ ...blank, transaction_amount: { amount: '7.00', currency: 'EUR' } }),
      bookedPurchase({ ...blank, credit_debit_indicator: 'CRDT', creditor: undefined, debtor: { name: 'Employer' }, remittance_information: ['SALARY'], transaction_amount: { amount: '900.00', currency: 'EUR' } }),
    ];

    const first = await sync(bank, rows);
    const second = await sync(bank, rows);

    expect(first).toMatchObject({ transactionsCreated: 3, transactionsFailed: 0, transactionsSkipped: 0 });
    expect(second.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((row) => row.amount).sort((a, b) => a - b)).toEqual([-7, -5, 900]);
  });

  it('stores both transactions when one fetch reuses an entry_reference for different content, and says so', async () => {
    const bank = await linkedBank();
    const warn = vi.spyOn(logger, 'warn');
    const rows: RawRow[] = [
      bookedPurchase({ entry_reference: 'ER-REUSED', transaction_id: 'a' }),
      bookedPurchase({ creditor: { name: 'Continente' }, entry_reference: 'ER-REUSED', remittance_information: ['COMPRA CONTINENTE'], transaction_amount: { amount: '12.40', currency: 'EUR' }, transaction_id: 'b' }),
    ];

    await sync(bank, rows);
    await sync(bank, [...rows].reverse());

    expect((await stored(bank.account)).map((row) => row.amount).sort((a, b) => a - b)).toEqual([-30, -12.4]);
    expect(warn.mock.calls.some(([, message]) => typeof message === 'string' && /entry_reference/i.test(message))).toBe(true);
    warn.mockRestore();
  });

  it('does not store a pending again in the sync where the booked version it is listed beside promoted it', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
    const [pending] = await stored(bank.account);

    const result = await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);

    expect(result.transactionsCreated).toBe(0);
    expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('does not store a re-dated pending again in the sync where its booked version promoted it', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ booking_date: daysAgo(2), transaction_id: 'p-0' })]);
    const [pending] = await stored(bank.account);

    await sync(bank, [pendingPurchase({ booking_date: daysAgo(1), transaction_id: 'p-1' }), bookedPurchase({ transaction_id: 'b-0' })]);

    expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('keeps two identical purchases on different days apart while their transaction_ids change', async () => {
    const bank = await linkedBank();
    const monday = bookedPurchase({ booking_date: daysAgo(3), value_date: daysAgo(3) });
    const tuesday = bookedPurchase({ booking_date: daysAgo(2), value_date: daysAgo(2) });

    await sync(bank, [{ ...monday, transaction_id: 'm-1' }]);
    const [mondayRow] = await stored(bank.account);
    await sync(bank, [{ ...tuesday, transaction_id: 't-1' }, { ...monday, transaction_id: 'm-2' }]);
    await sync(bank, [{ ...tuesday, transaction_id: 't-2' }, { ...monday, transaction_id: 'm-3' }]);

    // Each row stays the purchase it was stored as: Monday's row (and whatever the user set on it) is never Tuesday's.
    const rows = await db.em().fork().find(Transaction, { accountKey: bank.account }, { filters: false, orderBy: { transactionKey: 'ASC' } });
    expect(rows.map((row) => [row.transactionKey === mondayRow?.key, new Date(row.transactionDate ?? 0).toISOString().slice(0, 10)])).toEqual([[true, daysAgo(3)], [false, daysAgo(2)]]);
  });

  it('stores a new purchase like one the fetch no longer covers as a new transaction', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce' }, { partial: true });
    await em.flush();
    // Before this sync's window: the bank no longer lists it, so a like purchase is not it.
    await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(31)}T00:00:00Z`), enableBankingTransactionId: 'old-purchase', merchant, status: 'BOOKED' });

    const result = await sync(bank, [bookedPurchase({ booking_date: daysAgo(28), transaction_id: 'new', value_date: daysAgo(28) })]);

    expect(result.transactionsCreated).toBe(1);
    expect((await stored(bank.account)).map((row) => row.status)).toEqual(['BOOKED', 'BOOKED']);
  });

  it('never takes over a row of another household on the account', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const other = await seedHousehold(em);
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce' }, { partial: true });
    await em.flush();
    const foreign = await addTransaction(em, other, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-foreign', merchant, status: 'BOOKED' });

    await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    const untouched = await db.em().fork().findOneOrFail(Transaction, { transactionKey: foreign.transactionKey }, { filters: false });
    expect(untouched.enableBankingTransactionId).toBe('tx-foreign');
    expect((await stored(bank.account))).toHaveLength(2);
  });

  it('keeps a row the user deleted deleted when the bank changes its transaction_id', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce' }, { partial: true });
    await em.flush();
    const legacy = await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-v1', merchant, status: 'BOOKED' });
    legacy.deletedAt = new Date();
    await em.flush();

    const result = await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    expect(result.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((stored) => stored.deleted)).toEqual([true]);
  });
});
