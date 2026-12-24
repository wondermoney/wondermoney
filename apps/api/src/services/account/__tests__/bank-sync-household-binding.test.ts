import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountService from '@service/account/account-initial-sync-account.service';
import transactionService from '@service/account/account-initial-sync-transaction.service';
import { provisionHomeTenant } from '@service/auth/auth-callback.service';
import { connectionRef, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { bankConnectionRef } from '@service/bank-providers/registry';
import type { BankProvider } from '@service/bank-providers/types';
import { runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';
import { leaveOrRemoveMember } from '@service/household/household-membership.service';
import type { SimplefinAccountSet } from '@service/simplefin/simplefin-client';
import { mapSimplefinAccountSet } from '@service/simplefin/simplefin-mapping';

/*
 * A member who leaves a household leaves their accounts and transactions with it (only their bank
 * feed stops). A bank sync or a bank link reads and writes only the household its connection was
 * made in, so linking the same bank again from another household never takes those rows along.
 */

const KEPT_ACCOUNT = 'ACT-STABLE-0001';
const NEW_ACCOUNT = 'ACT-NEW-0002';
const DAY_SECONDS = 24 * 60 * 60;
const NOTE = 'note added by the household after the member left';

const daysAgo = (days: number) => Math.floor(Date.now() / 1000) - days * DAY_SECONDS;
const keyOf = (value: unknown) => (value as { tenantKey: number }).tenantKey;

/** The types the sync stores a debit and a credit as. */
async function seedSyncTypes(em: EntityManager) {
  for (const [name, displayName] of [['PAYMENT', 'Payment'], ['DEPOSIT', 'Deposit']]) {
    if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName, name }, { partial: true });
  }
  await em.flush();
}

function simplefinAccount(id: string, transactionId: string): SimplefinAccountSet['accounts'][number] {
  return {
    balance: '458.00',
    currency: 'EUR',
    id,
    name: `Checking ${id}`,
    org: { domain: 'dummybank.example' },
    transactions: [{ amount: '-42.00', description: `Groceries ${transactionId}`, id: transactionId, posted: daysAgo(10) }],
  };
}

/** A SimpleFIN feed, mapped by the real SimpleFIN mapping, behind the provider interface. */
function simplefinFeed(accounts: SimplefinAccountSet['accounts']): BankProvider {
  const mapped = mapSimplefinAccountSet({ accounts, connections: [], errlist: [], errors: [] });
  const byId = new Map(mapped.accounts.map((entry) => [entry.account.externalId, entry]));
  const entry = (id: string) => {
    const found = byId.get(id);
    if (!found) throw new Error(`unknown account ${id}`);
    return found;
  };
  return {
    completeConnection: () => Promise.reject(new Error('not used')),
    consentExpires: false,
    getBalances: (_connection, id) => Promise.resolve(entry(id).balances),
    getSessionStatus: () => Promise.resolve('unknown'),
    getTransactions: (_connection, id) => Promise.resolve(entry(id).transactions),
    id: 'simplefin',
    institutionProvider: AccountFinancialInstitutionProvider.SIMPLEFIN,
    listAccounts: () => Promise.resolve({ accounts: mapped.accounts.map((item) => item.account), institutionId: mapped.connectionInstitution.id }),
    listInstitutions: () => Promise.resolve([]),
    startConnection: () => Promise.reject(new Error('not used')),
    transactionIdentity: { column: 'nordigenInternalTransactionId', prefix: 'nordigen' },
  };
}

