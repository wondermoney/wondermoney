import { generateKeyPairSync } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 5).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

/** Enable Banking's API: the accounts a consented session shares, and the accounts the bank fails on. */
const bank = vi.hoisted(() => {
  const state: { failing: Set<string>; feeds: Record<string, unknown[]>; sessionAccounts: unknown[]; sessions: number } = { failing: new Set(), feeds: {}, sessionAccounts: [], sessions: 0 };
  return state;
});
vi.mock('@service/enable-banking/enable-banking-client.service', async () => {
  const { markEnableBankingCallFailure } = await import('@service/enable-banking/enable-banking-error');
  const answer = <T>(uid: string, value: T): Promise<T> => bank.failing.has(uid)
    ? Promise.reject(markEnableBankingCallFailure(Object.assign(new Error('Error interacting with ASPSP'), { enableBankingError: { code: 'ASPSP_ERROR', status: 400 }, status: 400 })))
    : Promise.resolve(value);
  return {
    createEnableBankingClient: () => ({
      deleteSession: () => Promise.resolve(undefined),
      exchangeSession: () => Promise.resolve({ access: { validUntil: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString() }, accounts: bank.sessionAccounts, sessionId: `session-${bank.sessions += 1}` }),
      getAccountBalances: (uid: string) => answer(uid, { balances: [{ balance_amount: { amount: '100.00', currency: 'EUR' }, balance_type: 'CLBD' }] }),
      getAccountTransactions: (uid: string) => answer(uid, { transactions: bank.feeds[uid.replace(/-\d+$/, '')] ?? [] }),
      getSession: () => Promise.resolve({ status: 'AUTHORIZED' }),
      listInstitutions: () => Promise.resolve([{ country: 'PT', logo: '', maximum_consent_validity: 7_776_000, name: 'Banco Exemplo' }]),
      startAuthorization: () => Promise.resolve({ authorizationId: 'auth-1', psuIdHash: 'hash', url: 'https://bank.example/consent' }),
    }),
  };
});

/** How many of the session's accounts the link stores before it fails; null when it does not fail. */
const accountSetup = vi.hoisted(() => ({ failsAfter: null as null | number }));
vi.mock('@service/enable-banking/enable-banking-initial-accounts.service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/enable-banking/enable-banking-initial-accounts.service')>();
  return {
    ...original,
    createInitialEnableBankingAccounts: async (...[em, connection, accounts, options]: Parameters<typeof original.createInitialEnableBankingAccounts>) => {
      if (accountSetup.failsAfter === null) return original.createInitialEnableBankingAccounts(em, connection, accounts, options);
      await original.createInitialEnableBankingAccounts(em, connection, accounts.slice(0, accountSetup.failsAfter), options);
      throw new Error('The database went away');
    },
  };
});

const keyFiles = vi.hoisted(() => {
  const files: Record<string, string> = {};
  return { files };
});
vi.mock('@utils/read-secret-file', () => ({
  readSecretFile: (path: string) => {
    const content = keyFiles.files[path];
    if (content === undefined) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' });
    return content;
  },
}));

