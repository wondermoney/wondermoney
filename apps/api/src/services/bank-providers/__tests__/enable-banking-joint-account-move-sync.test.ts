import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { settleStatementImport } from '@service/account/account-statement-transaction';
import { serveAccountFrom } from '@service/enable-banking/account-standby.service';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';

import { EnableBankingProvider } from '../enable-banking.provider';
import type { BankConnectionRef } from '../types';

/*
 * Two people hold one bank account. It syncs through the owner's consent; when that ends, the account
 * moves onto the other holder's (`account-standby.service.ts`), and the next sync fetches its history
 * through their session. The bank may give the second holder other `entry_reference`s for the same
 * transactions; every transaction must still be stored once, and a new one must still be stored.
 * The real link, provider, adapter and sync run against a stubbed Enable Banking client.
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
  value_date?: string;
}

function daysAgo(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

/** The joint account's history, each transaction under the references `prefix` gives it. */
const jointFeed = (prefix: string): RawRow[] => [
  { booking_date: daysAgo(10), credit_debit_indicator: 'CRDT', debtor: { name: 'Employer' }, entry_reference: `${prefix}-SALARY`, remittance_information: ['SALARY'], status: 'BOOK', transaction_amount: { amount: '1500.00', currency: 'EUR' }, value_date: daysAgo(10) },
  { booking_date: daysAgo(6), credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, entry_reference: `${prefix}-COFFEE-1`, remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '3.50', currency: 'EUR' }, value_date: daysAgo(6) },
  { booking_date: daysAgo(5), credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, entry_reference: `${prefix}-COFFEE-2`, remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '3.50', currency: 'EUR' }, value_date: daysAgo(5) },
  { booking_date: daysAgo(3), credit_debit_indicator: 'DBIT', creditor: { name: 'EDP' }, entry_reference: `${prefix}-POWER`, remittance_information: ['EDP COMERCIAL'], status: 'BOOK', transaction_amount: { amount: '64.20', currency: 'EUR' }, value_date: daysAgo(3) },
  { booking_date: daysAgo(2), credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA PINGO DOCE'], status: 'BOOK', transaction_amount: { amount: '30.00', currency: 'EUR' }, value_date: daysAgo(2) },
];

