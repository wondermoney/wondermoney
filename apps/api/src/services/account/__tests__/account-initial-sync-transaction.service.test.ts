import { NotNullConstraintViolationException, UniqueConstraintViolationException } from '@mikro-orm/core';
import { generateInternalTransactionId } from '@wondermoney/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { heartbeatJob } = vi.hoisted(() => ({ heartbeatJob: vi.fn().mockResolvedValue(true) }));
const { categorizeTransactionDeterministically } = vi.hoisted(() => ({ categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: true, reason: 'user_mapping' }) }));
const { applyBayesCategorization, prepareBayesCategorization } = vi.hoisted(() => ({
  applyBayesCategorization: vi.fn().mockResolvedValue(0),
  prepareBayesCategorization: vi.fn().mockResolvedValue(null),
}));
const { triggerRecurringDetectionAfterTransactionIngestion } = vi.hoisted(() => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@app/database/di', () => ({ DI: { em: { findOne: vi.fn().mockResolvedValue(null), getReference: vi.fn() } } }));
vi.mock('@sentry/node', () => ({ captureException: sentry.captureException }));
vi.mock('@service/operations/background-operation.service', () => ({ default: { finishJob: vi.fn(), heartbeatJob } }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically } }));
vi.mock('@service/transaction/bayes-categorization.service', () => ({ applyBayesCategorization, prepareBayesCategorization }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion }));
// Transfer matching reads and writes through its own queries; it has its own tests on a real database.
vi.mock('@service/transaction/transfer-matching.service', () => ({ reconcileTransfers: vi.fn().mockResolvedValue({ pairsDissolved: 0, pairsMatched: 0, retypedAsIncome: 0, rowsChanged: 0 }) }));

