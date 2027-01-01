import assert from 'node:assert/strict';

import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Enable Banking answers over HTTP; everything from there to the database is real: the API client's
 * error mapping, the provider, the sync adapter, both sync phases. The stub stands in for Enable
 * Banking itself, routing each request by path, so these tests say what a household sees when a
 * bank answers badly.
 */
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock('@sentry/node', async (importOriginal) => ({ ...await importOriginal<typeof import('@sentry/node')>(), captureException: sentry.captureException }));

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>();
  return { ...actual, default: { ...actual.default, create: vi.fn(() => ({ get: http.get, post: http.post })) } };
});
vi.mock('@service/enable-banking/enable-banking-jwt.service', () => ({ signEnableBankingJwt: vi.fn().mockResolvedValue('signed.jwt') }));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import type { transactionImport } from '@wondermoney/shared';

import { addAccount, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { updateTransaction } from '@controller/account/transactions';
import { Account } from '@entity/Account';
import { AccountBalanceCheck } from '@entity/AccountBalanceCheck';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { recalculateAccount } from '@service/account/account-recalculation.service';
import { runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';
import { SCHEDULED_SYNC_WINDOW } from '@service/bank-sync/sync-window';
import { createEnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import type { Enqueue } from '@service/queue/enqueue';
import { TransactionImportService, type TransactionImportStorage } from '@service/transaction-import/transaction-import.service';
import { deriveChainWithoutProviderBalance } from '@service/transaction/balance-chain.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';
import logger from '@utils/logger';

import { EnableBankingProvider } from '../enable-banking.provider';
import { BankProviderError, InstitutionUnavailableError, type ProviderTimeoutError, UnavailableError } from '../errors';

const BANK = { country: 'ES', name: 'Test Bank' };
const ACCOUNT_UID = 'eb-account-1';
const LAST_REFRESH = new Date('2026-11-01T08:00:00Z');

interface StubResponse { data?: unknown; status: number }

/** An Axios rejection carrying an Enable Banking `ErrorResponse`, as the real API sends one. */
function enableBankingFailure(status: number, body: unknown): AxiosError {
  const response: AxiosResponse = { config: { headers: new AxiosHeaders() }, data: body, headers: new AxiosHeaders(), status, statusText: 'error' };
  return new AxiosError(`Request failed with status code ${status}`, String(status), undefined, undefined, response);
}

function timeout(): AxiosError {
  return new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED');
}

/** Routes `GET /accounts/{uid}/balances` and `/transactions` to the given answers. */
function stubEnableBanking(answers: { balances: AxiosError | StubResponse; transactions: (params: { date_from?: string }) => AxiosError | StubResponse }) {
  const transactionCalls: { date_from?: string; date_to?: string }[] = [];
  http.get.mockImplementation((url: string, config?: { params?: { date_from?: string; date_to?: string } }) => {
    const answer = url.endsWith('/balances')
      ? answers.balances
      : url.endsWith('/transactions')
        ? (transactionCalls.push({ ...config?.params }), answers.transactions(config?.params ?? {}))
        : enableBankingFailure(404, { message: 'not stubbed' });
    return answer instanceof AxiosError ? Promise.reject(answer) : Promise.resolve({ data: answer.data });
  });
  return { transactionCalls };
}

const booked = (id: string, date: string, amount: string, indicator: 'CRDT' | 'DBIT') => ({
  booking_date: date,
  credit_debit_indicator: indicator,
  entry_reference: id,
  remittance_information: [`Row ${id}`],
  status: 'BOOK',
  transaction_amount: { amount, currency: 'EUR' },
});

describe('an Enable Banking bank that answers badly still syncs what it can', () => {
  const db = useTestDatabase();
  const provider = new EnableBankingProvider({ clientFor: () => createEnableBankingClient({ applicationId: 'app-1', privateKeyPem: 'unused' }) });

  beforeEach(() => vi.clearAllMocks());

  /** A linked connection with one synced account: balance 500 (or none), one booked row carrying it. */
  async function linkedBank(input: { balance?: null | number } = {}) {
    const balance = input.balance === undefined ? 500 : input.balance;
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const connection = em.create(BankConnection, {
      accessValidUntil: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      appuserKey: household.appuser,
      externalId: 'session-1',
      provider: 'enable_banking',
      status: BankConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    const enableBankingConnection = em.create(EnableBankingConnection, {
      accessValidUntil: connection.accessValidUntil,
      appuserKey: household.appuser,
      aspspCountry: BANK.country,
      aspspName: BANK.name,
      bankConnectionKey: connection,
      sessionId: 'session-1',
      state: 'state-1',
      status: EnableBankingConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    const institution = em.create(AccountFinancialInstitution, {
      displayName: BANK.name,
      id: buildEnableBankingInstitutionRecordId(BANK),
      name: BANK.name,
      provider: AccountFinancialInstitutionProvider.ENABLE_BANKING,
    }, { partial: true });
    const account = em.create(Account, {
      accountFinancialInstitutionKey: institution,
      accountId: ACCOUNT_UID,
      accountName: 'Checking',
      accountOwnerAppuserKey: household.appuser,
      appuserCurrencyBalance: balance ?? undefined,
      balance: balance ?? undefined,
      bankConnectionKey: connection,
      closed: false,
      // Both keys, as a linked Enable Banking account has them: the chain treats it as a bank account.
      currencyKey: household.currency,
      enableBankingConnectionKey: enableBankingConnection,
      isPrivate: false,
      refreshedAt: LAST_REFRESH,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    const earlier = await addTransaction(em, household, { account, amount: 500, appuserCurrencyBalance: balance ?? undefined, date: new Date('2026-10-01T12:00:00Z'), enableBankingTransactionId: 'earlier', status: 'BOOKED' });
    return { account, connection, earlier, household };
  }

  function sync(household: Household, connection: BankConnection, fetchWindowDays: number) {
    return runBankSyncPhases({
      accountService: accountInitialSyncAccountService,
      connection: {
        appuserId: household.appuser.appuserKey,
        bankConnectionKey: connection.bankConnectionKey,
        externalId: 'session-1',
        provider: 'enable_banking',
        status: BankConnectionStatus.LINKED,
        tenantId: household.tenant.tenantKey,
      },
      correlationId: 'correlation-1',
      fetchWindowDays,
      provider,
      queueJobId: 'job-1',
      transactionService: accountInitialSyncTransactionService,
    });
  }

  /** A second account behind the same connection. */
  async function secondAccount(first: Account) {
    const em = db.em();
    const account = em.create(Account, {
      accountFinancialInstitutionKey: first.accountFinancialInstitutionKey,
      accountId: 'eb-account-2',
      accountName: 'Savings',
      accountOwnerAppuserKey: first.accountOwnerAppuserKey,
      bankConnectionKey: first.bankConnectionKey,
      closed: false,
      currencyKey: first.currencyKey,
      enableBankingConnectionKey: first.enableBankingConnectionKey,
      isPrivate: false,
      tenantKey: first.tenantKey,
    }, { partial: true });
    await em.flush();
    return account;
  }

  /** Routes each account's `/balances` and `/transactions` to its own answers; records which were asked. */
  function stubPerAccount(answers: Record<string, { balances: AxiosError | StubResponse; transactions: AxiosError | StubResponse }>) {
    const calls: string[] = [];
    http.get.mockImplementation((url: string) => {
      const [, uid, endpoint] = /\/accounts\/([^/]+)\/(balances|transactions)$/.exec(url) ?? [];
      const answer = uid && endpoint ? answers[uid]?.[endpoint as 'balances' | 'transactions'] : undefined;
      if (uid && endpoint) calls.push(`${uid}/${endpoint}`);
      if (!answer) return Promise.reject(enableBankingFailure(404, { message: 'not stubbed' }));
      return answer instanceof AxiosError ? Promise.reject(answer) : Promise.resolve({ data: answer.data });
    });
    return { calls };
  }

  /** A member edits a row's amount through the transactions controller. */
  async function editAmount(household: Household, transactionKey: number, updatedAmount: number) {
    const next = vi.fn();
    const res = { json: () => res, status: () => res } as unknown as Response;
    const req = { body: { updatedAmount }, headers: {}, params: { transactionId: String(transactionKey) }, query: {}, tenant: household.tenant, user: household.appuser } as unknown as Request;
    await (updateTransaction as (req: Request, res: Response, next: (error?: unknown) => void) => Promise<unknown>)(req, res, next);
    expect(next.mock.calls[0]?.[0]).toBeUndefined();
  }

  async function rowsOf(account: Account) {
    return db.em().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { transactionDate: 'ASC' } });
  }

  const balancesRefused = () => enableBankingFailure(400, { code: 400, error: 'WRONG_REQUEST_PARAMETERS', message: 'Wrong request parameters provided' });
  /** The bank behind Enable Banking failed the call, as seen in production: a 400 with `ASPSP_ERROR`. */
  const bankFailed = () => enableBankingFailure(400, { code: 400, error: 'ASPSP_ERROR', message: 'Error interacting with ASPSP' });
  const balancesOk = (amount: string) => ({ data: { balances: [{ balance_amount: { amount, currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 });

  it.each([
    ['CLBD', false],
    ['ITBD', false],
    ['XPCD', true],
    ['ITAV', true],
    ['OTHR', null],
  ])('records whether a %s balance counts pending payments, and keeps it on a balance derived from the chain', async (type, includesPending) => {
    const { account, connection, household } = await linkedBank();
    const stored = async () => (await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balanceIncludesPending ?? null;
    const transactions = () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 });
    // Left by an earlier sync that got another type.
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { balanceIncludesPending: includesPending !== true }, { filters: false });

    stubEnableBanking({ balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: type }] }, status: 200 }, transactions });
    await sync(household, connection, 5);
    await expect(stored()).resolves.toBe(includesPending);

    stubEnableBanking({ balances: balancesRefused(), transactions });
    await sync(household, connection, 5);
    const derived = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    expect(derived.balanceDerivedAt).toBeInstanceOf(Date);
    expect(derived.balanceIncludesPending ?? null).toBe(includesPending);
  });

  describe('when the balances call fails', () => {
    it.each([
      ['rejects it (400)', balancesRefused(), false],
      ['times out', timeout(), true],
      ['says the bank failed (400 ASPSP_ERROR)', bankFailed(), false],
    ] as const)('syncs the transactions and keeps the last balance when Enable Banking %s', async (_case, failure, retryable) => {
      const { account, connection, earlier, household } = await linkedBank();
      stubEnableBanking({ balances: failure, transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });

      const result = await sync(household, connection, 5);

      // Partial, recorded under the code that says the transactions synced without a balance: it
      // waits, never asks for a reconnect, and is not the generic "your bank isn't available".
      expect(result).toMatchObject({ reportedErrorCode: 'balance_unavailable', status: 'partial' });
      expect(result.everyAccountRejected).toBeFalsy();
      // A refusal, or a bank that fails every balances call, answers the same tomorrow, so it is not
      // retried; a timeout may pass.
      expect(result.partialRetryable).toBe(retryable ? undefined : false);
      expect(result.transaction?.status).toBe('full_success');

      const rows = await db.em().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { transactionDate: 'ASC' } });
      expect(rows.map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'new-1']);
      expect(rows[1]?.settlementAmount).toBe(-12.5);

      // The bank gave no balance, so it is derived from the stored chain: the row that held 500 keeps
      // it, the new row follows from it, and the account ends where the chain does. `refreshedAt`
      // still says when the bank last gave a real balance.
      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after).toMatchObject({ appuserCurrencyBalance: 487.5, balance: 487.5 });
      expect(after.refreshedAt).toEqual(LAST_REFRESH);
      // Marked as derived, so web and mobile say how old the bank's own figure is.
      expect(after.balanceDerivedAt).toBeInstanceOf(Date);
      const earlierAfter = await db.em().findOneOrFail(Transaction, { transactionKey: earlier.transactionKey }, { filters: false });
      expect(earlierAfter.balance).toBe(500);
      expect(rows[1]?.balance).toBe(487.5);
    });

    it('keeps the stored balances when rows older than every stored one arrive', async () => {
      const { account, connection, earlier, household } = await linkedBank();
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('old-1', '2026-09-01', '100.00', 'CRDT'), booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });

      await sync(household, connection, 365);

      const rows = await rowsOf(account);
      expect(rows.map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['old-1', 0], ['earlier', 500], ['new-1', 487.5]]);
      expect(rows.find((row) => row.transactionKey === earlier.transactionKey)?.balance).toBe(500);
      expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(487.5);
    });

    it('keeps the chain consistent when the bank cancels a stored row', async () => {
      const { account, connection, household } = await linkedBank();
      const em = db.em();
      await addTransaction(em, household, { account, amount: -40, appuserCurrencyBalance: 460, date: new Date('2026-10-10T12:00:00Z'), enableBankingTransactionId: 'mid', status: 'BOOKED' });
      await addTransaction(em, household, { account, amount: -10, appuserCurrencyBalance: 450, date: new Date('2026-10-20T12:00:00Z'), enableBankingTransactionId: 'late', status: 'BOOKED' });
      await em.nativeUpdate(Account, { accountKey: account.accountKey }, { appuserCurrencyBalance: 450, balance: 450 });
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [{ ...booked('mid', '2026-10-10', '40.00', 'DBIT'), status: 'CNCL' }] }, status: 200 }) });

      await sync(household, connection, 365);

      // `mid` left the chain: `late` follows from `earlier` alone, and the account from `late`.
      const settled = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId !== 'mid');
      expect(settled.map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['earlier', 500], ['late', 490]]);
      expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(490);
    });

    it('leaves a derived chain as it is when the account is recalculated', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });
      await sync(household, connection, 5);

      await recalculateAccount(db.em(), account.accountKey);

      expect((await rowsOf(account)).map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['earlier', 500], ['new-1', 487.5]]);
      expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(487.5);
    });

    it('keeps no derived mark once the bank sends a balance again', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });
      await sync(household, connection, 5);
      stubEnableBanking({ balances: balancesOk('487.50'), transactions: () => ({ data: { transactions: [] }, status: 200 }) });

      const result = await sync(household, connection, 5);

      expect(result.status).toBe('full_success');
      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after.balanceDerivedAt).toBeNull();
      expect(after.refreshedAt?.getTime()).toBeGreaterThan(LAST_REFRESH.getTime());
    });

    it('does not mark the balance derived when the bank gives one', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: balancesOk('487.50'), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });

      await sync(household, connection, 5);

      expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balanceDerivedAt).toBeNull();
    });

    describe('when the bank sends a balance again after one was derived', () => {
      /** Derives 487.50 (500 - 12.50), then syncs a 10.00 debit with the bank's balance `real`. */
      async function realBalanceAfterDerived(real: string) {
        const bank = await linkedBank();
        stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });
        await sync(bank.household, bank.connection, 5);
        const info = vi.spyOn(logger, 'info');
        stubEnableBanking({ balances: balancesOk(real), transactions: () => ({ data: { transactions: [booked('new-2', '2026-11-22', '10.00', 'DBIT')] }, status: 200 }) });
        await sync(bank.household, bank.connection, 5);
        const drift = info.mock.calls.filter(([, message]) => message === 'Bank balance replaced a derived balance').map(([context]) => context);
        info.mockRestore();
        return { ...bank, drift };
      }

      it.each([
        ['matches what the chain would have derived', '477.50', false],
        ['differs from what the chain would have derived', '470.00', true],
      ] as const)('logs, with no amount, whether the bank\'s balance %s', async (_case, real, differed) => {
        const { account, connection, drift } = await realBalanceAfterDerived(real);

        // Only the ids and the yes or no: never a balance or an amount.
        expect(drift).toEqual([{ accountKey: account.accountKey, bankConnectionKey: connection.bankConnectionKey, differed }]);
        // The bank's figure wins either way: the chain is rebuilt backwards from it.
        const rows = await rowsOf(account);
        expect(rows.at(-1)?.balance).toBe(Number(real));
      });

      it('logs nothing on the syncs after that', async () => {
        const { connection, household } = await realBalanceAfterDerived('477.50');
        const info = vi.spyOn(logger, 'info');
        stubEnableBanking({ balances: balancesOk('477.50'), transactions: () => ({ data: { transactions: [] }, status: 200 }) });

        await sync(household, connection, 5);

        expect(info.mock.calls.some(([, message]) => message === 'Bank balance replaced a derived balance')).toBe(false);
        info.mockRestore();
      });
    });

    describe('when a statement import adds rows newer than the last sync to a derived balance', () => {
      /** A one-step statement import of `rows` into the account, run as its worker would. */
      async function importRows(household: Household, account: Account, rows: { amount: number; date: string; id: string }[]) {
        const adapter: transactionImport.ImportAdapter = {
          format: 'statement',
          parse: () => Promise.resolve({
            rows: rows.map((row, index) => ({ normalized: { amount: row.amount, date: row.date, description: `Statement ${row.id}`, externalId: row.id }, raw: {}, sourceRow: index + 2 })),
            sourceAccounts: [],
            warnings: [],
          }),
        };
        const sent: { correlationId: string; mode: 'commit' | 'parse' }[] = [];
        const enqueue: Enqueue = { send: (_queue, data) => Promise.resolve(`job-${sent.push(data as (typeof sent)[number])}`), sendAfter: () => Promise.resolve(null) };
        const storage: TransactionImportStorage = {
          getAccountCsvBucketName: () => 'csv',
          getObjectBuffer: () => Promise.resolve(Buffer.from('ignored')),
          getObjectSize: () => Promise.resolve(7),
          presignAccountUpload: () => Promise.reject(new Error('not used')),
        };
        const service = () => new TransactionImportService(DI.em.fork(), { adapters: { statement: adapter }, enqueue, storage });
        const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
        await service().create(scope, { accountId: account.accountKey, autoCommit: true, format: 'statement', key: `account-${account.accountKey}-generic-statement.csv` });
        const job = sent.at(-1);
      assert.ok(job);
        await expect(service().run(job.correlationId, `job-${sent.length}`, job.mode)).resolves.toBe(true);
      }

      it('settles them so that the next derivation, and the next refused sync, agree with what it wrote', async () => {
        const { account, connection, household } = await linkedBank();
        stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });
        await sync(household, connection, 5);
        const derived = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
        expect(derived.balance).toBe(487.5);
        expect(derived.balanceDerivedAt).toBeInstanceOf(Date);

        await importRows(household, account, [{ amount: -20, date: '2026-11-22T00:00:00.000Z', id: 'statement-1' }, { amount: 100, date: '2026-11-24T00:00:00.000Z', id: 'statement-2' }]);

        // The import continues the chain from the last synced row, and the account ends where it does.
        const imported = await rowsOf(account);
        expect(imported.map((row) => row.balance)).toEqual([500, 487.5, 467.5, 567.5]);
        const afterImport = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
        expect(afterImport.balance).toBe(567.5);

        // Deriving again from the stored chain changes nothing and lands on the same balance.
        const em = db.em().fork();
        const again = await deriveChainWithoutProviderBalance(em, await em.findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false }));
        expect(again).toMatchObject({ changed: 0, derived: true, tail: { balance: 567.5 } });

        // So does the next sync whose balance the bank refuses again.
        stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [] }, status: 200 }) });
        await sync(household, connection, 5);
        expect((await rowsOf(account)).map((row) => row.balance)).toEqual([500, 487.5, 467.5, 567.5]);
        expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(567.5);
      });
    });

    it('keeps the account balance right when a member edits a row the sync added without a balance', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('r1', '2026-11-19', '50.00', 'DBIT'), booked('r2', '2026-11-20', '20.00', 'DBIT')] }, status: 200 }) });
      await sync(household, connection, 5);
      const [, r1, r2] = await rowsOf(account);
      expect([r1?.balance, r2?.balance]).toEqual([450, 430]);

      assert.ok(r2);
      await editAmount(household, r2.transactionKey, -15);

      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      // 500 - 50 - 15: the chain the edit recomputes opens on the row before it.
      expect(after).toMatchObject({ appuserCurrencyBalance: 435, balance: 435 });
      expect(after.fxStatus).not.toBe('missing');
    });

    it('opens an edit on the first stored balance when the row before it has none', async () => {
      const { account, household } = await linkedBank();
      const em = db.em();
      // Rows stored without a running balance, as an earlier build did.
      await addTransaction(em, household, { account, amount: -50, date: new Date('2026-11-19T12:00:00Z'), enableBankingTransactionId: 'r1', status: 'BOOKED' });
      const r2 = await addTransaction(em, household, { account, amount: -20, date: new Date('2026-11-20T12:00:00Z'), enableBankingTransactionId: 'r2', status: 'BOOKED' });

      await editAmount(household, r2.transactionKey, -15);

      // Never the sum of the suffix (-15), and the stored 500 stays where it is.
      expect((await rowsOf(account)).map((row) => row.balance)).toEqual([500, 450, 435]);
      expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(435);
    });

    it('writes no balance anywhere for an account that has never had one, even after an edit', async () => {
      const { account, connection, household } = await linkedBank({ balance: null });
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('r1', '2026-11-19', '50.00', 'DBIT'), booked('r2', '2026-11-20', '20.00', 'DBIT')] }, status: 200 }) });

      const result = await sync(household, connection, 5);
      expect(result.status).toBe('partial');
      const [, , r2] = await rowsOf(account);
      assert.ok(r2);
      await editAmount(household, r2.transactionKey, -15);

      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after.balance).toBeNull();
      expect((await rowsOf(account)).map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['earlier', null], ['r1', null], ['r2', null]]);
    });

    describe('on an account linked only through its bank connection, as a SimpleFIN one is', () => {
      async function simplefinShaped() {
        const bank = await linkedBank();
        const em = db.em();
        const account = await em.findOneOrFail(Account, { accountKey: bank.account.accountKey }, { filters: false });
        account.enableBankingConnectionKey = undefined;
        // What the account phase stores on the first balance it ever reads.
        account.openingBalance = 500;
        await em.flush();
        return bank;
      }

      it('rebuilds a synced chain backwards from the bank balance, not forwards from the opening one', async () => {
        const { account, connection, household } = await simplefinShaped();
        stubEnableBanking({ balances: balancesOk('430.00'), transactions: () => ({ data: { transactions: [booked('h1', '2026-10-15', '50.00', 'DBIT'), booked('h2', '2026-11-01', '20.00', 'DBIT')] }, status: 200 }) });

        await sync(household, connection, 365);

        expect((await rowsOf(account)).map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['earlier', 500], ['h1', 450], ['h2', 430]]);
        expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(430);
      });

      it('derives the balance from the chain when the bank then refuses one', async () => {
        const { account, connection, household } = await simplefinShaped();
        stubEnableBanking({ balances: balancesOk('430.00'), transactions: () => ({ data: { transactions: [booked('h1', '2026-10-15', '50.00', 'DBIT'), booked('h2', '2026-11-01', '20.00', 'DBIT')] }, status: 200 }) });
        await sync(household, connection, 365);
        stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('n1', '2026-11-20', '10.00', 'DBIT')] }, status: 200 }) });

        await sync(household, connection, 5);

        // 430 - 10, never the opening balance plus every row (920).
        expect((await rowsOf(account)).map((row) => row.balance)).toEqual([500, 450, 430, 420]);
        expect((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance).toBe(420);
      });
    });

    it('adds and removes a row by hand on an account that has never had a balance without inventing one', async () => {
      const { account, connection, household } = await linkedBank({ balance: null });
      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('r1', '2026-11-19', '50.00', 'DBIT')] }, status: 200 }) });
      await sync(household, connection, 5);

      const cash: { transactionKey: number } = await transactionCreationService.createTransaction({
        accountId: account.accountKey,
        appuserKey: household.appuser.appuserKey,
        description: 'cash',
        enteredByHand: true,
        settlementAmount: -5,
        settlementCurrencyId: household.currency.currencyKey,
        transactionDate: new Date('2026-11-21T12:00:00Z'),
        transactionMerchantName: 'Cash',
        transactionTypeId: household.types.cardPayment.transactionTypeKey,
      });

      const accountBalance = async () => (await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance;
      expect(await accountBalance()).toBeNull();
      expect((await rowsOf(account)).map((row) => row.balance)).toEqual([null, null, null]);

      stubEnableBanking({ balances: balancesRefused(), transactions: () => ({ data: { transactions: [booked('r2', '2026-11-22', '20.00', 'DBIT')] }, status: 200 }) });
      await sync(household, connection, 5);
      expect(await accountBalance()).toBeNull();
      expect((await rowsOf(account)).every((row) => row.balance == null)).toBe(true);

      const doomed = await db.em().find(Transaction, { transactionKey: cash.transactionKey }, { filters: false, populate: ['accountKey'] });
      await deleteTransactions(db.em(), { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, doomed);
      expect(await accountBalance()).toBeNull();
      expect((await rowsOf(account)).filter((row) => row.deletedAt == null).every((row) => row.balance == null)).toBe(true);
    });

    it('stops at a rate limit the bank relays, whatever the HTTP status', async () => {
      const { connection, household } = await linkedBank();
      stubEnableBanking({
        balances: enableBankingFailure(400, { code: 400, error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'ASPSP Rate limit exceeded' }),
        transactions: () => ({ data: { transactions: [] }, status: 200 }),
      });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'account', rateLimited: {} });
      expect(http.get.mock.calls.some(([url]) => String(url).endsWith('/transactions'))).toBe(false);
    });

    it.each([
      ['a 401', enableBankingFailure(401, { code: 401, error: 'EXPIRED_SESSION', message: 'Session expired' })],
      ['a session-ended code on a 400', enableBankingFailure(400, { code: 400, error: 'REVOKED_SESSION', message: 'Session revoked' })],
      ['a session that does not exist', enableBankingFailure(404, { code: 404, error: 'SESSION_DOES_NOT_EXIST', message: 'Session does not exist' })],
      ['a session in the wrong status', enableBankingFailure(400, { code: 400, error: 'WRONG_SESSION_STATUS', message: 'Wrong session status' })],
    ] as const)('still fails the account, so the worker checks the consent, on %s', async (_case, failure) => {
      const { connection, household } = await linkedBank();
      stubEnableBanking({ balances: failure, transactions: () => ({ data: { transactions: [] }, status: 200 }) });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ everyAccountRejected: true, failedAt: 'account', status: 'failed' });
    });
  });

  describe('when the bank is too slow to answer', () => {
    it.each([
      ['our request times out', timeout],
      ['Enable Banking says its call to the bank timed out', () => enableBankingFailure(408, { code: 408, error: 'ASPSP_TIMEOUT', message: 'Timeout interacting with ASPSP' })],
    ] as const)('records the run as the bank timing out, not as Enable Banking being down, when %s', async (_case, failure) => {
      const { connection, household } = await linkedBank();
      stubEnableBanking({ balances: failure(), transactions: () => failure() });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'transaction', reportedErrorCode: 'timeout', status: 'failed' });
    });

    it('reports a run that timed out on every account to Sentry once, with the timeout as its error', async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubEnableBanking({ balances: timeout(), transactions: () => timeout() });

      await sync(household, connection, 5);

      expect(sentry.captureException).toHaveBeenCalledOnce();
      const [error, context] = sentry.captureException.mock.calls[0] as [ProviderTimeoutError, { extra: Record<string, unknown>; tags: Record<string, string> }];
      // Still an outage to the sync (retried, a balance skipped), but one that says it timed out.
      expect(error).toBeInstanceOf(UnavailableError);
      expect(error).toMatchObject({ incidentCode: 'timeout', message: expect.stringContaining('timed out') });
      expect(context.tags).toMatchObject({ correlationId: 'correlation-1', stage: 'transaction-phase' });
      expect(context.extra).toMatchObject({ accountsFailedThisWay: 2, runStatus: 'failed' });
    });

    it('reports nothing when the only thing that timed out was a balance', async () => {
      const { connection, household } = await linkedBank();
      stubEnableBanking({ balances: timeout(), transactions: () => ({ data: { transactions: [] }, status: 200 }) });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ reportedErrorCode: 'balance_unavailable', status: 'partial' });
      expect(sentry.captureException).not.toHaveBeenCalled();
    });
  });

  // A bank failing for one connection answered 400 `ASPSP_ERROR` on every call, and each run was
  // reported as Enable Banking rejecting our request.
  describe('when the bank itself fails (ASPSP_ERROR)', () => {
    it('records the run as the bank being unavailable, retried, without asking whether the consent ended', async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubEnableBanking({ balances: bankFailed(), transactions: () => bankFailed() });

      const result = await sync(household, connection, 5);

      // The balances were skipped and the transactions call decided: it failed for every account.
      expect(result).toMatchObject({ failedAt: 'transaction', reportedErrorCode: 'institution_unavailable', status: 'failed' });
      expect(result.failureRetryable).toBeUndefined();
      // Not a rejection: the worker does not ask Enable Banking whether the consent ended.
      expect(result.everyAccountRejected).toBeFalsy();
      // Nothing is marked fresh, and the last balance stays.
      const after = await db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after).toMatchObject({ balance: 500, refreshedAt: LAST_REFRESH });
      expect(after.transactionsRefreshedAt).toBeFalsy();
    });

    it('reports it to Sentry once for the run, as a warning', async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubEnableBanking({ balances: bankFailed(), transactions: () => bankFailed() });

      await sync(household, connection, 5);

      expect(sentry.captureException).toHaveBeenCalledOnce();
      const [error, context] = sentry.captureException.mock.calls[0] as [InstitutionUnavailableError, { extra: Record<string, unknown>; level?: string }];
      expect(error).toBeInstanceOf(InstitutionUnavailableError);
      expect(error).toMatchObject({ incidentCode: 'institution_unavailable', providerError: { code: 'ASPSP_ERROR', status: 400 } });
      expect(context).toMatchObject({ extra: { accountsFailedThisWay: 2, runStatus: 'failed' }, level: 'warning' });
    });

    it('keeps the run partial and retried when the bank fails for one account and another syncs', async () => {
      const { account, connection, household } = await linkedBank();
      const savings = await secondAccount(account);
      stubPerAccount({
        [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: { data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 } },
        'eb-account-2': { balances: bankFailed(), transactions: bankFailed() },
      });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ reportedErrorCode: 'institution_unavailable', status: 'partial' });
      expect(result.partialRetryable).toBeUndefined();
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'new-1']);
      expect(await rowsOf(savings)).toEqual([]);
    });

    it('keeps its own code apart from a timeout on another account', async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubPerAccount({
        [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: timeout() },
        'eb-account-2': { balances: balancesOk('80'), transactions: bankFailed() },
      });

      const result = await sync(household, connection, 5);

      // Two different outages: neither names the run, which keeps the phase's generic code.
      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
      expect(result.reportedErrorCode).toBeUndefined();
      expect(sentry.captureException).toHaveBeenCalledTimes(2);
    });
  });

  // A bug in our own code was reported as Enable Banking being down, in the same Sentry group as a
  // real outage in that run, and only the first message survived.
  describe('when our own code fails, not the bank', () => {
    it("reports the adapter's pagination guard at once as our own error, apart from another account's outage", async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubPerAccount({
        [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: { data: { continuation_key: 'again', transactions: [] }, status: 200 } },
        'eb-account-2': { balances: balancesOk('80'), transactions: enableBankingFailure(503, {}) },
      });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
      expect(sentry.captureException).toHaveBeenCalledTimes(2);
      const reported = sentry.captureException.mock.calls.map(([error]) => error as Error);
      const ours = reported.filter((error) => !(error instanceof BankProviderError));
      expect(ours).toEqual([expect.objectContaining({ message: expect.stringContaining('pagination') })]);
      const outages = reported.filter((error) => error instanceof UnavailableError);
      expect(outages).toEqual([expect.objectContaining({ incidentCode: 'provider_unavailable' })]);
    });

    it('still reports a connection Enable Banking could not be reached on as Enable Banking being unavailable', async () => {
      const { connection, household } = await linkedBank();
      const reset = new AxiosError('read ECONNRESET', 'ECONNRESET');
      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: reset } });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(UnavailableError), expect.objectContaining({ extra: expect.objectContaining({ accountsFailedThisWay: 1 }) }));
    });
  });

  // A closed account answered "Account not found" on every sync: the run ended partial, was retried,
  // and reached Sentry twice a day, while the household was never told the account was gone.
  describe('when the bank no longer gives access to an account', () => {
    const accountGone = (status = 400) => enableBankingFailure(status, { code: status, error: 'ASPSP_ACCOUNT_NOT_ACCESSIBLE', message: 'Account not found' });

    // Nothing synced, so the run is not fine: it fails under the phase's own code (never "one of your
    // accounts" with nothing else synced), and is marked every-account-rejected so the worker asks
    // whether the consent ended. A retry would get the same answer.
    it.each([400, 404])('fails a connection whose only account is gone, without a retry or a Sentry event, whatever the status (%i)', async (status) => {
      const { account, connection, household } = await linkedBank();
      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: accountGone(status) } });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ everyAccountRejected: true, failedAt: 'transaction', failureRetryable: false, status: 'failed' });
      expect(result.reportedErrorCode).toBeUndefined();
      expect(sentry.captureException).not.toHaveBeenCalled();
      // Not marked fresh, and not removed: it is the household's to close or delete.
      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after.transactionsRefreshedAt).toBeFalsy();
      expect(after.deletedAt).toBeFalsy();
    });

    it('skips a balance the bank says is gone like a refused one, and lets the transactions call decide', async () => {
      const { account, connection, household } = await linkedBank();
      const { calls } = stubPerAccount({ [ACCOUNT_UID]: { balances: accountGone(), transactions: { data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 } } });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ partialRetryable: false, reportedErrorCode: 'balance_unavailable', status: 'partial' });
      expect(calls).toEqual([`${ACCOUNT_UID}/balances`, `${ACCOUNT_UID}/transactions`]);
      expect(sentry.captureException).not.toHaveBeenCalled();
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'new-1']);
      const after = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after.refreshedAt).toEqual(LAST_REFRESH);
      expect(after.transactionsRefreshedAt).toBeInstanceOf(Date);
    });

    it("keeps syncing the connection's other accounts, and records the run as account_unavailable", async () => {
      const { account, connection, household } = await linkedBank();
      const other = await secondAccount(account);
      const { calls } = stubPerAccount({
        [ACCOUNT_UID]: { balances: accountGone(), transactions: accountGone() },
        'eb-account-2': { balances: balancesOk('80'), transactions: { data: { transactions: [booked('other-1', '2026-11-20', '20.00', 'CRDT')] }, status: 200 } },
      });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ partialRetryable: false, reportedErrorCode: 'account_unavailable', status: 'partial' });
      expect(sentry.captureException).not.toHaveBeenCalled();
      // The balances call's answer alone does not decide: the transactions call is asked too.
      expect(calls).toContain(`${ACCOUNT_UID}/transactions`);
      expect((await rowsOf(other)).map((row) => row.enableBankingTransactionId)).toEqual(['other-1']);
      const [goneAfter, otherAfter] = await Promise.all([account, other].map((item) => db.em().fork().findOneOrFail(Account, { accountKey: item.accountKey }, { filters: false })));
      expect(otherAfter).toMatchObject({ balance: 80 });
      expect(otherAfter?.transactionsRefreshedAt).toBeInstanceOf(Date);
      // The gone account keeps the last balance the bank gave.
      expect(goneAfter).toMatchObject({ balance: 500, refreshedAt: LAST_REFRESH });
      expect(goneAfter?.transactionsRefreshedAt).toBeFalsy();
      // Named on the gone account only, so the clients can say which account it is.
      expect(goneAfter?.bankUnavailableSince).toBeInstanceOf(Date);
      expect(otherAfter?.bankUnavailableSince).toBeFalsy();
    });

    it('clears the mark once the bank sends the account again, even when one of its rows cannot be stored', async () => {
      const { account, connection, household } = await linkedBank();
      const reread = () => db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: accountGone() } });
      await sync(household, connection, 5);
      expect((await reread()).bankUnavailableSince).toBeInstanceOf(Date);

      // A row in a currency the household does not know is refused; the bank still answered.
      const unstorable = { ...booked('odd-1', '2026-11-20', '5.00', 'DBIT'), transaction_amount: { amount: '5.00', currency: 'ZZZ' } };
      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: { data: { transactions: [unstorable] }, status: 200 } } });
      const result = await sync(household, connection, 5);

      expect(result.transaction?.status).toBe('failed');
      expect((await reread()).bankUnavailableSince).toBeFalsy();
    });

    it('keeps the date the bank first said an account was gone, and clears it once the account syncs again', async () => {
      const { account, connection, household } = await linkedBank();
      const other = await secondAccount(account);
      const otherSyncs = { balances: balancesOk('80'), transactions: { data: { transactions: [] }, status: 200 } };
      const reread = () => db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });

      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: accountGone() }, 'eb-account-2': otherSyncs });
      await sync(household, connection, 5);
      const since = (await reread()).bankUnavailableSince;
      expect(since).toBeInstanceOf(Date);

      await sync(household, connection, 5);
      expect((await reread()).bankUnavailableSince).toEqual(since);

      stubPerAccount({ [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: { data: { transactions: [] }, status: 200 } }, 'eb-account-2': otherSyncs });
      const result = await sync(household, connection, 5);
      expect(result.status).toBe('full_success');
      expect((await reread()).bankUnavailableSince).toBeFalsy();
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: other.accountKey }, { filters: false })).bankUnavailableSince).toBeFalsy();
    });

    it("does not hide another account's failure: the run keeps its code, its retry and its Sentry event", async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      stubPerAccount({
        [ACCOUNT_UID]: { balances: balancesOk('500'), transactions: accountGone() },
        'eb-account-2': { balances: balancesOk('80'), transactions: timeout() },
      });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'transaction', reportedErrorCode: 'timeout', status: 'failed' });
      expect(result.failureRetryable).toBeUndefined();
      expect(result.everyAccountRejected).toBeFalsy();
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(UnavailableError), expect.objectContaining({ extra: expect.objectContaining({ accountsFailedThisWay: 1 }) }));
    });
  });

  // A household's own Enable Banking application stopped being active: every account call answered
  // 403 "Application is not active". The run was recorded as Enable Banking being down, retried, and
  // sent to Sentry on every run, while the household was told to wait.
  describe('when the Enable Banking application is not active', () => {
    const applicationInactive = () => enableBankingFailure(403, { code: 403, message: 'Application is not active' });

    it('fails the run under its own code, without a retry, a Sentry event or a consent check', async () => {
      const { account, connection, household } = await linkedBank();
      await secondAccount(account);
      const warn = vi.spyOn(logger, 'warn');
      stubEnableBanking({ balances: applicationInactive(), transactions: () => applicationInactive() });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'provider_application_inactive', status: 'failed' });
      // Not a sign the bank ended the consent: nothing asks Enable Banking about the session.
      expect(result.everyAccountRejected).toBeFalsy();
      expect(sentry.captureException).not.toHaveBeenCalled();
      // Logged once for the run, with how many accounts it stopped.
      const runWarnings = warn.mock.calls.filter(([context]) => (context as { accountsFailedThisWay?: number }).accountsFailedThisWay !== undefined);
      expect(runWarnings).toEqual([[expect.objectContaining({ accountsFailedThisWay: 2, correlationId: 'correlation-1' }), expect.any(String)]]);
      // Nothing is marked fresh, and the last balance stays.
      const after = await db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      expect(after).toMatchObject({ balance: 500, refreshedAt: LAST_REFRESH });
      expect(after.transactionsRefreshedAt).toBeFalsy();
      warn.mockRestore();
    });

    const forbidden = () => enableBankingFailure(403, { code: 403, error: 'ACCESS_DENIED', message: 'Access to this resource is denied' });

    it('records another 403 on every call as something the household must act on, not as Enable Banking being down', async () => {
      const { connection, household } = await linkedBank();
      stubEnableBanking({ balances: forbidden(), transactions: () => forbidden() });

      const result = await sync(household, connection, 5);

      // The balance is skipped and the transactions call decides: it is refused too.
      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
      expect(result.reportedErrorCode).toBeUndefined();
      // A 403 is not a 400 or 401 rejection: nothing asks whether the consent ended.
      expect(result.everyAccountRejected).toBeFalsy();
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ incidentCode: 'authentication', status: 403 }), expect.anything());
      expect(sentry.captureException.mock.calls[0]?.[0]).not.toBeInstanceOf(UnavailableError);
    });

    it('skips a balance refused with another 403 like a refused one, and syncs the transactions', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: forbidden(), transactions: () => ({ data: { transactions: [booked('new-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 }) });

      const result = await sync(household, connection, 5);

      expect(result).toMatchObject({ partialRetryable: false, reportedErrorCode: 'balance_unavailable', status: 'partial' });
      expect(sentry.captureException).not.toHaveBeenCalled();
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'new-1']);
    });
  });

  // The person replaced the key at Enable Banking: every call answers 401 "Wrong signature".
  it('records a refused key as an authentication failure, logged instead of sent to Sentry, without a retry or a consent check', async () => {
    const { connection, household } = await linkedBank();
    const keyRefused = () => enableBankingFailure(401, { code: 401, message: 'Wrong signature' });
    stubEnableBanking({ balances: keyRefused(), transactions: () => keyRefused() });

    const result = await sync(household, connection, 5);

    expect(result).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'authentication', status: 'failed' });
    expect(result.everyAccountRejected).toBeFalsy();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  describe('when the bank refuses the transaction period', () => {
    const wrongPeriod = () => enableBankingFailure(422, { code: 422, error: 'WRONG_TRANSACTIONS_PERIOD', message: 'Wrong transactions period requested' });
    /** 89 days counting today: a day's margin under PSD2's 90 for a bank counting in its own time zone. */
    const fallbackFrom = () => {
      const today = new Date();
      return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 88)).toISOString().slice(0, 10);
    };

    it('asks once more for the last 89 days and syncs what that returns', async () => {
      const { account, connection, household } = await linkedBank();
      const { transactionCalls } = stubEnableBanking({
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: (params) => (params.date_from ?? '') < fallbackFrom() ? wrongPeriod() : { data: { transactions: [booked('recent-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 },
      });

      const result = await sync(household, connection, 365);

      expect(result.status).toBe('full_success');
      expect(transactionCalls).toHaveLength(2);
      expect(transactionCalls[1]?.date_from).toBe(fallbackFrom());
      const rows = await db.em().find(Transaction, { accountKey: { accountKey: account.accountKey }, enableBankingTransactionId: 'recent-1' }, { filters: false });
      expect(rows).toHaveLength(1);
      // The balance came back, so the chain is rebuilt from it as usual.
      expect(rows[0]?.balance).toBe(487.5);
    });

    it('records the shorter window it used', async () => {
      const { household } = await linkedBank();
      const em = db.em();
      const connection = await em.findOneOrFail(BankConnection, { externalId: 'session-1' });
      stubEnableBanking({
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: (params) => (params.date_from ?? '') < fallbackFrom() ? wrongPeriod() : { data: { transactions: [] }, status: 200 },
      });

      const result = await accountInitialSyncTransactionService.syncTransactionsForRequisition({
        connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: 'session-1', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
        fetchWindowDays: 365,
      }, { provider });

      expect(result.historyShortened).toEqual([{ accountId: ACCOUNT_UID, fetchedFrom: fallbackFrom() }]);
    });

    it('asks the next full sync for the shorter window straight away', async () => {
      const { account, connection, household } = await linkedBank();
      const answers = {
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: (params: { date_from?: string }) => (params.date_from ?? '') < fallbackFrom() ? wrongPeriod() : { data: { transactions: [booked('recent-1', '2026-11-20', '12.50', 'DBIT')] }, status: 200 },
      };
      stubEnableBanking(answers);
      await sync(household, connection, 365);
      const { transactionCalls } = stubEnableBanking(answers);

      const result = await sync(household, connection, 365);

      // One call, for the window the bank served last time: no refused request first.
      expect(transactionCalls.map((call) => call.date_from)).toEqual([fallbackFrom()]);
      expect(result.status).toBe('full_success');
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'recent-1']);
    });

    it('still asks a short refresh for its own short window', async () => {
      const { connection, household } = await linkedBank();
      const answers = {
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: (params: { date_from?: string }) => (params.date_from ?? '') < fallbackFrom() ? wrongPeriod() : { data: { transactions: [] }, status: 200 },
      };
      stubEnableBanking(answers);
      await sync(household, connection, 365);
      const { transactionCalls } = stubEnableBanking(answers);

      await sync(household, connection, 5);

      const fiveDaysAgo = new Date();
      fiveDaysAgo.setDate(fiveDaysAgo.getDate() - 5);
      expect(transactionCalls.map((call) => call.date_from)).toEqual([fiveDaysAgo.toISOString().slice(0, 10)]);
    });

    it('keeps the long window for an account the bank did not refuse, or did not serve', async () => {
      const { account, connection, household } = await linkedBank();
      const em = db.em();
      // A second account on the same connection, and a third.
      const second = em.create(Account, { accountFinancialInstitutionKey: account.accountFinancialInstitutionKey, accountId: 'eb-account-2', accountName: 'Savings', accountOwnerAppuserKey: household.appuser, balance: 100, bankConnectionKey: connection, closed: false, currencyKey: household.currency, enableBankingConnectionKey: account.enableBankingConnectionKey, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      const third = em.create(Account, { accountFinancialInstitutionKey: account.accountFinancialInstitutionKey, accountId: 'eb-account-3', accountName: 'Card', accountOwnerAppuserKey: household.appuser, balance: 0, bankConnectionKey: connection, closed: false, currencyKey: household.currency, enableBankingConnectionKey: account.enableBankingConnectionKey, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const calls: { account: string; date_from?: string }[] = [];
      let firstRun = true;
      http.get.mockImplementation((url: string, config?: { params?: { date_from?: string } }) => {
        if (url.endsWith('/balances')) return Promise.resolve({ data: { balances: [{ balance_amount: { amount: '100.00', currency: 'EUR' }, balance_type: 'CLBD' }] } });
        const uid = url.split('/').at(-2) ?? '';
        const from = config?.params?.date_from ?? '';
        calls.push({ account: uid, date_from: from });
        // The first account's bank refuses a year; the second times out on the first run.
        if (uid === ACCOUNT_UID && from < fallbackFrom()) return Promise.reject(wrongPeriod());
        if (uid === 'eb-account-2' && firstRun) return Promise.reject(timeout());
        return Promise.resolve({ data: { transactions: [] } });
      });

      await sync(household, connection, 365);
      firstRun = false;
      calls.length = 0;
      // The retry of that first sync.
      await sync(household, connection, 365);

      const yearAgo = new Date();
      yearAgo.setDate(yearAgo.getDate() - 365);
      const longFrom = yearAgo.toISOString().slice(0, 10);
      expect([...calls].sort((a, b) => a.account.localeCompare(b.account))).toEqual([
        { account: ACCOUNT_UID, date_from: fallbackFrom() },
        { account: 'eb-account-2', date_from: longFrom },
        { account: 'eb-account-3', date_from: longFrom },
      ]);
      const stored = await db.em().fork().find(Account, { accountKey: { $in: [account.accountKey, second.accountKey, third.accountKey] } }, { filters: false, orderBy: { accountKey: 'ASC' } });
      expect(stored.map((row) => row.historyWindowDays ?? null)).toEqual([88, null, null]);
    });

    it('fails the account as before when the shorter window is refused too', async () => {
      const { connection, household } = await linkedBank();
      const { transactionCalls } = stubEnableBanking({
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: () => wrongPeriod(),
      });

      const result = await sync(household, connection, 365);

      expect(transactionCalls).toHaveLength(2);
      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
    });

    it('does not retry another 422', async () => {
      const { connection, household } = await linkedBank();
      const { transactionCalls } = stubEnableBanking({
        balances: { data: { balances: [{ balance_amount: { amount: '487.50', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 },
        transactions: () => enableBankingFailure(422, { code: 422, error: 'ASPSP_ERROR', message: 'Error interacting with ASPSP' }),
      });

      const result = await sync(household, connection, 365);

      expect(transactionCalls).toHaveLength(1);
      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
    });
  });

  /*
   * The scheduled sync asks each account for the days since its last successful refresh, so the
   * days of failed runs (a slow bank, an outage, a lapsed consent) are fetched once it answers again.
   */
  describe('when the scheduled sync catches up after days without one', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
    const balance = { data: { balances: [{ balance_amount: { amount: '500.00', currency: 'EUR' }, balance_type: 'CLBD' }] }, status: 200 };
    const pendingHold = (date: string) => ({ ...booked('hold-1', date, '60.00', 'DBIT'), status: 'PDNG' });

    function scheduledSync(household: Household, connection: BankConnection, window: { fetchWindowDays: number; maxFetchWindowDays: number } = SCHEDULED_SYNC_WINDOW) {
      return runBankSyncPhases({
        accountService: accountInitialSyncAccountService,
        connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: 'session-1', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
        correlationId: 'correlation-1',
        provider,
        queueJobId: 'job-1',
        transactionService: accountInitialSyncTransactionService,
        ...window,
      });
    }

    /** Its last refresh `days` days ago, less a minute, so the time the test takes to reach the sync never adds a day. */
    async function lastRefreshed(account: Account, days: number) {
      await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { transactionsRefreshedAt: new Date(Date.now() - days * DAY_MS + 60_000) });
    }

    /** A bank that lists every row of `history` on or after the asked `date_from`. */
    function bankListing(history: () => ReturnType<typeof booked>[]) {
      return stubEnableBanking({ balances: balance, transactions: (params) => ({ data: { transactions: history().filter((row) => row.booking_date >= (params.date_from ?? '')) }, status: 200 }) });
    }

    it('fetches from the last refresh, less two days, and stores each row once over overlapping windows', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 20);
      let history = [booked('gap-1', daysAgo(15), '30.00', 'DBIT'), booked('recent-1', daysAgo(3), '12.50', 'DBIT'), pendingHold(daysAgo(1))];
      const first = bankListing(() => history);

      expect(await scheduledSync(household, connection)).toMatchObject({ status: 'full_success' });
      expect(first.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(22)]);
      const stored = await rowsOf(account);
      expect(stored.map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'gap-1', 'recent-1', 'hold-1']);
      const hold = stored.find((row) => row.enableBankingTransactionId === 'hold-1');

      // Four hours later: the bank books the hold and lists a new row. The window overlaps the last one.
      history = [booked('gap-1', daysAgo(15), '30.00', 'DBIT'), booked('recent-1', daysAgo(3), '12.50', 'DBIT'), booked('hold-1', daysAgo(1), '60.00', 'DBIT'), booked('today-1', daysAgo(0), '8.00', 'DBIT')];
      const second = bankListing(() => history);
      expect(await scheduledSync(household, connection)).toMatchObject({ status: 'full_success' });
      expect(second.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5)]);

      // A reconnect's initial sync then asks for the whole year, overlapping both.
      bankListing(() => history);
      expect(await sync(household, connection, 365)).toMatchObject({ status: 'full_success' });

      const rows = await db.em().fork().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { transactionDate: 'ASC' }, populate: ['transactionStatusKey'] });
      expect(rows.map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'gap-1', 'recent-1', 'hold-1', 'today-1']);
      // The hold was booked in place: the same row, not a second one.
      const booking = rows.find((row) => row.enableBankingTransactionId === 'hold-1');
      expect(booking?.transactionKey).toBe(hold?.transactionKey);
      expect(booking?.transactionStatusKey?.name).toBe('BOOKED');
    });

    it('keeps a stored pending the catch-up window still lists as pending', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 10);
      bankListing(() => [pendingHold(daysAgo(2))]);
      await scheduledSync(household, connection);
      const [hold] = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId === 'hold-1');
      await lastRefreshed(account, 10);

      bankListing(() => [pendingHold(daysAgo(2))]);
      await scheduledSync(household, connection);

      const holds = await db.em().fork().find(Transaction, { accountKey: { accountKey: account.accountKey }, enableBankingTransactionId: 'hold-1' }, { filters: false, populate: ['transactionStatusKey'] });
      expect(holds.map((row) => [row.transactionKey, row.transactionStatusKey?.name])).toEqual([[hold?.transactionKey, 'PENDING']]);
    });

    it('moves the next window forward only once the bank has answered', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 20);
      const failing = stubEnableBanking({ balances: balance, transactions: () => timeout() });
      expect(await scheduledSync(household, connection)).toMatchObject({ status: 'failed' });
      const answering = bankListing(() => [booked('gap-1', daysAgo(15), '30.00', 'DBIT')]);

      await scheduledSync(household, connection);

      // The failed run tried the catch-up, then the recent days; the next asks for the catch-up again.
      expect([...failing.transactionCalls, ...answering.transactionCalls].map((call) => call.date_from)).toEqual([daysAgo(22), daysAgo(5), daysAgo(22)]);
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'gap-1']);
    });

    const wrongPeriod = () => enableBankingFailure(422, { code: 422, error: 'WRONG_TRANSACTIONS_PERIOD', message: 'Wrong transactions period requested' });
    /** A bank that serves `days` days back without fresh authentication, and refuses any longer period. */
    const servingDays = (days: number, rows: () => ReturnType<typeof booked>[]) => (params: { date_from?: string }) => (params.date_from ?? '') < daysAgo(days)
      ? wrongPeriod()
      : { data: { transactions: rows().filter((row) => row.booking_date >= (params.date_from ?? '')) }, status: 200 };
    const storedAccount = (account: Account) => db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });

    it('asks a long-stale account for what a bank serves without fresh authentication, so it is never refused', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 150);
      const { transactionCalls } = stubEnableBanking({ balances: balance, transactions: servingDays(88, () => [booked('gap-1', daysAgo(30), '30.00', 'DBIT')]) });

      const result = await scheduledSync(household, connection);

      expect(result).toMatchObject({ status: 'full_success' });
      // The day the adapter's own fallback starts from: one call, no refused request first.
      expect(transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(88)]);
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'gap-1']);
      const after = await storedAccount(account);
      expect(after.transactionsRefreshedAt?.getTime()).toBeGreaterThan(Date.now() - DAY_MS);
      expect(after.historyWindowDays ?? null).toBeNull();
    });

    it('records no shorter history from a catch-up the bank refused, so a reconnect still asks for the whole year', async () => {
      const { account, connection, household } = await linkedBank();
      const answers = { balances: balance, transactions: servingDays(88, () => [booked('gap-1', daysAgo(30), '30.00', 'DBIT')]) };
      const { transactionCalls } = stubEnableBanking(answers);

      // A catch-up up to a year: refused, and served the 89 days counting today.
      const result = await scheduledSync(household, connection, { fetchWindowDays: 5, maxFetchWindowDays: 365 });

      expect(result).toMatchObject({ status: 'full_success' });
      expect(transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(365), daysAgo(88)]);
      expect((await storedAccount(account)).historyWindowDays ?? null).toBeNull();
      const reconnect = stubEnableBanking(answers);
      await sync(household, connection, 365);
      expect(reconnect.transactionCalls[0]?.date_from).toBe(daysAgo(365));
    });

    it('syncs the recent days of a bank that refuses even that catch-up, and still owes the rest', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 150);
      const before = (await storedAccount(account)).transactionsRefreshedAt;
      const { transactionCalls } = stubEnableBanking({ balances: balance, transactions: servingDays(60, () => [booked('gap-1', daysAgo(30), '30.00', 'DBIT'), booked('recent-1', daysAgo(2), '12.50', 'DBIT')]) });

      const result = await scheduledSync(household, connection);

      expect(result).toMatchObject({ status: 'full_success' });
      expect(transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(88), daysAgo(5)]);
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'recent-1']);
      expect((await storedAccount(account)).transactionsRefreshedAt).toEqual(before);
    });

    it('syncs the recent days of a bank too slow for a long window, and asks for the catch-up again next run', async () => {
      const { account, connection, household } = await linkedBank();
      await lastRefreshed(account, 30);
      const before = (await storedAccount(account)).transactionsRefreshedAt;
      // The bank times out on anything longer than 10 days.
      const slowBank = { balances: balance, transactions: (params: { date_from?: string }) => (params.date_from ?? '') < daysAgo(10) ? timeout() : { data: { transactions: [booked('recent-1', daysAgo(2), '12.50', 'DBIT')] }, status: 200 } };
      const first = stubEnableBanking(slowBank);

      const result = await scheduledSync(household, connection);

      expect(result).toMatchObject({ status: 'full_success' });
      expect(first.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(32), daysAgo(5)]);
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'recent-1']);
      expect((await storedAccount(account)).transactionsRefreshedAt).toEqual(before);

      const next = stubEnableBanking(slowBank);
      await scheduledSync(household, connection);
      expect(next.transactionCalls[0]?.date_from).toBe(daysAgo(32));
      expect((await rowsOf(account)).map((row) => row.enableBankingTransactionId)).toEqual(['earlier', 'recent-1']);
    });
  });

  /*
   * A card account's rows carry the day of the purchase in `transaction_date` ("for card transaction:
   * date of the transaction", https://enablebanking.com/docs/api/reference/#transaction). Their
   * `booking_date` is the day the bank booked them, which some banks set to the day the rows are read,
   * so it moves forward on every sync.
   */
  describe('on a credit-card account', () => {
    /** A card purchase as the bank lists it on the day `bookedOn`: entry reference, operation date, MCC. */
    const cardPurchase = (id: string, operatedOn: string, bookedOn: string, amount: string) => ({
      booking_date: bookedOn,
      credit_debit_indicator: 'DBIT',
      creditor: { name: `Example Merchant ${id}` },
      entry_reference: id,
      merchant_category_code: '5411',
      remittance_information: [`COMPRA ${id}`],
      status: 'BOOK',
      transaction_amount: { amount, currency: 'EUR' },
      transaction_date: operatedOn,
    });
    const cardFeed = (bookedOn: string) => ({
      data: {
        transactions: [
          cardPurchase('card-1', '2026-11-03', bookedOn, '42.10'),
          cardPurchase('card-2', '2026-11-12', bookedOn, '9.90'),
          // A hold not yet booked: only the operation date.
          { credit_debit_indicator: 'DBIT', creditor: { name: 'Example Fuel' }, entry_reference: 'card-hold-1', status: 'PDNG', transaction_amount: { amount: '60.00', currency: 'EUR' }, transaction_date: '2026-11-27' },
        ],
      },
      status: 200,
    });

    /** Types the account as a credit card, as the bank's `CARD` or turning on "Credit card account" does. */
    async function markCard(account: Account) {
      const em = db.em();
      const creditCard = (await em.findOne(AccountType, { description: 'CREDIT_CARD' })) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
      await em.flush();
      await em.nativeUpdate(Account, { accountKey: account.accountKey }, { accountTypeKey: creditCard });
    }

    async function linkedCard() {
      const bank = await linkedBank();
      await markCard(bank.account);
      return bank;
    }

    async function datesOf(account: Account): Promise<Record<string, string | undefined>> {
      const rows = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId !== 'earlier');
      return Object.fromEntries(rows.map((row): [string, string | undefined] => [row.enableBankingTransactionId ?? '', row.transactionDate?.toISOString().slice(0, 10)]));
    }

    it('dates each transaction by the day of the card operation, not the day the bank booked it', async () => {
      const { account, connection, household } = await linkedCard();
      stubEnableBanking({ balances: balancesOk('-111.90'), transactions: () => cardFeed('2026-11-28') });

      await sync(household, connection, 90);

      expect(await datesOf(account)).toEqual({ 'card-1': '2026-11-03', 'card-2': '2026-11-12', 'card-hold-1': '2026-11-27' });
    });

    it('keeps those dates on every later sync, and stores no row twice', async () => {
      const { account, connection, household } = await linkedCard();
      stubEnableBanking({ balances: balancesOk('-111.90'), transactions: () => cardFeed('2026-11-28') });
      await sync(household, connection, 90);
      const keysBefore = (await rowsOf(account)).map((row) => row.transactionKey);

      // The next day the bank books the same rows again, on the new day.
      stubEnableBanking({ balances: balancesOk('-111.90'), transactions: () => cardFeed('2026-11-29') });
      await sync(household, connection, 90);

      expect(await datesOf(account)).toEqual({ 'card-1': '2026-11-03', 'card-2': '2026-11-12', 'card-hold-1': '2026-11-27' });
      expect((await rowsOf(account)).map((row) => row.transactionKey)).toEqual(keysBefore);
    });

    it('stores a purchase the bank sends without any id once, though the bank books it again on a later day', async () => {
      const { account, connection, household } = await linkedCard();
      const withoutIds = (bookedOn: string) => ({ data: { transactions: [{ ...cardPurchase('card-1', '2026-11-03', bookedOn, '42.10'), entry_reference: undefined }] }, status: 200 });
      stubEnableBanking({ balances: balancesOk('-42.10'), transactions: () => withoutIds('2026-11-28') });
      await sync(household, connection, 90);
      const keysBefore = (await rowsOf(account)).map((row) => row.transactionKey);

      stubEnableBanking({ balances: balancesOk('-42.10'), transactions: () => withoutIds('2026-11-29') });
      await sync(household, connection, 90);

      expect((await rowsOf(account)).map((row) => row.transactionKey)).toEqual(keysBefore);
      const purchases = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId !== 'earlier');
      expect(purchases.map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual(['2026-11-03']);
    });

    it('corrects, in place, a row an earlier sync dated by the day it was booked', async () => {
      const { account, connection, household } = await linkedCard();
      const misdated = await addTransaction(db.em(), household, { account, amount: -42.1, date: new Date('2026-11-25T00:00:00Z'), enableBankingTransactionId: 'card-1', status: 'BOOKED' });
      stubEnableBanking({ balances: balancesOk('-111.90'), transactions: () => cardFeed('2026-11-28') });

      await sync(household, connection, 90);

      const rows = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId === 'card-1');
      expect(rows.map((row) => [row.transactionKey, row.transactionDate?.toISOString().slice(0, 10)])).toEqual([[misdated.transactionKey, '2026-11-03']]);
    });

    it('still finds a row stored under its transaction_id and its booking date, and stores it once', async () => {
      const { account, connection, household } = await linkedCard();
      // Stored before ids moved to `entry_reference`: keyed by `transaction_id`, dated by the booking.
      const legacy = await addTransaction(db.em(), household, { account, amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: 'legacy-tx-1', status: 'BOOKED' });
      stubEnableBanking({ balances: balancesOk('-42.10'), transactions: () => ({ data: { transactions: [{ ...cardPurchase('card-1', '2026-11-03', '2026-11-28', '42.10'), transaction_id: 'legacy-tx-1' }] }, status: 200 }) });

      await sync(household, connection, 90);

      const rows = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId !== 'earlier');
      expect(rows.map((row) => [row.transactionKey, row.enableBankingTransactionId, row.transactionDate?.toISOString().slice(0, 10)])).toEqual([[legacy.transactionKey, 'card-1', '2026-11-03']]);
    });

    it('books, in place, a pending an earlier sync dated by its booking date, once the account is a card', async () => {
      const { account, connection, household } = await linkedBank();
      // Synced before the account was a card: the hold is stored on its booking date, 8 days after the purchase.
      const hold = { booking_date: '2026-11-27', credit_debit_indicator: 'DBIT', creditor: { name: 'Example Fuel' }, entry_reference: 'hold-1', status: 'PDNG', transaction_amount: { amount: '60.00', currency: 'EUR' }, transaction_date: '2026-11-19' };
      stubEnableBanking({ balances: balancesOk('440.00'), transactions: () => ({ data: { transactions: [hold] }, status: 200 }) });
      await sync(household, connection, 90);
      const [stored] = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId === 'hold-1');
      expect(stored?.transactionDate?.toISOString().slice(0, 10)).toBe('2026-11-27');

      // The account becomes a card, and the bank then books the hold under a new entry reference.
      await markCard(account);
      stubEnableBanking({ balances: balancesOk('440.00'), transactions: () => ({ data: { transactions: [{ ...hold, booking_date: '2026-11-28', entry_reference: 'card-9', status: 'BOOK' }] }, status: 200 }) });
      await sync(household, connection, 90);

      const rows = (await rowsOf(account)).filter((row) => row.enableBankingTransactionId !== 'earlier');
      expect(rows.map((row) => [row.transactionKey, row.enableBankingTransactionId, row.transactionDate?.toISOString().slice(0, 10)])).toEqual([[stored?.transactionKey, 'card-9', '2026-11-19']]);
      const promoted = await db.em().findOneOrFail(Transaction, { transactionKey: stored?.transactionKey ?? 0 }, { filters: false, populate: ['transactionStatusKey'] });
      expect(promoted.transactionStatusKey?.name).toBe('BOOKED');
    });

    describe('when an account already synced becomes a card', () => {
      const DAY_MS = 24 * 60 * 60 * 1000;
      const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
      const storedAccount = (account: Account) => db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
      /** The bank lists what it booked in the asked period, all of it booked on the day of the first import. */
      const importedOn = daysAgo(30);
      // Keep the same operation dates on every sync, even if the suite crosses midnight UTC.
      const purchaseDates = { 'card-1': daysAgo(60), 'card-2': daysAgo(45) };
      const purchases = () => [cardPurchase('card-1', purchaseDates['card-1'], importedOn, '42.10'), cardPurchase('card-2', purchaseDates['card-2'], importedOn, '9.90')];
      const importDates = { 'card-1': importedOn, 'card-2': importedOn };
      const listing = (rows: () => ReturnType<typeof cardPurchase>[]) => (params: { date_from?: string }) => ({ data: { transactions: rows().filter((row) => row.booking_date >= (params.date_from ?? '')) }, status: 200 });

      function scheduledSync(household: Household, connection: BankConnection) {
        return runBankSyncPhases({
          accountService: accountInitialSyncAccountService,
          connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: 'session-1', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
          correlationId: 'correlation-1',
          provider,
          queueJobId: 'job-1',
          transactionService: accountInitialSyncTransactionService,
          ...SCHEDULED_SYNC_WINDOW,
        });
      }

      /** Imported a year back while it was not a card, so every row carries its booking date. */
      async function importedBeforeCard(rows: () => ReturnType<typeof cardPurchase>[] = purchases) {
        const bank = await linkedBank();
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(rows) });
        await sync(bank.household, bank.connection, 365);
        return bank;
      }

      it('corrects the dates of the rows the first import stored, in place, and asks for them once', async () => {
        const { account, connection, household } = await importedBeforeCard();
        expect(await datesOf(account)).toEqual(importDates);
        const before = await rowsOf(account);
        const noted = before.find((row) => row.enableBankingTransactionId === 'card-1');
        await db.em().fork().nativeUpdate(Transaction, { transactionKey: noted?.transactionKey ?? 0 }, { notes: 'Birthday present', reviewed: true }, { filters: false });
        await markCard(account);

        const first = stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(purchases) });
        expect(await scheduledSync(household, connection)).toMatchObject({ status: 'full_success' });

        // Its own sync first, then the history.
        expect(first.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5), daysAgo(88)]);
        expect(await datesOf(account)).toEqual(purchaseDates);
        const after = await db.em().fork().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { transactionDate: 'ASC' } });
        expect(after.map((row) => row.transactionKey).sort()).toEqual(before.map((row) => row.transactionKey).sort());
        expect(after.find((row) => row.enableBankingTransactionId === 'card-1')).toMatchObject({ notes: 'Birthday present', reviewed: true });
        // The running balances follow the new order and still end on the bank's balance.
        expect(after.slice(1).map((row) => [row.enableBankingTransactionId, Number(row.balance)])).toEqual([['card-1', 457.9], ['card-2', 448]]);
        expect(Number((await storedAccount(account)).balance)).toBe(448);

        const next = stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(purchases) });
        await scheduledSync(household, connection);
        expect(next.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5)]);
      });

      it.each([
        ['the bank sends the days of purchase', purchases, purchases, { boughtAnotherDay: 2, corrected: 2, matched: 2, misdated: 2 }],
        ['the bank sends booking days only', () => purchases().map((row) => ({ ...row, transaction_date: row.booking_date })), undefined, { boughtAnotherDay: 0, corrected: 0, matched: 2, misdated: 0 }],
        ['no stored row is recognised', purchases, () => [cardPurchase('card-8', daysAgo(60), importedOn, '7.10'), cardPurchase('card-9', daysAgo(45), importedOn, '3.20')], { boughtAnotherDay: 2, corrected: 0, matched: 0, misdated: 0 }],
      ])('logs what tells why it corrected as many dates as it did, when %s', async (_when, imported, listed, counts) => {
        const { account, connection, household } = await importedBeforeCard(imported);
        await markCard(account);
        const info = vi.spyOn(logger, 'info');
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(listed ?? imported) });
        await scheduledSync(household, connection);

        const logged = info.mock.calls.map(([fields]) => fields).filter((fields) => typeof fields === 'object' && fields !== null && 'misdated' in fields);
        expect(logged).toEqual([{ ...counts, accountKey: account.accountKey, failed: 0, received: 2 }]);
      });

      it('stores rows the bank sends without an id once, though it books them again on the day they are read', async () => {
        const withoutIds = (bookedOn: string) => () => purchases().map((row) => ({ ...row, booking_date: bookedOn, entry_reference: undefined as unknown as string }));
        const { account, connection, household } = await importedBeforeCard(withoutIds(importedOn));
        const before = (await rowsOf(account)).map((row) => row.transactionKey).sort();
        await markCard(account);

        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(withoutIds(daysAgo(0))) });
        await scheduledSync(household, connection);

        const after = await rowsOf(account);
        expect(after.map((row) => row.transactionKey).sort()).toEqual(before);
        expect(after.slice(1).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([purchaseDates['card-1'], purchaseDates['card-2']]);
      });

      it('asks a bank that refuses the period once, and stays up to date', async () => {
        const { account, connection, household } = await importedBeforeCard();
        await markCard(account);
        const refusing = (params: { date_from?: string }) => (params.date_from ?? '') < daysAgo(60)
          ? enableBankingFailure(422, { code: 422, error: 'WRONG_TRANSACTIONS_PERIOD', message: 'Wrong transactions period requested' })
          : listing(purchases)(params);
        const refreshed = (await storedAccount(account)).transactionsRefreshedAt?.getTime() ?? 0;

        const first = stubEnableBanking({ balances: balancesOk('448.00'), transactions: refusing });
        expect(await scheduledSync(household, connection)).toMatchObject({ status: 'full_success' });
        const next = stubEnableBanking({ balances: balancesOk('448.00'), transactions: refusing });
        await scheduledSync(household, connection);

        expect(first.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5), daysAgo(88)]);
        expect(next.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5)]);
        expect((await storedAccount(account)).transactionsRefreshedAt?.getTime()).toBeGreaterThan(refreshed);
      });

      it.each([
        ['is too slow for the period', () => timeout()],
        ['fails on the period', () => bankFailed()],
        ['says it was asked too often', () => enableBankingFailure(429, { code: 429, error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'Too many requests' })],
      ])('keeps syncing the card when the bank %s, and gives up after three syncs', async (_what, failure) => {
        const { account, connection, household } = await importedBeforeCard();
        await markCard(account);
        const asked: (string | undefined)[][] = [];
        for (let run = 0; run < 4; run += 1) {
          const refreshed = (await storedAccount(account)).transactionsRefreshedAt?.getTime() ?? 0;
          const recent = cardPurchase(`recent-${run}`, daysAgo(2), daysAgo(1), `${run + 1}.00`);
          const bank = stubEnableBanking({ balances: balancesOk('448.00'), transactions: (params) => (params.date_from ?? '') < daysAgo(10) ? failure() : listing(() => [...purchases(), recent])(params) });
          expect(await scheduledSync(household, connection)).toMatchObject({ status: 'full_success' });
          asked.push(bank.transactionCalls.map((call) => call.date_from));
          expect((await datesOf(account))[`recent-${run}`]).toBe(daysAgo(2));
          expect((await storedAccount(account)).transactionsRefreshedAt?.getTime()).toBeGreaterThan(refreshed);
        }
        const both = [daysAgo(5), daysAgo(88)];
        expect(asked).toEqual([both, both, both, [daysAgo(5)]]);
        expect(await datesOf(account)).toMatchObject(importDates);
      });

      it('corrects the dates on the next sync when the bank could not answer the first time', async () => {
        const { account, connection, household } = await importedBeforeCard();
        await markCard(account);
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: (params) => (params.date_from ?? '') < daysAgo(10) ? timeout() : listing(purchases)(params) });
        await scheduledSync(household, connection);
        expect(await datesOf(account)).toEqual(importDates);

        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(purchases) });
        await scheduledSync(household, connection);

        expect(await datesOf(account)).toEqual(purchaseDates);
      });

      it('leaves a hold of today to the sync, though an old purchase like it is booked again today', async () => {
        const today = () => purchases().map((row) => ({ ...row, booking_date: daysAgo(0) }));
        const { account, connection, household } = await importedBeforeCard();
        await markCard(account);
        const like = purchases()[0];
        const held = await addTransaction(db.em(), household, { account, amount: -42.1, date: new Date(`${daysAgo(2)}T00:00:00Z`), enableBankingTransactionId: 'hold-1', status: 'PENDING' });
        await db.em().fork().nativeUpdate(Transaction, { transactionKey: held.transactionKey }, { bankMerchantName: like?.creditor.name }, { filters: false });
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: (params) => (params.date_from ?? '') < daysAgo(10) ? listing(today)(params) : { data: { transactions: [] }, status: 200 } });

        await scheduledSync(household, connection);

        const hold = await db.em().fork().findOneOrFail(Transaction, { enableBankingTransactionId: 'hold-1' }, { filters: false, populate: ['transactionStatusKey'] });
        expect(hold.transactionStatusKey?.name).toBe('PENDING');
        expect(await datesOf(account)).toMatchObject(purchaseDates);
      });

      describe('with purchases alike in shop and amount, sent without an id', () => {
        const ticket = (operatedOn: string, bookedOn: string) => ({ ...cardPurchase('metro', operatedOn, bookedOn, '1.80'), entry_reference: undefined as unknown as string });

        it.each([['oldest', false], ['newest', true]])('stores none twice when the bank books them again every day and lists the %s first', async (_order, newestFirst) => {
          const order = <T>(rows: T[]) => (newestFirst ? [...rows].reverse() : rows);
          const { account, connection, household } = await importedBeforeCard(() => order([ticket(daysAgo(70), daysAgo(30)), ticket(daysAgo(40), daysAgo(30)), ticket(daysAgo(10), daysAgo(9))]));
          const before = (await rowsOf(account)).map((row) => row.transactionKey).sort();
          expect(before).toHaveLength(4);
          await markCard(account);

          for (let run = 0; run < 2; run += 1) {
            stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => order([ticket(daysAgo(70), daysAgo(0)), ticket(daysAgo(40), daysAgo(0)), ticket(daysAgo(10), daysAgo(0))])) });
            await scheduledSync(household, connection);
          }

          expect((await rowsOf(account)).map((row) => row.transactionKey).sort()).toEqual(before);
        });

        it.each([
          ['a weekly ticket, booked again every day', 7, Array.from({ length: 13 }, (_, week) => 94 - 7 * week), Array.from({ length: 12 }, (_, week) => 87 - 7 * week), 3],
          ['a monthly one', 4, [95, 60, 35], [60, 35], 1],
        ])('moves no notes to another purchase when the oldest is no longer listed and a new one is: %s', async (_what, importDay, stored, listed, bought) => {
          const { account, connection, household } = await importedBeforeCard(() => stored.map((days) => ticket(daysAgo(days), daysAgo(importDay))));
          await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { transactionsRefreshedAt: new Date(`${daysAgo(importDay)}T09:00:00Z`) }, { filters: false });
          const before = (await rowsOf(account)).map((row) => [row.transactionKey, row.transactionDate?.getTime()]);
          expect(before).toHaveLength(stored.length + 1);
          await markCard(account);
          // Only the longer period, so what the sync itself does with its days is not in play.
          stubEnableBanking({ balances: balancesOk('448.00'), transactions: (params) => ((params.date_from ?? '') < daysAgo(80) ? listing(() => [...listed, bought].map((days) => ticket(daysAgo(days), daysAgo(0))))(params) : { data: { transactions: [] }, status: 200 }) });

          await scheduledSync(household, connection);

          expect((await rowsOf(account)).map((row) => [row.transactionKey, row.transactionDate?.getTime()])).toEqual(before);
        });

        it.each([
          ['both stored under the ids the bank sends', false],
          ['the later one stored under an id it no longer sends', true],
        ])('stores none twice, and keeps the balance, when the sync lists only the later booked of two bought on one day: %s', async (_what, renamed) => {
          // One booked the day it was bought, so its date is right already; the other within the days a sync asks for.
          const rows = () => [ticket(daysAgo(7), daysAgo(7)), ticket(daysAgo(7), daysAgo(4))];
          const { account, connection, household } = await importedBeforeCard(rows);
          const imported = await rowsOf(account);
          const before = imported.map((row) => row.transactionKey).sort();
          expect(before).toHaveLength(3);
          if (renamed) await db.em().fork().nativeUpdate(Transaction, { transactionKey: imported.at(-1)?.transactionKey ?? 0 }, { enableBankingTransactionId: 'old-transaction-id' }, { filters: false });
          await markCard(account);

          for (let run = 0; run < 2; run += 1) {
            stubEnableBanking({ balances: balancesRefused(), transactions: listing(rows) });
            await scheduledSync(household, connection);
          }

          const after = await rowsOf(account);
          expect(after.map((row) => row.transactionKey).sort()).toEqual(before);
          expect(after.slice(1).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(7), daysAgo(7)]);
          expect(Number((await storedAccount(account)).balance)).toBe(448);
        });

        it('stores a new purchase beside two bought on one day, when the sync lists only the later booked of them', async () => {
          // The later one was booked on the day of the import, so the correction leaves it to the sync.
          const known = [ticket(daysAgo(10), daysAgo(9)), ticket(daysAgo(10), daysAgo(5))];
          const { account, connection, household } = await importedBeforeCard(() => known);
          await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { transactionsRefreshedAt: new Date(`${daysAgo(5)}T09:00:00Z`) }, { filters: false });
          const before = (await rowsOf(account)).map((row) => row.transactionKey);
          await markCard(account);
          // As a later run would: with the account read again.
          DI.em = db.orm.em.fork({ useContext: true });

          stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => [...known, ticket(daysAgo(7), daysAgo(3))]) });
          await scheduledSync(household, connection);

          const after = await rowsOf(account);
          expect(after.slice(0, 3).map((row) => row.transactionKey).sort()).toEqual(before.sort());
          expect(after.slice(1).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(10), daysAgo(10), daysAgo(7)]);
        });

        it.each([['first', 0], ['last', 3]])('keeps the deleted one of four deleted, the %s, when the bank books them again every day', async (_which, index) => {
          const days = [20, 18, 16, 14];
          const rows = (bookedOn: string) => () => days.map((day) => ticket(daysAgo(day), bookedOn));
          const { account, connection, household } = await importedBeforeCard(rows(daysAgo(2)));
          const imported = (await rowsOf(account)).slice(1).sort((a, b) => a.transactionKey - b.transactionKey);
          const deleted = imported[index];
          await db.em().fork().nativeUpdate(Transaction, { transactionKey: deleted?.transactionKey ?? 0 }, { deletedAt: new Date() }, { filters: false });
          for (const [bookedOn, card] of [[daysAgo(1), false], [daysAgo(0), true]] as const) {
            if (card) await markCard(account);
            DI.em = db.orm.em.fork({ useContext: true });
            stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(rows(bookedOn)) });
            await scheduledSync(household, connection);
          }

          const after = (await rowsOf(account)).slice(1);
          expect(after.filter((row) => row.deletedAt).map((row) => row.transactionKey)).toEqual([deleted?.transactionKey]);
          expect(after.filter((row) => !row.deletedAt).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual(days.filter((_day, position) => position !== index).map(daysAgo));
        });

        it('stores the third of three bought on one day, booked after the dates were corrected', async () => {
          const [first, second, third] = [ticket(daysAgo(10), daysAgo(9)), ticket(daysAgo(10), daysAgo(3)), ticket(daysAgo(10), daysAgo(0))];
          const listed = [first];
          const { account, connection, household } = await importedBeforeCard(() => listed);
          await markCard(account);
          // The second is stored by a version that corrected no dates, the third after one that does.
          for (const [bought, cardHistoryAttemptsLeft] of [[second, 0], [undefined, null], [third, 0]] as const) {
            if (bought) listed.push(bought);
            await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { cardHistoryAttemptsLeft }, { filters: false });
            DI.em = db.orm.em.fork({ useContext: true });
            stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => listed) });
            await scheduledSync(household, connection);
          }

          expect((await rowsOf(account)).slice(1).map((row) => row.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(10), daysAgo(10), daysAgo(10)]);
        });

        it('gives a new purchase no stored row that another one listed is stored under', async () => {
          const known = [ticket(daysAgo(7), daysAgo(6)), ticket(daysAgo(5), daysAgo(3))];
          const { account, connection, household } = await importedBeforeCard(() => known);
          await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { transactionsRefreshedAt: new Date(`${daysAgo(2)}T09:00:00Z`) }, { filters: false });
          const before = (await rowsOf(account)).slice(1).map((row) => row.transactionKey);
          await markCard(account);
          DI.em = db.orm.em.fork({ useContext: true });
          stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => [ticket(daysAgo(4), daysAgo(0)), ticket(daysAgo(2), daysAgo(1)), ...[...known].reverse()]) });
          await scheduledSync(household, connection);

          const after = await rowsOf(account);
          expect(before.map((key) => after.find((row) => row.transactionKey === key)?.transactionDate?.toISOString().slice(0, 10))).toEqual([daysAgo(7), daysAgo(5)]);
          expect(after).toHaveLength(5);
        });

        it('stores neither of two bought on one day twice when a reconnect lists both, after a sync that listed one', async () => {
          const rows = () => [ticket(daysAgo(10), daysAgo(9)), ticket(daysAgo(10), daysAgo(4))];
          const { account, connection, household } = await importedBeforeCard(rows);
          const before = (await rowsOf(account)).map((row) => row.transactionKey).sort();
          await markCard(account);
          // No correction: the first stays under the id of its booking day.
          await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { cardHistoryAttemptsLeft: 0 }, { filters: false });
          for (const run of [() => scheduledSync(household, connection), () => sync(household, connection, 365)]) {
            DI.em = db.orm.em.fork({ useContext: true });
            stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(rows) });
            await run();
          }

          expect((await rowsOf(account)).map((row) => row.transactionKey).sort()).toEqual(before);
        });

        it('keeps the later of two bought on one day deleted when a reconnect lists both', async () => {
          const rows = () => [ticket(daysAgo(10), daysAgo(9)), ticket(daysAgo(10), daysAgo(4))];
          const { account, connection, household } = await importedBeforeCard(rows);
          const [first, second] = (await rowsOf(account)).slice(1).map((row) => row.transactionKey).sort((a, b) => a - b);
          await db.em().fork().nativeUpdate(Transaction, { transactionKey: second ?? 0 }, { deletedAt: new Date() }, { filters: false });
          await markCard(account);
          for (const run of [() => scheduledSync(household, connection), () => sync(household, connection, 365)]) {
            DI.em = db.orm.em.fork({ useContext: true });
            stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(rows) });
            await run();
          }

          const after = (await rowsOf(account)).slice(1);
          expect(after.filter((row) => !row.deletedAt).map((row) => row.transactionKey)).toEqual([first]);
          expect(after.filter((row) => row.deletedAt).map((row) => row.transactionKey)).toEqual([second]);
        });

        it('leaves the import date when it cannot tell which stored row is which', async () => {
          const months = [330, 300, 270, 62, 32];
          const { account, connection, household } = await importedBeforeCard(() => months.map((days) => ticket(daysAgo(days), importedOn)));
          const before = (await rowsOf(account)).map((row) => [row.transactionKey, row.transactionDate?.getTime()]);
          await markCard(account);

          stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => [62, 32].map((days) => ticket(daysAgo(days), importedOn))) });
          await scheduledSync(household, connection);

          expect((await rowsOf(account)).map((row) => [row.transactionKey, row.transactionDate?.getTime()])).toEqual(before);
        });
      });

      it.each([['with ids', true], ['without ids', false]])('keeps the balance when the bank gives none in the same sync, for rows %s', async (_what, ids) => {
        const rows = () => [cardPurchase('a', daysAgo(45), importedOn, '9.90'), cardPurchase('b', daysAgo(60), importedOn, '42.10'), cardPurchase('c', daysAgo(50), importedOn, '100.00')].map((row) => (ids ? row : { ...row, entry_reference: undefined as unknown as string }));
        const { account, connection, earlier, household } = await linkedBank();
        // Nothing older to read the opening balance from.
        await db.em().fork().nativeDelete(Transaction, { transactionKey: earlier.transactionKey }, { filters: false });
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(rows) });
        await sync(household, connection, 365);
        await markCard(account);

        stubEnableBanking({ balances: balancesRefused(), transactions: listing(rows) });
        await scheduledSync(household, connection);

        expect((await rowsOf(account)).map((row) => [row.transactionDate?.toISOString().slice(0, 10), Number(row.balance)])).toEqual([[daysAgo(60), 557.9], [daysAgo(50), 457.9], [daysAgo(45), 448]]);
        expect(Number((await storedAccount(account)).balance)).toBe(448);
      });

      it('pairs a transfer whose two halves fall on the same day once one is corrected', async () => {
        const { account, connection, household } = await importedBeforeCard(() => [{ ...cardPurchase('payment', daysAgo(60), importedOn, '300.00'), credit_debit_indicator: 'CRDT' }]);
        const em = db.em();
        for (const name of ['TRANSFER_IN', 'TRANSFER_OUT']) {
          if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
        }
        await em.flush();
        const checking = await addAccount(db.em(), household, { name: 'Everyday account' });
        const paid = await addTransaction(db.em(), household, { account: checking, amount: -300, date: new Date(`${daysAgo(60)}T00:00:00Z`), enableBankingTransactionId: 'paid-1', status: 'BOOKED', type: await db.em().findOneOrFail(TransactionType, { name: 'PAYMENT' }) });
        await markCard(account);
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => [{ ...cardPurchase('payment', daysAgo(60), importedOn, '300.00'), credit_debit_indicator: 'CRDT' }]) });

        await scheduledSync(household, connection);

        const received = (await rowsOf(account)).find((row) => row.enableBankingTransactionId === 'payment');
        const left = await db.em().fork().findOneOrFail(Transaction, { transactionKey: paid.transactionKey }, { filters: false });
        expect(received?.transactionDate?.toISOString().slice(0, 10)).toBe(daysAgo(60));
        expect(left.transferCounterpartKey?.transactionKey).toBe(received?.transactionKey);
      });

      it('leaves the history of an account moved from GoCardless as it was, and lets no other purchase take its rows', async () => {
        const ticket = (operatedOn: string, bookedOn: string) => ({ ...cardPurchase('metro', operatedOn, bookedOn, '1.80'), entry_reference: undefined as unknown as string });
        const { account, connection, household } = await importedBeforeCard(() => [ticket(daysAgo(43), daysAgo(39)), cardPurchase('after', daysAgo(38), daysAgo(35), '5.00')]);
        await db.em().fork().nativeUpdate(Account, { accountKey: account.accountKey }, { legacyBankHistoryThrough: daysAgo(40) }, { filters: false });
        const before = (await rowsOf(account)).map((row) => [row.enableBankingTransactionId, row.transactionDate?.toISOString().slice(0, 10)]);
        await markCard(account);
        // Bought before the move and booked after it, beside one like it that was never stored.
        const old = (params: { date_from?: string }) => ((params.date_from ?? '') < daysAgo(20) ? listing(() => [ticket(daysAgo(43), daysAgo(39)), ticket(daysAgo(37), daysAgo(36)), cardPurchase('after', daysAgo(38), daysAgo(35), '5.00')])(params) : { data: { transactions: [] }, status: 200 });
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: old });

        await scheduledSync(household, connection);

        expect((await rowsOf(account)).map((row) => [row.enableBankingTransactionId, row.transactionDate?.toISOString().slice(0, 10)])).toEqual(before.map(([id, date]) => [id, id === 'after' ? daysAgo(38) : date]));
      });

      it('stores nothing the account did not hold, and keeps a deleted row deleted', async () => {
        const { account, connection, household } = await importedBeforeCard();
        await db.em().fork().nativeUpdate(Transaction, { enableBankingTransactionId: 'card-2' }, { deletedAt: new Date() }, { filters: false });
        const before = (await rowsOf(account)).map((row) => row.transactionKey).sort();
        await markCard(account);

        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(() => [...purchases(), cardPurchase('never-stored', daysAgo(50), importedOn, '7.00')]) });
        await scheduledSync(household, connection);

        const rows = await rowsOf(account);
        expect(rows.map((row) => row.transactionKey).sort()).toEqual(before);
        expect(rows.find((row) => row.enableBankingTransactionId === 'card-2')?.deletedAt).toBeTruthy();
        expect((await datesOf(account))['card-1']).toBe(purchaseDates['card-1']);
      });

      it('asks nothing more for an account that was a card from its first import', async () => {
        const { account, connection, household } = await linkedCard();
        stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(purchases) });
        await sync(household, connection, 365);
        expect(await datesOf(account)).toEqual(purchaseDates);

        const next = stubEnableBanking({ balances: balancesOk('448.00'), transactions: listing(purchases) });
        await scheduledSync(household, connection);

        expect(next.transactionCalls.map((call) => call.date_from)).toEqual([daysAgo(5)]);
      });
    });

    it('leaves an account that is not a card dated by the booking date, as before', async () => {
      const { account, connection, household } = await linkedBank();
      stubEnableBanking({ balances: balancesOk('-111.90'), transactions: () => cardFeed('2026-11-28') });

      await sync(household, connection, 90);

      expect(await datesOf(account)).toEqual({ 'card-1': '2026-11-28', 'card-2': '2026-11-28', 'card-hold-1': '2026-11-27' });
    });
  });

  describe('when the balance moves by more than the transactions explain', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const balanceOf = (type: string, amount: string) => ({ data: { balances: [{ balance_amount: { amount, currency: 'EUR' }, balance_type: type }] }, status: 200 });
    const listing = (...rows: object[]) => () => ({ data: { transactions: rows }, status: 200 });
    const coffee = booked('coffee', daysAgo(3), '12.50', 'DBIT');
    const shoes = booked('shoes', daysAgo(2), '30.00', 'DBIT');
    /** What each check found unexplained, in order; null for one with nothing to compare with. */
    const checksOf = async (account: Account) => (await db.em().find(AccountBalanceCheck, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { accountBalanceCheckKey: 'asc' } }))
      .map((check) => check.unexplained ?? null);

    /** A linked account, and a sync of it for each answer in turn. */
    async function synced(...answers: Parameters<typeof stubEnableBanking>[0][]) {
      const bank = await linkedBank();
      const next = async (...more: Parameters<typeof stubEnableBanking>[0][]) => {
        for (const answer of more) {
          stubEnableBanking(answer);
          await sync(bank.household, bank.connection, 5);
        }
      };
      await next(...answers);
      return { ...bank, next };
    }

    it('notes a payment the bank counts before it sends it, and the opposite once it does', async () => {
      const { account, next } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('487.50'), transactions: listing() },
        { balances: balancesOk('487.50'), transactions: listing() },
      );
      await expect(checksOf(account)).resolves.toEqual([null, -12.5, 0]);

      await next({ balances: balancesOk('487.50'), transactions: listing(coffee) });
      await expect(checksOf(account)).resolves.toEqual([null, -12.5, 0, 12.5]);
    });

    it('notes what is left when some of the payments arrive as others are counted', async () => {
      const { account } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('487.50'), transactions: listing() },
        { balances: balancesOk('457.50'), transactions: listing(coffee) },
        { balances: balancesOk('457.50'), transactions: listing(coffee, shoes) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, -12.5, -17.5, 30]);
    });

    it('notes nothing for what is not the bank\'s word: an entry typed by hand, an imported row, an edited amount', async () => {
      const { account, household, next } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('487.50'), transactions: listing(coffee) },
      );
      const date = new Date(`${daysAgo(1)}T12:00:00Z`);
      await addTransaction(db.em(), household, { account, amount: -8, date, status: 'BOOKED' });
      const imported = await addTransaction(db.em(), household, { account, amount: -9, date, status: 'BOOKED' });
      await db.em().nativeUpdate(Transaction, { transactionKey: imported.transactionKey }, { nordigenInternalTransactionId: 'statement-row-1' }, { filters: false });
      const sent = (await rowsOf(account)).find((row) => row.enableBankingTransactionId === 'coffee');
      await editAmount(household, sent?.transactionKey ?? 0, 5);
      await next({ balances: balancesOk('487.50'), transactions: listing(coffee) });

      await expect(checksOf(account)).resolves.toEqual([null, 0, 0]);
    });

    it.each([['no', false], ['a', true]])('notes the same when %s person changes the dates of transactions, or puts one back', async (_who, dated) => {
      const em = db.em();
      const [usd, euro] = [await currencyFor(em, 'USD'), await currencyFor(em, 'EUR')];
      // The day the person chooses has another rate.
      for (const [days, rate] of [[2, 0.9], [20, 0.5]] as const) em.create(ExchangeRate, { date: new Date(daysAgo(days)), fromCurrency: usd, rate, toCurrency: euro }, { partial: true });
      await em.flush();
      const dollars = { ...booked('dollars', daysAgo(2), '10.00', 'DBIT'), transaction_amount: { amount: '10.00', currency: 'USD' } };
      const { account, household, next } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('457.50'), transactions: listing(coffee, shoes) },
      );
      const chooseDate = async (id: string, date: null | string) => {
        if (!dated) return;
        const row = (await rowsOf(account)).find((stored) => stored.enableBankingTransactionId === id);
        const failed = vi.fn();
        const res = { json: () => res } as unknown as Response;
        await (updateTransaction as (req: Request, res: Response, next: (error?: unknown) => void) => Promise<unknown>)({ body: { transactionDate: date }, headers: {}, params: { transactionId: String(row?.transactionKey) }, query: {}, tenant: household.tenant, user: household.appuser } as unknown as Request, res, failed);
        expect(failed).not.toHaveBeenCalled();
      };
      // One out of the days counted, one onto today, one to a day with another rate.
      await chooseDate('coffee', daysAgo(20));
      await chooseDate('shoes', daysAgo(0));
      await next({ balances: balancesOk('457.50'), transactions: listing(coffee, shoes) }, { balances: balancesOk('448.50'), transactions: listing(coffee, shoes, dollars) });
      await chooseDate('dollars', daysAgo(20));
      await next({ balances: balancesOk('440.00'), transactions: listing(coffee, shoes, dollars) });
      await chooseDate('coffee', null);
      await next({ balances: balancesOk('440.00'), transactions: listing(coffee, shoes, dollars) });

      const checks = await db.em().find(AccountBalanceCheck, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { accountBalanceCheckKey: 'asc' } });
      expect(new Set(checks.map((check) => check.countedFrom)).size).toBe(1);
      expect(checks.map((check) => [check.balance, check.openingBalance, check.foreignRows, check.unexplained ?? null])).toEqual([
        [500, 500, false, null], [457.5, 500, false, 0], [457.5, 500, false, 0], [448.5, 500, true, 0], [440, 491.5, true, -8.5], [440, 491.5, true, 0],
      ]);
    });

    it('notes nothing for a transaction older than the days the first sync asked about', async () => {
      const { account } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('500.00'), transactions: listing(booked('old', daysAgo(40), '70.00', 'DBIT')) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, 0]);
    });

    it('counts pending payments when the balance does, and starts over when that changes', async () => {
      const hold = { ...coffee, status: 'PDNG' };
      const { account, next } = await synced(
        { balances: balanceOf('XPCD', '500.00'), transactions: listing() },
        { balances: balanceOf('XPCD', '487.50'), transactions: listing(hold) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, 0]);

      await next(
        { balances: balancesOk('500.00'), transactions: listing(hold) },
        // The bank does not say whether this one counts them: not checked.
        { balances: balanceOf('OTHR', '320.00'), transactions: listing(hold) },
        { balances: balancesOk('500.00'), transactions: listing(hold) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, 0, null, 0]);
    });

    it('starts over when the bank sends a transaction from before the account moved to it, which is not stored', async () => {
      const { account, next } = await synced({ balances: balancesOk('500.00'), transactions: listing() });
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { legacyBankHistoryThrough: daysAgo(3) }, { filters: false });
      await next({ balances: balancesOk('487.50'), transactions: listing(coffee) });
      await expect(checksOf(account)).resolves.toEqual([null, null]);
    });

    it('explains a card purchase the bank books, and sends, days after the day it is dated', async () => {
      const { account, next } = await synced();
      const card = await db.em().findOne(AccountType, { description: 'CREDIT_CARD' }) ?? db.em().create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
      await db.em().persist(card).flush();
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { accountTypeKey: card }, { filters: false });
      await next(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('410.00'), transactions: listing({ ...booked('late', daysAgo(0), '90.00', 'DBIT'), transaction_date: daysAgo(8) }) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, 0]);
    });

    it('keeps a check for 180 days', async () => {
      const { account, next } = await synced({ balances: balancesOk('500.00'), transactions: listing() }, { balances: balancesOk('500.00'), transactions: listing() });
      const [first] = await db.em().find(AccountBalanceCheck, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { accountBalanceCheckKey: 'asc' } });
      await db.em().nativeUpdate(AccountBalanceCheck, { accountBalanceCheckKey: first?.accountBalanceCheckKey }, { createdAt: new Date(Date.now() - 181 * 24 * 60 * 60 * 1000) }, { filters: false });
      await next({ balances: balancesOk('500.00'), transactions: listing() });
      await expect(checksOf(account)).resolves.toEqual([0, 0]);
    });

    it('compares nothing with a sync that could not store a row', async () => {
      const { account } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesOk('487.50'), transactions: listing({ ...coffee, transaction_amount: { amount: '12.50', currency: 'ZZZ' } }) },
        { balances: balancesOk('487.50'), transactions: listing(coffee) },
      );
      await expect(checksOf(account)).resolves.toEqual([null, 0]);
    });

    it('compares nothing when the bank gives no balance', async () => {
      const { account, next } = await synced(
        { balances: balancesOk('500.00'), transactions: listing() },
        { balances: balancesRefused(), transactions: listing(coffee) },
      );
      await expect(checksOf(account)).resolves.toEqual([null]);

      await next({ balances: balancesOk('487.50'), transactions: listing(coffee) });
      await expect(checksOf(account)).resolves.toEqual([null, 0]);
    });

    it('never fails the sync, and logs no amount', async () => {
      const { account, connection, household, next } = await synced({ balances: balancesOk('500.00'), transactions: listing() });
      const info = vi.spyOn(logger, 'info');
      await next({ balances: balancesOk('487.50'), transactions: listing() });
      const logged = info.mock.calls.map(([fields]) => fields).filter((fields) => typeof fields === 'object' && fields !== null && JSON.stringify(fields) === JSON.stringify({ accountKey: account.accountKey }));
      expect(logged).toHaveLength(1);

      const run = (statement: string) => db.em().getConnection().execute(statement);
      await run('alter table account_balance_check rename to account_balance_check_away');
      stubEnableBanking({ balances: balancesOk('487.50'), transactions: listing(coffee) });
      const result = await sync(household, connection, 5).finally(() => run('alter table account_balance_check_away rename to account_balance_check'));
      expect(result.status).toBe('full_success');
    });
  });
});
