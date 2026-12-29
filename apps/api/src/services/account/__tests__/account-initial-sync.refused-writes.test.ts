import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addAccount, addCategory, addMerchant, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserMerchantCategory, Source as MappingSource } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Transaction } from '@entity/Transaction';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionType } from '@entity/TransactionType';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { AccountUnavailableError } from '@service/bank-providers/errors';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

import accountService from '../account-initial-sync-account.service';
import service, { type BankSyncTransaction } from '../account-initial-sync-transaction.service';

/*
 * The accounts of a sync share one entity manager. A write the database refuses fails, or is left
 * out, on its own: it must not stay there for the next write to try again, which would fail the
 * next account too, or store a value outside the transaction and the checks it belonged to.
 */
describe('a write the database refuses during a bank sync', () => {
  const db = useTestDatabase();
  afterEach(() => { vi.unstubAllEnvs(); });

  interface Row { amount: number; day: string; id: string; payee?: string }
  type Feed = Error | { fetchedFrom?: string; rows: Row[] };
  const feedOf = (...rows: Row[]): Feed => ({ rows });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['DEPOSIT', 'PAYMENT', 'CARD_PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `session-${household.tenant.tenantKey}`, state: `state-${household.tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    const link = async (name: string, refreshedAt: string) => {
      const account = await addAccount(em, household, { appuserCurrencyBalance: 1000, balance: 1000, name });
      account.accountId = `${name}-${household.tenant.tenantKey}`;
      account.enableBankingConnectionKey = connection;
      // The first account is synced first: the stalest one is.
      account.transactionsRefreshedAt = new Date(refreshedAt);
      return account;
    };
    const first = await link('first', '2026-01-01T00:00:00Z');
    const other = await link('other', '2026-01-02T00:00:00Z');
    await em.flush();

    /** One sync on an entity manager of its own; then whatever is left on it is written, as the next step of the run would. */
    const sync = async (feeds: { first: Feed; other: Feed }, options: { stale?: Account[] } = {}) => {
      const shared = db.em();
      const provider = providerFromClient({ account: (id) => ({ getTransactions: () => {
        const feed = id === first.accountId ? feeds.first : feeds.other;
        if (feed instanceof Error) return Promise.reject(feed);
        const booked = feed.rows.map(({ amount, day, id: reference, payee }): BankSyncTransaction => ({ bookingDate: day, creditDebitIndicator: amount < 0 ? 'debit' : 'credit', entryReference: reference, ...(payee ? { creditorName: payee, remittanceInformationUnstructured: payee } : {}), transactionAmount: { amount: String(amount), currency: 'EUR' } }));
        return Promise.resolve({ transactions: { booked, ...(feed.fetchedFrom ? { fetchedFrom: feed.fetchedFrom } : {}), pending: [] } });
      } }) });
      const result = await service.syncTransactionsForRequisition(
        { connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: household.appuser.appuserKey, tenantId: household.tenant.tenantKey }), fetchWindowDays: 3650, staleBalanceAccountIds: (options.stale ?? []).map((account) => account.accountId ?? '') },
        { em: shared, provider, reportAccountFailure: () => undefined },
      );
      return { result, shared };
    };
    const account = (key: Account) => db.em().findOneOrFail(Account, { accountKey: key.accountKey }, { filters: false });
    const stored = (id: string) => db.em().findOne(Transaction, { enableBankingTransactionId: id, tenantKey: household.tenant }, { filters: false });
    const balances = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await stored(id))?.balance ?? null));
    return { account, balances, first, household, other, stored, sync };
  }

  /** Run `work` while the database refuses these writes, every time or only `once`. */
  async function whileRefusing<T>(refused: { on?: 'insert' | 'update'; once?: boolean; table: string; when: string }, work: () => Promise<T>): Promise<T> {
    const connection = db.em().getConnection();
    // A sequence keeps counting when the write it counted is rolled back.
    await connection.execute('create sequence refused_writes');
    await connection.execute(`create function refuse_write() returns trigger language plpgsql as $$ declare fired bigint := nextval('refused_writes'); begin if fired > 1 and ${refused.once ? 'true' : 'false'} then return new; end if; raise exception 'refused'; end $$`);
    await connection.execute(`create trigger refuse_write before ${refused.on ?? 'update'} on "${refused.table}" for each row when (${refused.when}) execute function refuse_write()`);
    try {
      const result = await work();
      // Without this, a trigger that never fired would pass every test here.
      const [{ is_called: fired }] = await connection.execute<[{ is_called: boolean }]>('select is_called from refused_writes');
      expect(fired).toBe(true);
      return result;
    } finally {
      await connection.execute('drop function refuse_write cascade');
      await connection.execute('drop sequence refused_writes');
    }
  }

  /** The next write on the entity manager stores nothing of what was refused. */
  const nextWrite = (shared: EntityManager) => shared.flush();

  const A = { amount: -10, day: '2026-06-01', id: 'a' };
  const B = { amount: -20, day: '2026-06-02', id: 'b' };
  const X = { amount: -30, day: '2026-06-01', id: 'x' };
  const Y = { amount: -40, day: '2026-06-02', id: 'y' };

  it.each([true, false])('a running balance: the next account syncs, and the next run stores the right ones (once: %s)', async (once) => {
    const { balances, first, stored, sync } = await setup();
    await sync({ first: feedOf(A), other: feedOf(X) });
    expect(await balances('a', 'x')).toEqual([1000, 1000]);

    const { result, shared } = await whileRefusing({ once, table: 'transaction', when: `new.account_key = ${first.accountKey} and new.balance is distinct from old.balance` }, () => sync({ first: feedOf(A, B), other: feedOf(X, Y) }));
    expect(result.failedAccountIds).toEqual([first.accountId]);
    expect(await stored('y')).toMatchObject({ settlementAmount: -40 });
    expect(await balances('x', 'y')).toEqual([1040, 1000]);
    await nextWrite(shared);
    // Rolled back whole: the refused rebuild left neither row half-written.
    expect(await balances('a', 'b')).toEqual([1000, null]);

    await sync({ first: feedOf(A, B), other: feedOf(X, Y) });
    expect(await balances('a', 'b', 'x', 'y')).toEqual([1020, 1000, 1040, 1000]);
  });

  it.each([true, false])('the balance worked out when the bank sends none (once: %s)', async (once) => {
    const { account, balances, first, stored, sync } = await setup();
    await sync({ first: feedOf(A), other: feedOf(X) });

    const { result, shared } = await whileRefusing({ once, table: 'account', when: `new.account_key = ${first.accountKey} and new.balance is distinct from old.balance` }, () => sync({ first: feedOf(A, B), other: feedOf(X, Y) }, { stale: [first] }));
    expect(result.failedAccountIds).toEqual([first.accountId]);
    expect(await stored('y')).toMatchObject({ settlementAmount: -40 });
    expect(await balances('x', 'y')).toEqual([1040, 1000]);
    await nextWrite(shared);
    expect(await account(first)).toMatchObject({ appuserCurrencyBalance: 1000, balance: 1000, balanceDerivedAt: null });
    // The rows and the account's balance are one write: neither says what the other does not.
    expect(await balances('a', 'b')).toEqual([1000, null]);

    await sync({ first: feedOf(A, B), other: feedOf(X, Y) }, { stale: [first] });
    expect(await account(first)).toMatchObject({ appuserCurrencyBalance: 980, balance: 980, balanceDerivedAt: expect.any(Date) });
    expect(await balances('a', 'b')).toEqual([1000, 980]);
  });

  it.each([true, false])('an account\'s freshness: the other account is marked, and the next run marks it (once: %s)', async (once) => {
    const { account, first, other, sync } = await setup();
    const before = first.transactionsRefreshedAt;
    const { shared } = await whileRefusing({ once, table: 'account', when: `new.account_key = ${first.accountKey} and new.transactions_refreshed_at is distinct from old.transactions_refreshed_at` }, () => sync({ first: feedOf(A), other: feedOf(X) }));
    await nextWrite(shared);
    expect((await account(first)).transactionsRefreshedAt).toEqual(before);
    expect((await account(other)).transactionsRefreshedAt?.getTime()).toBeGreaterThan(Date.now() - 60_000);

    await sync({ first: feedOf(A), other: feedOf(X) });
    expect((await account(first)).transactionsRefreshedAt?.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('what a sync learns of an account\'s access and history keeps no other account from syncing', async () => {
    const { account, balances, first, stored, sync } = await setup();
    const refused = { table: 'account', when: `new.account_key = ${first.accountKey}` };
    const gone = await whileRefusing(refused, () => sync({ first: new AccountUnavailableError('gone'), other: feedOf(X) }));
    expect(await stored('x')).toMatchObject({ settlementAmount: -30 });
    await nextWrite(gone.shared);
    expect((await account(first)).bankUnavailableSince).toBeNull();

    const shorter: Feed = { fetchedFrom: new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10), rows: [A] };
    const { result, shared } = await whileRefusing(refused, () => sync({ first: shorter, other: feedOf(X, Y) }));
    expect(result.failedAccountIds).toEqual([]);
    expect(await balances('a', 'x', 'y')).toEqual([1000, 1040, 1000]);
    await nextWrite(shared);
    expect((await account(first)).historyWindowDays).toBeNull();

    await sync({ first: shorter, other: feedOf(X, Y) });
    expect((await account(first)).historyWindowDays).toBeGreaterThanOrEqual(89);
  });

  it.each([
    ['the lines', true, { table: 'transaction_split', when: 'new.amount is distinct from old.amount' }],
    ['the lines', false, { table: 'transaction_split', when: 'new.amount is distinct from old.amount' }],
    ['the review mark', true, { table: 'transaction', when: 'old.reviewed and not new.reviewed' }],
    ['the review mark', false, { table: 'transaction', when: 'old.reviewed and not new.reviewed' }],
  ])('rescaling a split, %s (once: %s): the lines and the review mark stay together', async (_case, once, refused) => {
    const { household, stored, sync } = await setup();
    const em = db.em();
    const [groceries, homeware] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Homeware')];
    await sync({ first: feedOf(A), other: feedOf(X) });
    const transactionKey = (await stored('a'))?.transactionKey ?? 0;
    await setTransactionSplits(db.em(), { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, transactionKey, [{ amount: -6, categoryKey: groceries.categoryKey }, { amount: -4, categoryKey: homeware.categoryKey }]);
    const lines = async () => (await db.em().find(TransactionSplit, { deletedAt: null, transactionKey: { transactionKey } }, { filters: false, orderBy: { position: 'asc' } })).map((line) => line.amount);

    const feeds = { first: feedOf({ ...A, amount: -20 }), other: feedOf(X, Y) };
    const { shared } = await whileRefusing({ once, ...refused }, () => sync(feeds));
    expect(await stored('y')).toMatchObject({ balance: 1000, settlementAmount: -40 });
    await nextWrite(shared);
    expect(await stored('a')).toMatchObject({ balance: 1000, reviewed: true, settlementAmount: -20 });
    expect(await lines()).toEqual([-6, -4]);

    await sync(feeds);
    expect(await lines()).toEqual([-12, -8]);
    expect(await stored('a')).toMatchObject({ reviewed: false });
  });

  it.each([
    ['its category', true, { on: 'insert' as const, table: 'appuser_transaction_category', when: 'true' }],
    ['its category', false, { on: 'insert' as const, table: 'appuser_transaction_category', when: 'true' }],
    ['what says how sure it is', true, { table: 'transaction', when: 'new.categorization_reason is distinct from old.categorization_reason' }],
    ['what says how sure it is', false, { table: 'transaction', when: 'new.categorization_reason is distinct from old.categorization_reason' }],
  ])('learned categorization, %s (once: %s): it stays unsaid, and the next rows are still stored', async (_case, once, refused) => {
    const { household, stored, sync } = await setup();
    const em = db.em();
    const groceries = await addCategory(em, household, 'Groceries');
    const merchant = await addMerchant(em, household, 'Corner Shop');
    em.create(AppuserMerchantCategory, { appuserKey: household.appuser, categoryKey: groceries, source: MappingSource.USER, transactionMerchantKey: merchant }, { partial: true });
    await em.flush();
    const shop = (row: Row) => ({ ...row, payee: 'Corner Shop' });
    const categorized = async (id: string) => {
      const row = await stored(id);
      return [await db.em().count(AppuserTransactionCategory, { transactionKey: { transactionKey: row?.transactionKey } }, { filters: false }), row?.categorizationReason ?? null, row?.reviewed];
    };

    const { result, shared } = await whileRefusing({ once, ...refused }, () => sync({ first: feedOf(shop(A)), other: feedOf(shop(X), Y) }));
    expect(result.failedAccountIds).toEqual([]);
    expect(await stored('y')).toMatchObject({ balance: 1000, settlementAmount: -40 });
    await nextWrite(shared);
    // The two are one write: a category never stands without what says how sure it is.
    const left = [0, null, false];
    expect(await categorized('a')).toEqual(left);
    expect(await categorized('x')).toEqual(once ? [1, 'user_mapping', true] : left);

    await sync({ first: feedOf(shop(A), shop(B)), other: feedOf(shop(X), Y) });
    expect(await categorized('b')).toEqual([1, 'user_mapping', true]);
  });

  it.each([
    ['a new row', { on: 'insert' as const, table: 'transaction', when: "new.enable_banking_transaction_id = 'a'" }],
    ['an audit entry', { on: 'insert' as const, table: 'transaction_audit_log', when: 'true' }],
  ])('%s that cannot be added keeps no other from being added', async (_case, refused) => {
    const { balances, stored, sync } = await setup();
    await sync({ first: feedOf(B), other: feedOf(X) });
    const { shared } = await whileRefusing(refused, () => sync({ first: feedOf(A, { ...B, amount: -25 }), other: feedOf(X, Y) }));
    await nextWrite(shared);
    expect((await stored('b'))?.settlementAmount).toBe(-25);
    expect(await balances('b', 'x', 'y')).toEqual([1000, 1040, 1000]);
    expect(await stored('a') === null).toBe(refused.table === 'transaction');
  });

  it.each([true, false])('an account the bank updated: the next one is updated, and the next run updates it (once: %s)', async (once) => {
    const { account, first, household, other } = await setup();
    const ids = [first.accountId ?? '', other.accountId ?? ''];
    const syncAccounts = async () => {
      const shared = db.em();
      const provider = providerFromClient({
        account: (id) => ({
          getBalances: () => Promise.resolve({ balances: [{ balanceAmount: { amount: '77', currency: 'EUR' }, balanceType: 'closingBooked' }] }),
          getDetails: () => Promise.resolve({ account: { currency: 'EUR', name: id, ownerName: 'Holder' } }),
          getMetadata: () => Promise.resolve({ iban: `IBAN-${id}`, institution_id: 'BANK' }),
        }),
        requisition: { getRequisitionById: () => Promise.resolve({ accounts: ids, institution_id: 'BANK', status: 'LN' }) },
      });
      const connection = { ...connectionRef(1, { appuserId: household.appuser.appuserKey, tenantId: household.tenant.tenantKey }), bankConnectionKey: null as unknown as number };
      const result = await accountService.syncAccountsForRequisition({ connection }, { em: shared as unknown as NonNullable<NonNullable<Parameters<typeof accountService.syncAccountsForRequisition>[1]>['em']>, provider, reportAccountFailure: () => undefined });
      return { result, shared };
    };

    const { result, shared } = await whileRefusing({ once, table: 'account', when: `new.account_key = ${first.accountKey}` }, syncAccounts);
    expect(result.failedAccountIds).toEqual([first.accountId]);
    expect(await account(other)).toMatchObject({ accountNumber: `IBAN-${other.accountId}`, balance: 77, holderName: 'Holder' });
    await nextWrite(shared);
    expect(await account(first)).toMatchObject({ accountNumber: null, balance: 1000, holderName: null, refreshedAt: null });

    expect((await syncAccounts()).result.failedAccountIds).toEqual([]);
    expect(await account(first)).toMatchObject({ accountNumber: `IBAN-${first.accountId}`, balance: 77, holderName: 'Holder' });
  });
});