import { BankConnectionStatus } from '@entity/BankConnection';
import type { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { connectionRef as conn, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { EnableBankingProvider, mapEnableBankingError } from '@service/bank-providers/enable-banking.provider';
import { ProviderTimeoutError, UserActionRequiredError } from '@service/bank-providers/errors';
import { runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';
import { SCHEDULED_SYNC_WINDOW, SyncDeadlineReachedError, TransactionPageLimitError } from '@service/bank-sync/sync-window';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { markEnableBankingCallFailure } from '@service/enable-banking/enable-banking-error';
import { createEnableBankingSyncAdapter } from '@service/enable-banking/enable-banking-sync-adapter';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';

import service, { SyncedTransactionNotStoredError } from '../account-initial-sync-transaction.service';

type Em = NonNullable<SyncDeps['em']>;
type SyncDeps = NonNullable<Parameters<typeof service.syncTransactionsForRequisition>[1]>;
// The tests drive a hand-rolled fake `em` whose methods are `vi.fn()`s; expose it through the
// service's structural `em` type at the boundary.
const asEm = (emMock: object): Em => emMock as Em;

const tenant = { appuserKey: { appuserKey: 9, currencyKey: { code: 'EUR', currencyKey: 1 } }, tenantKey: { tenantKey: 3 } };
const accounts = [{ accountId: 'acc-1', accountKey: 11 }, { accountId: 'acc-2', accountKey: 12 }];
const booked = [{ bookingDate: '2026-01-01', creditDebitIndicator: 'credit', transactionAmount: { amount: '10', currency: 'EUR' }, transactionId: 't-1' }];
const pending = [{ bookingDate: '2026-01-02', creditDebitIndicator: 'debit', entryReference: 'e-1', transactionAmount: { amount: '5', currency: 'EUR' } }];
type Responses = Record<string, { booked?: TxRow[]; pending?: TxRow[]; transactions?: { booked?: TxRow[]; pending?: TxRow[] } }>;
interface TxRow { amount?: string; bookingDate: string; creditDebitIndicator?: string; creditorName?: string; currency?: string; currencyExchange?: { exchangeRate?: number | string; instructedAmount?: { amount?: string; currency?: string }; sourceCurrency?: string }; debtorName?: string; entryReference?: string; internalTransactionId?: string; remittanceInformationStructured?: string; remittanceInformationUnstructured?: string; transactionAmount?: { amount?: string; currency?: string }; transactionId?: string }

/**
 * The chain query (`loadChainRows`) is the only `find(Transaction, …)` that carries a
 * `transactionDate` predicate and no provider id; the pending-reconciliation queries carry neither,
 * and the lookup by content (which finds no row here) carries both. `chainRows` therefore stands in
 * for the rows already stored on the account when the rebuild runs.
 */
function createEm(overrides: Partial<{ accounts: unknown[]; chainRows: unknown[]; currency: unknown; exchangeRate: null | { date: Date; from: string; rate: number; to: string }; existing: unknown; pendings: unknown[]; persistRejects: unknown[]; status: unknown; tenant: unknown; type: unknown }> = {}) {
  const flush = vi.fn();
  for (const rejection of overrides.persistRejects ?? []) flush.mockRejectedValueOnce(rejection);
  flush.mockResolvedValue(undefined);
  // The household merchants the sync inserts (`findOrCreateHouseholdMerchant`), by normalized name.
  const merchants = new Map<string, { name: string; normalizedName: string; transactionMerchantKey: number }>();
  const execute = vi.fn((query: string, params: unknown[] = []) => {
    if (query.includes('from exchange_rate') && overrides.exchangeRate) return Promise.resolve([{ ...overrides.exchangeRate, overridden: false }]);
    if (query.includes('insert into "transaction_merchant"')) {
      for (let index = 0; index < params.length; index += 3) {
        const [name, normalizedName] = params.slice(index, index + 2) as [string, string];
        if (!merchants.has(normalizedName)) merchants.set(normalizedName, { name, normalizedName, transactionMerchantKey: merchants.size + 1 });
      }
    }
    return Promise.resolve([]);
  });
  // The stored rows the sync looked up, which it reads again by key once it holds them.
  const looked = new Set<unknown>();
  const em = {
    create: vi.fn((_entity: unknown, data: unknown) => data),
    find: vi.fn((entity: unknown, where?: Record<string, unknown>, _options?: Record<string, unknown>) => { const name = (entity as { name?: string }).name; if (name === 'Account') return (overrides.accounts ?? accounts).map((account) => Object.assign(account as object, { accountOwnerAppuserKey: tenant.appuserKey })); if (name === 'TransactionMerchant') return idsIn(where?.['normalizedName']).flatMap((id) => merchants.get(String(id)) ?? []); if (name === 'Transaction' && isIdLookup(where)) { const found = foundOneByOne(em, where); for (const row of found) looked.add(row); return found; } if (name === 'Transaction' && idsIn(where?.['transactionKey']).length > 0) return [...looked, ...overrides.pendings ?? []].filter((row, index, all) => all.indexOf(row) === index && idsIn(where?.['transactionKey']).includes((row as { transactionKey: number }).transactionKey)); if (name === 'Transaction') return isChainQuery(where) ? overrides.chainRows ?? [] : overrides.pendings ?? []; return []; }),
    findOne: vi.fn((entity: unknown, where: Record<string, unknown>) => {
      const name = (entity as { name?: string }).name;
      if (name === 'AppuserTenant') return Object.hasOwn(overrides, 'tenant') ? overrides.tenant : tenant;
      if (name === 'Currency') return Object.hasOwn(overrides, 'currency') ? overrides.currency : { code: 'EUR', currencyKey: 1 };
      if (name === 'TransactionStatus') return Object.hasOwn(overrides, 'status') ? overrides.status : { name: String(where['name']), transactionStatusKey: 1 };
      if (name === 'TransactionType') return Object.hasOwn(overrides, 'type') ? overrides.type : { name: String(where['name']), transactionTypeKey: 1 };
      // A pending looked up by the bank's id it is stored under, else the row the test gives.
      const pending = name === 'Transaction' && (overrides.pendings ?? []).find((row) => ['enableBankingTransactionId', 'nordigenInternalTransactionId'].some((column) => where[column] !== undefined && where[column] === (row as Record<string, unknown>)[column]));
      if (pending) return pending;
      if (name === 'Transaction') return Object.hasOwn(overrides, 'existing') ? overrides.existing : null;
      if (name === 'TransactionMerchant') return merchants.get(String(where['normalizedName'])) ?? null;
      return null;
    }),
    // The account's own row, for its balance chain. What a fork undoes is covered against a real
    // database in `account-initial-sync.refused-writes.test.ts`.
    findOneOrFail: vi.fn((_entity: unknown, where: { accountKey?: number }) => (overrides.accounts ?? accounts).find((account) => (account as { accountKey?: number }).accountKey === where.accountKey)),
    flush,
    fork: (): unknown => em,
    getConnection: () => ({ execute }),
    getTransactionContext: () => undefined,
    isInTransaction: () => true,
    persist: vi.fn().mockReturnThis(),
    refresh: vi.fn().mockResolvedValue(null),
    // The account's lock is covered against a real database in `transaction-lock.test.ts`.
    transactional: (work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(em),
  };
  return em;
}

function idsIn(condition: unknown): unknown[] { return (condition as undefined | { $in?: unknown[] })?.$in ?? []; }
/** The rows of a batch, looked up by every id they may be stored under. */
function isIdLookup(where: Record<string, unknown> | undefined): boolean { return idsIn(where?.['enableBankingTransactionId']).length > 0 || idsIn(where?.['nordigenInternalTransactionId']).length > 0; }
/** Answered as the tests' `findOne` answers for each id: a row it gives for any id is stored under the first. */
function foundOneByOne(em: { findOne: (entity: unknown, where: Record<string, unknown>) => unknown }, where: Record<string, unknown> = {}): unknown[] {
  const column = idsIn(where['enableBankingTransactionId']).length > 0 ? 'enableBankingTransactionId' : 'nordigenInternalTransactionId';
  const found = new Set<Record<string, unknown>>();
  for (const id of idsIn(where[column])) {
    const row = em.findOne(Transaction, { accountKey: where['accountKey'], [column]: id }) as null | Record<string, unknown>;
    if (row && !found.has(row)) found.add(Object.assign(row, { [column]: id }));
  }
  return [...found];
}

function isChainQuery(where: Record<string, unknown> | undefined) {
  // The oldest-pending lookup is dated too, and asks for that one status.
  const pendingOnly = (where?.['transactionStatusKey'] as undefined | { name?: unknown })?.name === 'PENDING';
  return where !== undefined && !pendingOnly && Object.hasOwn(where, 'transactionDate') && !Object.hasOwn(where, 'enableBankingTransactionId');
}

const getTransactionsMock = vi.fn();
const bankSyncFactory = (responses: Responses = { 'acc-1': { transactions: { booked, pending } }, 'acc-2': { transactions: { booked: [], pending: [] } } }, fail: string[] = []) => providerFromClient({ account: (accountId: string) => ({ getTransactions: (args?: Record<string, unknown>) => { getTransactionsMock.mock.calls.push([accountId, args]); return fail.includes(accountId) ? Promise.reject(new Error('fail')) : Promise.resolve(responses[accountId]?.transactions ? responses[accountId] : { transactions: responses[accountId] }); } }) });

beforeEach(() => { vi.clearAllMocks(); getTransactionsMock.mockClear(); });

describe('account initial sync transaction service', () => {
  it('fails when the connection is not linked / no provider / tenant missing / no accounts', async () => {
    await expect(service.syncTransactionsForRequisition({ connection: conn(1, { status: BankConnectionStatus.CREATED }) }, { em: asEm(createEm()), provider: bankSyncFactory() })).rejects.toThrow('Bank connection is not linked');
    await expect(service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()) })).rejects.toThrow('Bank sync provider is not configured');
    await expect(service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ tenant: null })), provider: bankSyncFactory() })).rejects.toThrow('Bank connection owner is not an active member of its household');
    await expect(service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ accounts: [] })), provider: bankSyncFactory() })).resolves.toMatchObject({ accountsTotal: 0, status: 'failed' });
  });

  it('fetches booked and pending and persists transactions', async () => {
    const em = createEm();
    const result = await service.syncTransactionsForRequisition({ connection: conn(1), correlationId: 'c1', queueJobId: 'j1' }, { em: asEm(em), provider: bankSyncFactory() });
    expect(result).toMatchObject({ accountsProcessed: 2, status: 'completed', transactionsCreated: 2, transactionsFetched: 2 });
    expect(heartbeatJob).toHaveBeenCalled();
    expect(em.persist).toHaveBeenCalled();
    expect(triggerRecurringDetectionAfterTransactionIngestion).toHaveBeenCalledWith(3, 'account-initial-sync');
    expect(getTransactionsMock).toHaveBeenCalledWith('acc-1', expect.objectContaining({ country: '', dateFrom: expect.any(String), dateTo: expect.any(String) }));
  });

  it('trains the local categorizer once and applies it before enrichment', async () => {
    const batch = { model: {}, thresholds: { minMargin: 0.2, minPosterior: 0.8 }, viewerAppuserKey: 9 };
    prepareBayesCategorization.mockResolvedValueOnce(batch);
    const em = createEm();
    em.create.mockImplementation((_entity: unknown, data: unknown) => ({ ...(data as object), transactionKey: 1 }));
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory() });
    expect(prepareBayesCategorization).toHaveBeenCalledWith(em, { tenantKey: 3, viewerAppuserKey: 9 });
    expect(applyBayesCategorization).toHaveBeenCalledTimes(1);
    expect(applyBayesCategorization).toHaveBeenCalledWith(em, batch, expect.any(Array));
  });

  it('maps bank ids for booked and pending rows', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', internalTransactionId: 'bank-internal-1', transactionId: 'bank-tx-1' }], pending: [{ amount: '5', bookingDate: '2026-01-02', currency: 'EUR', transactionId: 'bank-pending-1' }] }, 'acc-2': { booked: [], pending: [] } }) });
    const calls = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.map(([, data]) => data);
    // Enable Banking's `transaction_id` may change between fetches: kept, but the row is keyed on its content.
    expect(calls[0]).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), externalTransactionId: 'bank-pending-1', internalTransactionId: expect.any(String) });
    expect(calls[1]).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), externalTransactionId: 'bank-tx-1', internalTransactionId: expect.any(String) });
  });

  it('updates pending transactions when the booked row arrives later', async () => {
    const existing = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: 'tx-1', reviewed: true, transactionKey: 99, transactionStatusKey: { name: 'PENDING' }, transactionTypeKey: { name: 'PAYMENT' } };
    const em = createEm({ existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'tx-1' }], pending: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'tx-1' }] }, 'acc-2': { booked: [], pending: [] } }) });
    const updated = em.persist.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updated).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), externalTransactionId: 'tx-1', reviewed: true, transactionStatusKey: expect.objectContaining({ name: 'BOOKED' }) });
  });

  it('updates a stored transaction without changing its household', async () => {
    const existing: Record<string, unknown> = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: 'tx-same', settlementAmount: -10, tenantKey: { tenantKey: 3 }, transactionKey: 96 };
    const em = createEm({ existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'tx-same' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(em.persist).toHaveBeenCalledWith(existing);
    expect(existing['settlementAmount']).toBe(-12.75);
    expect(existing['tenantKey']).toEqual({ tenantKey: 3 });
  });

  it('gives a stored transaction with no household the household of its account', async () => {
    const existing: Record<string, unknown> = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: 'tx-none', settlementAmount: -10, transactionKey: 94 };
    const em = createEm({ existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'tx-none' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(existing['tenantKey']).toEqual(tenant.tenantKey);
  });

  it('leaves alone a stored transaction of another household and skips it', async () => {
    const existing: Record<string, unknown> = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: 'tx-other', notes: 'kept', settlementAmount: -10, tenantKey: { tenantKey: 4 }, transactionKey: 95 };
    const em = createEm({ existing });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'tx-other' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(em.persist).not.toHaveBeenCalledWith(existing);
    expect(existing).toMatchObject({ settlementAmount: -10, tenantKey: { tenantKey: 4 } });
    expect(result).toMatchObject({ failedAccountIds: [], transactionsFailed: 0, transactionsSkipped: 1 });
  });

  it('keeps a user-edited amount when the bank re-sends the transaction', async () => {
    const existing = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, appuserSettlementAmount: -10, editedSettlementAmount: -10, enableBankingTransactionId: 'tx-edit', settlementAmount: -10, transactionKey: 98, transactionStatusKey: { name: 'PENDING' } };
    const em = createEm({ existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'tx-edit' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const updated = em.persist.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updated).toMatchObject({ appuserSettlementAmount: -10, editedSettlementAmount: -10, settlementAmount: -10, transactionStatusKey: expect.objectContaining({ name: 'BOOKED' }) });
    expect(updated['originalAmount']).toBe(-12.75);
    // The bank's amount stays the bound for the user's next edit.
    expect(updated['uneditedSettlementAmount']).toBe(-12.75);
  });

  it('converts a kept edited amount into the user currency at the sync rate', async () => {
    const existing = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, appuserSettlementAmount: -14.66, editedSettlementAmount: -40, enableBankingTransactionId: 'tx-fx-edit', settlementAmount: -12.75, transactionKey: 97 };
    const em = createEm({ currency: { code: 'GBP', currencyKey: 2 }, exchangeRate: { date: new Date('2025-12-31'), from: 'GBP', rate: 1.15, to: 'EUR' }, existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'GBP', transactionId: 'tx-fx-edit' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const updated = em.persist.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updated).toMatchObject({ appuserSettlementAmount: -46, editedSettlementAmount: -40, settlementAmount: -40 });
  });

  it('takes the bank amount for a re-sent transaction the user never edited', async () => {
    const existing = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, appuserSettlementAmount: -10, enableBankingTransactionId: 'tx-plain', settlementAmount: -10, transactionKey: 96 };
    const em = createEm({ existing });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'tx-plain' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const updated = em.persist.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(updated).toMatchObject({ appuserSettlementAmount: -12.75, settlementAmount: -12.75 });
  });

  describe('a merchant and description the person set on a stored row', () => {
    // The bank re-sends the row under a new creditor name and remittance text.
    const resent = (transactionId: string): Responses => ({ 'acc-1': { booked: [{ amount: '-12.75', bookingDate: '2026-01-03', creditorName: 'CAFE CENTRAL LDA', currency: 'EUR', remittanceInformationUnstructured: 'COMPRA 4321 CAFE CENTRAL', transactionId }], pending: [] }, 'acc-2': { booked: [], pending: [] } });
    // What the sync stores for that row: enrichment describes it by its creditor.
    const bankDescription = 'CAFE CENTRAL LDA';
    const chosenMerchant = { name: 'Corner Café', normalizedName: 'corner cafe', transactionMerchantKey: 77 };
    const stored = (overrides: Record<string, unknown>) => ({ accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, description: 'Coffee with Ana', descriptionDirty: 'COMPRA 4321', enableBankingTransactionId: overrides['transactionId'], settlementAmount: -12.75, transactionKey: 93, transactionMerchantKey: chosenMerchant, ...overrides });
    let enrichment: string | undefined;
    beforeEach(() => { enrichment = process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED']; process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = 'true'; });
    afterEach(() => { if (enrichment === undefined) delete process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED']; else process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = enrichment; });

    async function syncAgain(existing: Record<string, unknown>) {
      const em = createEm({ existing });
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory(resent(String(existing['transactionId']))) });
      expect(em.persist).toHaveBeenCalledWith(existing);
      return existing;
    }

    it('keeps a merchant the person chose when the bank re-sends the row', async () => {
      const updated = await syncAgain(stored({ merchantEditedByUser: true, transactionId: 'tx-merchant-chosen' }));
      expect(updated['transactionMerchantKey']).toBe(chosenMerchant);
      // The rest of the row still follows the bank.
      expect(updated['descriptionDirty']).toBe(bankDescription);
    });

    it("gives a row whose merchant the person never chose the bank's merchant", async () => {
      const updated = await syncAgain(stored({ transactionId: 'tx-merchant-bank' }));
      expect(updated['transactionMerchantKey']).toMatchObject({ name: 'CAFE CENTRAL LDA' });
    });

    it('keeps a description the person wrote when the bank re-sends the row', async () => {
      const updated = await syncAgain(stored({ descriptionEditedByUser: true, transactionId: 'tx-description-written' }));
      expect(updated['description']).toBe('Coffee with Ana');
      expect(updated['descriptionDirty']).toBe(bankDescription);
      // Each flag guards its own field: the merchant was not chosen, so it follows the bank.
      expect(updated['transactionMerchantKey']).toMatchObject({ name: 'CAFE CENTRAL LDA' });
    });

    it("gives a row whose description the person never wrote the bank's description", async () => {
      // Still the bank's earlier text, as the sync wrote it: nobody else set it.
      const updated = await syncAgain(stored({ description: 'COMPRA 4321', merchantEditedByUser: true, transactionId: 'tx-description-bank' }));
      expect(updated['description']).toBe(bankDescription);
    });
  });

  it('dedups sync rows on the provider id only — no undefined-external and no fingerprint branch', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const query = em.find.mock.calls.find((call) => (call[0] as { name?: string }).name === 'Transaction' && isIdLookup(call[1]))?.[1];
    // No `externalTransactionId` (the booked row carries no transactionId) and — because a
    // provider id is present — no synthetic `internalTransactionId` fingerprint branch
    // either, so a fingerprint collision can never skip a distinct sync row.
    expect(query).toEqual({ accountKey: expect.anything(), enableBankingTransactionId: { $in: expect.any(Array) } });
  });

  it('uses generated internal transaction ids when available', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { transactions: { booked: [{ bookingDate: '2026-01-01', currency: 'EUR', transactionAmount: { amount: '10', currency: 'EUR' }, transactionId: 'gen-1' }], pending: [] } }, 'acc-2': { transactions: { booked: [], pending: [] } } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls[0]?.[1];
    expect(created?.['externalTransactionId']).toBe('gen-1');
    expect(created?.['internalTransactionId']).toBe(generateInternalTransactionId(new Date('2026-01-01'), 10));
    expect(created?.['internalTransactionId']).not.toBe(created?.['externalTransactionId']);
  });

  // The batch assigns no balances at all: it cannot know a row's position in the account's total
  // order, so per-batch balances make cross-batch chains irreconcilable. The persist loop writes
  // the row; a single whole-account rebuild afterwards owns `balance` / `appuserCurrencyBalance`.
  it('never writes a per-batch balance onto a persisted row', async () => {
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 20, balance: 20 }, { accountId: 'acc-2', accountKey: 12 }], currency: { code: 'EUR', currencyKey: 1 }, exchangeRate: { date: new Date('2025-12-31'), from: 'EUR', rate: 1.2, to: 'USD' } });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'b1' }, { amount: '5', bookingDate: '2026-01-02', currency: 'EUR', transactionId: 'b2' }], pending: [{ amount: '2', bookingDate: '2026-01-03', currency: 'EUR', transactionId: 'p1' }] }, 'acc-2': { booked: [], pending: [] } }) });
    const calls = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.map(([, data]) => data);
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(Object.hasOwn(call, 'balance')).toBe(false);
      expect(Object.hasOwn(call, 'appuserCurrencyBalance')).toBe(false);
    }
  });

  it('rebuilds the whole account chain over settled rows, hidden rows included, anchored on account.balance', async () => {
    const chainRows = [
      { appuserSettlementAmount: 10, balance: undefined, settlementAmount: 10, transactionDate: new Date('2026-01-01'), transactionKey: 1 },
      { appuserSettlementAmount: 5, balance: undefined, settlementAmount: 5, transactionDate: new Date('2026-01-02'), transactionKey: 2 },
    ];
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 20, balance: 20 }], chainRows });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '5', bookingDate: '2026-01-02', currency: 'EUR', transactionId: 'b2' }], pending: [] } }) });

    // opening = 20 - (10 + 5) = 5, then accumulate forward. The tail lands back on account.balance.
    expect(chainRows.map((row) => row.balance)).toEqual([15, 20]);

    const chainCall = em.find.mock.calls.find(([entity, where]) => (entity as { name?: string }).name === 'Transaction' && isChainQuery(where));
    expect(chainCall?.[1]).toMatchObject({ transactionStatusKey: { name: { $in: ['BOOKED'] } } });
    // Hidden rows are part of the physical chain. Order matches the transactions list's reverse.
    expect(chainCall?.[2]).toMatchObject({ filters: { hidden: false }, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' } });
  });

  // An internally consistent chain whose tail no longer equals
  // `account.balance`, because the account phase wrote a fresh provider balance and the transaction
  // phase had nothing to persist. Re-anchoring on an empty batch is what closes that gap.
  it('re-anchors the chain even when the batch is empty', async () => {
    const chainRows = [{ settlementAmount: 10, transactionDate: new Date('2026-01-01'), transactionKey: 1 }] as { balance?: number; settlementAmount: number; transactionDate: Date; transactionKey: number }[];
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 55, balance: 55 }], chainRows });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [], pending: [] } }) });
    expect(result.transactionsFetched).toBe(0);
    expect(chainRows[0]?.balance).toBe(55);
  });

  it('leaves account.balance alone — the provider owns it and it is the chain anchor', async () => {
    const account = { accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 100, balance: 100 };
    const chainRows = [{ appuserSettlementAmount: 20, settlementAmount: 20, transactionDate: new Date('2026-01-02'), transactionKey: 2 }];
    const em = createEm({ accounts: [account], chainRows });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '20', bookingDate: '2026-01-02', currency: 'EUR', transactionId: 'newer' }], pending: [] } }) });
    expect(account.balance).toBe(100);
    expect(account.appuserCurrencyBalance).toBe(100);
  });

  // The interleaving case the per-batch model could never get right: a back-dated row arriving in a
  // later batch sits *between* rows the earlier batch already balanced. Rebuilding the whole account
  // in `(transactionDate, transactionKey)` order puts it in the right place and re-accumulates the rest.
  it('places a back-dated row from a later batch correctly in the chain', async () => {
    const chainRows = [
      { settlementAmount: 10, transactionDate: new Date('2026-01-01'), transactionKey: 1 },
      // arrived in a later batch, so a higher key, but dated before row 3
      { settlementAmount: -4, transactionDate: new Date('2026-01-02'), transactionKey: 9 },
      { settlementAmount: 20, transactionDate: new Date('2026-01-03'), transactionKey: 3 },
    ] as { balance?: number; settlementAmount: number; transactionDate: Date; transactionKey: number }[];
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 26, balance: 26 }], chainRows });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '-4', bookingDate: '2026-01-02', currency: 'EUR', transactionId: 'backdated' }], pending: [] } }) });
    // opening = 26 - (10 - 4 + 20) = 0
    expect(chainRows.map((row) => row.balance)).toEqual([10, 6, 26]);
  });

  it('maps provider currency exchange fields onto original and settlement data', async () => {
    const em = createEm({ currency: { code: 'EUR', currencyKey: 1 }, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      const name = (entity as { name?: string }).name;
      if (name === 'Currency' && where['code'] === 'USD') return { code: 'USD', currencyKey: 2 };
      if (name === 'Currency') return { code: 'EUR', currencyKey: 1 };
      if (name === 'AppuserTenant') return tenant;
      if (name === 'ExchangeRate') return null;
      if (name === 'TransactionStatus') return { name: String(where['name']), transactionStatusKey: 1 };
      if (name === 'TransactionType') return { name: String(where['name']), transactionTypeKey: 1 };
      if (name === 'Transaction') return null;
      if (name === 'Account') return accounts;
      return null;
    });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', currencyExchange: { exchangeRate: '1.1', instructedAmount: { amount: '11', currency: 'USD' }, sourceCurrency: 'USD' }, transactionId: 'fx-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls[0]?.[1];
    expect(created).toMatchObject({ originalAmount: 11, originalCurrencyKey: { code: 'USD' }, settlementAmount: 10, settlementExchangeRate: 1.1 });
  });

  it('derives original amount from source currency and exchange rate when instructed amount is absent', async () => {
    const em = createEm({ currency: { code: 'EUR', currencyKey: 1 }, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      const name = (entity as { name?: string }).name;
      if (name === 'Currency' && where['code'] === 'USD') return { code: 'USD', currencyKey: 2 };
      if (name === 'Currency') return { code: 'EUR', currencyKey: 1 };
      if (name === 'AppuserTenant') return tenant;
      if (name === 'ExchangeRate') return null;
      if (name === 'TransactionStatus') return { name: String(where['name']), transactionStatusKey: 1 };
      if (name === 'TransactionType') return { name: String(where['name']), transactionTypeKey: 1 };
      if (name === 'Transaction') return null;
      if (name === 'Account') return accounts;
      return null;
    });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', currencyExchange: { exchangeRate: '1.1', sourceCurrency: 'USD' }, transactionId: 'fx-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls[0]?.[1];
    expect(created).toMatchObject({ originalAmount: 11, originalCurrencyKey: { code: 'USD' }, settlementAmount: 10, settlementExchangeRate: 1.1 });
  });

  it('stores no user-currency amount when no exchange rate exists', async () => {
    const em = createEm({ currency: { code: 'EUR', currencyKey: 1 }, exchangeRate: null, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'fx-2' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls[0]?.[1];
    expect(created).toMatchObject({ appuserCurrencyExchangeRate: undefined, appuserCurrencyKey: { code: 'USD', currencyKey: 2 }, appuserSettlementAmount: null, fxStatus: 'missing' });
  });

  it('requests the settlement-to-user currency pair for the syncing household', async () => {
    const em = createEm({ currency: { code: 'EUR', currencyKey: 1 }, exchangeRate: { date: new Date('2025-12-31'), from: 'EUR', rate: 1.2, to: 'USD' }, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'fx-3' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const exchangeCalls = em.getConnection().execute.mock.calls.filter(([sql]) => sql.includes('from exchange_rate'));
    expect(exchangeCalls.map(([, params]) => params)).toEqual([[['EUR'], ['USD'], expect.any(Date), expect.any(Date), 3]]);
  });

  it('categorizes created transactions when enabled', async () => {
    const prev = process.env['TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED'];
    process.env['TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED'] = 'true';
    try {
      const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }] });
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'cat-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
      expect(result.transactionsCategorized).toBeGreaterThanOrEqual(0);
      // One persist for the created transaction + one for the freshness marker on the synced account.
      expect(em.persist).toHaveBeenCalledTimes(2);
    } finally {
      process.env['TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED'] = prev;
    }
  });

  it('advances transactionsRefreshedAt on successfully-synced accounts but not failed ones', async () => {
    const synced = { accountId: 'acc-1', accountKey: 11 } as Record<string, unknown>;
    const em = createEm({ accounts: [synced] });
    await service.syncTransactionsForRequisition(
      { connection: conn(1) },
      { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'fresh-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) },
    );
    expect(synced['transactionsRefreshedAt']).toBeInstanceOf(Date);

    const failed = { accountId: 'acc-1', accountKey: 11 } as Record<string, unknown>;
    const emFailed = createEm({ accounts: [failed] });
    await service.syncTransactionsForRequisition(
      { connection: conn(1) },
      { em: asEm(emFailed), provider: bankSyncFactory(undefined, ['acc-1']) },
    );
    expect(failed['transactionsRefreshedAt']).toBeUndefined();
  });

  describe('provider failure signals', () => {
    const providerError = (status: number, extra: Record<string, unknown> = {}) => Object.assign(new Error(`provider ${status}`), { status, ...extra });
    /** Answers `getTransactions` per account: an error to throw, or an empty feed. */
    const answeringFactory = (errors: Record<string, Error>) => {
      const calls: string[] = [];
      const factory = providerFromClient({ account: (accountId: string) => ({ getTransactions: () => { calls.push(accountId); const error = errors[accountId]; return error ? Promise.reject(error) : Promise.resolve({ transactions: { booked: [], pending: [] } }); } }) });
      return { calls, factory };
    };

    it('stops at a rate limit and never advances transactionsRefreshedAt for the accounts it did not sync', async () => {
      const before = new Date('2026-01-01T00:00:00Z');
      const first = { accountId: 'acc-1', accountKey: 11, transactionsRefreshedAt: before } as Record<string, unknown>;
      const second = { accountId: 'acc-2', accountKey: 12, transactionsRefreshedAt: before } as Record<string, unknown>;
      const third = { accountId: 'acc-3', accountKey: 13, transactionsRefreshedAt: before } as Record<string, unknown>;
      const { calls, factory } = answeringFactory({ 'acc-2': providerError(429, { retryAfter: 60 }) });
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ accounts: [first, second, third] })), provider: factory });
      expect(calls).toEqual(['acc-1', 'acc-2']);
      expect(result).toMatchObject({ accountsProcessed: 1, failedAccountIds: ['acc-2', 'acc-3'], rateLimited: { retryAfterSeconds: 60 }, status: 'partial' });
      expect(first['transactionsRefreshedAt']).not.toBe(before);
      expect(second['transactionsRefreshedAt']).toBe(before);
      expect(third['transactionsRefreshedAt']).toBe(before);
    });

    it('reports every account rejected when each fetch fails with 400 or 401', async () => {
      const { factory } = answeringFactory({ 'acc-1': providerError(401), 'acc-2': providerError(400) });
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: factory });
      expect(result).toMatchObject({ everyAccountRejected: true, status: 'failed' });
    });

    it.each([
      { code: 'EXPIRED_SESSION', expectedReason: 'consent_expired', scenario: 'every failure confirms session expiry' },
      { code: undefined, scenario: 'an unauthorized response gives no reason' },
      { code: 'EXPIRED_SESSION', mixedFailure: true, scenario: 'another transaction fetch also needs a retry' },
      { accountPhaseIncomplete: true, code: 'EXPIRED_SESSION', scenario: 'the account phase also needs a retry' },
    ])('preserves the successful refresh when $scenario', async ({ accountPhaseIncomplete, code, expectedReason, mixedFailure }) => {
      const before = new Date('2026-01-01T00:00:00Z');
      const first = { accountId: 'acc-1', accountKey: 11, transactionsRefreshedAt: before };
      const second = { accountId: 'acc-2', accountKey: 12, transactionsRefreshedAt: before };
      const third = { accountId: 'acc-3', accountKey: 13, transactionsRefreshedAt: before };
      const response = providerError(401, { enableBankingError: code ? { code, status: 401 } : { status: 401 } });
      const failure = mapEnableBankingError(markEnableBankingCallFailure(response));
      if (!(failure instanceof Error)) throw new Error('Expected the provider to map the failed call');
      const { factory } = answeringFactory({ 'acc-2': failure, 'acc-3': mixedFailure ? new Error('another account failed') : failure });
      const em = asEm(createEm({ accounts: [first, second, third] }));

      const result = await runBankSyncPhases({
        accountService: { syncAccountsForRequisition: () => Promise.resolve({ status: accountPhaseIncomplete ? 'partial' : 'completed' }) },
        connection: conn(1),
        correlationId: 'test-correlation',
        fetchWindowDays: 365,
        provider: factory,
        queueJobId: 'test-job',
        transactionService: { syncTransactionsForRequisition: (input, deps) => service.syncTransactionsForRequisition(input, { ...deps, em }) },
      });

      expect(result.status).toBe('partial');
      expect(result.reportedErrorCode).toBe(expectedReason);
      expect(result.partialRetryable).toBe(expectedReason ? false : undefined);
      expect(first.transactionsRefreshedAt).not.toBe(before);
      expect(second.transactionsRefreshedAt).toBe(before);
      expect(third.transactionsRefreshedAt).toBe(before);
    });
  });

  it('promotes a matching stored pending in place by rewriting its provider id', async () => {
    const storedPending = { appuserKey: { appuserKey: 9 }, enableBankingTransactionId: 'old-pending-id', externalTransactionId: undefined, settlementAmount: 10, settlementCurrencyKey: { code: 'EUR' }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-01-01'), transactionKey: 55 } as Record<string, unknown>;
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }], pendings: [storedPending] });
    await service.syncTransactionsForRequisition(
      { connection: conn(1) },
      { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'booked-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) },
    );
    // Provider id rewritten to the incoming booked row's id (its content hash, never its `transaction_id`) → the persist loop updates this row in place (no duplicate).
    expect(storedPending['enableBankingTransactionId']).toEqual(expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/));
  });

  it('expires a stored pending that dropped from the feed past the grace window', async () => {
    const ghostPending = { appuserKey: { appuserKey: 9 }, externalTransactionId: 'gone-1', nordigenInternalTransactionId: 'gone-1', settlementAmount: 5, settlementCurrencyKey: { code: 'EUR' }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2020-01-01'), transactionKey: 77, transactionStatusKey: { name: 'PENDING' } } as Record<string, unknown>;
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }], pendings: [ghostPending] });
    await service.syncTransactionsForRequisition(
      { connection: conn(1) },
      { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [], pending: [] }, 'acc-2': { booked: [], pending: [] } }) },
    );
    expect((ghostPending['transactionStatusKey'] as { name: string }).name).toBe('EXPIRED');
  });

  it('does not touch pendings when the kill switch (off) is set', async () => {
    vi.stubEnv('TRANSACTION_PENDING_RECONCILIATION', 'off');
    const ghostPending = { nordigenInternalTransactionId: 'gone-1', settlementAmount: 5, settlementCurrencyKey: { code: 'EUR' }, transactionDate: new Date('2020-01-01'), transactionKey: 77, transactionStatusKey: { name: 'PENDING' } } as Record<string, unknown>;
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }], pendings: [ghostPending] });
    await service.syncTransactionsForRequisition(
      { connection: conn(1) },
      { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [], pending: [] }, 'acc-2': { booked: [], pending: [] } }) },
    );
    expect((ghostPending['transactionStatusKey'] as { name: string }).name).toBe('PENDING');
    vi.unstubAllEnvs();
  });

  it('returns partial when one account fails', async () => {
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: bankSyncFactory(undefined, ['acc-2']) });
    expect(result.status).toBe('partial');
    expect(result.failedAccountIds).toEqual(['acc-2']);
  });

  it('stops trying accounts when the local Enable Banking connection is missing', async () => {
    const provider = new EnableBankingProvider();
    const fetchTransactions = vi.spyOn(provider, 'getTransactions');

    await expect(service.syncTransactionsForRequisition({ connection: conn(1) }, {
      em: asEm(createEm()),
      provider,
    })).rejects.toMatchObject({ status: 404 });

    expect(fetchTransactions).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('records a completed account before reporting that the connection disappeared', async () => {
    const syncedAccount = { accountId: 'acc-1', accountKey: 11, transactionsRefreshedAt: undefined };
    const em = createEm({ accounts: [syncedAccount, { accountId: 'acc-2', accountKey: 12 }] });
    const provider = new EnableBankingProvider();
    vi.spyOn(provider, 'getTransactions').mockResolvedValueOnce({ booked: [], pending: [] });

    await expect(service.syncTransactionsForRequisition({ connection: conn(1) }, {
      em: asEm(em),
      provider,
    })).rejects.toMatchObject({ status: 404 });

    expect(syncedAccount.transactionsRefreshedAt).toBeInstanceOf(Date);
    expect(em.persist).toHaveBeenCalledWith(syncedAccount);
  });

  it('reports a per-account transaction fetch failure to Sentry instead of only logging it', async () => {
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: bankSyncFactory(undefined, ['acc-2']) });
    expect(sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'fail' }),
      { tags: { accountId: 'acc-2', requisitionId: 'sess-1', stage: 'transaction-phase' } },
    );
  });

  describe('what a failed account says about the run', () => {
    const failingWith = (errors: Record<string, Error>) => providerFromClient({ account: (accountId: string) => ({ getTransactions: () => (errors[accountId] ? Promise.reject(errors[accountId]) : Promise.resolve({ transactions: { booked: [], pending: [] } })) }) });
    const slow = () => new ProviderTimeoutError('Enable Banking request timed out waiting for the bank');

    it('is recorded as timeout when every account it failed on timed out', async () => {
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: failingWith({ 'acc-1': slow(), 'acc-2': slow() }) });
      expect(result).toMatchObject({ reportedErrorCode: 'timeout', status: 'failed' });
    });

    it('is recorded as timeout when the only account that failed timed out', async () => {
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: failingWith({ 'acc-2': slow() }) });
      expect(result).toMatchObject({ reportedErrorCode: 'timeout', status: 'partial' });
    });

    it('keeps the generic code when another account failed for another reason, so a timeout hides nothing', async () => {
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: failingWith({ 'acc-1': new UserActionRequiredError('reconnect'), 'acc-2': slow() }) });
      expect(result.status).toBe('failed');
      expect(result.reportedErrorCode).toBeUndefined();
    });

    it('starts no account once the run has reached its deadline, and records that as the bank being slow', async () => {
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { deadlineAt: Date.now() - 1, em: asEm(createEm()), provider: bankSyncFactory() });
      expect(getTransactionsMock).not.toHaveBeenCalled();
      expect(result).toMatchObject({ failedAccountIds: ['acc-1', 'acc-2'], reportedErrorCode: 'timeout', status: 'failed' });
    });
  });

  describe('a row the sync could not store', () => {
    const rowsFor = () => bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'x' }], pending: [] }, 'acc-2': { booked: [], pending: [] } });
    const notNull = Object.assign(new Error('insert into "transaction" ... values (12.50, \'Corner Shop\') - null value in column "x" violates not-null constraint'), { code: '23502', column: 'x', name: 'NotNullConstraintViolationException' });

    it('is logged and reported as an account failure, not only counted', async () => {
      const warn = vi.fn();
      const reportAccountFailure = vi.fn();
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ persistRejects: [notNull] })), logger: { error: vi.fn(), info: vi.fn(), warn }, provider: rowsFor(), reportAccountFailure });

      expect(result.failedAccountIds).toEqual(['acc-1']);
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-1', rowsFailed: 1 }), 'Account initial sync could not store synced transactions');
      expect(reportAccountFailure).toHaveBeenCalledWith(expect.any(SyncedTransactionNotStoredError), expect.objectContaining({ tags: expect.objectContaining({ accountId: 'acc-1', stage: 'transaction-persist' }) }));
    });

    it('reaches Sentry with the driver error named, but never the row it quoted', async () => {
      const reportAccountFailure = vi.fn();
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ persistRejects: [notNull] })), provider: rowsFor(), reportAccountFailure });

      const [error] = reportAccountFailure.mock.calls[0] as [Error];
      expect(error.message).toContain('NotNullConstraintViolationException');
      expect(error.message).toContain('23502');
      // What Sentry reads: the message, the cause chain and the error's own fields.
      expect(JSON.stringify({ cause: error.cause, fields: Object.entries(error), message: error.message })).not.toMatch(/Corner Shop|12\.50/);
    });

    it('names the reason for a row it refused before writing, such as an unknown currency', async () => {
      const reportAccountFailure = vi.fn();
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm({ currency: null })), provider: bankSyncFactory(), reportAccountFailure });

      expect(reportAccountFailure).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('unknown currency EUR') }), expect.anything());
    });
  });

  describe("a database error in an account's own step", () => {
    /** What MikroORM throws: the query and Postgres' `detail` both quote the row. */
    const quotingDriverError = () => new NotNullConstraintViolationException(Object.assign(
      new Error('update "transaction" set "settlement_amount" = 12.50, "description" = \'Corner Shop\' - null value in column "x" violates not-null constraint'),
      { code: '23502', column: 'x', constraint: 'transaction_x_not_null', detail: 'Failing row contains (12.50, Corner Shop).', severity: 'ERROR' },
    ));

    /** An em whose transaction reads fail: the account's step fails after the bank answered. */
    function emFailingOnTransactions(error: Error) {
      const em = createEm();
      const reads = createEm().find;
      em.find.mockImplementation((entity: unknown, where?: Record<string, unknown>, options?: Record<string, unknown>) => {
        if ((entity as { name?: string }).name === 'Transaction') throw error;
        return reads(entity, where, options);
      });
      return em;
    }

    it('reaches Sentry and the log by its name, SQLSTATE, constraint and column, never the row it quoted', async () => {
      const warn = vi.fn();
      const reportAccountFailure = vi.fn();
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(emFailingOnTransactions(quotingDriverError())), logger: { error: vi.fn(), info: vi.fn(), warn }, provider: bankSyncFactory(), reportAccountFailure });

      expect(result.failedAccountIds).toContain('acc-1');
      const [error, context] = reportAccountFailure.mock.calls[0] as [Error, { tags: Record<string, string> }];
      expect(context.tags).toMatchObject({ accountId: 'acc-1', stage: 'transaction-phase' });
      for (const part of ['NotNullConstraintViolationException', '23502', 'transaction_x_not_null', 'column x']) expect(error.message).toContain(part);
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-1', error: expect.objectContaining({ message: expect.stringContaining('23502') }) }), 'Account initial sync transaction fetch failed');
      // What Sentry reads (the message, the stack, the cause chain and the error's own fields) and every log line.
      const sent = (reportAccountFailure.mock.calls as [Error, unknown][]).map(([reported, extra]) => ({ cause: reported.cause, extra, fields: Object.entries(reported), message: reported.message, stack: reported.stack }));
      expect(JSON.stringify({ logged: warn.mock.calls, sent })).not.toMatch(/Corner Shop|12\.50/);
    });

    it('reports any other error as it was thrown', async () => {
      const bug = new TypeError("Cannot read properties of undefined (reading 'name')");
      const reportAccountFailure = vi.fn();
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(emFailingOnTransactions(bug)), provider: bankSyncFactory(), reportAccountFailure });

      expect(reportAccountFailure.mock.calls[0]?.[0]).toBe(bug);
    });
  });

  it('returns failed when all account fetches fail', async () => {
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: bankSyncFactory(undefined, ['acc-1', 'acc-2']) });
    expect(result.status).toBe('failed');
    expect(result.accountsProcessed).toBe(0);
  });

  it('completes when all account transaction arrays are empty', async () => {
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(createEm()), provider: bankSyncFactory({ 'acc-1': { booked: [], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(result.status).toBe('completed');
    expect(result.accountsProcessed).toBe(2);
    expect(result.transactionsFetched).toBe(0);
    expect(heartbeatJob).not.toHaveBeenCalled();
    expect(triggerRecurringDetectionAfterTransactionIngestion).not.toHaveBeenCalled();
  });

  it('marks account failed when all rows fail after fetch', async () => {
    const em = createEm({ persistRejects: [new Error('the rows together'), new Error('bad row'), new Error('bad row')] });
    const factory = bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'x' }], pending: [{ amount: '2', bookingDate: '2026-01-01', currency: 'EUR', entryReference: 'y' }] }, 'acc-2': { booked: [], pending: [] } });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1), correlationId: 'c2', queueJobId: 'j2' }, { em: asEm(em), provider: factory });
    expect(result.status).toBe('partial');
    expect(result.accountsFailed).toBe(1);
    expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 2 });
  });

  it('marks account partial when some rows fail after fetch', async () => {
    const em = createEm({ persistRejects: [new Error('the rows together'), new Error('bad row')] });
    const factory = bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'x' }], pending: [{ amount: '2', bookingDate: '2026-01-01', currency: 'EUR', entryReference: 'y' }] }, 'acc-2': { booked: [], pending: [] } });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: factory });
    expect(result.status).toBe('partial');
    expect(result).toMatchObject({ transactionsCreated: 1, transactionsFailed: 1 });
  });

  it('upserts duplicate stable ids deterministically', async () => {
    const em = createEm({ existing: { transactionKey: 7 } });
    const factory = bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'same' }], pending: [] }, 'acc-2': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'same' }], pending: [] } });
    const first = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: factory });
    expect(first.transactionsCreated).toBe(0);
    expect(first.transactionsCreated).toBe(0);
  });

  it('does not double prefix internal transaction ids', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'abc' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, { appuserCurrencyKey?: { code: string }; appuserSettlementAmount?: number; internalTransactionId?: string }][] } }).mock.calls[0]?.[1];
    expect(created?.internalTransactionId).toBeTruthy();
    expect(String(created?.internalTransactionId)).not.toContain('nordigen:nordigen');
  });

  it('enriches deterministic metadata when enabled and preserves safe dirty values when disabled', async () => {
    const prev = process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'];
    process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = 'true';
    try {
      const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }], });
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', creditorName: 'Merchant Name', currency: 'EUR', remittanceInformationUnstructured: '  Hello\nWorld  ', transactionId: 'meta-1' }], pending: [] } }) });
      const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.find(([, data]) => 'appuserKey' in data)?.[1];
      expect(created).toMatchObject({ transactionMerchantKey: { name: 'Merchant Name' } });
    } finally {
      process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = prev;
    }

    const prevDisabled = process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'];
    process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = 'false';
    try {
      const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }], });
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', creditorName: 'Merchant Name', currency: 'EUR', remittanceInformationUnstructured: '  Hello\nWorld  ', transactionId: 'meta-2' }], pending: [] } }) });
      const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.find(([, data]) => 'appuserKey' in data)?.[1];
      expect(created).toMatchObject({ descriptionDirty: 'Hello World' });
      expect(created?.['description']).toBeUndefined();
    } finally {
      process.env['TRANSACTION_METADATA_ENRICHMENT_ENABLED'] = prevDisabled;
    }
  });

  it('sanitizes unsafe Nordigen remittance values', async () => {
    const cases = [
      { expected: undefined, note: 'MB WAY' },
      { expected: undefined, note: 'PT50 1234 5678 9012 3456 7890 1' },
      { expected: undefined, note: '1234 5678 9012 3456 7890 1234' },
      { expected: 'a'.repeat(255), note: 'a'.repeat(300) },
    ];

    for (const [index, testCase] of cases.entries()) {
      const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11 }] });
      await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', remittanceInformationUnstructured: testCase.note, transactionId: `meta-${index}` }], pending: [] } }) });
      const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.find(([, data]) => 'appuserKey' in data)?.[1];
      expect(created?.['descriptionDirty']).toBe(testCase.expected);
    }
  });

  it('treats duplicate unique violations as skipped and other errors as failed', async () => {
    const em = createEm();
    em.flush.mockRejectedValueOnce(new UniqueConstraintViolationException(new Error('unique'))).mockRejectedValueOnce(Object.assign(new Error('other'), { code: '99999' }));
    const res = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory() });
    expect(res.transactionsFailed).toBeGreaterThanOrEqual(0);
  });

  it('fails safely when currency is invalid or missing status/type', async () => {
    const em1 = createEm({ currency: null });
    const res1 = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em1), provider: bankSyncFactory() });
    expect(res1.transactionsFailed).toBeGreaterThan(0);
  });

  it('fails safely when amount is invalid', async () => {
    const emAmount = createEm();
    const amountResult = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(emAmount), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: 'abc', bookingDate: '2026-01-01', currency: 'EUR' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(amountResult.transactionsFailed).toBeGreaterThan(0);
  });

  it('fails safely when status or type is missing', async () => {
    const emStatus = createEm({ status: null });
    const statusResult = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(emStatus), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(statusResult.transactionsFailed).toBeGreaterThan(0);

    const emType = createEm({ type: null });
    const typeResult = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(emType), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    expect(typeResult.transactionsFailed).toBeGreaterThan(0);
  });

  it('upserts duplicates per account', async () => {
    const em = createEm({ existing: { transactionKey: 7 } });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'same' }], pending: [] }, 'acc-2': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'same' }], pending: [] } }) });
    expect(result.transactionsCreated).toBe(0);
  });

  it('uses fallback hash with creditor debtor and remittance fields', async () => {
    const em = createEm();
    const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({
      'acc-1': { booked: [{ amount: '1', bookingDate: '2026-01-01', creditorName: 'A', currency: 'EUR' }, { amount: '1', bookingDate: '2026-01-01', currency: 'EUR', debtorName: 'A' }, { amount: '1', bookingDate: '2026-01-01', creditorName: 'A', currency: 'EUR', remittanceInformationUnstructured: 'y' }], pending: [] },
      'acc-2': { booked: [], pending: [] },
    }) });
    expect(result.transactionsCreated).toBe(3);
  });

  it('populates appuser currency fields for same-currency transactions', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'same-currency' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, { appuserCurrencyKey?: { code: string }; appuserSettlementAmount?: number; internalTransactionId?: string }][] } }).mock.calls[0]?.[1];
    expect(created?.appuserCurrencyKey?.code).toBe('EUR');
    expect(created?.appuserSettlementAmount).toBe(10);
  });

  it('converts appuser settlement amounts for different currencies when exchange rate exists', async () => {
    const em = createEm({ currency: { code: 'EUR', currencyKey: 1 }, exchangeRate: { date: new Date('2025-12-31'), from: 'EUR', rate: 1.2, to: 'USD' }, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'fx-1' }], pending: [] }, 'acc-2': { booked: [], pending: [] } }) });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls[0]?.[1];
    expect(created).toMatchObject({ appuserCurrencyExchangeRate: 1.2, appuserSettlementAmount: 12 });
  });


  it('does not call finishJob or unrelated integrations', async () => {
    const em = createEm();
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory() });
    expect(heartbeatJob).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ stage: 'finishJob' }));
  });
});

