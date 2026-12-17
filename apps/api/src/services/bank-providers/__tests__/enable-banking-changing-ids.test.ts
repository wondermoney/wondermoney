import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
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
  status: 'BOOK' | 'CNCL' | 'PDNG';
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
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce', tenantKey: bank.household.tenant }, { partial: true });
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
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce', tenantKey: bank.household.tenant }, { partial: true });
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

  it('stores a second, identical pending listed beside the one its booked version promoted', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
    const [promoted] = await stored(bank.account);

    const result = await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), pendingPurchase({ transaction_id: 'p-2' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);

    expect(result.transactionsCreated).toBe(1);
    expect(await stored(bank.account)).toEqual([
      { amount: -30, deleted: false, key: promoted?.key, status: 'BOOKED' },
      { amount: -30, deleted: false, key: expect.any(Number), status: 'PENDING' },
    ]);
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
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce', tenantKey: bank.household.tenant }, { partial: true });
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
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce', tenantKey: bank.household.tenant }, { partial: true });
    await em.flush();
    const foreign = await addTransaction(em, other, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-foreign', merchant, status: 'BOOKED' });

    await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    const untouched = await db.em().fork().findOneOrFail(Transaction, { transactionKey: foreign.transactionKey }, { filters: false });
    expect(untouched.enableBankingTransactionId).toBe('tx-foreign');
    expect((await stored(bank.account))).toHaveLength(2);
  });

  /** The account's rows with what a user sees of them. */
  async function described(account: Account) {
    const rows = await db.em().fork().find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionStatusKey', 'transactionMerchantKey'] });
    return rows.map((row) => ({ amount: Number(row.settlementAmount), date: new Date(row.transactionDate ?? 0).toISOString().slice(0, 10), deleted: Boolean(row.deletedAt), key: row.transactionKey, merchant: row.transactionMerchantKey?.name, status: row.transactionStatusKey?.name }));
  }

  async function merchantNamed(name: string, household: Household) {
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return merchant;
  }

  it('never rewrites an old row whose transaction_id the bank has given a new transaction', async () => {
    const bank = await linkedBank();
    const landlord = await addTransaction(db.em(), bank.household, { account: bank.account, amount: -500, date: new Date(`${daysAgo(200)}T00:00:00Z`), enableBankingTransactionId: 'tx-7', merchant: await merchantNamed('Landlord', bank.household), status: 'BOOKED' });

    const result = await sync(bank, [bookedPurchase({ creditor: { name: 'Cafe' }, remittance_information: ['CAFE'], transaction_amount: { amount: '4.20', currency: 'EUR' }, transaction_id: 'tx-7' })]);

    expect(result.transactionsCreated).toBe(1);
    expect((await described(bank.account)).map(({ amount, date, key, merchant }) => ({ amount, date, landlord: key === landlord.transactionKey, merchant }))).toEqual([
      { amount: -500, date: daysAgo(200), landlord: true, merchant: 'Landlord' },
      { amount: -4.2, date: daysAgo(1), landlord: false, merchant: 'Cafe' },
    ]);
  });

  it('never retracts an old row whose transaction_id a cancelled transaction now carries', async () => {
    const bank = await linkedBank();
    await addTransaction(db.em(), bank.household, { account: bank.account, amount: -500, date: new Date(`${daysAgo(200)}T00:00:00Z`), enableBankingTransactionId: 'tx-7', merchant: await merchantNamed('Landlord', bank.household), status: 'BOOKED' });

    await sync(bank, [bookedPurchase({ creditor: { name: 'Cafe' }, remittance_information: ['CAFE'], status: 'CNCL', transaction_amount: { amount: '4.20', currency: 'EUR' }, transaction_id: 'tx-7' })]);

    expect(await stored(bank.account)).toEqual([{ amount: -500, deleted: false, key: expect.any(Number), status: 'BOOKED' }]);
  });

  it('matches each row stored before the upgrade to its own transaction when the bank has swapped their transaction_ids', async () => {
    const bank = await linkedBank();
    const lidl = await addTransaction(db.em(), bank.household, { account: bank.account, amount: -12, date: new Date(`${daysAgo(3)}T00:00:00Z`), enableBankingTransactionId: 'p-0', merchant: await merchantNamed('Lidl', bank.household), status: 'BOOKED' });
    const pingoDoce = await addTransaction(db.em(), bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'p-1', merchant: await merchantNamed('Pingo Doce', bank.household), status: 'BOOKED' });

    const result = await sync(bank, [
      bookedPurchase({ transaction_id: 'p-0' }),
      bookedPurchase({ booking_date: daysAgo(3), creditor: { name: 'Lidl' }, remittance_information: ['COMPRA LIDL'], transaction_amount: { amount: '12.00', currency: 'EUR' }, transaction_id: 'p-5', value_date: daysAgo(3) }),
    ]);

    expect(result.transactionsCreated).toBe(0);
    expect((await described(bank.account)).map(({ amount, key, merchant }) => ({ amount, key, merchant }))).toEqual([
      { amount: -12, key: lidl.transactionKey, merchant: 'Lidl' },
      { amount: -30, key: pingoDoce.transactionKey, merchant: 'Pingo Doce' },
    ]);
  });

  it('books a pending in place when the bank keeps its transaction_id and settles a different amount', async () => {
    const bank = await linkedBank();
    const fuel = { creditor: { name: 'GALP' }, remittance_information: ['COMPRA GALP'], transaction_id: 'g-1' };
    await sync(bank, [pendingPurchase({ ...fuel, transaction_amount: { amount: '100.00', currency: 'EUR' } })]);
    const [pending] = await stored(bank.account);

    const result = await sync(bank, [bookedPurchase({ ...fuel, transaction_amount: { amount: '63.50', currency: 'EUR' } })]);

    expect(result.transactionsCreated).toBe(0);
    expect(await stored(bank.account)).toEqual([{ amount: -63.5, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it('books a pending in place when the bank lists it beside its booked version under the same transaction_id', async () => {
    const bank = await linkedBank();
    const fuel = { creditor: { name: 'GALP' }, remittance_information: ['COMPRA GALP'], transaction_id: 'g-1' };
    await sync(bank, [pendingPurchase({ ...fuel, transaction_amount: { amount: '100.00', currency: 'EUR' } })]);
    const [pending] = await stored(bank.account);

    await sync(bank, [pendingPurchase({ ...fuel, transaction_amount: { amount: '100.00', currency: 'EUR' } }), bookedPurchase({ ...fuel, transaction_amount: { amount: '63.50', currency: 'EUR' } })]);
    await sync(bank, [pendingPurchase({ ...fuel, transaction_amount: { amount: '100.00', currency: 'EUR' } }), bookedPurchase({ ...fuel, transaction_amount: { amount: '63.50', currency: 'EUR' } })]);

    expect(await stored(bank.account)).toEqual([{ amount: -63.5, deleted: false, key: pending?.key, status: 'BOOKED' }]);
  });

  it.each([
    ['stored before the upgrade under its transaction_id', 'legacy'],
    ['stored by this version', 'current'],
  ])('keeps a pending the user deleted deleted when it books under the same transaction_id (%s)', async (_label, storedBy) => {
    const bank = await linkedBank();
    if (storedBy === 'legacy') {
      const em = db.em();
      const legacy = await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(2)}T00:00:00Z`), enableBankingTransactionId: 'tx-1', merchant: await merchantNamed('Pingo Doce', bank.household), status: 'PENDING' });
      legacy.deletedAt = new Date();
      await em.flush();
    } else {
      await sync(bank, [pendingPurchase({ transaction_id: 'tx-1' })]);
      const em = db.em().fork();
      const [row] = await em.find(Transaction, { accountKey: bank.account }, { filters: false });
      if (!row) throw new Error('no row stored');
      row.deletedAt = new Date();
      await em.flush();
    }

    const result = await sync(bank, [bookedPurchase({ transaction_id: 'tx-1' })]);

    expect(result.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((row) => row.deleted)).toEqual([true]);
  });

  it('never promotes another merchant\'s pending that shares a generic description', async () => {
    const bank = await linkedBank();
    const continente = pendingPurchase({ creditor: { name: 'Continente' }, remittance_information: ['Card payment'], transaction_amount: { amount: '25.00', currency: 'EUR' }, transaction_id: 'c-1' });
    await sync(bank, [continente]);
    const [pending] = await described(bank.account);

    const result = await sync(bank, [continente, bookedPurchase({ creditor: { name: 'Lidl' }, remittance_information: ['Card payment'], transaction_amount: { amount: '23.10', currency: 'EUR' }, transaction_id: 'l-1' })]);

    expect(result.transactionsCreated).toBe(1);
    expect((await described(bank.account)).map(({ amount, key, merchant, status }) => ({ amount, key, merchant, status }))).toEqual([
      { amount: -25, key: pending?.key, merchant: 'Continente', status: 'PENDING' },
      { amount: -23.1, key: expect.any(Number), merchant: 'Lidl', status: 'BOOKED' },
    ]);
  });

  it('never promotes the pending of a merchant whose name contains the booked row\'s', async () => {
    const bank = await linkedBank();
    const uberEats = { creditor: { name: 'Uber Eats' }, remittance_information: ['Uber Eats order'], transaction_amount: { amount: '12.30', currency: 'EUR' } };
    await sync(bank, [pendingPurchase({ ...uberEats, transaction_id: 'u-1' })]);
    const [pending] = await described(bank.account);

    await sync(bank, [pendingPurchase({ ...uberEats, transaction_id: 'u-2' }), bookedPurchase({ creditor: { name: 'Uber' }, remittance_information: ['Uber trip'], transaction_amount: { amount: '12.30', currency: 'EUR' }, transaction_id: 'u-3' })]);

    expect((await described(bank.account)).map(({ key, merchant, status }) => ({ key, merchant, status }))).toEqual([
      { key: pending?.key, merchant: 'Uber Eats', status: 'PENDING' },
      { key: expect.any(Number), merchant: 'Uber', status: 'BOOKED' },
    ]);
  });

  it('never books a pending as another merchant\'s row that the bank gave its old transaction_id', async () => {
    const bank = await linkedBank();
    await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
    const [pending] = await described(bank.account);

    const result = await sync(bank, [bookedPurchase({ creditor: { name: 'Lidl' }, remittance_information: ['COMPRA LIDL'], transaction_amount: { amount: '12.00', currency: 'EUR' }, transaction_id: 'p-0' })]);

    expect(result.transactionsCreated).toBe(1);
    expect((await described(bank.account)).map(({ amount, key, merchant }) => ({ amount, key, merchant }))).toEqual([
      { amount: -30, key: pending?.key, merchant: 'Pingo Doce' },
      { amount: -12, key: expect.any(Number), merchant: 'Lidl' },
    ]);
  });

  it('keeps a row the user deleted deleted when the bank changes its transaction_id', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Pingo Doce', tenantKey: bank.household.tenant }, { partial: true });
    await em.flush();
    const legacy = await addTransaction(em, bank.household, { account: bank.account, amount: -30, date: new Date(`${daysAgo(1)}T00:00:00Z`), enableBankingTransactionId: 'tx-v1', merchant, status: 'BOOKED' });
    legacy.deletedAt = new Date();
    await em.flush();

    const result = await sync(bank, [bookedPurchase({ transaction_id: 'tx-v2' })]);

    expect(result.transactionsCreated).toBe(0);
    expect((await stored(bank.account)).map((stored) => stored.deleted)).toEqual([true]);
  });

  it('keeps each of two identical purchases stored before the upgrade on its own day when the bank swaps their positional transaction_ids', async () => {
    const bank = await linkedBank();
    const cafe = await merchantNamed('Cafe Central', bank.household);
    const coffee = { creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL'], transaction_amount: { amount: '1.20', currency: 'EUR' } };
    // Stored under the transaction_id each had then: the bank numbers its rows by position.
    const monday = await addTransaction(db.em(), bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(3)}T00:00:00Z`), enableBankingTransactionId: 'p-0', merchant: cafe, status: 'BOOKED' });
    const tuesday = await addTransaction(db.em(), bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(2)}T00:00:00Z`), enableBankingTransactionId: 'p-1', merchant: cafe, status: 'BOOKED' });

    const result = await sync(bank, [
      bookedPurchase({ ...coffee, booking_date: daysAgo(2), transaction_id: 'p-0', value_date: daysAgo(2) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(3), transaction_id: 'p-1', value_date: daysAgo(3) }),
    ]);

    expect(result.transactionsCreated).toBe(0);
    expect((await described(bank.account)).map(({ date, key }) => ({ date, key }))).toEqual([
      { date: daysAgo(3), key: monday.transactionKey },
      { date: daysAgo(2), key: tuesday.transactionKey },
    ]);
  });

  it.each([
    ['under the older row\'s positional transaction_id', 'p-0'],
    ['under a brand-new transaction_id', 'tx-new'],
  ])('stores a new identical purchase listed first as a new row and keeps the older stored row\'s date, category and notes (%s)', async (_label, newTransactionId) => {
    const bank = await linkedBank();
    const em = db.em();
    const cafe = await merchantNamed('Cafe Central', bank.household);
    const coffee = { creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL'], transaction_amount: { amount: '1.20', currency: 'EUR' } };
    const monday = await addTransaction(em, bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(3)}T00:00:00Z`), enableBankingTransactionId: 'p-0', merchant: cafe, status: 'BOOKED' });
    const category = await addCategory(em, bank.household, 'Coffee');
    em.create(AppuserTransactionCategory, { appuserKey: bank.household.appuser, categoryKey: category, source: Source.USER, transactionKey: monday }, { partial: true });
    monday.notes = 'Monday morning coffee';
    await em.flush();

    const result = await sync(bank, [
      bookedPurchase({ ...coffee, booking_date: daysAgo(1), transaction_id: newTransactionId, value_date: daysAgo(1) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(3), transaction_id: 'p-1', value_date: daysAgo(3) }),
    ]);

    expect(result.transactionsCreated).toBe(1);
    const fresh = db.em().fork();
    const rows = await fresh.find(Transaction, { accountKey: bank.account }, { filters: false, orderBy: { transactionKey: 'ASC' } });
    expect(rows.map((row) => ({ date: new Date(row.transactionDate ?? 0).toISOString().slice(0, 10), isMonday: row.transactionKey === monday.transactionKey, notes: row.notes ?? null }))).toEqual([
      { date: daysAgo(3), isMonday: true, notes: 'Monday morning coffee' },
      { date: daysAgo(1), isMonday: false, notes: null },
    ]);
    const categories = await fresh.find(AppuserTransactionCategory, { deletedAt: null }, { filters: false });
    expect(categories.map((link) => [link.transactionKey.transactionKey, link.categoryKey.categoryKey])).toEqual([[monday.transactionKey, category.categoryKey]]);
  });

  it('keeps each older stored lookalike on its own day when a new lookalike shifts every positional id', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const cafe = await merchantNamed('Cafe Central', bank.household);
    const coffee = { creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL'], transaction_amount: { amount: '1.20', currency: 'EUR' } };
    const monday = await addTransaction(em, bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(3)}T00:00:00Z`), enableBankingTransactionId: 'p-0', merchant: cafe, status: 'BOOKED' });
    const tuesday = await addTransaction(em, bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(2)}T00:00:00Z`), enableBankingTransactionId: 'p-1', merchant: cafe, status: 'BOOKED' });
    monday.notes = 'Monday';
    tuesday.notes = 'Tuesday';
    await em.flush();

    const result = await sync(bank, [
      bookedPurchase({ ...coffee, booking_date: daysAgo(1), transaction_id: 'p-0', value_date: daysAgo(1) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(2), transaction_id: 'p-1', value_date: daysAgo(2) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(3), transaction_id: 'p-2', value_date: daysAgo(3) }),
    ]);

    expect(result.transactionsCreated).toBe(1);
    const rows = await db.em().fork().find(Transaction, { accountKey: bank.account }, { filters: false, orderBy: { transactionKey: 'ASC' } });
    expect(rows.map((row) => ({ date: new Date(row.transactionDate ?? 0).toISOString().slice(0, 10), key: row.transactionKey, notes: row.notes ?? null }))).toEqual([
      { date: daysAgo(3), key: monday.transactionKey, notes: 'Monday' },
      { date: daysAgo(2), key: tuesday.transactionKey, notes: 'Tuesday' },
      { date: daysAgo(1), key: expect.any(Number), notes: null },
    ]);
  });

  it('promotes a newer pending instead of mistaking it for an older identical booked row listed under its positional id', async () => {
    const bank = await linkedBank();
    const em = db.em();
    const cafe = await merchantNamed('Cafe Central', bank.household);
    const coffee = { creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL'], transaction_amount: { amount: '1.20', currency: 'EUR' } };
    const monday = await addTransaction(em, bank.household, { account: bank.account, amount: -1.2, date: new Date(`${daysAgo(3)}T00:00:00Z`), enableBankingTransactionId: 'p-0', merchant: cafe, status: 'BOOKED' });
    monday.notes = 'Monday';
    await em.flush();
    await sync(bank, [
      pendingPurchase({ ...coffee, transaction_id: 'pend-1', value_date: daysAgo(1) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(3), transaction_id: 'p-0', value_date: daysAgo(3) }),
    ]);
    // Reset Monday back to its legacy positional id to simulate the first sync after the id upgrade.
    await db.em().fork().nativeUpdate(Transaction, { transactionKey: monday.transactionKey }, { enableBankingTransactionId: 'p-0' }, { filters: false });
    const [mondayBefore, pendingBefore] = await described(bank.account);
    expect(pendingBefore?.status).toBe('PENDING');

    const result = await sync(bank, [
      bookedPurchase({ ...coffee, booking_date: daysAgo(1), transaction_id: 'p-0', value_date: daysAgo(1) }),
      bookedPurchase({ ...coffee, booking_date: daysAgo(3), transaction_id: 'p-1', value_date: daysAgo(3) }),
    ]);

    expect(result.transactionsCreated).toBe(0);
    expect((await described(bank.account)).map(({ date, key, status }) => ({ date, key, status }))).toEqual([
      { date: daysAgo(3), key: mondayBefore?.key, status: 'BOOKED' },
      { date: daysAgo(1), key: pendingBefore?.key, status: 'BOOKED' },
    ]);
  });

  describe('pending and booked versions of one purchase', () => {
    it.each([
      ['7-Eleven', 'Eleven'],
      ['24 Horas', 'Horas'],
      ['C&A', 'A&D'],
    ])('never books the pending of "%s" as a purchase at "%s" of the same amount', async (pendingCreditor, bookedCreditor) => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ creditor: { name: pendingCreditor }, remittance_information: [pendingCreditor.toUpperCase()], transaction_amount: { amount: '4.50', currency: 'EUR' }, transaction_id: 'x-1' })]);
      const [pending] = await described(bank.account);

      const result = await sync(bank, [bookedPurchase({ creditor: { name: bookedCreditor }, remittance_information: [bookedCreditor.toUpperCase()], transaction_amount: { amount: '4.50', currency: 'EUR' }, transaction_id: 'y-1' })]);

      expect(result.transactionsCreated).toBe(1);
      expect((await described(bank.account)).map(({ key, merchant, status }) => ({ key, merchant, status }))).toEqual([
        { key: pending?.key, merchant: pendingCreditor, status: 'PENDING' },
        { key: expect.any(Number), merchant: bookedCreditor, status: 'BOOKED' },
      ]);
    });

    it('books a pending without a creditor in place when it settles lower under the same transaction_id', async () => {
      const bank = await linkedBank();
      // A fuel pre-authorisation: the bank names no creditor while it is pending.
      await sync(bank, [pendingPurchase({ creditor: undefined, remittance_information: ['COMPRA 4321 GALP LISBOA'], transaction_amount: { amount: '100.00', currency: 'EUR' }, transaction_id: 'g-1' })]);
      const [pending] = await described(bank.account);

      const result = await sync(bank, [bookedPurchase({ creditor: { name: 'GALP' }, remittance_information: ['GALP LISBOA 4321'], transaction_amount: { amount: '63.50', currency: 'EUR' }, transaction_id: 'g-1' })]);

      expect(result.transactionsCreated).toBe(0);
      expect((await described(bank.account)).map(({ amount, key, merchant, status }) => ({ amount, key, merchant, status }))).toEqual([
        { amount: -63.5, key: pending?.key, merchant: 'GALP', status: 'BOOKED' },
      ]);
    });

    it('never books a pending without a creditor as another merchant\'s row that the bank gave its transaction_id', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ creditor: undefined, remittance_information: ['COMPRA 4321 GALP LISBOA'], transaction_amount: { amount: '100.00', currency: 'EUR' }, transaction_id: 'g-1' })]);
      const [pending] = await described(bank.account);

      const result = await sync(bank, [bookedPurchase({ creditor: { name: 'Lidl' }, remittance_information: ['LIDL LISBOA'], transaction_amount: { amount: '12.00', currency: 'EUR' }, transaction_id: 'g-1' })]);

      expect(result.transactionsCreated).toBe(1);
      expect((await described(bank.account)).map(({ amount, key, status }) => ({ amount, key, status }))).toEqual([
        { amount: -100, key: pending?.key, status: 'PENDING' },
        { amount: -12, key: expect.any(Number), status: 'BOOKED' },
      ]);
    });

    it('does not store a promoted pending again on the later syncs that still list it beside its booked version', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
      const [pending] = await stored(bank.account);
      await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);

      const later = [
        await sync(bank, [pendingPurchase({ transaction_id: 'p-2' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-1' })]),
        await sync(bank, [pendingPurchase({ transaction_id: 'p-3' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-2' })]),
      ];

      expect(later.map((result) => result.transactionsCreated)).toEqual([0, 0]);
      expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
    });

    it.each([
      ['MBWAY 912345678 JOAO SILVA', 'Joao Silva'],
      ['MB WAY 912345678 JOAO SILVA', 'Joao Silva'],
      ['PAG SERV 21312 EDP COMERCIAL', 'EDP Comercial'],
    ])('books a pending the bank listed only as "%s" when its booked version names "%s"', async (line, creditor) => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ creditor: undefined, remittance_information: [line], transaction_amount: { amount: '20.00', currency: 'EUR' }, transaction_id: 'x-1' })]);
      const [pending] = await described(bank.account);

      const result = await sync(bank, [bookedPurchase({ creditor: { name: creditor }, remittance_information: [creditor.toUpperCase()], transaction_amount: { amount: '20.00', currency: 'EUR' }, transaction_id: 'y-1' })]);

      expect(result.transactionsCreated).toBe(0);
      expect((await described(bank.account)).map(({ key, merchant, status }) => ({ key, merchant, status }))).toEqual([{ key: pending?.key, merchant: creditor, status: 'BOOKED' }]);
    });

    it('never books a pending without a creditor as a higher amount under its transaction_id', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ creditor: undefined, remittance_information: ['COMPRA 4321 GALP LISBOA'], transaction_amount: { amount: '30.00', currency: 'EUR' }, transaction_id: 'g-1' })]);
      const [pending] = await described(bank.account);

      const result = await sync(bank, [bookedPurchase({ creditor: { name: 'GALP' }, remittance_information: ['GALP LISBOA 4321'], transaction_amount: { amount: '45.00', currency: 'EUR' }, transaction_id: 'g-1' })]);

      expect(result.transactionsCreated).toBe(1);
      expect((await described(bank.account)).map(({ amount, key, status }) => ({ amount, key, status }))).toEqual([
        { amount: -30, key: pending?.key, status: 'PENDING' },
        { amount: -45, key: expect.any(Number), status: 'BOOKED' },
      ]);
    });

    it('stores a promoted pending the bank still lists once the promotion is older than the pending grace', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
      await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);
      const em = db.em().fork();
      const promotions = await em.find(TransactionAuditLog, { eventType: TransactionAuditEventType.PENDING_PROMOTED });
      for (const promotion of promotions) promotion.createdAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      await em.flush();

      const result = await sync(bank, [pendingPurchase({ transaction_id: 'p-2' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-1' })]);

      expect(promotions).toHaveLength(1);
      expect(result.transactionsCreated).toBe(1);
    });

    it('holds back a second identical purchase on the same day while it is pending beside the first one\'s booked version, and stores it once it books', async () => {
      const bank = await linkedBank();
      const fare = { creditor: undefined, remittance_information: ['COMPRA METRO LISBOA'], transaction_amount: { amount: '1.80', currency: 'EUR' }, value_date: daysAgo(0) };
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' })]);
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-1' }), bookedPurchase({ ...fare, booking_date: daysAgo(0), entry_reference: 'ER-1', transaction_id: 'b-0' })]);

      // The first fare's pending has left the feed; the second fare, the same day and amount, is pending.
      // It reads exactly as the first fare's pending did, so it is taken for it until it books.
      const whilePending = await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' }), bookedPurchase({ ...fare, booking_date: daysAgo(0), entry_reference: 'ER-1', transaction_id: 'b-0' })]);
      const booked = await sync(bank, [bookedPurchase({ ...fare, booking_date: daysAgo(0), entry_reference: 'ER-1', transaction_id: 'b-0' }), bookedPurchase({ ...fare, booking_date: daysAgo(0), entry_reference: 'ER-2', transaction_id: 'b-1' })]);

      expect([whilePending.transactionsCreated, booked.transactionsCreated]).toEqual([0, 1]);
      expect((await stored(bank.account)).map(({ amount, status }) => ({ amount, status }))).toEqual([
        { amount: -1.8, status: 'BOOKED' },
        { amount: -1.8, status: 'BOOKED' },
      ]);
    });

    it('keeps a second identical purchase on the same day visible as pending once it is listed alone', async () => {
      const bank = await linkedBank();
      const fare = { creditor: undefined, remittance_information: ['COMPRA METRO LISBOA'], transaction_amount: { amount: '1.80', currency: 'EUR' }, value_date: daysAgo(0) };
      const firstBooked = bookedPurchase({ ...fare, booking_date: daysAgo(0), entry_reference: 'ER-1', transaction_id: 'b-0' });
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' })]);
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' }), firstBooked]);
      // The second fare is listed beside the first one's leftover pending, so it is stored as its twin.
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' }), pendingPurchase({ ...fare, transaction_id: 'p-1' }), firstBooked]);

      // The leftover leaves the feed: the second fare is now listed alone, reading as the first one's pending did.
      await sync(bank, [pendingPurchase({ ...fare, transaction_id: 'p-0' }), firstBooked]);

      const rows = (await stored(bank.account)).filter((row) => row.status !== 'EXPIRED');
      expect(rows.map(({ amount, status }) => ({ amount, status }))).toEqual([
        { amount: -1.8, status: 'BOOKED' },
        { amount: -1.8, status: 'PENDING' },
      ]);
    });

    it('does not store a promoted pending without an entry_reference again while the bank still lists it', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
      const [pending] = await stored(bank.account);
      await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), bookedPurchase({ transaction_id: 'b-0' })]);

      const result = await sync(bank, [pendingPurchase({ transaction_id: 'p-2' }), bookedPurchase({ transaction_id: 'b-1' })]);

      expect(result.transactionsCreated).toBe(0);
      expect(await stored(bank.account)).toEqual([{ amount: -30, deleted: false, key: pending?.key, status: 'BOOKED' }]);
    });

    it('stores a new purchase like a promoted one, listed beside that one\'s booked version', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ transaction_id: 'p-0' })]);
      const [promoted] = await stored(bank.account);
      await sync(bank, [pendingPurchase({ transaction_id: 'p-1' }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-0' })]);

      // The next day's purchase at the same shop, for the same amount.
      const result = await sync(bank, [pendingPurchase({ transaction_id: 'p-2', value_date: daysAgo(0) }), bookedPurchase({ entry_reference: 'ER-1', transaction_id: 'b-1' })]);

      expect(result.transactionsCreated).toBe(1);
      expect(await stored(bank.account)).toEqual([
        { amount: -30, deleted: false, key: promoted?.key, status: 'BOOKED' },
        { amount: -30, deleted: false, key: expect.any(Number), status: 'PENDING' },
      ]);
    });
  });

  describe('a row a person renamed', () => {
    /** The person gives the account's only row a merchant of their own. */
    async function renameByPerson(account: Account, name: string) {
      const em = db.em().fork();
      const [row] = await em.find(Transaction, { accountKey: account }, { filters: false });
      if (!row) throw new Error('no row stored');
      row.transactionMerchantKey = em.create(TransactionMerchant, { name, normalizedName: name.toLowerCase(), tenantKey: row.tenantKey }, { partial: true });
      row.merchantEditedByUser = true;
      await em.flush();
    }

    it('keeps a renamed pending as one row when the bank re-sends it under a new transaction_id and other text', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ remittance_information: ['CARD 4321 PURCHASE'], transaction_id: 'p-0' })]);
      await renameByPerson(bank.account, 'Weekly shop');

      const result = await sync(bank, [pendingPurchase({ remittance_information: ['PAGAMENTO CARTAO 4321'], transaction_id: 'p-1' })]);

      expect(result.transactionsCreated).toBe(0);
      expect((await described(bank.account)).map(({ merchant, status }) => ({ merchant, status }))).toEqual([{ merchant: 'Weekly shop', status: 'PENDING' }]);
    });

    it('books a renamed pending in place when the bank keeps its transaction_id, settles lower and words it otherwise', async () => {
      const bank = await linkedBank();
      await sync(bank, [pendingPurchase({ creditor: { name: 'GALP' }, remittance_information: ['PRE-AUTH 4321'], transaction_amount: { amount: '100.00', currency: 'EUR' }, transaction_id: 'g-1' })]);
      const [pending] = await described(bank.account);
      await renameByPerson(bank.account, 'Car fuel');

      const result = await sync(bank, [bookedPurchase({ creditor: { name: 'GALP' }, remittance_information: ['POS 4321 SETTLED'], transaction_amount: { amount: '63.50', currency: 'EUR' }, transaction_id: 'g-1' })]);

      expect(result.transactionsCreated).toBe(0);
      expect((await described(bank.account)).map(({ amount, key, merchant, status }) => ({ amount, key, merchant, status }))).toEqual([
        { amount: -63.5, key: pending?.key, merchant: 'Car fuel', status: 'BOOKED' },
      ]);
    });
  });
});
