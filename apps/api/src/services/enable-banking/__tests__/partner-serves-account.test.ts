import { EntityManager, RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addCategory, addPartner, addShare, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountShare, AccountShareAccess } from '@entity/AccountShare';
import { AccountType } from '@entity/AccountType';
import type { Appuser } from '@entity/Appuser';
import { AppuserMerchantCategory, Source } from '@entity/AppuserMerchantCategory';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { setAccountShares } from '@service/account/account-share.service';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import { AccountUnavailableError } from '@service/bank-providers/errors';
import type { BankConnectionRef, BankProvider } from '@service/bank-providers/types';
import { runBankSyncPhases } from '@service/bank-sync-run/bank-sync-run';

import { forgetConnectionLinks, promoteStandbyConnections } from '../account-standby.service';
import type { EnableBankingClient } from '../enable-banking-client.service';
import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';
import { decideExistingAccountOffer } from '../existing-account-offer.service';

const IBAN = 'PT50000201231234567890154';
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
const paid = (id: string, days: number, amount: string) => ({
  booking_date: daysAgo(days), credit_debit_indicator: 'DBIT', creditor: { name: `Shop ${id}` }, entry_reference: id, remittance_information: [`SHOP ${id}`], status: 'BOOK', transaction_amount: { amount, currency: 'EUR' },
});

/*
 * Two members of a household hold one bank account, and both linked it. The second chose to use the
 * household's account, so it syncs through the owner's connection until that ends, and through the
 * partner's from then on (`account-standby.service.ts`). It stays the owner's account throughout.
 * The real link, offer, standby scan, provider and sync phases run; only the bank is stubbed.
 */

interface Bank { connection: BankConnection; enableBanking: EnableBankingConnection; who: Appuser }
type Session = Record<string, unknown>;

const joint = (uid: string): Session => ({ account_id: { iban: IBAN }, cash_account_type: 'CACC', currency: 'EUR', name: 'Conta conjunta', uid });