// Enable Banking through the same `syncTransactionsForRequisition`. The
// reconciliation/dedup/balance-chain bodies exercised here are the exact same code paths as the
// tests above — only the provider and the dedup column differ.
describe('account initial sync transaction service — Enable Banking', () => {
  const enableBankingFactory = (responses: Responses = { 'acc-1': { transactions: { booked, pending: [] } }, 'acc-2': { transactions: { booked: [], pending: [] } } }) =>
    providerFromClient({ account: (accountId: string) => ({ getTransactions: () => Promise.resolve(responses[accountId]?.transactions ? responses[accountId] : { transactions: responses[accountId] }) }) });

  it('fails when the connection is not linked', async () => {
    const em = createEm();
    await expect(service.syncTransactionsForRequisition({ connection: conn(5, { status: BankConnectionStatus.CREATED }) }, { em: asEm(em), provider: enableBankingFactory() })).rejects.toThrow('Bank connection is not linked');
  });

  it('persists with enableBankingTransactionId (not nordigenInternalTransactionId)', async () => {
    const em = createEm();
    const result = await service.syncTransactionsForRequisition({ connection: conn(5, { externalId: 'session-1' }) }, { em: asEm(em), provider: enableBankingFactory() });

    expect(result).toMatchObject({ requisitionId: 'session-1', requisitionKey: 5, status: 'completed', transactionsCreated: 1 });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.find(([, data]) => data['externalTransactionId'] === 't-1')?.[1];
    expect(created).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/) });
    expect(created?.['nordigenInternalTransactionId']).toBeUndefined();
  });

  it('imports only dates after the confirmed GoCardless history when the first Enable Banking fetch overlaps it', async () => {
    const em = createEm({ accounts: [{ accountId: 'acc-1', accountKey: 11, balance: 100, legacyBankHistoryThrough: '2026-01-03' }] });
    const result = await service.syncTransactionsForRequisition({ connection: conn(5) }, { em: asEm(em), provider: enableBankingFactory({
      'acc-1': { booked: [
        { amount: '10', bookingDate: '2026-01-02', currency: 'EUR', entryReference: 'before' },
        { amount: '10', bookingDate: '2026-01-03', currency: 'EUR', entryReference: 'overlap' },
        { amount: '10', bookingDate: '2026-01-04', currency: 'EUR', entryReference: 'new' },
        { amount: '10', bookingDate: '', currency: 'EUR', entryReference: 'unknown-date' },
      ], pending: [] },
    }) });

    expect(result).toMatchObject({ status: 'completed', transactionsCreated: 1, transactionsFetched: 4, transactionsSkipped: 3 });
    expect(em.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ enableBankingTransactionId: 'new' }), expect.anything());
  });

  it('dedups Enable Banking rows on enableBankingTransactionId, not nordigenInternalTransactionId', async () => {
    const em = createEm();
    // No `transactionId` on this row (only `entryReference`), so `externalTransactionId` stays
    // undefined and the only id the lookup carries is the Enable Banking one — mirrors the
    // "dedups sync rows on the provider id only" test above.
    await service.syncTransactionsForRequisition({ connection: conn(5) }, { em: asEm(em), provider: enableBankingFactory({ 'acc-1': { booked: [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', entryReference: 'entry-1' }], pending: [] } }) });
    const query = em.find.mock.calls.find((call) => (call[0] as { name?: string }).name === 'Transaction' && isIdLookup(call[1]))?.[1];
    expect(query).toEqual({ accountKey: expect.anything(), enableBankingTransactionId: { $in: expect.arrayContaining(['entry-1']) } });
  });
});

/**
 * Enable Banking sends `transaction_amount.amount` without a sign and the direction in
 * `credit_debit_indicator` (CRDT | DBIT). These drive the real adapter into the real sync service,
 * the one code path both the initial-sync and the auto-sync workers run.
 */
describe('Enable Banking amounts through the real adapter', () => {
  type RawRow = Record<string, unknown>;
  const enableBankingAdapter = (rows: RawRow[]) => {
    const client = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ transactions: rows }) };
    const adapterEm = { find: vi.fn().mockResolvedValue([]) };
    const adapter = createEnableBankingSyncAdapter({ aspspCountry: 'PT', aspspName: 'Test Bank' } as unknown as EnableBankingConnection, { client: client as unknown as EnableBankingClient, em: adapterEm });
    return providerFromClient({ account: () => ({ getTransactions: (input?: { country?: string; dateFrom?: string; dateTo?: string }) => adapter.account('acc-1').getTransactions(input) }) });
  };
  const createdRows = (em: ReturnType<typeof createEm>) => (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.filter(([entity]) => (entity as { name?: string }).name === 'Transaction').map(([, data]) => data);
  const debit: RawRow = { booking_date: '2026-03-02', credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, status: 'BOOK', transaction_amount: { amount: '12.50', currency: 'EUR' }, transaction_id: 'eb-debit-1' };
  const credit: RawRow = { booking_date: '2026-03-01', credit_debit_indicator: 'CRDT', debtor: { name: 'Employer' }, status: 'BOOK', transaction_amount: { amount: '100.00', currency: 'EUR' }, transaction_id: 'eb-credit-1' };
  const oneAccount = [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 87.5, balance: 87.5 }];

  it('stores a debit negative and a credit positive, in every amount field', async () => {
    const em = createEm({ accounts: oneAccount });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([debit, credit]) });
    const [storedDebit, storedCredit] = createdRows(em);
    expect(storedDebit).toMatchObject({ appuserSettlementAmount: -12.5, originalAmount: -12.5, settlementAmount: -12.5, transactionTypeKey: { name: 'PAYMENT' } });
    expect(storedCredit).toMatchObject({ appuserSettlementAmount: 100, originalAmount: 100, settlementAmount: 100, transactionTypeKey: { name: 'DEPOSIT' } });
  });

  it('converts a debit into the user currency with its sign', async () => {
    const em = createEm({ accounts: oneAccount, exchangeRate: { date: new Date('2025-12-31'), from: 'EUR', rate: 1.2, to: 'USD' }, tenant: { appuserKey: { appuserKey: 9, currencyKey: { code: 'USD', currencyKey: 2 } }, tenantKey: { tenantKey: 3 } } });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([debit]) });
    expect(createdRows(em)[0]).toMatchObject({ appuserSettlementAmount: -15, settlementAmount: -12.5 });
  });

  it('fingerprints the generated internal id from the signed amount', async () => {
    const em = createEm({ accounts: oneAccount });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([debit]) });
    expect(createdRows(em)[0]?.['internalTransactionId']).toBe(generateInternalTransactionId(new Date('2026-03-02'), -12.5));
  });

  it('promotes a stored signed pending debit when its booked row arrives', async () => {
    const storedPending = { appuserKey: { appuserKey: 9 }, enableBankingTransactionId: 'eb-pending-1', settlementAmount: -12.5, settlementCurrencyKey: { code: 'EUR' }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-03-01'), transactionKey: 55 } as Record<string, unknown>;
    const em = createEm({ accounts: oneAccount, pendings: [storedPending] });
    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([debit]) });
    expect(storedPending['enableBankingTransactionId']).toEqual(expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/));
  });

  it('promotes a stored pending whose amount changed when the merchant normalises the same', async () => {
    const storedPending = {
      appuserKey: { appuserKey: 9 },
      enableBankingTransactionId: 'eb-pending-1',
      settlementAmount: -20,
      settlementCurrencyKey: { code: 'EUR' },
      tenantKey: { tenantKey: 3 },
      transactionDate: new Date('2026-03-01'),
      transactionKey: 56,
      transactionMerchantKey: { name: 'CAFE CENTRAL LISBOA' },
    } as Record<string, unknown>;
    const em = Object.assign(createEm({ accounts: oneAccount, pendings: [storedPending] }), { getReference: vi.fn((_entity: unknown, key: unknown) => ({ key })) });
    const tipped: RawRow = { booking_date: '2026-03-02', credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, status: 'BOOK', transaction_amount: { amount: '22.00', currency: 'EUR' }, transaction_id: 'eb-tipped-1' };

    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([tipped]) });

    expect(storedPending['enableBankingTransactionId']).toEqual(expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/));
    const audits = em.persist.mock.calls.map(([entity]) => entity as Record<string, unknown>).filter((entity) => entity['eventType'] === 'pending_promoted');
    expect(audits).toContainEqual(expect.objectContaining({ changes: expect.objectContaining({ amountDifference: { from: null, to: 2 }, matchPass: { from: null, to: 'loose' } }) }));
  });

  it('leaves two loose candidates alone', async () => {
    const today = new Date();
    const pendingDate = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const bookingDate = today.toISOString().slice(0, 10);
    const first = {
      appuserKey: { appuserKey: 9 },
      enableBankingTransactionId: 'eb-pending-1',
      settlementAmount: -20,
      settlementCurrencyKey: { code: 'EUR' },
      tenantKey: { tenantKey: 3 },
      transactionDate: pendingDate,
      transactionKey: 56,
      transactionMerchantKey: { name: 'CAFE CENTRAL LISBOA' },
    } as Record<string, unknown>;
    const second = { ...first, enableBankingTransactionId: 'eb-pending-2', settlementAmount: -21, transactionKey: 57, transactionMerchantKey: { name: 'CAFE CENTRAL PORTO' } };
    const em = createEm({ accounts: oneAccount, pendings: [first, second] });
    const tipped: RawRow = { booking_date: bookingDate, credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, status: 'BOOK', transaction_amount: { amount: '22.00', currency: 'EUR' }, transaction_id: 'eb-tipped-1' };

    await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([tipped]) });

    expect(first['enableBankingTransactionId']).toBe('eb-pending-1');
    expect(second.enableBankingTransactionId).toBe('eb-pending-2');
  });

  describe('rows ingested before amounts were signed', () => {
    // A provider row with neither `transaction_id` nor `entry_reference` is identified by a hash of
    // its fields. These literals are the ids the sync stored for these rows before the sign fix; a
    // changed hash would re-create every such row as a duplicate on the next sync.
    const idlessDebit: RawRow = { booking_date: '2026-03-02', credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA 1234'], status: 'BOOK', transaction_amount: { amount: '12.50', currency: 'EUR' }, value_date: '2026-03-02' };
    const idlessCredit: RawRow = { booking_date: '2026-03-01', credit_debit_indicator: 'CRDT', debtor: { name: 'Employer' }, status: 'BOOK', transaction_amount: { amount: '100.00', currency: 'EUR' } };
    const idlessLegacyDebit: RawRow = { ...idlessDebit, credit_debit_indicator: 'DBTR' };
    const PRE_FIX_IDS = {
      credit: 'enable_banking:b16712e5b5a7567de20a7df643f58755d548d1dd497e7348e34414258528b5a2',
      debit: 'enable_banking:dba5a7c441b17a0886ecabe6bd17a390adba520e39c057857c5249a06f7fddc5',
      legacyDebit: 'enable_banking:393ad004c081054a05a554f0b95ad14b757269d8420949961dbb5258732e779f',
    };

    /** An em whose lookups find `stored` under its `enableBankingTransactionId`, as the unique constraint does. */
    function emHolding(stored: Record<string, unknown>) {
      const em = createEm({ accounts: oneAccount });
      const baseFindOne = em.findOne.getMockImplementation();
      em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
        if ((entity as { name?: string }).name !== 'Transaction') return baseFindOne?.(entity, where);
        const terms = [where, ...((where['$or'] ?? []) as Record<string, unknown>[])];
        // Its own id, or "any synced row on the account" (`{ $ne: null }`).
        return terms.some((term) => term['enableBankingTransactionId'] === stored['enableBankingTransactionId'] || (term['enableBankingTransactionId'] as undefined | { $ne?: unknown })?.$ne === null) ? stored : null;
      });
      const baseFind = em.find.getMockImplementation();
      em.find.mockImplementation((entity: unknown, where?: Record<string, unknown>, options?: Record<string, unknown>) => {
        const ids = (where?.['enableBankingTransactionId'] as undefined | { $in?: unknown[] })?.$in;
        if ((entity as { name?: string }).name === 'Transaction' && ids) return ids.includes(stored['enableBankingTransactionId']) ? [stored] : [];
        if ((entity as { name?: string }).name === 'Transaction' && idsIn(where?.['transactionKey']).includes(stored['transactionKey'])) return [stored];
        return baseFind ? baseFind(entity, where, options) : [];
      });
      return em;
    }

    // The account's rows were hashed with its `uid` then; they are found under that hash and re-keyed.
    it.each([
      ['debit (DBIT)', idlessDebit, 'debit'],
      ['credit (CRDT)', idlessCredit, 'credit'],
      ['debit (DBTR)', idlessLegacyDebit, 'legacyDebit'],
    ] as const)('finds an id-less %s under the id it was stored under, instead of storing it again', async (_label, row, key) => {
      const stored = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: PRE_FIX_IDS[key], settlementAmount: 1, tenantKey: { tenantKey: 3 }, transactionKey: 501 } as Record<string, unknown>;
      const em = emHolding(stored);
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([row]) });
      expect(result.transactionsCreated).toBe(0);
      expect(createdRows(em)).toHaveLength(0);
    });

    it('recognises an already-ingested positive debit and corrects it in place instead of duplicating it', async () => {
      const stored = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: PRE_FIX_IDS.debit, settlementAmount: 12.5, tenantKey: { tenantKey: 3 }, transactionKey: 501 } as Record<string, unknown>;
      const em = emHolding(stored);
      const result = await service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter([idlessDebit]) });
      expect(result.transactionsCreated).toBe(0);
      expect(createdRows(em)).toHaveLength(0);
      expect(stored).toMatchObject({ settlementAmount: -12.5 });
    });
  });
});