import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import type { JobWithMetadata } from 'pg-boss';
import request from 'supertest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { ACCOUNT_INITIAL_SYNC_QUEUE, type AccountInitialSyncJobPayload } from '@app/jobs/account-initial-sync.queue';
import { handleAccountInitialSyncJob } from '@app/jobs/account-initial-sync.worker';
import { enableBankingCallback } from '@controller/enable-banking-callback';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import { BankSyncFinality, BankSyncIncident } from '@entity/BankSyncIncident';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { errorHandler } from '@middleware/error-handler';
import bankingRoutes from '@route/banking';
import type { Enqueue } from '@service/queue/enqueue';
import { encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';

/*
 * A bank's first sync can fail after the bank was linked. Its connection still counts as linked, so
 * the clients offer no Reconnect, and the recovery email sends the person to connect the bank again,
 * as a new connection. The bank then gives every account a new id. The accounts were stored when the
 * bank was linked, before any sync, with the IBAN of a current account and Enable Banking's
 * identification hash of a card, so the second connection must find both and store nothing twice.
 * The real start, callback, first-sync job and provider run against a stubbed Enable Banking client.
 */

const KEY_FILE = '/run/secrets/enable_banking_private_key';
const INSTANCE_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
const BANK_ID = encodeEnableBankingInstitutionId({ country: 'PT', name: 'Banco Exemplo' });

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const debit = (name: string, amount: string, days: number) => ({
  booking_date: daysAgo(days), credit_debit_indicator: 'DBIT', creditor: { name }, remittance_information: [name.toUpperCase()], status: 'BOOK', transaction_amount: { amount, currency: 'EUR' }, transaction_date: daysAgo(days), value_date: daysAgo(days),
});

/** The accounts as the bank sends them in its `session`th session: the same accounts, under new ids. */
const current = (session: number) => ({ account_id: { iban: 'PT50000201231234567890154' }, cash_account_type: 'CACC', currency: 'EUR', identification_hash: 'hash-current', name: 'Conta Ordenado', uid: `current-${session}` });
const visa = (session: number) => ({ cash_account_type: 'CARD', currency: 'EUR', identification_hash: 'hash-visa', name: 'Visa Classic', uid: `visa-${session}` });

describe('connecting a bank again after its first sync failed', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  let jobs: AccountInitialSyncJobPayload[] = [];
  const send = (queue: string, payload: unknown) => {
    if (queue === ACCOUNT_INITIAL_SYNC_QUEUE) jobs.push(payload as AccountInitialSyncJobPayload);
    return Promise.resolve('00000000-0000-4000-8000-000000000001');
  };
  const enqueue: Enqueue = { send, sendAfter: send };
  const banking = tenantHttp('/v1/banking', bankingRoutes, { enqueue });

  const callbackApp = express();
  callbackApp.use((req, _res, next) => {
    if (!DI.orm) throw new Error('Test database is not started');
    req.enqueue = enqueue;
    RequestContext.create(DI.orm.em, next);
  });
  callbackApp.get('/v1/banking/enable-banking/callback', enableBankingCallback);
  callbackApp.use(errorHandler);

  /** Links the bank through the API as a new connection, or as a Reconnect of `reconnectConnectionId`. */
  async function connect(household: Household, sessionAccounts: unknown[], reconnectConnectionId: null | number = null) {
    const started = await banking.as(household.appuser).post(`/v1/banking/bank/${BANK_ID}/start`).send({ reconnectConnectionId });
    expect(started.status).toBe(200);
    const pending = await db.em().fork().findOneOrFail(EnableBankingConnection, { status: EnableBankingConnectionStatus.CREATED, tenantKey: household.tenant }, { filters: false });
    bank.sessionAccounts = sessionAccounts;
    const completed = await request(callbackApp).get('/v1/banking/enable-banking/callback').query({ code: 'consent-code', state: pending.state });
    expect(completed.headers['location']).toContain('enableBankingConnection=success');
    return pending.enableBankingConnectionKey;
  }

  /** Runs the queued first sync as its last attempt, and answers how it ended. */
  async function firstSync() {
    const [data, ...others] = jobs.splice(0);
    if (!data || !DI.orm) throw new Error('No first sync was queued');
    expect(others).toEqual([]);
    await RequestContext.create(DI.orm.em, () => handleAccountInitialSyncJob(
      { data, id: '00000000-0000-4000-8000-000000000001', retryCount: 3, retryLimit: 3 } as JobWithMetadata<AccountInitialSyncJobPayload>,
      { enqueue, sendAfter: () => Promise.resolve('00000000-0000-4000-8000-000000000002') },
    ));
    return (await db.em().fork().findOneOrFail(BankSyncIncident, { incidentId: data.incidentId }, { filters: false })).finality;
  }

  /** The household's open bank accounts, oldest first, with the amounts stored on each. */
  async function stored(household: Household) {
    const em = db.em().fork();
    const accounts = await em.find(Account, { accountId: { $ne: null }, deletedAt: null, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' }, populate: ['enableBankingConnectionKey'] });
    return Promise.all(accounts.map(async (account) => ({
      accountId: account.accountId,
      accountKey: account.accountKey,
      amounts: (await em.find(Transaction, { accountKey: account, deletedAt: null }, { filters: false, orderBy: { transactionKey: 'asc' } })).map((row) => Number(row.settlementAmount)),
      connectionId: account.enableBankingConnectionKey?.enableBankingConnectionKey,
    })));
  }

  const connectionIds = async (household: Household) => {
    const listed = await banking.as(household.appuser).get('/v1/banking/connections');
    return (listed.body.connections as { connectionId: number; status: string }[]).map(({ connectionId, status }) => ({ connectionId, status }));
  };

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

  beforeEach(() => {
    jobs = [];
    accountSetup.failsAfter = null;
    bank.failing.clear();
    bank.feeds = { current: [debit('Renda', '700.00', 12), debit('Luz', '45.10', 5)], visa: [debit('Livraria', '24.90', 9), debit('Cafe Central', '3.50', 4)] };
    bank.sessionAccounts = [];
    keyFiles.files = { [KEY_FILE]: INSTANCE_PEM };
    vi.stubEnv('ENABLE_BANKING_APP_ID', 'instance-app');
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY_FILE', KEY_FILE);
    vi.stubEnv('ENABLE_BANKING_PRODUCTION_CONTRACT', 'true');
    vi.stubEnv('BANK_PROVIDERS', 'enable_banking');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const ways = ['as a new connection', 'through Reconnect', 'after removing the first connection'] as const;
  /** Connects the bank again, the way named, after `first`. */
  async function connectAgain(household: Household, first: number, way: typeof ways[number]) {
    if (way === 'after removing the first connection') {
      expect((await banking.as(household.appuser).delete(`/v1/banking/requisition/${first}`)).status).toBe(200);
    }
    return connect(household, [current(2), visa(2)], way === 'through Reconnect' ? first : null);
  }

  describe.each([
    { amountsBefore: [[], []], failing: ['current-1', 'visa-1'], outcome: 'failed outright' },
    { amountsBefore: [[], [-24.9, -3.5]], failing: ['current-1'], outcome: 'brought only the card' },
    { amountsBefore: [[-700, -45.1], []], failing: ['visa-1'], outcome: 'brought only the current account' },
  ])('when the first sync $outcome', ({ amountsBefore, failing }) => {
    it.each(ways)('keeps one current account, one card and one copy of each transaction, %s', async (way) => {
      const household = await seed();
      const first = await connect(household, [current(1), visa(1)]);
      for (const uid of failing) bank.failing.add(uid);
      expect(await firstSync()).toBe(BankSyncFinality.TERMINAL_FAILURE);
      const before = await stored(household);
      // Linked, not ended: the clients offer no Reconnect for it.
      expect(await connectionIds(household)).toEqual([{ connectionId: first, status: 'processing' }]);
      expect(before.map((account) => [account.accountId, account.amounts])).toEqual([['current-1', amountsBefore[0]], ['visa-1', amountsBefore[1]]]);

      const second = await connectAgain(household, first, way);
      await firstSync();

      const [currentAccount, card, ...others] = await stored(household);
      expect(others).toEqual([]);
      expect(currentAccount).toMatchObject({ accountId: 'current-2', accountKey: before[0]?.accountKey, connectionId: second });
      expect(card).toMatchObject({ accountId: 'visa-2', accountKey: before[1]?.accountKey, connectionId: second });
      expect(currentAccount?.amounts.toSorted((a, b) => a - b)).toEqual([-700, -45.1]);
      expect(card?.amounts.toSorted((a, b) => a - b)).toEqual([-24.9, -3.5]);
      // The first connection has no account left and is gone from the list.
      expect(await connectionIds(household)).toEqual([{ connectionId: second, status: 'connected' }]);
    });
  });

  it.each([
    { failsAfter: 0, linked: [], state: 'none of the accounts' },
    { failsAfter: 1, linked: ['current-1'], state: 'only the current account' },
  ].flatMap((state) => ways.map((way) => ({ ...state, way }))))('adds each account once, $way, when the link had stored $state', async ({ failsAfter, linked, way }) => {
    const household = await seed();
    accountSetup.failsAfter = failsAfter;
    const first = await connect(household, [current(1), visa(1)]);
    expect((await stored(household)).map((account) => account.accountId)).toEqual(linked);
    expect(jobs).toEqual([]);

    accountSetup.failsAfter = null;
    await connectAgain(household, first, way);
    await firstSync();

    expect((await stored(household)).map((account) => [account.accountId, account.amounts.length])).toEqual([['current-2', 2], ['visa-2', 2]]);
  });
});