describe('syncing a joint account after it moved onto the other holder\'s connection', () => {
  const db = useTestDatabase();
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
    await em.flush();
    return { household, partner: await addPartner(em, household) };
  }

  interface Bank { connection: BankConnection; enableBanking: EnableBankingConnection; household: Household; who: Appuser }

  /** `who` links the bank with a fresh session sharing the joint account as `uid`, as the callback does. */
  async function link(household: Household, who: Appuser, uid: string): Promise<Bank> {
    sequence += 1;
    const em = db.em();
    const accessValidUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: who, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: who, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await createInitialEnableBankingAccounts(em, enableBanking, [{ account_id: { iban: IBAN }, cash_account_type: 'CACC', currency: 'EUR', name: 'Conta conjunta', uid }]);
    return { connection, enableBanking, household, who };
  }

  const refOf = (bank: Bank): BankConnectionRef => ({ appuserId: bank.who.appuserKey, bankConnectionKey: bank.connection.bankConnectionKey, externalId: bank.connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: bank.household.tenant.tenantKey });
  const sync = (bank: Bank) => accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(bank), fetchWindowDays: 365 }, { em: db.em().fork(), provider });
  const rowsOf = async (household: Household) => (await db.em().fork().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'asc' } }))
    .map((row) => ({ amount: Number(row.settlementAmount), id: row.enableBankingTransactionId, key: row.transactionKey }));

  /** The owner's consent ends at the bank, and the account moves onto the partner's connection. */
  async function moveOnto(owner: Bank, partner: Bank, uid: string) {
    const em = db.em().fork();
    await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: owner.enableBanking.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    await em.nativeUpdate(BankConnection, { bankConnectionKey: owner.connection.bankConnectionKey }, { status: BankConnectionStatus.EXPIRED }, { filters: false });
    const account = await em.findOneOrFail(Account, { accountNumber: IBAN, deletedAt: null, tenantKey: owner.household.tenant }, { filters: false });
    const connection = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: partner.enableBanking.enableBankingConnectionKey }, { filters: false });
    expect((await serveAccountFrom(em, account, connection, uid)).outcome).toBe('moved');
  }

  it('re-keys the stored rows when the other holder\'s bank names them by other references, and stores nothing twice', async () => {
    const { household, partner } = await seed();
    feeds = { 'uid-owner': jointFeed('OWNER') };
    const owner = await link(household, household.appuser, 'uid-owner');
    await sync(owner);
    const before = await rowsOf(household);
    expect(before).toHaveLength(5);

    feeds['uid-partner'] = jointFeed('PARTNER');
    const theirs = await link(household, partner, 'uid-partner');
    await moveOnto(owner, theirs, 'uid-partner');
    const result = await sync(theirs);

    expect(result.transactionsCreated).toBe(0);
    const after = await rowsOf(household);
    expect(after.map((row) => [row.key, row.amount])).toEqual(before.map((row) => [row.key, row.amount]));
    // The rows the bank names by a reference now carry the partner's references.
    expect(after.map((row) => row.id).filter((id) => id?.startsWith('PARTNER')).sort()).toEqual(['PARTNER-COFFEE-1', 'PARTNER-COFFEE-2', 'PARTNER-POWER', 'PARTNER-SALARY']);
  });

  it('still stores a transaction that is new after the move', async () => {
    const { household, partner } = await seed();
    feeds = { 'uid-owner': jointFeed('OWNER') };
    const owner = await link(household, household.appuser, 'uid-owner');
    await sync(owner);

    // A third coffee, the same as the other two but on its own day.
    feeds['uid-partner'] = [...jointFeed('PARTNER'), { booking_date: daysAgo(1), credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, entry_reference: 'PARTNER-COFFEE-3', remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '3.50', currency: 'EUR' }, value_date: daysAgo(1) }];
    const theirs = await link(household, partner, 'uid-partner');
    await moveOnto(owner, theirs, 'uid-partner');
    const result = await sync(theirs);

    expect(result.transactionsCreated).toBe(1);
    expect(await rowsOf(household)).toHaveLength(6);
  });

  it('stores nothing twice and overwrites nothing when both consents give every row one reference', async () => {
    const { household, partner } = await seed();
    const feed = jointFeed('X').map((row) => ({ ...row, entry_reference: 'NOTPROVIDED' }));
    feeds = { 'uid-owner': feed };
    const owner = await link(household, household.appuser, 'uid-owner');
    await sync(owner);
    const before = await rowsOf(household);
    expect(before).toHaveLength(5);

    feeds['uid-partner'] = feed;
    const theirs = await link(household, partner, 'uid-partner');
    await moveOnto(owner, theirs, 'uid-partner');
    await sync(theirs);
    feeds['uid-partner'] = [{ ...feed[4]!, booking_date: daysAgo(1), transaction_amount: { amount: '12.40', currency: 'EUR' }, value_date: daysAgo(1) }];
    await sync(theirs);

    const after = await rowsOf(household);
    expect(after.slice(0, 5).map((row) => [row.key, row.amount])).toEqual(before.map((row) => [row.key, row.amount]));
    expect(after.slice(5).map((row) => row.amount)).toEqual([-12.4]);
  });

  it('keeps the bank\'s balance through an import while either holder\'s consent is live', async () => {
    const { household, partner } = await seed();
    feeds = { 'uid-owner': jointFeed('OWNER'), 'uid-partner': jointFeed('PARTNER') };
    const owner = await link(household, household.appuser, 'uid-owner');
    await db.em().nativeUpdate(Account, { accountNumber: IBAN }, { balance: 1000 }, { filters: false });
    await sync(owner);
    /** Imports a missing -20 of eight days ago, and answers the account's balance after it. */
    const importOlder = () => db.em().fork().transactional(async (em) => {
      const account = await em.findOneOrFail(Account, { accountNumber: IBAN, deletedAt: null }, { filters: false });
      const existing = await em.find(Transaction, { accountKey: account }, { filters: false });
      const template = existing[0]!;
      const imported = em.create(Transaction, { accountKey: account, appuserCurrencyKey: template.appuserCurrencyKey, appuserKey: template.appuserKey, appuserSettlementAmount: -20, settlementAmount: -20, settlementCurrencyKey: template.settlementCurrencyKey, tenantKey: template.tenantKey, transactionDate: new Date(`${daysAgo(8)}T00:00:00Z`), transactionStatusKey: template.transactionStatusKey, transactionTypeKey: template.transactionTypeKey }, { partial: true });
      await em.flush();
      await settleStatementImport(em, account, existing, [imported]);
      return account.balance;
    });

    expect(await importOlder()).toBe(1000);
    const theirs = await link(household, partner, 'uid-partner');
    await moveOnto(owner, theirs, 'uid-partner');
    expect(await importOlder()).toBe(1000);
    await db.em().nativeUpdate(BankConnection, { bankConnectionKey: theirs.connection.bankConnectionKey }, { status: BankConnectionStatus.EXPIRED }, { filters: false });
    expect(await importOlder()).toBe(980);
  });

  it('stores nothing twice when the owner reconnects and the account moves back', async () => {
    const { household, partner } = await seed();
    feeds = { 'uid-owner': jointFeed('OWNER') };
    const owner = await link(household, household.appuser, 'uid-owner');
    await sync(owner);
    feeds['uid-partner'] = jointFeed('PARTNER');
    const theirs = await link(household, partner, 'uid-partner');
    await moveOnto(owner, theirs, 'uid-partner');
    await sync(theirs);
    const before = await rowsOf(household);

    feeds['uid-owner-2'] = jointFeed('OWNER');
    const renewed = await link(household, household.appuser, 'uid-owner-2');
    const result = await sync(renewed);

    expect(result.transactionsCreated).toBe(0);
    expect((await rowsOf(household)).map((row) => row.key)).toEqual(before.map((row) => row.key));
  });
});