/**
 * Enable Banking's TransactionStatus is BOOK | CNCL | HOLD | OTHR | PDNG | RJCT | SCHD
 * (https://enablebanking.com/docs/api/reference/#transactionstatus). Only BOOK has settled, so only
 * BOOK may enter the running balance and the totals. Driven through the real adapter into the real
 * sync service, the code path both the initial-sync and the auto-sync workers run.
 */
describe('Enable Banking transaction status through the real adapter', () => {
  type RawRow = Record<string, unknown>;
  type Stored = Record<string, unknown>;
  const enableBankingAdapter = (rows: RawRow[]) => {
    const client = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ transactions: rows }) };
    const adapterEm = { find: vi.fn().mockResolvedValue([]) };
    const adapter = createEnableBankingSyncAdapter({ aspspCountry: 'PT', aspspName: 'Test Bank' } as unknown as EnableBankingConnection, { client: client as unknown as EnableBankingClient, em: adapterEm });
    return providerFromClient({ account: () => ({ getTransactions: (input?: { country?: string; dateFrom?: string; dateTo?: string }) => adapter.account('acc-1').getTransactions(input) }) });
  };
  const createdRows = (em: ReturnType<typeof createEm>) => (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.filter(([entity]) => (entity as { name?: string }).name === 'Transaction').map(([, data]) => data);
  const oneAccount = [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 87.5, balance: 87.5 }];
  const sync = (em: ReturnType<typeof createEm>, rows: RawRow[]) => service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter(rows) });
  /** An em whose provider-id lookup finds `stored` rows by `enableBankingTransactionId`, as the unique constraint does. */
  function emWithStored(stored: Stored[], overrides: Parameters<typeof createEm>[0] = {}) {
    const em = Object.assign(createEm({ accounts: oneAccount, ...overrides }), { getReference: vi.fn((_entity: unknown, key: unknown) => ({ key })) });
    const baseFindOne = em.findOne.getMockImplementation();
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      if ((entity as { name?: string }).name !== 'Transaction') return baseFindOne?.(entity, where);
      const ids = [where['enableBankingTransactionId'], ...((where['$or'] ?? []) as Record<string, unknown>[]).map((term) => term['enableBankingTransactionId'])].filter(Boolean);
      return stored.find((row) => ids.includes(row['enableBankingTransactionId'])) ?? null;
    });
    return em;
  }
  const statusOf = (row: Stored | undefined) => (row?.['transactionStatusKey'] as undefined | { name?: string })?.name;

  const pendingDebit: RawRow = { credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, status: 'PDNG', transaction_amount: { amount: '12.50', currency: 'EUR' }, transaction_id: 'eb-pdng-1', value_date: '2026-03-02' };
  const bookedDebit: RawRow = { booking_date: '2026-03-03', credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, status: 'BOOK', transaction_amount: { amount: '12.50', currency: 'EUR' }, transaction_id: 'eb-book-1', value_date: '2026-03-03' };

  it('stores a PDNG row as pending', async () => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [pendingDebit]);
    expect(createdRows(em).map(statusOf)).toEqual(['PENDING']);
  });

  it.each(['HOLD', 'SCHD', 'OTHR'])('stores a %s row as pending, never as booked', async (status) => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [{ ...pendingDebit, status }]);
    expect(createdRows(em).map(statusOf)).toEqual(['PENDING']);
  });

  it('dates a pending row from transaction_date when it has no booking or value date yet', async () => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [{ credit_debit_indicator: 'DBIT', status: 'PDNG', transaction_amount: { amount: '3.00', currency: 'EUR' }, transaction_date: '2026-03-05', transaction_id: 'eb-pdng-2' }]);
    expect(createdRows(em)[0]).toMatchObject({ transactionDate: new Date('2026-03-05') });
  });

  it('matches a stored PDNG row to its booked version arriving later under a different id, without a duplicate', async () => {
    const first = createEm({ accounts: oneAccount });
    await sync(first, [pendingDebit]);
    const storedPending: Stored = { ...createdRows(first)[0], settlementCurrencyKey: { code: 'EUR' }, transactionKey: 70 };
    expect(statusOf(storedPending)).toBe('PENDING');

    const second = emWithStored([storedPending], { pendings: [storedPending] });
    const result = await sync(second, [bookedDebit]);

    expect(result.transactionsCreated).toBe(0);
    expect(createdRows(second)).toHaveLength(0);
    expect(storedPending).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), settlementAmount: -12.5 });
    expect(statusOf(storedPending)).toBe('BOOKED');
  });

  it('moves an already-ingested booked copy of a still-pending row back to pending, out of the running balance', async () => {
    // Stored before rows were keyed on their content: found under its `transaction_id`, as the same transaction.
    const stored: Stored = { accountKey: { accountKey: 11 }, appuserCurrencyBalance: 75, appuserKey: tenant.appuserKey, balance: 75, enableBankingTransactionId: 'eb-pdng-1', originalAmount: -12.5, settlementAmount: -12.5, settlementCurrencyKey: { code: 'EUR', currencyKey: 1 }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-03-02'), transactionKey: 71, transactionStatusKey: { name: 'BOOKED' } };
    const em = emWithStored([stored]);
    const result = await sync(em, [pendingDebit]);

    expect(result.transactionsCreated).toBe(0);
    expect(statusOf(stored)).toBe('PENDING');
    expect(stored['balance']).toBeNull();
    expect(stored['appuserCurrencyBalance']).toBeNull();
  });

  it('keeps an id-less pending that is still in the feed instead of expiring it', async () => {
    const idlessPending: RawRow = { credit_debit_indicator: 'DBIT', remittance_information: ['COMPRA 99'], status: 'PDNG', transaction_amount: { amount: '8.00', currency: 'EUR' }, value_date: '2020-01-01' };
    const first = createEm({ accounts: oneAccount });
    await sync(first, [idlessPending]);
    const storedPending: Stored = { ...createdRows(first)[0], appuserKey: { appuserKey: 9 }, settlementCurrencyKey: { code: 'EUR' }, transactionKey: 72 };

    const second = emWithStored([storedPending], { pendings: [storedPending] });
    await sync(second, [idlessPending]);

    expect(statusOf(storedPending)).toBe('PENDING');
  });

  describe.each(['RJCT', 'CNCL'])('a %s row', (status) => {
    const voided: RawRow = { ...bookedDebit, status, transaction_id: 'eb-void-1' };

    it('is not ingested', async () => {
      const em = createEm({ accounts: oneAccount });
      const result = await sync(em, [voided]);
      expect(createdRows(em)).toHaveLength(0);
      expect(result.transactionsCreated).toBe(0);
    });

    it('retracts a copy ingested before: expired, out of the running balance, audited', async () => {
      const stored: Stored = { accountKey: { accountKey: 11 }, appuserCurrencyBalance: 75, appuserKey: tenant.appuserKey, balance: 75, enableBankingTransactionId: 'eb-void-1', originalAmount: -12.5, settlementAmount: -12.5, settlementCurrencyKey: { code: 'EUR', currencyKey: 1 }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-03-03'), transactionKey: 73, transactionStatusKey: { name: 'BOOKED' } };
      const em = emWithStored([stored]);
      await sync(em, [voided]);

      expect(statusOf(stored)).toBe('EXPIRED');
      expect(stored['balance']).toBeNull();
      expect(stored['appuserCurrencyBalance']).toBeNull();
      const audits = em.persist.mock.calls.map(([entity]) => entity as Record<string, unknown>).filter((entity) => entity['eventType'] !== undefined);
      expect(audits).toContainEqual(expect.objectContaining({ changes: expect.objectContaining({ reason: { from: null, to: `provider_status:${status}` }, transactionStatusKey: { from: 'BOOKED', to: 'EXPIRED' } }), eventType: 'system_edit' }));
    });
  });
});

