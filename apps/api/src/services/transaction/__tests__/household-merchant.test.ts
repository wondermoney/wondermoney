import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import type { EntityManager } from '@mikro-orm/postgresql';

import { addMerchant, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { type TestDatabase, useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';
import service, { type BankSyncTransaction } from '@service/account/account-initial-sync-transaction.service';
import { buildStatementTransaction, statementWriteContext } from '@service/account/account-statement-transaction';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { findOrCreateHouseholdMerchant } from '@service/transaction/household-merchant';

/*
 * Bank sync and statement imports name each row's merchant within the row's household, by its
 * normalized name: never a merchant of another household, never one with no household (whose name
 * every household's rows could share), and one merchant per name even when two writers race.
 */

/** A merchant with no household, as `split-shared-merchants` left it: retired (soft-deleted). */
async function retiredSharedMerchant(em: EntityManager, name: string): Promise<TransactionMerchant> {
  const merchant = em.create(TransactionMerchant, { deletedAt: new Date(), name, normalizedName: name.toLowerCase() }, { partial: true });
  await em.flush();
  return merchant;
}

async function storedMerchantsOf(db: TestDatabase, household: Household) {
  return db.em().find(TransactionMerchant, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionMerchantKey: 'ASC' } });
}

describe('the merchant bank sync gives a row', () => {
  const db = useTestDatabase();

  async function linkedHousehold(session: string) {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: session, state: `state-${session}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    household.account.accountId = `acc-${session}`;
    household.account.enableBankingConnectionKey = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey });
    await em.persist(household.account).flush();
    return { connection, household };
  }

  const paymentTo = (creditorName: string, entryReference: string): BankSyncTransaction => ({ bookingDate: '2026-07-05', creditDebitIndicator: 'debit', creditorName, entryReference, transactionAmount: { amount: '-25.00', currency: 'EUR' } });

  async function sync(linked: Awaited<ReturnType<typeof linkedHousehold>>, booked: BankSyncTransaction[]) {
    const client = { account: () => ({ getTransactions: () => Promise.resolve({ transactions: { booked, pending: [] } }) }) };
    const { connection } = linked;
    return service.syncTransactionsForRequisition({ connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: connection.appuserKey.appuserKey, tenantId: connection.tenantKey?.tenantKey }), fetchWindowDays: 3650 }, { em: db.em(), provider: providerFromClient(client) });
  }

  async function merchantOfRow(linked: Awaited<ReturnType<typeof linkedHousehold>>, entryReference: string) {
    const row = await db.em().findOneOrFail(Transaction, { accountKey: linked.household.account, enableBankingTransactionId: entryReference }, { filters: false, populate: ['transactionMerchantKey'] });
    return row.transactionMerchantKey;
  }

  it('is a new merchant of the row\'s household, named as the bank names it', async () => {
    const linked = await linkedHousehold('session-own');

    await sync(linked, [paymentTo('Joana Silva', 'tx-1')]);

    const merchant = await merchantOfRow(linked, 'tx-1');
    expect(merchant?.tenantKey?.tenantKey).toBe(linked.household.tenant.tenantKey);
    expect(merchant).toMatchObject({ name: 'Joana Silva', normalizedName: 'joana silva' });
  });

  it('is never another household\'s merchant, nor a retired one with no household, of the same name', async () => {
    const other = await linkedHousehold('session-other');
    const othersMerchant = await addMerchant(db.em(), other.household, 'Joana Silva');
    const shared = await retiredSharedMerchant(db.em(), 'Joana Silva');
    const linked = await linkedHousehold('session-own');

    await sync(linked, [paymentTo('Joana Silva', 'tx-1')]);

    const merchant = await merchantOfRow(linked, 'tx-1');
    expect(merchant?.transactionMerchantKey).not.toBe(othersMerchant.transactionMerchantKey);
    expect(merchant?.transactionMerchantKey).not.toBe(shared.transactionMerchantKey);
    expect(merchant?.tenantKey?.tenantKey).toBe(linked.household.tenant.tenantKey);
  });

  it('is the household\'s own merchant of that name, whatever its case and accents', async () => {
    const linked = await linkedHousehold('session-own');
    const own = await addMerchant(db.em(), linked.household, 'Café Central');

    await sync(linked, [paymentTo('CAFE CENTRAL', 'tx-1'), paymentTo('café  central', 'tx-2')]);

    expect((await merchantOfRow(linked, 'tx-1'))?.transactionMerchantKey).toBe(own.transactionMerchantKey);
    expect((await merchantOfRow(linked, 'tx-2'))?.transactionMerchantKey).toBe(own.transactionMerchantKey);
    expect(await storedMerchantsOf(db, linked.household)).toHaveLength(1);
  });

  it('is none for a name with no letters left once normalized, and the row is still stored', async () => {
    const linked = await linkedHousehold('session-own');

    const result = await sync(linked, [paymentTo('\u0301', 'tx-1')]);

    expect(result).toMatchObject({ transactionsCreated: 1 });
    expect(await merchantOfRow(linked, 'tx-1')).toBeFalsy();
    expect(await storedMerchantsOf(db, linked.household)).toEqual([]);
  });

  it('is one merchant for every row of one name in a sync', async () => {
    const linked = await linkedHousehold('session-own');

    await sync(linked, [paymentTo('Mercado', 'tx-1'), paymentTo('MERCADO', 'tx-2'), paymentTo('Mercado', 'tx-3')]);

    const merchants = await storedMerchantsOf(db, linked.household);
    expect(merchants.map((merchant) => merchant.normalizedName)).toEqual(['mercado']);
  });
});

describe('the merchant a statement import gives a line', () => {
  const db = useTestDatabase();

  async function build(household: Household, merchantName: string) {
    const em = db.em();
    const account = await em.findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false, populate: ['accountOwnerAppuserKey.currencyKey', 'currencyKey', 'tenantKey'] });
    const context = await statementWriteContext(em, account);
    if (!(await em.findOne(TransactionType, { name: 'PAYMENT' }))) em.create(TransactionType, { displayName: 'Payment', name: 'PAYMENT' }, { partial: true });
    await em.flush();
    const line = (id: string) => ({ internalTransactionId: id, settlementAmount: -12, settlementCurrency: 'EUR', transactionDate: new Date('2026-07-05T00:00:00Z'), transactionMerchant: merchantName, transactionType: 'PAYMENT' });
    const first = await buildStatementTransaction(em, context, line('line-1'));
    const second = await buildStatementTransaction(em, context, line('line-2'));
    return { first: first.transactionMerchantKey, second: second.transactionMerchantKey };
  }

  it('is a new merchant of the account\'s household', async () => {
    const household = await seedHousehold(db.em());

    const { first, second } = await build(household, 'Padaria Lisboa');

    expect(first?.tenantKey?.tenantKey).toBe(household.tenant.tenantKey);
    expect(first).toMatchObject({ name: 'Padaria Lisboa', normalizedName: 'padaria lisboa' });
    expect(second?.transactionMerchantKey).toBe(first?.transactionMerchantKey);
  });

  it('is never another household\'s merchant, nor a retired one with no household, of the same name', async () => {
    const other = await seedHousehold(db.em());
    const othersMerchant = await addMerchant(db.em(), other, 'Padaria Lisboa');
    const shared = await retiredSharedMerchant(db.em(), 'Padaria Lisboa');
    const household = await seedHousehold(db.em());

    const { first } = await build(household, 'Padaria Lisboa');

    expect(first?.transactionMerchantKey).not.toBe(othersMerchant.transactionMerchantKey);
    expect(first?.transactionMerchantKey).not.toBe(shared.transactionMerchantKey);
    expect(first?.tenantKey?.tenantKey).toBe(household.tenant.tenantKey);
  });

  it('is none for a name with no letters left once normalized', async () => {
    const household = await seedHousehold(db.em());

    const { first } = await build(household, '\u0301');

    expect(first).toBeFalsy();
    expect(await storedMerchantsOf(db, household)).toEqual([]);
  });

  it('is the household\'s own merchant of that name, whatever its case', async () => {
    const household = await seedHousehold(db.em());
    const own = await addMerchant(db.em(), household, 'Padaria Lisboa');

    const { first } = await build(household, 'PADARIA LISBOA');

    expect(first?.transactionMerchantKey).toBe(own.transactionMerchantKey);
    expect(await storedMerchantsOf(db, household)).toHaveLength(1);
  });
});

describe('storing a merchant', () => {
  const db = useTestDatabase();

  it('is refused for a live merchant with no household, whose name every household could share, but not for a retired one', async () => {
    const live = db.em();
    live.create(TransactionMerchant, { name: 'New Payee', normalizedName: 'new payee' }, { partial: true });
    await expect(live.flush()).rejects.toThrow(/transaction_merchant_live_household_check/u);

    await expect(retiredSharedMerchant(db.em(), 'Old Payee')).resolves.toBeInstanceOf(TransactionMerchant);
  });
});

describe('finding or creating a household merchant', () => {
  const db = useTestDatabase();

  it('creates one merchant when two writers ask for the same name at once', async () => {
    const household = await seedHousehold(db.em());

    const found = await Promise.all([
      findOrCreateHouseholdMerchant(db.em(), household.tenant.tenantKey, 'Farmácia Central'),
      findOrCreateHouseholdMerchant(db.em(), household.tenant.tenantKey, 'FARMACIA CENTRAL'),
      findOrCreateHouseholdMerchant(db.em(), household.tenant.tenantKey, 'Farmácia  Central'),
    ]);

    expect(new Set(found.map((merchant) => merchant?.transactionMerchantKey)).size).toBe(1);
    expect(await storedMerchantsOf(db, household)).toHaveLength(1);
  });

  it('passes over a deleted merchant of the household', async () => {
    const household = await seedHousehold(db.em());
    const deleted = await addMerchant(db.em(), household, 'Talho');
    deleted.deletedAt = new Date();
    await db.em().persist(deleted).flush();

    const merchant = await findOrCreateHouseholdMerchant(db.em(), household.tenant.tenantKey, 'Talho');

    expect(merchant?.transactionMerchantKey).not.toBe(deleted.transactionMerchantKey);
    expect(merchant?.deletedAt ?? null).toBeNull();
  });

  describe.runIf(process.env['TEST_POSTGRES_URL'])('on a server with concurrent sessions', () => {
    const server = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

    it('creates one merchant when two transactions race for the same name', async () => {
      const household = await seedHousehold(server.em());
      const tenantKey = household.tenant.tenantKey;
      let release!: () => void;
      const firstInserted = new Promise<void>((resolve) => { release = resolve; });

      const [first, second] = await Promise.all([
        server.em().transactional(async (tx) => {
          const merchant = await findOrCreateHouseholdMerchant(tx, tenantKey, 'Quiosque');
          release();
          // The uncommitted merchant holds the household's unique name. Commit only once the
          // other transaction's insert of the same name is waiting on it.
          await vi.waitFor(async () => {
            const [waiting] = await tx.getConnection().execute<{ blocked: boolean }[]>(
              `select exists (
                select from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'
                  and query ilike '%insert into "transaction_merchant"%'
              ) as blocked`,
            );
            expect(waiting?.blocked).toBe(true);
          }, { timeout: 10_000 });
          return merchant?.transactionMerchantKey;
        }),
        firstInserted.then(() => server.em().transactional(async (tx) => (await findOrCreateHouseholdMerchant(tx, tenantKey, 'QUIOSQUE'))?.transactionMerchantKey)),
      ]);

      expect(second).toBe(first);
      expect(await storedMerchantsOf(server, household)).toHaveLength(1);
    });
  });
});
