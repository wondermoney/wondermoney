import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { connectionRef as conn, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { SCHEDULED_SYNC_WINDOW } from '@service/bank-sync/sync-window';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { reportFiltersSchema } from '@validators/reports';

import service, { type BankSyncTransaction } from '../account-initial-sync-transaction.service';

/*
 * Reports leave transfers out by default, so a credit typed TRANSFER_IN is never income. A credit
 * is income unless it is the other half of a transfer between two of the household's accounts.
 */
describe('bank sync: incoming money is income unless it is an own-account transfer', () => {
  const db = useTestDatabase();
  let testAppuserId = 0;
  let testTenantId = 0;
  const JULY = { fromDate: '2026-07-01T00:00:00Z', toDate: '2026-07-31T23:59:59Z' };

  async function linkedHousehold() {
    const em = db.em();
    const household = await seedHousehold(em);
    testAppuserId = household.appuser.appuserKey;
    testTenantId = household.tenant.tenantKey;
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: 'session-1', state: 'state-1', status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const current = household.account;
    const savings = await addAccount(em, household, { name: 'Savings' });
    for (const [account, accountId] of [[current, 'acc-current'], [savings, 'acc-savings']] as const) {
      const managed = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey });
      account.accountId = accountId;
      account.enableBankingConnectionKey = managed;
      em.persist(account);
    }
    await em.flush();
    return { connection, current, household, savings };
  }

  const credit = (entryReference: string, amount: string, bookingDate: string): BankSyncTransaction => ({ bookingDate, creditDebitIndicator: 'credit', entryReference, transactionAmount: { amount, currency: 'EUR' } });
  const debit = (entryReference: string, amount: string, bookingDate: string): BankSyncTransaction => ({ bookingDate, creditDebitIndicator: 'debit', entryReference, transactionAmount: { amount: `-${amount}`, currency: 'EUR' } });

  const feed: Record<string, BankSyncTransaction[]> = {
    'acc-current': [credit('salary', '2000.00', '2026-07-01'), debit('to-savings', '500.00', '2026-07-03'), debit('groceries', '40.00', '2026-07-05')],
    'acc-savings': [credit('from-current', '500.00', '2026-07-04')],
  };

  async function sync(connectionKey: number) {
    const client = { account: (accountId: string) => ({ getTransactions: () => Promise.resolve({ transactions: { booked: feed[accountId] ?? [], pending: [] } }) }) };
    // A ten-year fetch window, so the fixed July 2026 rows stay inside it whenever this runs.
    return service.syncTransactionsForRequisition({ connection: conn(connectionKey, { appuserId: testAppuserId, tenantId: testTenantId }), fetchWindowDays: 3650 }, { em: db.em(), provider: providerFromClient(client) });
  }

  async function typesByReference(): Promise<Record<string, string | undefined>> {
    const rows: Transaction[] = await db.em().find(Transaction, {}, { filters: false, populate: ['transactionTypeKey'] });
    return Object.fromEntries(rows.map((row) => [row.enableBankingTransactionId ?? '', row.transactionTypeKey?.name]));
  }

  /** The cash-flow report with the default filters, as web and mobile send them: transfers excluded. */
  async function cashflow(household: Household) {
    return (await getCashflowReport({ filters: reportFiltersSchema.parse(JULY), tenant: household.tenant, user: household.appuser })).data;
  }

  it('stores a salary as a deposit and the two halves of a transfer to savings as a transfer pair', async () => {
    const { connection } = await linkedHousehold();

    await sync(connection.enableBankingConnectionKey);

    expect(await typesByReference()).toEqual({ 'from-current': 'TRANSFER_IN', groceries: 'PAYMENT', salary: 'DEPOSIT', 'to-savings': 'TRANSFER_OUT' });
  });

  it('counts the salary as income in the cash-flow report, and leaves the transfer out', async () => {
    const { connection, household } = await linkedHousehold();

    await sync(connection.enableBankingConnectionKey);

    expect(await cashflow(household)).toEqual([expect.objectContaining({ expenses: 40, income: 2000, net: 1960 })]);
  });

  it('keeps the pair on the next sync, which re-fetches the same rows', async () => {
    const { connection, household } = await linkedHousehold();
    await sync(connection.enableBankingConnectionKey);

    await sync(connection.enableBankingConnectionKey);

    expect(await typesByReference()).toEqual({ 'from-current': 'TRANSFER_IN', groceries: 'PAYMENT', salary: 'DEPOSIT', 'to-savings': 'TRANSFER_OUT' });
    expect(await cashflow(household)).toEqual([expect.objectContaining({ income: 2000 })]);
  });

  it('re-types a salary stored as a transfer when the sync fetches it again', async () => {
    const { connection, current, household } = await linkedHousehold();
    await storeLegacyCredit(current, household, 'salary', 2000, '2026-07-01');

    await sync(connection.enableBankingConnectionKey);

    expect(await typesByReference()).toMatchObject({ salary: 'DEPOSIT' });
    expect(await cashflow(household)).toEqual([expect.objectContaining({ income: 2000 })]);
  });

  it('pairs a transfer a scheduled sync catches up on with its other half stored by an earlier sync', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
    const { connection, current, savings } = await linkedHousehold();
    // The current account last synced 20 days ago; its bank failed every run since.
    await db.em().fork().nativeUpdate(Account, { accountKey: current.accountKey }, { transactionsRefreshedAt: new Date(Date.now() - 20 * DAY_MS + 60_000) });
    const history: Record<string, BankSyncTransaction[]> = { 'acc-current': [debit('to-savings', '500.00', daysAgo(15))], 'acc-savings': [credit('from-current', '500.00', daysAgo(14))] };
    const scheduledSync = (failing: string[]) => {
      const client = { account: (accountId: string) => ({ getTransactions: (input?: { dateFrom?: string }) => failing.includes(accountId) ? Promise.reject(new Error('bank timed out')) : Promise.resolve({ transactions: { booked: (history[accountId] ?? []).filter((row) => (row.bookingDate ?? '') >= (input?.dateFrom ?? '')), pending: [] } }) }) };
      return service.syncTransactionsForRequisition({ connection: conn(connection.enableBankingConnectionKey, { appuserId: testAppuserId, tenantId: testTenantId }), ...SCHEDULED_SYNC_WINDOW }, { em: db.em(), provider: providerFromClient(client) });
    };
    // The savings account syncs and stores the incoming half; the current account fails again.
    await scheduledSync(['acc-current']);
    expect(await typesByReference()).toEqual({ 'from-current': 'DEPOSIT' });
    // The savings account synced a moment ago, so it asks for 5 days and no longer lists the credit.
    await db.em().fork().nativeUpdate(Account, { accountKey: savings.accountKey }, { transactionsRefreshedAt: new Date(Date.now() - DAY_MS) });

    // The current account's bank answers again, and its catch-up fetches the outgoing half.
    await scheduledSync([]);

    expect(await typesByReference()).toEqual({ 'from-current': 'TRANSFER_IN', 'to-savings': 'TRANSFER_OUT' });
  });

  async function storeLegacyCredit(account: Account, household: Household, entryReference: string, amount: number, date: string) {
    const em = db.em();
    const transferIn = await em.findOneOrFail(TransactionType, { name: 'TRANSFER_IN' });
    em.create(Transaction, { accountKey: account, appuserKey: household.appuser, appuserSettlementAmount: amount, enableBankingTransactionId: entryReference, originalAmount: amount, settlementAmount: amount, settlementCurrencyKey: household.currency, tenantKey: household.tenant, transactionDate: new Date(`${date}T00:00:00Z`), transactionStatusKey: household.statuses.BOOKED, transactionTypeKey: transferIn }, { partial: true });
    await em.flush();
  }
});