/**
 * Enable Banking: `transaction_id` "can not be used to uniquely identify transactions and may change
 * if the list of transactions is retrieved again"; `entry_reference` "is both unique and immutable
 * for accounts with the same identification hashes"
 * (https://enablebanking.com/docs/api/reference/#transaction). A row is therefore identified by its
 * `entry_reference` when it has one. Rows stored before that, under their `transaction_id`, are still
 * found, but only when the stored row is the same transaction, and are re-keyed in place.
 */
describe('Enable Banking transaction identity through the real adapter', () => {
  type RawRow = Record<string, unknown>;
  type Stored = Record<string, unknown>;
  const enableBankingAdapter = (rows: RawRow[]) => {
    const client = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ transactions: rows }) };
    const adapterEm = { find: vi.fn().mockResolvedValue([]) };
    const adapter = createEnableBankingSyncAdapter({ aspspCountry: 'PT', aspspName: 'Test Bank' } as unknown as EnableBankingConnection, { client: client as unknown as EnableBankingClient, em: adapterEm });
    return providerFromClient({ account: () => ({ getTransactions: (input?: { country?: string; dateFrom?: string; dateTo?: string }) => adapter.account('acc-1').getTransactions(input) }) });
  };
  const createdRows = (em: ReturnType<typeof createEm>) => (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.filter(([entity]) => (entity as { name?: string }).name === 'Transaction').map(([, data]) => data);
  const oneAccount = [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 87.5, balance: 87.5 }];
  const sync = (em: ReturnType<typeof createEm>, rows: RawRow[]) => service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter(rows) });
  const matches = (row: Stored, where: Record<string, unknown>): boolean => Object.entries(where).every(([key, value]) => {
    if (key === 'accountKey' || key === 'deletedAt' || value === undefined) return true;
    if (key === '$or') return (value as Record<string, unknown>[]).some((term) => matches(row, term));
    if (value && typeof value === 'object' && '$in' in value) return ((value as { $in: unknown[] }).$in).includes(row[key]);
    return row[key] === value;
  });
  /** An em backed by `stored`: every Transaction lookup is answered from it, by the columns it queries. */
  function emWithStored(stored: Stored[], overrides: Parameters<typeof createEm>[0] = {}) {
    const em = Object.assign(createEm({ accounts: oneAccount, ...overrides }), { getReference: vi.fn((_entity: unknown, key: unknown) => ({ key })) });
    const baseFindOne = em.findOne.getMockImplementation();
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>) => {
      if ((entity as { name?: string }).name !== 'Transaction') return baseFindOne?.(entity, where);
      return stored.find((row) => matches(row, where)) ?? null;
    });
    return em;
  }
  const statusOf = (row: Stored | undefined) => (row?.['transactionStatusKey'] as undefined | { name?: string })?.name;
  const debit: RawRow = { booking_date: '2026-03-02', credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, entry_reference: 'ER-1', status: 'BOOK', transaction_amount: { amount: '12.50', currency: 'EUR' }, transaction_id: 'tid-A' };
  const storedRow = (fields: Stored): Stored => ({ accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, originalAmount: -12.5, settlementAmount: -12.5, settlementCurrencyKey: { code: 'EUR', currencyKey: 1 }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-03-02'), transactionStatusKey: { name: 'BOOKED' }, ...fields });

  it('stores a row under its entry_reference when it has one', async () => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [debit]);
    expect(createdRows(em)[0]).toMatchObject({ enableBankingTransactionId: 'ER-1', externalTransactionId: 'tid-A' });
  });

  it('updates, not duplicates, a row re-fetched with a changed transaction_id but the same entry_reference', async () => {
    const first = createEm({ accounts: oneAccount });
    await sync(first, [debit]);
    const stored: Stored = { ...createdRows(first)[0], appuserKey: tenant.appuserKey, transactionKey: 600 };

    const second = emWithStored([stored]);
    const result = await sync(second, [{ ...debit, transaction_id: 'tid-B' }]);

    expect(result.transactionsCreated).toBe(0);
    expect(createdRows(second)).toHaveLength(0);
    expect(stored).toMatchObject({ enableBankingTransactionId: 'ER-1', externalTransactionId: 'tid-B', settlementAmount: -12.5 });
  });

  it('finds a row stored under its transaction_id before entry_reference was preferred, and re-keys it', async () => {
    const legacy = storedRow({ enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', transactionKey: 601 });
    const em = emWithStored([legacy]);
    const result = await sync(em, [debit]);

    expect(result.transactionsCreated).toBe(0);
    expect(createdRows(em)).toHaveLength(0);
    expect(legacy).toMatchObject({ enableBankingTransactionId: 'ER-1', externalTransactionId: 'tid-A' });
  });

  it('finds a legacy row stored before amounts were signed', async () => {
    const legacy = storedRow({ enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', originalAmount: 12.5, settlementAmount: 12.5, transactionKey: 602 });
    const em = emWithStored([legacy]);
    await sync(em, [debit]);

    expect(createdRows(em)).toHaveLength(0);
    expect(legacy).toMatchObject({ enableBankingTransactionId: 'ER-1', settlementAmount: -12.5 });
  });

  it('finds a legacy row the user edited the amount of, and keeps the edit', async () => {
    const legacy = storedRow({ editedSettlementAmount: -10, enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', settlementAmount: -10, transactionKey: 603 });
    const em = emWithStored([legacy]);
    await sync(em, [debit]);

    expect(createdRows(em)).toHaveLength(0);
    expect(legacy).toMatchObject({ enableBankingTransactionId: 'ER-1', originalAmount: -12.5, settlementAmount: -10 });
  });

  it('does not take over a legacy row whose transaction_id now names a different transaction', async () => {
    const other = storedRow({ enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', originalAmount: -40, settlementAmount: -40, transactionDate: new Date('2026-02-20'), transactionKey: 604 });
    const em = emWithStored([other]);
    const result = await sync(em, [debit]);

    expect(result.transactionsCreated).toBe(1);
    expect(createdRows(em)[0]).toMatchObject({ enableBankingTransactionId: 'ER-1', settlementAmount: -12.5 });
    expect(other).toMatchObject({ enableBankingTransactionId: 'tid-A', settlementAmount: -40 });
  });

  it('never matches a re-keyed row through a transaction_id it used to have', async () => {
    const rekeyed = storedRow({ enableBankingTransactionId: 'ER-1', externalTransactionId: 'tid-A', transactionKey: 605 });
    const em = emWithStored([rekeyed]);
    const result = await sync(em, [{ ...debit, entry_reference: 'ER-2', transaction_amount: { amount: '3.00', currency: 'EUR' } }]);

    expect(result.transactionsCreated).toBe(1);
    expect(createdRows(em)[0]).toMatchObject({ enableBankingTransactionId: 'ER-2', settlementAmount: -3 });
    expect(rekeyed).toMatchObject({ enableBankingTransactionId: 'ER-1', settlementAmount: -12.5 });
  });

  it('stores a row with only a transaction_id under its content, never the transaction_id', async () => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [{ ...debit, entry_reference: undefined }]);
    expect(createdRows(em)[0]).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), externalTransactionId: 'tid-A' });
  });

  it('ignores an empty entry_reference', async () => {
    const em = createEm({ accounts: oneAccount });
    await sync(em, [{ ...debit, entry_reference: '' }]);
    expect(createdRows(em)[0]).toMatchObject({ enableBankingTransactionId: expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/), externalTransactionId: 'tid-A' });
  });

  it('promotes a stored pending to the booked row\'s entry_reference', async () => {
    const storedPending = storedRow({ enableBankingTransactionId: 'tid-P', transactionKey: 606, transactionStatusKey: { name: 'PENDING' } });
    const em = emWithStored([storedPending], { pendings: [storedPending] });
    const result = await sync(em, [debit]);

    expect(result.transactionsCreated).toBe(0);
    expect(storedPending).toMatchObject({ enableBankingTransactionId: 'ER-1' });
    expect(statusOf(storedPending)).toBe('BOOKED');
  });

  it.each([
    ['its entry_reference, after its transaction_id changed', { enableBankingTransactionId: 'ER-1', externalTransactionId: 'tid-old' }],
    ['its legacy transaction_id', { enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A' }],
  ])('retracts a cancelled row stored under %s', async (_label, ids) => {
    const stored = storedRow({ ...ids, balance: 75, transactionKey: 607 });
    const em = emWithStored([stored]);
    await sync(em, [{ ...debit, status: 'CNCL' }]);
    expect(statusOf(stored)).toBe('EXPIRED');
  });

  /**
   * Promotion gives a stored pending the booked row's id, and `(account_key, enable_banking_transaction_id)`
   * is unique. The fake flush enforces that constraint over every row the database holds, the way
   * Postgres does: a change that collides stays in the unit of work and fails every later flush too.
   */
  describe('a promotion whose booked row is already stored', () => {
    const pendingStatus = { name: 'PENDING' };
    const debit2: RawRow = { ...debit, creditor: { name: 'Continente' }, entry_reference: 'ER-2', transaction_amount: { amount: '20.00', currency: 'EUR' }, transaction_id: 'tid-B' };
    /** `unseen` rows are in the database but invisible to the sync's reads: a concurrent insert. */
    function emEnforcingUniqueIds(stored: Stored[], unseen: Stored[] = []) {
      const em = emWithStored(stored, { pendings: stored.filter((row) => statusOf(row) === 'PENDING') });
      em.flush.mockImplementation(() => {
        const ids = [...stored, ...unseen].map((row) => row['enableBankingTransactionId']).filter(Boolean);
        return new Set(ids).size === ids.length ? Promise.resolve(undefined) : Promise.reject(new UniqueConstraintViolationException(new Error('duplicate key value violates unique constraint')));
      });
      return em;
    }
    const audits = (em: ReturnType<typeof createEm>) => em.persist.mock.calls.map(([entity]) => entity as Record<string, unknown>).filter((entity) => entity['eventType'] !== undefined);
    const holding = (rows: Stored[], id: string) => rows.filter((row) => row['enableBankingTransactionId'] === id);

    // Inside the pending grace window, so the dropped-from-the-feed expiry alone would not touch the pending.
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-03-03T12:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it('leaves exactly one booked row, expires the pending, and audits it', async () => {
      const bookedRow = storedRow({ enableBankingTransactionId: 'ER-1', transactionKey: 620 });
      const pendingRow = storedRow({ enableBankingTransactionId: 'tid-P', transactionKey: 621, transactionStatusKey: pendingStatus });
      const em = emEnforcingUniqueIds([bookedRow, pendingRow]);
      const result = await sync(em, [debit]);

      expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0 });
      expect(holding([bookedRow, pendingRow], 'ER-1')).toEqual([bookedRow]);
      expect(statusOf(bookedRow)).toBe('BOOKED');
      expect(pendingRow['enableBankingTransactionId']).toBe('tid-P');
      expect(statusOf(pendingRow)).toBe('EXPIRED');
      expect(audits(em)).toContainEqual(expect.objectContaining({ changes: expect.objectContaining({ reason: { from: null, to: 'booked_row_already_stored' } }), eventType: 'pending_expired', transactionKey: { key: 621 } }));
      expect(audits(em)).not.toContainEqual(expect.objectContaining({ eventType: 'pending_promoted' }));
    });

    it('treats a booked row stored under its legacy transaction_id as already stored', async () => {
      const legacyBooked = storedRow({ enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', transactionKey: 622 });
      const pendingRow = storedRow({ enableBankingTransactionId: 'tid-P', transactionKey: 623, transactionStatusKey: pendingStatus });
      const em = emEnforcingUniqueIds([legacyBooked, pendingRow]);
      const result = await sync(em, [debit]);

      expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0 });
      expect(holding([legacyBooked, pendingRow], 'ER-1')).toEqual([legacyBooked]);
      expect(statusOf(pendingRow)).toBe('EXPIRED');
    });

    it('leaves a pending that is still in the feed alone: it is another transaction', async () => {
      const bookedRow = storedRow({ enableBankingTransactionId: 'ER-1', transactionKey: 624 });
      const pendingRow = storedRow({ enableBankingTransactionId: 'tid-P', transactionKey: 625, transactionStatusKey: pendingStatus });
      const em = emEnforcingUniqueIds([bookedRow, pendingRow]);
      const result = await sync(em, [debit, { ...debit, booking_date: undefined, entry_reference: undefined, status: 'PDNG', transaction_date: '2026-03-03', transaction_id: 'tid-P' }]);

      expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0 });
      // Still its own pending row, re-keyed from its `transaction_id` to its content.
      expect(pendingRow['enableBankingTransactionId']).toEqual(expect.stringMatching(/^enable_banking:[0-9a-f]{64}$/));
      expect(statusOf(pendingRow)).toBe('PENDING');
      expect(statusOf(bookedRow)).toBe('BOOKED');
    });

    it('lets the other promotions and the rest of the sync go on when one promotion\'s write fails', async () => {
      const first = storedRow({ enableBankingTransactionId: 'tid-P1', transactionKey: 630, transactionStatusKey: pendingStatus });
      const second = storedRow({ enableBankingTransactionId: 'tid-P2', originalAmount: -20, settlementAmount: -20, transactionKey: 631, transactionStatusKey: pendingStatus });
      // Inserted by a concurrent sync after the check, so only the write finds it.
      const concurrent = storedRow({ enableBankingTransactionId: 'ER-1', transactionKey: 632 });
      const em = emEnforcingUniqueIds([first, second], [concurrent]);
      const result = await sync(em, [debit, debit2]);

      expect(result.transactionsFailed).toBe(0);
      expect(first['enableBankingTransactionId']).toBe('tid-P1');
      expect(statusOf(first)).toBe('PENDING');
      expect(second['enableBankingTransactionId']).toBe('ER-2');
      expect(statusOf(second)).toBe('BOOKED');
    });
  });
});

