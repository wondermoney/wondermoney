import { createHash } from 'node:crypto';

import { RequestContext } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService, { type BankSyncTransaction, enableBankingTransactionIdFor, withStableIdOccurrences } from '@service/account/account-initial-sync-transaction.service';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';

import { EnableBankingProvider } from '../enable-banking.provider';
import type { BankAccountsResult, BankConnectionRef } from '../types';

/*
 * Renewing a bank consent starts a new Enable Banking session, and the bank gives every account a new
 * `uid`. The reconnect keeps the account row (`createInitialEnableBankingAccounts`), and the sync that
 * follows fetches up to a year of history again. Every transaction must still be stored once: those
 * the bank identifies with an `entry_reference`, and those it sends without one, which the sync keys on
 * a hash of their content. These tests feed the real link, provider, adapter and sync Enable Banking's
 * own shapes through a stubbed client, never the network.
 */

const IBAN = 'PT50000201231234567890154';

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

function daysAgo(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

const coffee = (): RawRow => ({ booking_date: daysAgo(6), credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '3.50', currency: 'EUR' }, value_date: daysAgo(6) });

/** The checking account's feed: two identical coffees, a salary with an `entry_reference`, a pending purchase, and a row with no names at all. */
const checkingFeed = (): RawRow[] => [
  coffee(),
  coffee(),
  { booking_date: daysAgo(10), credit_debit_indicator: 'CRDT', debtor: { name: 'Employer' }, entry_reference: 'ER-SALARY', remittance_information: ['SALARY'], status: 'BOOK', transaction_amount: { amount: '1500.00', currency: 'EUR' }, value_date: daysAgo(10) },
  { credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA PINGO DOCE'], status: 'PDNG', transaction_amount: { amount: '30.00', currency: 'EUR' }, value_date: daysAgo(1) },
  { booking_date: daysAgo(12), credit_debit_indicator: 'DBIT', status: 'BOOK', transaction_amount: { amount: '2.00', currency: 'EUR' }, value_date: daysAgo(12) },
];

/** The card's feed: purchases dated by `transaction_date`, none with an id. */
const cardFeed = (): RawRow[] => [
  { booking_date: daysAgo(3), credit_debit_indicator: 'DBIT', creditor: { name: 'Netflix' }, remittance_information: ['NETFLIX.COM'], status: 'BOOK', transaction_amount: { amount: '12.99', currency: 'EUR' }, transaction_date: daysAgo(4) },
  { booking_date: daysAgo(8), credit_debit_indicator: 'DBIT', creditor: { name: 'Continente' }, remittance_information: ['CONTINENTE'], status: 'BOOK', transaction_amount: { amount: '54.20', currency: 'EUR' }, transaction_date: daysAgo(9) },
];

describe('syncing an Enable Banking bank after a reconnect gave its accounts new uids', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  /** What the stubbed bank answers per account `uid`. */
  let feeds: Record<string, RawRow[]> = {};
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: [] }),
    getAccountTransactions: (accountId: string) => Promise.resolve({ transactions: feeds[accountId] ?? [] }),
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });
  let sequence = 0;

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    if (!(await em.findOne(AccountType, { description: 'CREDIT_CARD' }))) em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    return household;
  }

  /** Links (or relinks) the bank with a fresh session holding these accounts, as the callback does. */
  async function link(household: Household, sessionAccounts: unknown[]) {
    sequence += 1;
    const em = db.em();
    const accessValidUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: household.appuser, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBankingConnection = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await createInitialEnableBankingAccounts(em, enableBankingConnection, sessionAccounts);
    return { connection, enableBankingConnection, household };
  }

  function refOf(bank: { connection: BankConnection; household: Household }): BankConnectionRef {
    return { appuserId: bank.household.appuser.appuserKey, bankConnectionKey: bank.connection.bankConnectionKey, externalId: bank.connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: bank.household.tenant.tenantKey };
  }

  async function sync(bank: { connection: BankConnection; household: Household }) {
    return accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(bank), fetchWindowDays: 365 }, { em: db.em().fork(), provider });
  }

  /** The household's bank accounts, and each one's transactions (deleted ones included) by key. */
  async function snapshot(household: Household) {
    const em = db.em().fork();
    const accounts = await em.find(Account, { accountId: { $ne: null }, deletedAt: null, tenantKey: household.tenant }, { orderBy: { accountKey: 'asc' } });
    return Promise.all(accounts.map(async (account) => ({
      accountKey: account.accountKey,
      transactions: (await em.find(Transaction, { accountKey: account }, { filters: false, orderBy: { transactionKey: 'asc' } })).map((row) => ({ amount: Number(row.settlementAmount), key: row.transactionKey })),
    })));
  }

  /**
   * Stores the bank's rows for `uid` the way the sync stored them before id-less rows were keyed on
   * the account: under the hash of their content and the session's account `uid`.
   */
  async function storedAsBefore(bank: { connection: BankConnection; household: Household }, uid: string, options: { card?: boolean } = {}) {
    const em = db.em();
    const account = await em.findOneOrFail(Account, { accountId: uid, tenantKey: bank.household.tenant });
    const fetched = await provider.getTransactions(refOf(bank), uid);
    const scheme = { card: options.card ?? false };
    const lists: [BankSyncTransaction[], 'BOOKED' | 'PENDING'][] = [[withStableIdOccurrences(uid, fetched.booked ?? [], scheme), 'BOOKED'], [withStableIdOccurrences(uid, fetched.pending ?? [], scheme), 'PENDING']];
    for (const [rows, status] of lists) {
      for (const row of rows) {
        const date = row.transactionDate && options.card ? row.transactionDate : row.bookingDate ?? row.valueDate ?? '';
        await addTransaction(em, bank.household, { account, amount: Number(row.transactionAmount?.amount), date: new Date(`${date}T00:00:00Z`), enableBankingTransactionId: enableBankingTransactionIdFor(uid, row, scheme), status });
      }
    }
  }

  const checking = (uid: string) => ({ account_id: { iban: IBAN }, cash_account_type: 'CACC', currency: 'EUR', identification_hash: 'id-hash-checking', name: 'Checking', uid });
  const card = (uid: string) => ({ cash_account_type: 'CARD', currency: 'EUR', identification_hash: 'id-hash-card', name: 'Visa Classic', uid });

  it.each(['checking-b', 'checking-a'])('keeps both pointers on the reconnect when the old sync lists the account before it moves to uid %s', async (uid) => {
    const household = await seed();
    const first = await link(household, [checking('checking-a'), card('card-a')]);
    const { accountKey } = await db.em().findOneOrFail(Account, { accountId: 'checking-a' });
    const read = () => db.em().findOneOrFail(Account, { accountKey });
    const bank = new EnableBankingProvider({ clientFor: (connection) => ({
      ...client,
      getAccountBalances: () => Promise.resolve({ balances: [{ balance_amount: { amount: connection.sessionId === first.connection.externalId ? '10.00' : '42.00' }, balance_type: 'CLBD' }] }),
    }) });
    const refresh = (connection: BankConnectionRef) => RequestContext.create(db.orm.em, () => accountService.syncAccountsForRequisition({ connection }, { provider: bank }));

    // The old session still serves the card. Commit the reconnect in a separate session after
    // the provider read the old list, before the sync looks up the checking account by uid or IBAN.
    let renewed!: Awaited<ReturnType<typeof link>>;
    let listed!: BankAccountsResult;
    const listing = vi.spyOn(bank, 'listAccounts');
    listing.mockImplementationOnce(async (connection) => {
      listed = await provider.listAccounts(connection);
      renewed = await link(household, [checking(uid)]);
      return listed;
    });
    const old = await refresh(refOf(first));
    const pointers = {
      accountId: uid,
      bankConnectionKey: { bankConnectionKey: renewed.connection.bankConnectionKey },
      enableBankingConnectionKey: { enableBankingConnectionKey: renewed.enableBankingConnection.enableBankingConnectionKey },
    };
    expect(await read()).toMatchObject(pointers);
    expect(old).toMatchObject({ accountsCreated: 0, accountsFailed: 0, accountsTotal: 1, accountsUpdated: 1 });
    expect((await db.em().findOneOrFail(Account, { accountId: 'card-a' })).balance).toBe(10);
    expect(await refresh(refOf(renewed))).toMatchObject({ accountsCreated: 0, accountsUpdated: 1, status: 'completed' });
    expect(await read()).toMatchObject({ ...pointers, balance: 42 });
    // Replaying the old list after the move must not reclaim the account or replace its balance.
    listing.mockResolvedValueOnce(listed);
    expect(await refresh(refOf(first))).toMatchObject({ accountsCreated: 0, accountsFailed: 0, accountsTotal: 1, accountsUpdated: 1 });
    expect(await read()).toMatchObject({ ...pointers, balance: 42 });
    expect(await refresh(refOf(renewed))).toMatchObject({ accountsCreated: 0, accountsUpdated: 1, status: 'completed' });
    expect(await read()).toMatchObject({ ...pointers, balance: 42 });
  });

  it.each(['list', 'balance'])('skips the last account when a reconnect retires its session during the %s request', async (during) => {
    const household = await seed();
    const first = await link(household, [checking('checking-a')]);
    const original = await db.em().findOneOrFail(Account, { accountId: 'checking-a' });
    const reconnect = () => link(household, [checking('checking-b')]);
    const bank = new EnableBankingProvider({ clientFor: () => ({
      ...client,
      getAccountBalances: async () => {
        if (during === 'balance') await reconnect();
        return { balances: [{ balance_amount: { amount: '10.00' }, balance_type: 'CLBD' }] };
      },
    }) });
    if (during === 'list') vi.spyOn(bank, 'listAccounts').mockImplementationOnce(async (connection) => {
      const listed = await provider.listAccounts(connection);
      await reconnect();
      return listed;
    });

    const result = await accountService.syncAccountsForRequisition({ connection: refOf(first) }, { em: db.em(), provider: bank });
    expect(result).toMatchObject({ accountsFailed: 0, accountsTotal: 0, status: 'completed' });
    expect(await db.em().findOneOrFail(Account, { accountKey: original.accountKey })).toMatchObject({ accountId: 'checking-b', balance: original.balance });
  });

  it('keeps one copy of every row, with or without an entry_reference, when a reconnect changes the uids', async () => {
    const household = await seed();
    feeds = { 'card-a': cardFeed(), 'checking-a': checkingFeed() };
    const first = await link(household, [checking('checking-a'), card('card-a')]);
    await sync(first);
    const before = await snapshot(household);
    expect(before.map((account) => account.transactions.length)).toEqual([5, 2]);

    feeds = { 'card-b': cardFeed(), 'checking-b': checkingFeed() };
    const second = await link(household, [checking('checking-b'), card('card-b')]);
    const result = await sync(second);

    expect(result.transactionsCreated).toBe(0);
    expect(await snapshot(household)).toEqual(before);
  });

  it('creates nothing on the first sync of rows stored under the hash of the account uid', async () => {
    const household = await seed();
    feeds = { 'card-a': cardFeed(), 'checking-a': checkingFeed() };
    const bank = await link(household, [checking('checking-a'), card('card-a')]);
    await storedAsBefore(bank, 'checking-a');
    await storedAsBefore(bank, 'card-a', { card: true });
    const before = await snapshot(household);

    const result = await sync(bank);

    expect(result.transactionsCreated).toBe(0);
    expect(await snapshot(household)).toEqual(before);
  });

  it('finds rows stored under the hash of the old uid when the reconnect comes before their next sync', async () => {
    const household = await seed();
    feeds = { 'card-a': cardFeed(), 'checking-a': checkingFeed() };
    const first = await link(household, [checking('checking-a'), card('card-a')]);
    await storedAsBefore(first, 'checking-a');
    await storedAsBefore(first, 'card-a', { card: true });
    const before = await snapshot(household);

    feeds = { 'card-b': cardFeed(), 'checking-b': checkingFeed() };
    const second = await link(household, [checking('checking-b'), card('card-b')]);
    const afterFirstReconnect = await sync(second);
    feeds = { 'card-c': cardFeed(), 'checking-c': checkingFeed() };
    const third = await link(household, [checking('checking-c'), card('card-c')]);
    const afterSecondReconnect = await sync(third);

    expect(afterFirstReconnect.transactionsCreated).toBe(0);
    expect(afterSecondReconnect.transactionsCreated).toBe(0);
    expect(await snapshot(household)).toEqual(before);
  });

  it('still stores a new id-less transaction after a reconnect', async () => {
    const household = await seed();
    feeds = { 'checking-a': checkingFeed() };
    const first = await link(household, [checking('checking-a')]);
    await sync(first);

    feeds = { 'checking-b': [...checkingFeed(), { booking_date: daysAgo(0), credit_debit_indicator: 'DBIT', creditor: { name: 'Bakery' }, remittance_information: ['BAKERY'], status: 'BOOK', transaction_amount: { amount: '4.10', currency: 'EUR' }, value_date: daysAgo(0) }] };
    const second = await link(household, [checking('checking-b')]);
    const result = await sync(second);

    expect(result.transactionsCreated).toBe(1);
    expect((await snapshot(household))[0]?.transactions).toHaveLength(6);
  });
  it('finds by their content rows stored under ids it does not compute, as a worker still on the previous version finds rows this one re-keyed', async () => {
    const household = await seed();
    feeds = { 'card-a': cardFeed(), 'checking-a': checkingFeed() };
    const bank = await link(household, [checking('checking-a'), card('card-a')]);
    await sync(bank);
    // Every id-less row now carries an id no hash of this version gives it.
    const em = db.em().fork();
    for (const row of await em.find(Transaction, { enableBankingTransactionId: { $like: 'enable_banking:%' }, tenantKey: household.tenant }, { filters: false })) {
      row.enableBankingTransactionId = `enable_banking:${createHash('sha256').update(`another version ${row.transactionKey}`).digest('hex')}`;
    }
    await em.flush();
    const before = await snapshot(household);

    const result = await sync(bank);

    expect(result.transactionsCreated).toBe(0);
    expect(await snapshot(household)).toEqual(before);
  });
});