describe('bank sync stays in the connection\'s household', () => {
  const db = useTestDatabase();

  /**
   * Household `kept` (its owner stays) and the member's own household `home`, which they left to
   * join `kept`: the member is active in `kept` only.
   */
  async function memberOfAnotherHousehold() {
    const em = db.em();
    const kept = await seedHousehold(em);
    const home = await seedHousehold(em);
    await seedSyncTypes(em);
    const member = home.appuser;
    const homeMembership = await em.findOneOrFail(AppuserTenant, { appuserKey: member, tenantKey: home.tenant }, { filters: false });
    homeMembership.recordActive = false;
    homeMembership.deletedAt = new Date();
    em.create(AppuserTenant, { appuserKey: member, recordActive: true, role: HouseholdRole.MEMBER, tenantKey: kept.tenant }, { partial: true });
    await em.flush();
    return { home, kept, member };
  }

  async function bankConnection(member: Appuser, tenant: Tenant, provider: string, externalId: string) {
    const em = db.em();
    const connection = em.create(BankConnection, { appuserKey: member, externalId, provider, status: BankConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
    await em.flush();
    return connection;
  }

  /** Both phases of a sync, through one entity manager as the workers run them. */
  async function sync(connection: BankConnection, provider: BankProvider) {
    const em = db.em();
    const ref = bankConnectionRef(connection);
    const accounts = await accountService.syncAccountsForRequisition({ connection: ref }, { em, provider });
    const transactions = await transactionService.syncTransactionsForRequisition({ connection: ref, fetchWindowDays: 89 }, { em, provider });
    return { accounts, transactions };
  }

  /** The member leaves `kept` (their connections there are revoked) and goes back to `home`. */
  async function leave(kept: Household, member: Appuser) {
    const em = db.em();
    await leaveOrRemoveMember(em, kept.tenant, member, HouseholdRole.MEMBER, member.appuserKey);
    await provisionHomeTenant(db.em(), member);
  }

  const accountsWithId = (accountId: string) => db.em().find(Account, { accountId }, { filters: false });
  const transactionsOn = (account: Account) => db.em().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false });

  it('leaves the account and transactions a former member linked with the household they left', async () => {
    const { home, kept, member } = await memberOfAnotherHousehold();
    const first = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first');
    await sync(first, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));
    const [linked] = await accountsWithId(KEPT_ACCOUNT);
    expect(keyOf(linked?.tenantKey)).toBe(kept.tenant.tenantKey);
    const [synced] = await transactionsOn(linked!);
    expect(keyOf(synced?.tenantKey)).toBe(kept.tenant.tenantKey);

    await leave(kept, member);
    const em = db.em();
    const noted = await em.findOneOrFail(Transaction, { transactionKey: synced!.transactionKey }, { filters: false });
    noted.notes = NOTE;
    await em.flush();

    // The member links the same SimpleFIN accounts, plus one new to them, in their own household.
    const again = await bankConnection(member, home.tenant, 'simplefin', 'simplefin:again');
    const result = await sync(again, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001'), simplefinAccount(NEW_ACCOUNT, 'TRN-0002')]));

    // Short only of the account the other household keeps, the run is complete.
    expect(result.accounts).toMatchObject({ accountsCreated: 1, accountsUpdated: 0, failedAccountIds: [], heldByAnotherHouseholdAccountIds: [KEPT_ACCOUNT], status: 'completed' });
    expect(result.transactions).toMatchObject({ status: 'completed', transactionsCreated: 1 });
    const [stillKept] = await accountsWithId(KEPT_ACCOUNT);
    expect(stillKept?.accountKey).toBe(linked!.accountKey);
    expect(keyOf(stillKept?.tenantKey)).toBe(kept.tenant.tenantKey);
    expect((stillKept?.bankConnectionKey as unknown as { bankConnectionKey: number }).bankConnectionKey).toBe(first.bankConnectionKey);
    const keptTransactions = await transactionsOn(stillKept!);
    expect(keptTransactions.map((row) => [row.transactionKey, keyOf(row.tenantKey), row.notes])).toEqual([[synced!.transactionKey, kept.tenant.tenantKey, NOTE]]);

    // The home household gets the new account and its transaction, and nothing of the kept one.
    const homeAccounts = await db.em().find(Account, { tenantKey: { tenantKey: home.tenant.tenantKey } }, { filters: false });
    expect(homeAccounts.map((account) => account.accountId).filter(Boolean)).toEqual([NEW_ACCOUNT]);
    const homeTransactions = await db.em().find(Transaction, { tenantKey: { tenantKey: home.tenant.tenantKey } }, { filters: false, populate: ['accountKey'] });
    expect(homeTransactions.map((row) => row.accountKey?.accountId)).toEqual([NEW_ACCOUNT]);
  });

  it('fails the sync of a connection whose owner has left its household, and changes nothing', async () => {
    const { kept, member } = await memberOfAnotherHousehold();
    const first = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first');
    await sync(first, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));
    const [linked] = await accountsWithId(KEPT_ACCOUNT);
    await leave(kept, member);

    // A run already queued for the revoked connection, or a connection left behind, does not sync.
    const ref = connectionRef(first.bankConnectionKey, { appuserId: member.appuserKey, provider: 'simplefin', tenantId: kept.tenant.tenantKey });
    const feed = simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001'), simplefinAccount(NEW_ACCOUNT, 'TRN-0002')]);
    await expect(accountService.syncAccountsForRequisition({ connection: ref }, { em: db.em(), provider: feed })).rejects.toMatchObject({ name: 'ConflictError' });
    await expect(transactionService.syncTransactionsForRequisition({ connection: ref }, { em: db.em(), provider: feed })).rejects.toMatchObject({ name: 'ConflictError' });

    expect((await accountsWithId(NEW_ACCOUNT))).toEqual([]);
    expect((await transactionsOn(linked!)).length).toBe(1);
  });

  it('finishes, without a retry, a re-link whose every account stays with the household the member left', async () => {
    const { home, kept, member } = await memberOfAnotherHousehold();
    const first = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first');
    await sync(first, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));
    await leave(kept, member);

    const again = await bankConnection(member, home.tenant, 'simplefin', 'simplefin:again');
    const em = db.em();
    const result = await runBankSyncPhases({ accountService: { syncAccountsForRequisition: (input, deps) => accountService.syncAccountsForRequisition(input, { ...deps, em }) }, connection: bankConnectionRef(again), correlationId: 'run', fetchWindowDays: 89, provider: simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]), queueJobId: 'job', transactionService: { syncTransactionsForRequisition: (input, deps) => transactionService.syncTransactionsForRequisition(input, { ...deps, em }) } });

    expect(result).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'account_in_other_household', status: 'failed' });
    expect(result.account).toMatchObject({ accountsTotal: 1 });
    const [stillKept] = await accountsWithId(KEPT_ACCOUNT);
    expect(keyOf(stillKept?.tenantKey)).toBe(kept.tenant.tenantKey);
  });

  it('gives a connection stored without a household its owner\'s only one, and keeps it there', async () => {
    const household = await seedHousehold(db.em());
    await seedSyncTypes(db.em());
    const em = db.em();
    const legacy = em.create(BankConnection, { appuserKey: household.appuser, externalId: 'simplefin:legacy', provider: 'simplefin', status: BankConnectionStatus.LINKED }, { partial: true });
    await em.flush();

    const result = await sync(legacy, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));

    expect(result.accounts).toMatchObject({ accountsCreated: 1, status: 'completed' });
    expect(result.transactions).toMatchObject({ status: 'completed', transactionsCreated: 1 });
    const stored = await db.em().findOneOrFail(BankConnection, { bankConnectionKey: legacy.bankConnectionKey }, { filters: false });
    expect(keyOf(stored.tenantKey)).toBe(household.tenant.tenantKey);
    const [account] = await accountsWithId(KEPT_ACCOUNT);
    expect(keyOf(account?.tenantKey)).toBe(household.tenant.tenantKey);
  });

  it('refuses a connection stored without a household when its owner belongs to more than one', async () => {
    const { home, member } = await memberOfAnotherHousehold();
    const em = db.em();
    const homeMembership = await em.findOneOrFail(AppuserTenant, { appuserKey: member, tenantKey: home.tenant }, { filters: false });
    homeMembership.recordActive = true;
    homeMembership.deletedAt = undefined;
    const legacy = em.create(BankConnection, { appuserKey: member, externalId: 'simplefin:legacy', provider: 'simplefin', status: BankConnectionStatus.LINKED }, { partial: true });
    await em.flush();

    await expect(accountService.syncAccountsForRequisition({ connection: bankConnectionRef(legacy) }, { em: db.em(), provider: simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]) })).rejects.toMatchObject({ name: 'ConflictError' });
    const stored = await db.em().findOneOrFail(BankConnection, { bankConnectionKey: legacy.bankConnectionKey }, { filters: false });
    expect(stored.tenantKey ?? null).toBeNull();
    expect(await accountsWithId(KEPT_ACCOUNT)).toEqual([]);
  });

  it('links and re-syncs a bank within one household', async () => {
    const { kept, member } = await memberOfAnotherHousehold();
    const connection = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first');
    const feed = simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]);

    const first = await sync(connection, feed);
    const second = await sync(connection, feed);

    expect(first.accounts).toMatchObject({ accountsCreated: 1, failedAccountIds: [], status: 'completed' });
    expect(first.transactions).toMatchObject({ status: 'completed', transactionsCreated: 1 });
    expect(second.accounts).toMatchObject({ accountsCreated: 0, accountsUpdated: 1, status: 'completed' });
    expect(second.transactions).toMatchObject({ status: 'completed', transactionsCreated: 0 });
    const [account] = await accountsWithId(KEPT_ACCOUNT);
    expect(keyOf(account?.tenantKey)).toBe(kept.tenant.tenantKey);
    expect(Number(account?.balance)).toBe(458);
    expect((await transactionsOn(account!)).map((row) => keyOf(row.tenantKey))).toEqual([kept.tenant.tenantKey]);
  });

  it('brings back an account the household removed when its bank is linked again in that household', async () => {
    const { kept, member } = await memberOfAnotherHousehold();
    const first = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first');
    await sync(first, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));
    const em = db.em();
    const removed = await em.findOneOrFail(Account, { accountId: KEPT_ACCOUNT }, { filters: false });
    removed.deletedAt = new Date();
    await em.flush();

    const relinked = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:again');
    const result = await sync(relinked, simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]));

    expect(result.accounts).toMatchObject({ accountsCreated: 0, accountsUpdated: 1, status: 'completed' });
    const [revived] = await accountsWithId(KEPT_ACCOUNT);
    expect(revived?.accountKey).toBe(removed.accountKey);
    expect(revived?.deletedAt ?? null).toBeNull();
    expect(keyOf(revived?.tenantKey)).toBe(kept.tenant.tenantKey);
    expect((revived?.bankConnectionKey as unknown as { bankConnectionKey: number }).bankConnectionKey).toBe(relinked.bankConnectionKey);
  });

  it.each([
    { connected: 'in the same millisecond as', offsetMs: 0, returns: true },
    { connected: 'a millisecond before', offsetMs: -1, returns: false },
  ])('decides whether a removed account returns when its bank was linked $connected the removal (returns: $returns)', async ({ offsetMs, returns }) => {
    const { kept, member } = await memberOfAnotherHousehold();
    const feed = simplefinFeed([simplefinAccount(KEPT_ACCOUNT, 'TRN-0001')]);
    await sync(await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:first'), feed);
    const removedAt = new Date();
    await db.em().nativeUpdate(Account, { accountId: KEPT_ACCOUNT }, { deletedAt: removedAt }, { filters: false });
    const other = await bankConnection(member, kept.tenant, 'simplefin', 'simplefin:other');
    await db.em().nativeUpdate(BankConnection, { bankConnectionKey: other.bankConnectionKey }, { createdAt: new Date(removedAt.getTime() + offsetMs) }, { filters: false });

    const result = await sync(other, feed);

    expect(result.accounts).toMatchObject({ accountsCreated: 0, accountsUpdated: returns ? 1 : 0, status: 'completed' });
    const stored = await accountsWithId(KEPT_ACCOUNT);
    expect(stored.map((account) => account.deletedAt ?? null)).toEqual([returns ? null : removedAt]);
  });
});