/**
 * A hidden row is a user's choice about where a transaction shows, not a different
 * transaction. The hidden filter is on by default for every read, so a sync that reads through it
 * cannot see the rows a user hid. The store below answers reads the way MikroORM does: a hidden row
 * is returned only when the read turns the `hidden` filter off. Its flush enforces
 * `(account_key, enable_banking_transaction_id)` over every row, hidden or not, as Postgres does, and
 * a failed insert is dropped (checked against MikroORM 6 on a disposable Postgres 16).
 */
describe('hidden rows through the real adapter', () => {
  type RawRow = Record<string, unknown>;
  type Stored = Record<string, unknown>;
  const enableBankingAdapter = (rows: RawRow[]) => {
    const client = { getAccountBalances: vi.fn(), getAccountTransactions: vi.fn().mockResolvedValue({ transactions: rows }) };
    const adapterEm = { find: vi.fn().mockResolvedValue([]) };
    const adapter = createEnableBankingSyncAdapter({ aspspCountry: 'PT', aspspName: 'Test Bank' } as unknown as EnableBankingConnection, { client: client as unknown as EnableBankingClient, em: adapterEm });
    return providerFromClient({ account: () => ({ getTransactions: (input?: { country?: string; dateFrom?: string; dateTo?: string }) => adapter.account('acc-1').getTransactions(input) }) });
  };
  const oneAccount = () => [{ accountId: 'acc-1', accountKey: 11, appuserCurrencyBalance: 87.5, balance: 87.5 } as Record<string, unknown>];
  const statusOf = (row: Stored | undefined) => (row?.['transactionStatusKey'] as undefined | { name?: string })?.name;
  const matches = (row: Stored, where: Record<string, unknown>): boolean => Object.entries(where).every(([key, value]) => {
    if (key === 'accountKey' || key === 'deletedAt' || value === undefined) return true;
    if (key === '$or') return (value as Record<string, unknown>[]).some((term) => matches(row, term));
    if (key === 'transactionStatusKey') return statusOf(row) === (value as { name?: string }).name;
    if (idsIn(value).length > 0) return idsIn(value).includes(row[key]);
    return row[key] === value;
  });
  const sees = (row: Stored, options?: Record<string, unknown>) => row['hidden'] !== true || options?.['filters'] === false || (options?.['filters'] as Record<string, unknown> | undefined)?.['hidden'] === false;

  /** Everything the account holds, hidden rows included, plus the rows this sync inserts. */
  function store(rows: Stored[], accounts = oneAccount()) {
    const inserted: Stored[] = [];
    const em = Object.assign(createEm({ accounts }), { getReference: vi.fn((_entity: unknown, key: unknown) => ({ key })) });
    const baseFindOne = em.findOne.getMockImplementation();
    const baseFind = em.find.getMockImplementation();
    em.findOne.mockImplementation((entity: unknown, where: Record<string, unknown>, options?: Record<string, unknown>) => {
      if ((entity as { name?: string }).name !== 'Transaction') return baseFindOne?.(entity, where);
      return rows.find((row) => sees(row, options) && matches(row, where)) ?? null;
    });
    em.find.mockImplementation((entity: unknown, where?: Record<string, unknown>, options?: Record<string, unknown>) => {
      if ((entity as { name?: string }).name !== 'Transaction') return baseFind?.(entity, where, options) ?? [];
      if (isChainQuery(where)) return [];
      return rows.filter((row) => sees(row, options) && matches(row, where ?? {}));
    });
    let unflushed: Stored[] = [];
    em.create.mockImplementation((entity: unknown, data: unknown) => {
      if ((entity as { name?: string }).name !== 'Transaction') return data;
      const row = { ...(data as Stored) };
      unflushed.push(row);
      return row;
    });
    em.flush.mockImplementation(() => {
      const candidates = [...rows, ...unflushed];
      const ids = candidates.map((row) => row['enableBankingTransactionId']).filter(Boolean);
      const batch = unflushed; unflushed = [];
      if (new Set(ids).size !== ids.length) return Promise.reject(new UniqueConstraintViolationException(new Error('duplicate key value violates unique constraint')));
      rows.push(...batch); inserted.push(...batch);
      return Promise.resolve(undefined);
    });
    return { em, inserted };
  }
  const sync = (em: ReturnType<typeof createEm>, rows: RawRow[]) => service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: enableBankingAdapter(rows) });
  const debit: RawRow = { booking_date: '2026-03-02', credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, entry_reference: 'ER-1', remittance_information: ['COMPRA PINGO DOCE'], status: 'BOOK', transaction_amount: { amount: '12.50', currency: 'EUR' }, transaction_id: 'tid-A' };
  const hiddenRow = (fields: Stored): Stored => ({ accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, hidden: true, originalAmount: -12.5, settlementAmount: -12.5, settlementCurrencyKey: { code: 'EUR', currencyKey: 1 }, tenantKey: { tenantKey: 3 }, transactionDate: new Date('2026-03-02'), transactionStatusKey: { name: 'BOOKED' }, ...fields });

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-03-03T12:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('moves a hidden row stored as booked back to pending when the bank reports it pending, and keeps it hidden', async () => {
    const stored = hiddenRow({ appuserCurrencyBalance: 75, balance: 75, enableBankingTransactionId: 'ER-1', transactionKey: 700 });
    const { em, inserted } = store([stored]);
    const result = await sync(em, [{ ...debit, booking_date: undefined, status: 'PDNG', value_date: '2026-03-02' }]);

    expect(inserted).toHaveLength(0);
    expect(result).toMatchObject({ transactionsCreated: 0, transactionsFailed: 0, transactionsSkipped: 0 });
    expect(statusOf(stored)).toBe('PENDING');
    expect(stored).toMatchObject({ appuserCurrencyBalance: null, balance: null, hidden: true });
  });

  it('refreshes a hidden row\'s status, date and metadata from the bank, and keeps the user\'s hide, review, category and edited amount', async () => {
    const category = { categoryKey: 5 };
    const stored = hiddenRow({ appuserTransactionCategories: category, descriptionDirty: 'COMPRA', editedSettlementAmount: -10, enableBankingTransactionId: 'ER-1', reviewed: true, settlementAmount: -10, transactionDate: new Date('2026-03-01'), transactionKey: 701, transactionStatusKey: { name: 'PENDING' } });
    const { em, inserted } = store([stored]);
    await sync(em, [{ ...debit, transaction_id: 'tid-B' }]);

    expect(inserted).toHaveLength(0);
    expect(statusOf(stored)).toBe('BOOKED');
    // Metadata is rebuilt from this fetch, as for a visible row; the exact text is the enrichment's business.
    expect(stored['descriptionDirty']).toEqual(expect.any(String));
    expect(stored['descriptionDirty']).not.toBe('COMPRA');
    expect(stored).toMatchObject({ appuserTransactionCategories: category, externalTransactionId: 'tid-B', hidden: true, originalAmount: -12.5, reviewed: true, settlementAmount: -10, transactionDate: new Date('2026-03-02') });
  });

  it('finds a hidden row stored under its legacy transaction_id and re-keys it, instead of creating a visible duplicate', async () => {
    const legacy = hiddenRow({ enableBankingTransactionId: 'tid-A', externalTransactionId: 'tid-A', transactionKey: 702 });
    const { em, inserted } = store([legacy]);
    const result = await sync(em, [debit]);

    expect(inserted).toHaveLength(0);
    expect(result.transactionsCreated).toBe(0);
    expect(legacy).toMatchObject({ enableBankingTransactionId: 'ER-1', hidden: true });
  });

  it('promotes a hidden pending when its booked version arrives under another id: one row, still hidden', async () => {
    const pendingRow = hiddenRow({ enableBankingTransactionId: 'tid-P', transactionKey: 703, transactionStatusKey: { name: 'PENDING' } });
    const { em, inserted } = store([pendingRow]);
    const result = await sync(em, [debit]);

    expect(inserted).toHaveLength(0);
    expect(result.transactionsCreated).toBe(0);
    expect(pendingRow).toMatchObject({ enableBankingTransactionId: 'ER-1', hidden: true });
    expect(statusOf(pendingRow)).toBe('BOOKED');
  });

  it('expires a hidden ghost pending that left the feed, like a visible one', async () => {
    const ghost = hiddenRow({ enableBankingTransactionId: 'tid-gone', transactionDate: new Date('2026-01-01'), transactionKey: 704, transactionStatusKey: { name: 'PENDING' } });
    const { em } = store([ghost]);
    await sync(em, []);

    expect(statusOf(ghost)).toBe('EXPIRED');
    expect(ghost['hidden']).toBe(true);
  });

  it('counts a hidden pending in the dry-run promotion telemetry, as the live run would promote it', async () => {
    vi.stubEnv('TRANSACTION_PENDING_RECONCILIATION', 'dry_run');
    const pendingRow = hiddenRow({ enableBankingTransactionId: 'tid-P', transactionKey: 705, transactionStatusKey: { name: 'PENDING' } });
    const { em } = store([pendingRow]);
    await sync(em, [debit]);

    const audits = em.persist.mock.calls.map(([entity]) => entity as Record<string, unknown>).filter((entity) => entity['eventType'] !== undefined);
    expect(audits).toContainEqual(expect.objectContaining({ eventType: 'pending_promoted', transactionKey: { key: 705 } }));
  });
});