describe('an account a partner\'s bank connection serves', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  /** What the bank answers, for whichever session asks, and the sessions' accounts it was asked for. */
  const bank = { asked: [] as string[], balance: '1000.00' as null | string, rows: [] as unknown[] };
  /** What happens in the household while the bank is asked for a balance or for transactions. */
  const during: { balances?: (uid: string) => Promise<unknown>; transactions?: (uid: string) => Promise<unknown> } = {};
  const client = {
    getAccountBalances: async (uid: string) => {
      bank.asked.push(uid);
      const answer = { balances: bank.balance === null ? [] : [{ balance_amount: { amount: bank.balance, currency: 'EUR' }, balance_type: 'CLBD' }] };
      await during.balances?.(uid);
      return answer;
    },
    getAccountTransactions: async (uid: string) => {
      bank.asked.push(uid);
      const answer = { transactions: bank.rows };
      await during.transactions?.(uid);
      return answer;
    },
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });
  let sequence = 0;
  beforeEach(() => {
    delete during.balances;
    delete during.transactions;
  });

  /** `who` links the bank with a session of their own that shares `accounts`, as the callback does. */
  async function link(household: Household, who: Appuser, accounts: Session[]): Promise<Bank> {
    sequence += 1;
    const em = db.em();
    const accessValidUntil = new Date(Date.now() + 90 * DAY_MS);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: who, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, { accessValidUntil, appuserKey: who, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await createInitialEnableBankingAccounts(em, enableBanking, accounts);
    return { connection, enableBanking, who };
  }

  const refOf = (household: Household, { connection, who }: Bank): BankConnectionRef => ({ appuserId: who.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey });

  function sync(household: Household, from: Bank, through: BankProvider = provider) {
    bank.asked = [];
    // In a context of its own, as the worker runs each job.
    return RequestContext.create(db.orm.em, () => runBankSyncPhases({
      accountService: accountInitialSyncAccountService,
      connection: refOf(household, from),
      correlationId: 'correlation', fetchWindowDays: 90, provider: through, queueJobId: 'job', transactionService: accountInitialSyncTransactionService,
    }));
  }

  /** What removing a bank does: both connection rows go, then what they served is let go of. */
  async function disconnect({ connection, enableBanking }: Bank) {
    const em = db.em();
    await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: enableBanking.enableBankingConnectionKey }, { deletedAt: new Date() }, { filters: false });
    await em.nativeUpdate(BankConnection, { bankConnectionKey: connection.bankConnectionKey }, { deletedAt: new Date() }, { filters: false });
    await forgetConnectionLinks(em, [enableBanking.enableBankingConnectionKey]);
  }

  /** The owner's consent ends at the bank. */
  async function expire({ connection, enableBanking }: Bank) {
    await db.em().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: enableBanking.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    await db.em().nativeUpdate(BankConnection, { bankConnectionKey: connection.bankConnectionKey }, { status: BankConnectionStatus.EXPIRED }, { filters: false });
  }

  async function answerOffer(household: Household, member: Appuser, answer: 'add_separate' | 'use_existing') {
    const offer = await db.em().findOneOrFail(ExistingAccountOffer, { appuserKey: member }, { filters: false });
    await decideExistingAccountOffer(db.em(), offer.existingAccountOfferKey, { appuserKey: member.appuserKey, tenantKey: household.tenant.tenantKey }, answer);
  }

  /** The owner makes the account private to themselves, as from the sharing screen. */
  const hide = (household: Household, owner: Appuser, account: Account) => setAccountShares(db.em(), account.accountKey, { appuserKey: owner.appuserKey, householdRole: HouseholdRole.OWNER, tenantKey: household.tenant.tenantKey }, { isPrivate: true, shares: [] });

  /** The household's accounts at the bank, deleted ones included. */
  const accountsOf = (household: Household) => db.em().find(Account, { accountNumber: { $ne: null }, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' } });
  const rowsOf = (household: Household) => db.em().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionDate: 'asc', transactionKey: 'asc' }, populate: ['appuserCurrencyKey'] });
  const idOf = (bankAccount: Account) => bankAccount.bankConnectionKey?.bankConnectionKey;

  /** The owner linked the account and it synced; the partner linked it too and chose to use it. */
  async function bothLinked(input: { ownerCurrency?: string; partnerCurrency?: string; session?: (uid: string) => Session } = {}) {
    const em = db.em();
    const session = input.session ?? joint;
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    for (const [code, rate] of [['GBP', 0.8], ['USD', 1.1]] as const) em.create(ExchangeRate, { date: new Date(Date.now() - 60 * DAY_MS), fromCurrency: household.currency, rate, toCurrency: await currencyFor(em, code) }, { partial: true });
    if (input.ownerCurrency) household.appuser.currencyKey = await currencyFor(em, input.ownerCurrency);
    const partner = await addPartner(em, household, { currency: await currencyFor(em, input.partnerCurrency ?? 'EUR') });
    bank.balance = '1000.00';
    bank.rows = [paid('A', 10, '50.00')];
    const owners = await link(household, household.appuser, [session('uid-owner')]);
    await sync(household, owners);
    const partners = await link(household, partner, [session('uid-partner')]);
    await answerOffer(household, partner, 'use_existing');
    return { household, owner: household.appuser, owners, partner, partners };
  }

  /** As above, then the owner removed their bank, the account moved onto the partner's, and the bank has a new payment. */
  async function served(input: Parameters<typeof bothLinked>[0] = {}) {
    const world = await bothLinked(input);
    await disconnect(world.owners);
    expect(await promoteStandbyConnections(db.em())).toBe(1);
    bank.balance = '960.00';
    bank.rows = [paid('A', 10, '50.00'), paid('B', 1, '40.00')];
    const [account] = await accountsOf(world.household);
    return { ...world, account: account! };
  }

  it('is updated by the partner\'s sync: one account, each transaction once, the bank\'s new balance', async () => {
    const { account, household, partners } = await served();

    const run = await sync(household, partners);

    expect(run).toMatchObject({ account: { accountsCreated: 0, accountsTotal: 1, accountsUpdated: 1 }, status: 'full_success', transaction: { accountsTotal: 1, transactionsCreated: 1 } });
    const accounts = await accountsOf(household);
    expect(accounts.map((row) => ({ balance: row.balance, connection: idOf(row), key: row.accountKey }))).toEqual([{ balance: 960, connection: partners.connection.bankConnectionKey, key: account.accountKey }]);
    expect(accounts[0]!.refreshedAt!.getTime()).toBeGreaterThan(account.refreshedAt!.getTime());
    expect((await rowsOf(household)).map((row) => [row.enableBankingTransactionId, Number(row.settlementAmount), row.balance])).toEqual([['A', -50, 1000], ['B', -40, 960]]);
  });

  it('is updated by the partner\'s sync when the owner\'s consent ended, and stays one account over later syncs', async () => {
    const { household, owners, partners } = await bothLinked();
    await expire(owners);
    expect(await promoteStandbyConnections(db.em())).toBe(1);
    bank.balance = '990.00';

    for (let run = 0; run < 2; run += 1) expect((await sync(household, partners)).status).toBe('full_success');

    expect((await accountsOf(household)).map((row) => row.balance)).toEqual([990]);
    expect(await rowsOf(household)).toHaveLength(1);
  });

  it('keeps its owner, privacy, shares, name and joint mark through the partner\'s sync', async () => {
    const { account, household, owner, partner, partners } = await served();
    const em = db.em();
    await em.nativeUpdate(Account, { accountKey: account.accountKey }, { accountName: 'Casa', isJoint: true, isPrivate: true }, { filters: false });
    await em.nativeDelete(AccountShare, { accountKey: account }, { filters: false });
    await addShare(em, household, account, partner, AccountShareAccess.READ);

    await sync(household, partners);

    const [after, ...others] = await accountsOf(household);
    expect(others).toEqual([]);
    expect(after).toMatchObject({ accountName: 'Casa', balance: 960, isJoint: true, isPrivate: true });
    expect(after!.accountOwnerAppuserKey?.appuserKey).toBe(owner.appuserKey);
    const shares = await db.em().find(AccountShare, { accountKey: account }, { filters: false });
    expect(shares.map((share) => ({ access: share.access, member: share.appuserKey.appuserKey }))).toEqual([{ access: AccountShareAccess.READ, member: partner.appuserKey }]);
  });

  it('keeps its converted balance and transactions in the owner\'s currency, not the partner\'s', async () => {
    const { household, partners } = await served({ ownerCurrency: 'GBP', partnerCurrency: 'USD' });

    await sync(household, partners);

    expect((await accountsOf(household)).map((row) => row.appuserCurrencyBalance)).toEqual([768]);
    expect((await rowsOf(household)).map((row) => ({ amount: Number(row.appuserSettlementAmount), balance: Number(row.appuserCurrencyBalance), currency: row.appuserCurrencyKey?.code }))).toEqual([
      { amount: -40, balance: 800, currency: 'GBP' },
      { amount: -32, balance: 768, currency: 'GBP' },
    ]);
  });

  it('derives the balance in the owner\'s currency when the bank gives the partner\'s sync none', async () => {
    const { household, partners } = await served({ ownerCurrency: 'GBP', partnerCurrency: 'USD' });
    bank.balance = null;

    await sync(household, partners);

    expect((await accountsOf(household)).map((row) => ({ balance: row.balance, inOwners: row.appuserCurrencyBalance }))).toEqual([{ balance: 960, inOwners: 768 }]);
  });

  it('stores the partner\'s synced transactions as the owner\'s, with the category the owner\'s habits give them', async () => {
    const { household, owner, partner, partners } = await served();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Shop B', normalizedName: 'shop b', tenantKey: household.tenant }, { partial: true });
    const [groceries, gifts] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Gifts')];
    for (const [appuserKey, categoryKey] of [[owner, groceries], [partner, gifts]] as const) em.create(AppuserMerchantCategory, { appuserKey, categoryKey, source: Source.USER, transactionMerchantKey: merchant }, { partial: true });
    await em.flush();

    await sync(household, partners);

    expect((await rowsOf(household)).map((row) => row.appuserKey?.appuserKey)).toEqual([owner.appuserKey, owner.appuserKey]);
    const assigned = await db.em().find(AppuserTransactionCategory, {}, { filters: false });
    expect(assigned.map((row) => [row.appuserKey.appuserKey, row.categoryKey.categoryKey])).toEqual([[owner.appuserKey, groceries.categoryKey]]);
  });

  it('stores the owner\'s rows with the partner\'s categories once the owner has left the household', async () => {
    const { household, owner, partner, partners } = await served();
    const em = db.em();
    const merchant = em.create(TransactionMerchant, { name: 'Shop B', normalizedName: 'shop b', tenantKey: household.tenant }, { partial: true });
    const [groceries, gifts] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Gifts')];
    for (const [appuserKey, categoryKey] of [[owner, groceries], [partner, gifts]] as const) em.create(AppuserMerchantCategory, { appuserKey, categoryKey, source: Source.USER, transactionMerchantKey: merchant }, { partial: true });
    await em.flush();
    await em.nativeUpdate(AppuserTenant, { appuserKey: owner }, { deletedAt: new Date(), recordActive: false }, { filters: false });

    await sync(household, partners);

    expect((await rowsOf(household)).map((row) => row.appuserKey?.appuserKey)).toEqual([owner.appuserKey, owner.appuserKey]);
    const assigned = await db.em().find(AppuserTransactionCategory, {}, { filters: false });
    expect(assigned.map((row) => [row.appuserKey.appuserKey, row.categoryKey.categoryKey])).toEqual([[partner.appuserKey, gifts.categoryKey]]);
  });

  it('dates a card\'s purchases for its owner when the partner\'s connection serves the card', async () => {
    const em = db.em();
    em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    const { household, owner, partners } = await served({ session: (uid) => ({ ...joint(uid), cash_account_type: 'CARD' }) });
    bank.rows = [paid('A', 10, '50.00'), { ...paid('B', 1, '40.00'), transaction_date: daysAgo(4) }];

    await sync(household, partners);

    expect(await accountsOf(household)).toHaveLength(1);
    expect((await rowsOf(household)).map((row) => [row.enableBankingTransactionId, row.transactionDate?.toISOString().slice(0, 10), row.appuserKey?.appuserKey])).toEqual([['A', daysAgo(10), owner.appuserKey], ['B', daysAgo(4), owner.appuserKey]]);
  });

  it('is still one account, back on the owner\'s connection, when the owner links the bank again', async () => {
    const { account, household, owner, partners } = await served();
    await sync(household, partners);

    const again = await link(household, owner, [joint('uid-owner-2')]);
    bank.balance = '900.00';
    bank.rows = [paid('A', 10, '50.00'), paid('B', 1, '40.00'), paid('C', 0, '60.00')];
    await sync(household, again);

    const accounts = await accountsOf(household);
    expect(accounts.map((row) => ({ balance: row.balance, connection: idOf(row), key: row.accountKey, owner: row.accountOwnerAppuserKey?.appuserKey }))).toEqual([{ balance: 900, connection: again.connection.bankConnectionKey, key: account.accountKey, owner: owner.appuserKey }]);
    expect((await rowsOf(household)).map((row) => row.enableBankingTransactionId)).toEqual(['A', 'B', 'C']);
  });

  it('is kept in its own currency, still with no owner, once its owner\'s profile is gone', async () => {
    const { account, household, partner, partners } = await served({ partnerCurrency: 'USD' });
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { accountOwnerAppuserKey: null }, { filters: false });

    await sync(household, partners);

    const accounts = await accountsOf(household);
    expect(accounts.map((row) => ({ balance: row.balance, inOwners: row.appuserCurrencyBalance, owner: row.accountOwnerAppuserKey ?? null }))).toEqual([{ balance: 960, inOwners: 960, owner: null }]);
    const added = (await rowsOf(household)).at(-1)!;
    expect({ amount: Number(added.appuserSettlementAmount), currency: added.appuserCurrencyKey?.code, who: added.appuserKey?.appuserKey }).toEqual({ amount: -40, currency: 'EUR', who: partner.appuserKey });
  });

  describe('that the partner may no longer sync', () => {
    /** A provider that lists the connection's accounts, and then `meanwhile` happens. */
    const listingBefore = (meanwhile: () => Promise<unknown>): BankProvider => Object.assign(Object.create(provider) as BankProvider, {
      listAccounts: async (connection: Parameters<BankProvider['listAccounts']>[0]) => {
        const listed = await provider.listAccounts(connection);
        await meanwhile();
        return listed;
      },
    });

    it('is not touched, copied or counted when it is private to its owner but still sits on the connection', async () => {
      const { account, household, partner, partners } = await served();
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { isPrivate: true }, { filters: false });
      await db.em().nativeDelete(AccountShare, { appuserKey: partner }, { filters: false });

      const alone = await sync(household, partners);
      expect(alone).toMatchObject({ account: { accountsTotal: 0 }, status: 'full_success' });
      expect(bank.asked).toEqual([]);

      // Beside an account of the partner's own, neither phase takes it.
      const em = db.em();
      em.create(Account, { accountId: 'uid-own', accountName: 'Own', accountNumber: 'PT50000201239876543210987', accountOwnerAppuserKey: partner, balance: 1, bankConnectionKey: partners.connection, closed: false, currencyKey: household.currency, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const run = await sync(household, partners);

      expect(run).toMatchObject({ account: { accountsTotal: 1 }, status: 'full_success', transaction: { accountsTotal: 1 } });
      expect([...new Set(bank.asked)]).toEqual(['uid-own']);
      expect(JSON.stringify([alone, run])).not.toContain('uid-partner');
      const accounts = await accountsOf(household);
      expect(accounts.map((row) => [row.accountId, row.balance])).toEqual([['uid-partner', 1000], ['uid-own', 960]]);
      expect((await rowsOf(household)).filter((row) => row.accountKey?.accountKey === account.accountKey)).toHaveLength(1);
    });

    it('leaves the partner\'s connection, and is not copied by its next sync, when the owner makes it private', async () => {
      const { account, household, owner, partners } = await served();
      await hide(household, owner, account);

      await sync(household, partners);

      const accounts = await accountsOf(household);
      expect(accounts.map((row) => ({ connection: idOf(row), key: row.accountKey }))).toEqual([{ connection: undefined, key: account.accountKey }]);
      expect(bank.asked).toEqual([]);
    });

    it('stays deleted, and is not copied, when its owner deleted it', async () => {
      const { account, household, partners } = await served();
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false });

      await sync(household, partners);

      const accounts = await accountsOf(household);
      expect(accounts.map((row) => ({ deleted: row.deletedAt != null, key: row.accountKey }))).toEqual([{ deleted: true, key: account.accountKey }]);
      expect(await rowsOf(household)).toHaveLength(1);
    });

    it('stays deleted, and is not copied, when its owner deletes it after the sync listed it', async () => {
      const { account, household, partners } = await served();
      const deletion = () => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false });

      const run = await sync(household, partners, listingBefore(deletion));

      expect(run.account).toMatchObject({ accountsCreated: 0, accountsTotal: 0, failedAccountIds: [] });
      expect((await accountsOf(household)).map((row) => ({ deleted: row.deletedAt != null, key: row.accountKey }))).toEqual([{ deleted: true, key: account.accountKey }]);
    });

    it('is not copied when its owner links the bank again after the partner\'s sync listed it', async () => {
      const { account, household, owner, partners } = await served();
      let again: Bank | undefined;

      await sync(household, partners, listingBefore(async () => { again = await link(household, owner, [joint('uid-owner-2')]); }));

      expect((await accountsOf(household)).map((row) => ({ connection: idOf(row), key: row.accountKey }))).toEqual([{ connection: again!.connection.bankConnectionKey, key: account.accountKey }]);
    });

    it('keeps the balance it was left with when its owner makes it private while the bank is asked for one', async () => {
      const { account, household, owner, partners } = await served();
      let left: Account | undefined;
      during.balances = async () => {
        await hide(household, owner, account);
        [left] = await accountsOf(household);
      };

      const run = await sync(household, partners);

      expect(left).toMatchObject({ balance: 1000, openingBalance: 1050 });
      const [after, ...others] = await accountsOf(household);
      expect(others).toEqual([]);
      expect(after).toMatchObject({ accountName: left!.accountName, appuserCurrencyBalance: left!.appuserCurrencyBalance, balance: 1000, openingBalance: 1050, refreshedAt: left!.refreshedAt });
      expect(idOf(after!)).toBeUndefined();
      expect(await rowsOf(household)).toHaveLength(1);
      expect(run).toMatchObject({ account: { accountsTotal: 0, balanceUnavailableAccountIds: [], failedAccountIds: [] }, status: 'full_success' });
    });

    it('takes no balance once it is hidden from the partner, even while it still sits on their connection', async () => {
      const { account, household, partner, partners } = await served();
      during.balances = async () => {
        await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { isPrivate: true }, { filters: false });
        await db.em().nativeDelete(AccountShare, { appuserKey: partner }, { filters: false });
      };

      await sync(household, partners);

      expect((await accountsOf(household)).map((row) => row.balance)).toEqual([1000]);
    });

    it('takes no balance from the partner\'s sync when its owner links the bank again while the bank is asked for one', async () => {
      const { account, household, owner, partners } = await served();
      let again: Bank | undefined;
      during.balances = async () => {
        again = await link(household, owner, [joint('uid-owner-2')]);
        await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { balance: 777 }, { filters: false });
      };

      await sync(household, partners);

      expect((await accountsOf(household)).map((row) => ({ balance: row.balance, connection: idOf(row), id: row.accountId }))).toEqual([{ balance: 777, connection: again!.connection.bankConnectionKey, id: 'uid-owner-2' }]);
    });

    it('stays deleted as it was when its owner deletes it while the bank is asked for a balance', async () => {
      const { account, household, partners } = await served();
      during.balances = () => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt: new Date() }, { filters: false });

      await sync(household, partners);

      expect((await accountsOf(household)).map((row) => ({ balance: row.balance, deleted: row.deletedAt != null }))).toEqual([{ balance: 1000, deleted: true }]);
    });

    it('is not asked for transactions once its owner made it private while another account\'s were fetched', async () => {
      const { account, household, owner, partner, partners } = await served();
      const em = db.em();
      // Never synced, so its turn comes first.
      em.create(Account, { accountId: 'uid-own', accountName: 'Own', accountNumber: 'PT50000201239876543210987', accountOwnerAppuserKey: partner, balance: 1, bankConnectionKey: partners.connection, closed: false, currencyKey: household.currency, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      const fetched: string[] = [];
      during.transactions = async (uid) => {
        fetched.push(uid);
        if (uid === 'uid-own') await hide(household, owner, account);
      };

      const run = await sync(household, partners);

      expect([...new Set(fetched)]).toEqual(['uid-own']);
      expect(run).toMatchObject({ status: 'full_success', transaction: { accountsProcessed: 1, accountsTotal: 1 } });
      expect((await rowsOf(household)).filter((row) => row.accountKey?.accountKey === account.accountKey)).toHaveLength(1);
    });

    it('fails alone, beside the partner\'s own account, when reading it again fails', async () => {
      const { household, partner, partners } = await served();
      const em = db.em();
      // Never synced, so its turn comes first.
      em.create(Account, { accountId: 'uid-own', accountName: 'Own', accountNumber: 'PT50000201239876543210987', accountOwnerAppuserKey: partner, balance: 1, bankConnectionKey: partners.connection, closed: false, currencyKey: household.currency, isPrivate: false, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      during.transactions = (uid) => {
        if (uid === 'uid-own') vi.spyOn(EntityManager.prototype, 'refresh').mockRejectedValueOnce(new Error('connection lost'));
        return Promise.resolve();
      };

      const run = await sync(household, partners).finally(() => vi.restoreAllMocks());

      expect(run).toMatchObject({ status: 'partial', transaction: { accountsProcessed: 1, failedAccountIds: ['uid-partner'] } });
    });

    it('is not marked closed at the bank by the partner\'s sync after its owner linked the bank again', async () => {
      const { household, owner, partners } = await served();
      during.transactions = async () => {
        await link(household, owner, [joint('uid-owner-2')]);
        throw new AccountUnavailableError('gone');
      };

      await sync(household, partners);

      expect((await accountsOf(household)).map((row) => row.bankUnavailableSince ?? null)).toEqual([null]);
    });

    it('is not fetched through a partner whose connection only shares its number', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
      const partner = await addPartner(em, household);
      // A connection of another provider: the two tables number the later ones apart.
      em.create(BankConnection, { appuserKey: partner, externalId: 'other', provider: 'simplefin', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
      await em.flush();
      bank.balance = '1000.00';
      bank.rows = [paid('A', 10, '50.00')];
      const partners = await link(household, partner, [{ ...joint('uid-partner'), account_id: { iban: 'PT50000201239876543210987' } }]);
      const owners = await link(household, household.appuser, [joint('uid-owner')]);
      expect(owners.enableBanking.enableBankingConnectionKey).toBe(partners.connection.bankConnectionKey);

      const run = await sync(household, partners);

      expect(run.transaction).toMatchObject({ accountsTotal: 1 });
      expect([...new Set(bank.asked)]).toEqual(['uid-partner']);
    });
  });

  it('leaves two members who each keep their own copy with one each, owned and synced as before', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    const partner = await addPartner(em, household, { currency: await currencyFor(em, 'EUR') });
    bank.balance = '1000.00';
    bank.rows = [paid('A', 10, '50.00')];
    const owners = await link(household, household.appuser, [joint('uid-owner')]);
    await sync(household, owners);
    const partners = await link(household, partner, [joint('uid-partner')]);
    await answerOffer(household, partner, 'add_separate');
    await sync(household, partners);
    await disconnect(owners);
    expect(await promoteStandbyConnections(db.em())).toBe(0);
    bank.balance = '960.00';
    bank.rows = [paid('A', 10, '50.00'), paid('B', 1, '40.00')];

    await sync(household, partners);

    const accounts = await accountsOf(household);
    expect(accounts.map((row) => ({ balance: row.balance, connection: idOf(row), id: row.accountId, owner: row.accountOwnerAppuserKey?.appuserKey }))).toEqual([
      { balance: 1000, connection: owners.connection.bankConnectionKey, id: 'uid-owner', owner: household.appuser.appuserKey },
      { balance: 960, connection: partners.connection.bankConnectionKey, id: 'uid-partner', owner: partner.appuserKey },
    ]);
    const rows = await rowsOf(household);
    expect(rows.filter((row) => row.accountKey?.accountKey === accounts[0]!.accountKey).map((row) => [row.enableBankingTransactionId, row.appuserKey?.appuserKey])).toEqual([['A', household.appuser.appuserKey]]);
    expect(rows.filter((row) => row.accountKey?.accountKey === accounts[1]!.accountKey).map((row) => [row.enableBankingTransactionId, row.appuserKey?.appuserKey])).toEqual([['A', partner.appuserKey], ['B', partner.appuserKey]]);
  });

  it('refreshes both accounts when the partner\'s own copy and the owner\'s account share one connection', async () => {
    const { account, household, partner, partners } = await served();
    // What a sync before this one could leave behind.
    const em = db.em();
    em.create(Account, { accountId: 'uid-partner', accountName: 'Copy', accountNumber: IBAN, accountOwnerAppuserKey: partner, balance: 1000, bankConnectionKey: partners.connection, closed: false, currencyKey: household.currency, isPrivate: false, tenantKey: household.tenant }, { partial: true });
    await em.flush();

    await sync(household, partners);

    const accounts = await accountsOf(household);
    expect(accounts.map((row) => ({ balance: row.balance, owner: row.accountOwnerAppuserKey?.appuserKey }))).toEqual([{ balance: 960, owner: account.accountOwnerAppuserKey?.appuserKey }, { balance: 960, owner: partner.appuserKey }]);
  });

  it('finds the transactions of an account that only carries its older Enable Banking pointer', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    // The two tables number their connections apart from here on.
    em.create(BankConnection, { appuserKey: household.appuser, externalId: 'other', provider: 'simplefin', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    bank.balance = '1000.00';
    bank.rows = [paid('A', 10, '50.00')];
    const owners = await link(household, household.appuser, [joint('uid-owner')]);
    expect(owners.enableBanking.enableBankingConnectionKey).not.toBe(owners.connection.bankConnectionKey);
    await db.em().nativeUpdate(Account, { accountId: 'uid-owner' }, { balance: 1000, bankConnectionKey: null }, { filters: false });

    const run = await RequestContext.create(db.orm.em, () => accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(household, owners), fetchWindowDays: 90 }, { provider }));

    expect(run).toMatchObject({ accountsProcessed: 1, status: 'completed' });
    expect((await rowsOf(household)).map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['A', 1000]]);
  });

  it('derives the balance of an account that only carries its older pointer when the bank gives none', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    // The two tables number their connections apart from here on.
    em.create(BankConnection, { appuserKey: household.appuser, externalId: 'other', provider: 'simplefin', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    bank.balance = '1000.00';
    bank.rows = [paid('A', 10, '50.00')];
    const owners = await link(household, household.appuser, [joint('uid-owner')]);
    expect(owners.enableBanking.enableBankingConnectionKey).not.toBe(owners.connection.bankConnectionKey);
    await sync(household, owners);
    await db.em().nativeUpdate(Account, { accountId: 'uid-owner' }, { bankConnectionKey: null }, { filters: false });
    bank.rows = [paid('A', 10, '50.00'), paid('B', 1, '40.00')];

    await RequestContext.create(db.orm.em, () => accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(household, owners), fetchWindowDays: 90, staleBalanceAccountIds: ['uid-owner'] }, { provider }));

    expect((await accountsOf(household)).map((row) => row.balance)).toEqual([960]);
    expect((await rowsOf(household)).map((row) => [row.enableBankingTransactionId, row.balance])).toEqual([['A', 1000], ['B', 960]]);
  });

  it('locks and reads a member\'s own account once more after the bank answers, and asks the bank once', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) em.create(TransactionType, { displayName: name, name }, { partial: true });
    bank.balance = '1000.00';
    bank.rows = [paid('A', 10, '50.00')];
    const owners = await link(household, household.appuser, [joint('uid-owner')]);
    await sync(household, owners);
    const statements: string[] = [];
    const logged = vi.spyOn(db.orm.config.getLogger(), 'logQuery').mockImplementation((entry) => { statements.push(entry.query ?? ''); });
    during.balances = () => Promise.resolve(statements.splice(0));
    bank.asked = [];
    const enabled = vi.spyOn(db.orm.config.getLogger(), 'isEnabled').mockReturnValue(true);

    await RequestContext.create(db.orm.em, () => accountInitialSyncAccountService.syncAccountsForRequisition({ connection: refOf(household, owners) }, { provider }));
    logged.mockRestore();
    enabled.mockRestore();

    expect(bank.asked).toEqual(['uid-owner']);
    expect(statements.filter((sql) => / from "?account"? /.test(sql)).map((sql) => sql.includes('for no key update'))).toEqual([true, false]);
  });

  it('leaves the same bank account in another household alone', async () => {
    const { household, partners } = await served();
    const others = await seedHousehold(db.em());
    const theirs = await link(others, others.appuser, [joint('uid-partner')]);
    await db.em().nativeUpdate(Account, { accountNumber: IBAN, tenantKey: others.tenant }, { balance: 5 }, { filters: false });

    await sync(household, partners);

    expect((await accountsOf(others)).map((row) => ({ balance: row.balance, connection: idOf(row), owner: row.accountOwnerAppuserKey?.appuserKey }))).toEqual([{ balance: 5, connection: theirs.connection.bankConnectionKey, owner: others.appuser.appuserKey }]);
    expect(await rowsOf(others)).toEqual([]);
    expect((await accountsOf(household)).map((row) => row.balance)).toEqual([960]);
  });
});