describe('an Enable Banking link stays in the connection\'s household', () => {
  const db = useTestDatabase();
  const IBAN = 'PT50000201231234567890154';
  const UID = 'eb-uid-reissued';
  let sequence = 0;

  async function enableBankingConnection(em: EntityManager, member: Appuser, tenant: Tenant) {
    sequence += 1;
    const owner = { appuserKey: member, tenantKey: tenant };
    const credential = em.create(EnableBankingCredential, { ...owner, applicationId: `app-${sequence}`, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv' }, { partial: true });
    const bankConnection = em.create(BankConnection, { ...owner, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED }, { partial: true });
    const connection = em.create(EnableBankingConnection, {
      ...owner, accessValidUntil: new Date(Date.now() + 30 * DAY_SECONDS * 1000), aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: bankConnection,
      enableBankingCredentialKey: credential, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: EnableBankingConnectionStatus.LINKED,
    }, { partial: true });
    await em.flush();
    return connection;
  }

  it('leaves an account a former member linked with the household they left when the bank reissues its uid', async () => {
    const em = db.em();
    const kept = await seedHousehold(em);
    const home = await seedHousehold(em);
    await seedSyncTypes(em);
    const member = home.appuser;
    const homeMembership = await em.findOneOrFail(AppuserTenant, { appuserKey: member, tenantKey: home.tenant }, { filters: false });
    homeMembership.recordActive = false;
    em.create(AppuserTenant, { appuserKey: member, recordActive: true, role: HouseholdRole.MEMBER, tenantKey: kept.tenant }, { partial: true });
    await em.flush();

    const first = await enableBankingConnection(em, member, kept.tenant);
    const linked = await createInitialEnableBankingAccounts(em, first, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Current', uid: UID }]);
    const account = linked.accounts[0]!;
    const transaction = await addTransaction(em, kept, { account, amount: -42, appuser: member, date: new Date(), enableBankingTransactionId: 'entry-1', status: 'BOOKED' });

    await leaveOrRemoveMember(db.em(), kept.tenant, member, HouseholdRole.MEMBER, member.appuserKey);
    await provisionHomeTenant(db.em(), member);
    const noteEm = db.em();
    const noted = await noteEm.findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false });
    noted.notes = NOTE;
    await noteEm.flush();

    const linkEm = db.em();
    const again = await enableBankingConnection(linkEm, member, home.tenant);
    const result = await createInitialEnableBankingAccounts(linkEm, again, [
      { account_id: { iban: IBAN }, currency: 'EUR', name: 'Current', uid: UID },
      { account_id: { iban: 'PT50000201231234567890999' }, currency: 'EUR', name: 'Savings', uid: 'eb-uid-new' },
    ]);

    expect(result).toMatchObject({ accountsAdded: 1, accountsCreated: 1, accountsSkipped: 1 });
    expect(result.skippedReasons).toEqual([`account ${UID} belongs to another household`]);
    const stored = await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false });
    expect(keyOf(stored.tenantKey)).toBe(kept.tenant.tenantKey);
    expect((stored.enableBankingConnectionKey as unknown as { enableBankingConnectionKey: number }).enableBankingConnectionKey).toBe(first.enableBankingConnectionKey);
    const storedTransaction = await db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false });
    expect([keyOf(storedTransaction.tenantKey), storedTransaction.notes]).toEqual([kept.tenant.tenantKey, NOTE]);

    // The sync of the new connection skips it too, whatever the provider lists.
    const provider = providerFromClient({
      account: () => ({ getBalances: () => Promise.resolve({ balances: [{ balanceAmount: { amount: '10.00' }, balanceType: 'closingBooked' }] }), getDetails: () => Promise.resolve({ account: { currency: 'EUR', name: 'Current' } }), getTransactions: () => Promise.resolve({ booked: [{ bookingDate: new Date().toISOString().slice(0, 10), entryReference: 'entry-1', transactionAmount: { amount: '-42.00', currency: 'EUR' } }], pending: [] }) }),
      requisition: { getRequisitionById: () => Promise.resolve({ accounts: [UID, 'eb-uid-new'] }) },
    });
    const syncEm = db.em();
    const ref = bankConnectionRef(await syncEm.findOneOrFail(BankConnection, { bankConnectionKey: (again.bankConnectionKey as unknown as { bankConnectionKey: number }).bankConnectionKey }, { filters: false }));
    const synced = await accountService.syncAccountsForRequisition({ connection: ref }, { em: syncEm, provider });
    await transactionService.syncTransactionsForRequisition({ connection: ref, fetchWindowDays: 30 }, { em: syncEm, provider });

    expect(synced).toMatchObject({ accountsUpdated: 1, heldByAnotherHouseholdAccountIds: [UID] });
    expect(keyOf((await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).tenantKey)).toBe(kept.tenant.tenantKey);
    expect(await db.em().count(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false })).toBe(1);
    // The home household holds only the new account's own copy of the feed.
    const homeTransactions = await db.em().find(Transaction, { tenantKey: { tenantKey: home.tenant.tenantKey } }, { filters: false, populate: ['accountKey'] });
    expect(homeTransactions.map((row) => row.accountKey?.accountId)).toEqual(['eb-uid-new']);
  });

  it('refuses to link accounts for a connection whose owner has left its household', async () => {
    const em = db.em();
    const kept = await seedHousehold(em);
    const member = (await seedHousehold(em)).appuser;
    em.create(AppuserTenant, { appuserKey: member, recordActive: true, role: HouseholdRole.MEMBER, tenantKey: kept.tenant }, { partial: true });
    await em.flush();
    const connection = await enableBankingConnection(em, member, kept.tenant);
    await leaveOrRemoveMember(db.em(), kept.tenant, member, HouseholdRole.MEMBER, member.appuserKey);

    await expect(createInitialEnableBankingAccounts(db.em(), connection, [{ currency: 'EUR', uid: 'eb-uid-late' }])).rejects.toMatchObject({ name: 'ConflictError' });
    expect(await db.em().count(Account, { accountId: 'eb-uid-late' }, { filters: false })).toBe(0);
  });
});