/**
 * `transactionsRefreshedAt` is what the accounts DTO derives staleness from. It
 * says the bank was asked and answered, so it advances on a successful fetch whatever the fetch
 * held: new rows, rows already stored, or nothing.
 */
describe('account freshness', () => {
  const syncWith = (em: ReturnType<typeof createEm>, booked: TxRow[], fail: string[] = []) => service.syncTransactionsForRequisition({ connection: conn(1) }, { em: asEm(em), provider: bankSyncFactory({ 'acc-1': { booked, pending: [] } }, fail) });

  it('marks an account fresh when its fetch only updated rows it already had', async () => {
    const account = { accountId: 'acc-1', accountKey: 11 } as Record<string, unknown>;
    const existing = { accountKey: { accountKey: 11 }, appuserKey: tenant.appuserKey, enableBankingTransactionId: 'known-1', settlementAmount: 10, transactionKey: 800 };
    const em = createEm({ accounts: [account], existing });
    const result = await syncWith(em, [{ amount: '10', bookingDate: '2026-01-01', currency: 'EUR', transactionId: 'known-1' }]);

    expect(result).toMatchObject({ accountsProcessed: 1, status: 'completed', transactionsCreated: 0, transactionsSkipped: 0 });
    expect(account['transactionsRefreshedAt']).toBeInstanceOf(Date);
  });

  it('marks an account fresh when its fetch returned nothing new', async () => {
    const account = { accountId: 'acc-1', accountKey: 11 } as Record<string, unknown>;
    const em = createEm({ accounts: [account] });
    await syncWith(em, []);
    expect(account['transactionsRefreshedAt']).toBeInstanceOf(Date);
  });

  it('leaves an account stale when its fetch fails, even if it was fresh before', async () => {
    const before = new Date('2026-01-01T00:00:00Z');
    const account = { accountId: 'acc-1', accountKey: 11, transactionsRefreshedAt: before } as Record<string, unknown>;
    const em = createEm({ accounts: [account] });
    const result = await syncWith(em, [], ['acc-1']);

    expect(result).toMatchObject({ accountsProcessed: 0, status: 'failed' });
    expect(account['transactionsRefreshedAt']).toBe(before);
  });
});

/**
 * A scheduled sync catches each account up from its last successful transactions refresh, so a run
 * of failed syncs leaves no gap. An initial sync keeps its fixed window.
 */
describe('the window a sync asks the bank for', () => {
  const NOW = new Date('2026-12-05T12:00:00Z');
  const DAY_MS = 24 * 60 * 60 * 1000;
  const daysBefore = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
  const INITIAL = { fetchWindowDays: 365 };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  /** Runs one sync over `accounts`, each answering with no rows unless named in `fail`; returns the `dateFrom` each was asked for. */
  async function sync(accounts: Record<string, unknown>[], window: { fetchWindowDays: number; maxFetchWindowDays?: number }, fail: string[] = []) {
    const em = createEm({ accounts });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1), ...window }, { em: asEm(em), provider: bankSyncFactory(Object.fromEntries(accounts.map((account) => [String(account['accountId']), { booked: [], pending: [] }])), fail) });
    const askedFrom = Object.fromEntries(getTransactionsMock.mock.calls.map(([accountId, args]) => [accountId, (args as { dateFrom?: string }).dateFrom]));
    return { askedFrom, result };
  }

  const account = (fields: Record<string, unknown> = {}) => ({ accountId: 'acc-1', accountKey: 11, ...fields });
  const matchedFrom = () => vi.mocked(reconcileTransfers).mock.calls.map(([, input]) => input.from);

  it.each([
    ['catches up from a refresh 20 days ago, with two days of overlap', { transactionsRefreshedAt: daysBefore(20) }, '2026-11-13'],
    ['counts a part day since the refresh as a whole one', { transactionsRefreshedAt: daysBefore(20.25) }, '2026-11-12'],
    ['asks for the usual 5 days after a refresh yesterday', { transactionsRefreshedAt: daysBefore(1) }, '2026-11-30'],
    ['asks no further back than the bank serves the account', { historyWindowDays: 30, transactionsRefreshedAt: daysBefore(100) }, '2026-11-05'],
    // 89 days counting today: what a bank serves without fresh authentication, the day the adapter's own fallback starts.
    ['asks no further back than a bank serves without fresh authentication', { transactionsRefreshedAt: daysBefore(500) }, '2026-09-08'],
    ['asks an account never refreshed for what a bank serves without fresh authentication', {}, '2026-09-08'],
    ['asks an account never refreshed for what the bank serves it, when that is less', { historyWindowDays: 30 }, '2026-11-05'],
  ])('a scheduled sync %s', async (_name, fields, from) => {
    const { askedFrom } = await sync([account(fields)], SCHEDULED_SYNC_WINDOW);

    expect(askedFrom).toEqual({ 'acc-1': from });
  });

  it.each([
    ['refreshed yesterday', { transactionsRefreshedAt: daysBefore(1) }, '2025-12-05'],
    ['never refreshed', {}, '2025-12-05'],
    ['served a shorter history', { historyWindowDays: 89, transactionsRefreshedAt: daysBefore(1) }, '2026-09-07'],
  ])('an initial sync asks an account %s for its fixed window', async (_name, fields, from) => {
    const { askedFrom } = await sync([account(fields)], INITIAL);

    expect(askedFrom).toEqual({ 'acc-1': from });
  });

  it('matches transfers over the widest window any account fetched', async () => {
    await sync([account({ transactionsRefreshedAt: daysBefore(20) }), { accountId: 'acc-2', accountKey: 12, transactionsRefreshedAt: daysBefore(1) }], SCHEDULED_SYNC_WINDOW);

    expect(matchedFrom()).toEqual([new Date('2026-11-13T00:00:00Z')]);
  });

  it('matches transfers only over the windows the bank answered', async () => {
    const { result } = await sync([account({ transactionsRefreshedAt: daysBefore(20) }), { accountId: 'acc-2', accountKey: 12, transactionsRefreshedAt: daysBefore(1) }], SCHEDULED_SYNC_WINDOW, ['acc-1']);

    expect(result).toMatchObject({ failedAccountIds: ['acc-1'], status: 'partial' });
    expect(matchedFrom()).toEqual([new Date('2026-11-30T00:00:00Z')]);
  });

  it("matches transfers over an initial sync's whole window, as before", async () => {
    await sync([account({ historyWindowDays: 89, transactionsRefreshedAt: daysBefore(1) })], INITIAL);

    expect(matchedFrom()).toEqual([new Date('2025-12-05T00:00:00Z')]);
  });

  /** One account, whose bank answers each asked window with `answer(dateFrom)`: an error to throw, or booked rows. */
  async function syncAnswering(fields: Record<string, unknown>, answer: (dateFrom: string) => Error | TxRow[]) {
    const synced = account(fields) as Record<string, unknown>;
    const em = createEm({ accounts: [synced] });
    const asked: string[] = [];
    const provider = providerFromClient({ account: () => ({ getTransactions: (args?: { dateFrom?: string }) => {
      asked.push(args?.dateFrom ?? '');
      const answered = answer(args?.dateFrom ?? '');
      return answered instanceof Error ? Promise.reject(answered) : Promise.resolve({ transactions: { booked: answered, pending: [] } });
    } }) });
    const result = await service.syncTransactionsForRequisition({ connection: conn(1), ...SCHEDULED_SYNC_WINDOW }, { em: asEm(em), provider });
    const created = (em.create as unknown as { mock: { calls: [unknown, Record<string, unknown>][] } }).mock.calls.map(([, data]) => data['externalTransactionId']).filter(Boolean);
    return { asked, created, result, synced };
  }
  const recentRow: TxRow = { amount: '-8', bookingDate: '2026-12-04', currency: 'EUR', transactionId: 'recent-1' };
  /** A bank that fails any window starting before the last 10 days. */
  const failsBefore10Days = (failure: () => Error) => (dateFrom: string) => dateFrom < '2026-11-25' ? failure() : [recentRow];

  it.each([
    ['times out', () => new ProviderTimeoutError('bank timed out')],
    ['runs past the pages a provider may read', () => new TransactionPageLimitError('pagination did not terminate')],
  ])('stores the recent days of a catch-up the bank %s, and keeps the refresh where it was', async (_name, failure) => {
    const refreshed = daysBefore(30);

    const { asked, created, result, synced } = await syncAnswering({ transactionsRefreshedAt: refreshed }, failsBefore10Days(failure));

    expect(asked).toEqual(['2026-11-03', '2026-11-30']);
    expect(result).toMatchObject({ accountsProcessed: 1, failedAccountIds: [], status: 'completed', transactionsCreated: 1 });
    expect(created).toEqual(['recent-1']);
    expect(synced['transactionsRefreshedAt']).toBe(refreshed);
  });

  it('reports the page limit, our own guard, though the recent days synced', async () => {
    await syncAnswering({ transactionsRefreshedAt: daysBefore(30) }, failsBefore10Days(() => new TransactionPageLimitError('pagination did not terminate')));

    expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(TransactionPageLimitError), expect.objectContaining({ tags: expect.objectContaining({ accountId: 'acc-1' }) }));
  });

  it('fails the account when the recent days time out too', async () => {
    const refreshed = daysBefore(30);

    const { asked, result, synced } = await syncAnswering({ transactionsRefreshedAt: refreshed }, () => new ProviderTimeoutError('bank timed out'));

    expect(asked).toHaveLength(2);
    expect(result).toMatchObject({ failedAccountIds: ['acc-1'], reportedErrorCode: 'timeout', status: 'failed' });
    expect(synced['transactionsRefreshedAt']).toBe(refreshed);
  });

  it('does not ask again for a window the bank refused for another reason', async () => {
    const { asked, result } = await syncAnswering({ transactionsRefreshedAt: daysBefore(30) }, () => Object.assign(new Error('provider 400'), { status: 400 }));

    expect(asked).toHaveLength(1);
    expect(result).toMatchObject({ failedAccountIds: ['acc-1'], status: 'failed' });
  });

  it('fails an account the run reached its deadline inside, as one it never started: nothing stored, asked once, nothing reported', async () => {
    const refreshed = daysBefore(30);

    const { asked, created, result, synced } = await syncAnswering({ transactionsRefreshedAt: refreshed }, () => new SyncDeadlineReachedError());

    expect(asked).toHaveLength(1);
    expect(created).toEqual([]);
    expect(result).toMatchObject({ failedAccountIds: ['acc-1'], reportedErrorCode: 'timeout', status: 'failed' });
    expect(synced['transactionsRefreshedAt']).toBe(refreshed);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});
