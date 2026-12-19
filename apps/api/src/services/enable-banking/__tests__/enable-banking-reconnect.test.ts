import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});

import { addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';
import { Transaction } from '@entity/Transaction';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';

import { createInitialEnableBankingAccounts } from '../enable-banking-initial-accounts.service';
import { completeLegacyBankMigration, getLegacyBankMigration, stageLegacyBankMigration } from '../legacy-bank-migration.service';

/*
 * Reconnecting a bank (a fresh consent after the old one expired, was about to, or was ended by the
 * bank) starts a new Enable Banking session, and the bank may give every account a new `uid`. The
 * user must keep the account rows they already have, with their transaction history, instead of
 * getting a second copy of each account.
 */
describe('reconnecting an Enable Banking bank', () => {
  const db = useTestDatabase();

  const BANK = { country: 'PT', name: 'Test Bank' };
  const IBAN = 'PT50000201231234567890154';
  const DAY = 24 * 60 * 60 * 1000;

  let sequence = 0;

  async function institution(em: EntityManager) {
    const id = buildEnableBankingInstitutionRecordId(BANK);
    const existing = await em.findOne(AccountFinancialInstitution, { id });
    if (existing) return existing;
    const created = em.create(AccountFinancialInstitution, { displayName: BANK.name, id, name: BANK.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    await em.flush();
    return created;
  }

  async function connection(em: EntityManager, household: Household, input: { accessValidUntil: Date; status: EnableBankingConnectionStatus }) {
    sequence += 1;
    const credential = em.create(EnableBankingCredential, {
      applicationId: `app-${sequence}`,
      appuserKey: household.appuser,
      encryptionKeyVersion: 1,
      privateKeyAuthTag: 'tag',
      privateKeyCiphertext: 'ciphertext',
      privateKeyIv: 'iv',
      tenantKey: household.tenant,
    }, { partial: true });
    const created = em.create(EnableBankingConnection, {
      accessValidUntil: input.accessValidUntil,
      appuserKey: household.appuser,
      aspspCountry: BANK.country,
      aspspName: BANK.name,
      enableBankingCredentialKey: credential,
      sessionId: `session-${sequence}`,
      state: `state-${sequence}`,
      status: input.status,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return created;
  }

  /** A household whose bank consent the bank ended early, with one synced account and its history. */
  async function householdWithEndedConsent() {
    const em = db.em();
    const household = await seedHousehold(em);
    const oldConnection = await connection(em, household, { accessValidUntil: new Date(Date.now() + 90 * DAY), status: EnableBankingConnectionStatus.EXPIRED });
    const account = em.create(Account, {
      accountFinancialInstitutionKey: await institution(em),
      accountId: 'old-uid',
      accountName: 'Checking',
      accountNumber: IBAN,
      accountOwnerAppuserKey: household.appuser,
      balance: 500,
      closed: false,
      currencyKey: household.currency,
      enableBankingConnectionKey: oldConnection,
      isPrivate: false,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    await addTransaction(em, household, { account, amount: -20, date: new Date('2026-06-01T12:00:00Z'), enableBankingTransactionId: 'tx-1', status: 'BOOKED' });
    await addTransaction(em, household, { account, amount: 900, date: new Date('2026-06-02T12:00:00Z'), enableBankingTransactionId: 'tx-2', status: 'BOOKED' });
    return { account, household, oldConnection };
  }

  /** Links a new connection sharing `sessionAccounts`, as a Reconnect of `reconnects` when given. */
  async function reconnect(household: Household, sessionAccounts: unknown[], { reconnects }: { reconnects?: EnableBankingConnection } = {}) {
    const em = db.em();
    const fresh = await connection(em, household, { accessValidUntil: new Date(Date.now() + 180 * DAY), status: EnableBankingConnectionStatus.LINKED });
    if (reconnects) {
      fresh.reconnectsEnableBankingConnectionKey = getRef(em, EnableBankingConnection, reconnects.enableBankingConnectionKey);
      await em.flush();
    }
    const result = await createInitialEnableBankingAccounts(em, fresh, sessionAccounts);
    return { newConnection: fresh, result };
  }

  async function accountsOf(household: Household) {
    return db.em().find(Account, { accountNumber: IBAN, accountOwnerAppuserKey: household.appuser, deletedAt: null }, { orderBy: { accountKey: 'asc' } });
  }

  it('keeps the same account row and its transaction history when the bank issues a new account uid', async () => {
    const { account, household, oldConnection } = await householdWithEndedConsent();

    const { newConnection, result } = await reconnect(household, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'new-uid' }]);

    expect(result.accountsCreated).toBe(1);
    const accounts = await accountsOf(household);
    expect(accounts.map((row) => row.accountKey)).toEqual([account.accountKey]);
    expect(accounts[0]?.accountId).toBe('new-uid');
    expect(accounts[0]?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(newConnection.enableBankingConnectionKey);
    expect(await db.em().count(Transaction, { accountKey: account })).toBe(2);
    // Every account moved to the new connection, so the old one leaves the connections list.
    const retired = await db.em().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey });
    expect(retired.deletedAt).toBeInstanceOf(Date);
  });

  it('moves a confirmed GoCardless account onto Enable Banking without creating a second account or replacing its history', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const legacy = em.create(NordigenRequisition, {
      appuserKey: household.appuser, internalReference: 'legacy', requisitionId: 'legacy', status: NordigenRequisitionStatus.EX, tenantKey: household.tenant,
    }, { partial: true });
    const account = em.create(Account, {
      accountId: 'legacy-uid', accountName: 'My checking', accountNumber: '•••• 0154', accountOwnerAppuserKey: household.appuser,
      balance: 500, currencyKey: household.currency, isPrivate: true, nordigenRequisitionKey: legacy, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    const oldPayment = await addTransaction(em, household, { account, amount: -20, date: new Date('2026-06-01T12:00:00Z'), status: 'BOOKED' });
    const fresh = await connection(em, household, { accessValidUntil: new Date(Date.now() + 180 * DAY), status: EnableBankingConnectionStatus.LINKED });

    const result = await createInitialEnableBankingAccounts(em, fresh, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'new-uid' }], {
      migration: new Map([['new-uid', { accountKey: account.accountKey, historyThrough: '2026-06-01' }]]),
    });

    expect(result.accountsAdded).toBe(0);
    const accounts = await accountsOf(household);
    expect(accounts.map((row) => row.accountKey)).toEqual([account.accountKey]);
    expect(accounts[0]).toMatchObject({ accountId: 'new-uid', accountName: 'My checking', accountNumber: IBAN, isPrivate: true, legacyBankHistoryThrough: '2026-06-01' });
    expect(accounts[0]?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(fresh.enableBankingConnectionKey);
    expect(accounts[0]?.nordigenRequisitionKey == null).toBe(true);
    expect(await db.em().findOne(Transaction, { accountKey: account })).toHaveProperty('transactionKey', oldPayment.transactionKey);
  });

  it('waits for the household owner to confirm a suggested match and completes only once', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const legacy = em.create(NordigenRequisition, {
      appuserKey: household.appuser, internalReference: 'review', requisitionId: 'legacy-review', status: NordigenRequisitionStatus.EX, tenantKey: household.tenant,
    }, { partial: true });
    const account = em.create(Account, {
      accountId: 'old', accountName: 'Checking', accountNumber: IBAN, accountOwnerAppuserKey: household.appuser,
      currencyKey: household.currency, nordigenRequisitionKey: legacy, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    await addTransaction(em, household, { account, amount: -20, date: new Date('2026-06-01T12:00:00Z'), status: 'BOOKED' });
    const accessValidUntil = new Date(Date.now() + 30 * DAY);
    const fresh = await em.getRepository(EnableBankingConnection).createConnection(household.appuser, household.tenant, null, 'review-state', BANK.name, BANK.country);
    const bankConnectionKey = fresh.bankConnectionKey?.bankConnectionKey;
    if (!bankConnectionKey) throw new Error('Expected a generic bank connection');
    const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };

    expect(await stageLegacyBankMigration(em, fresh, { accessValidUntil, accounts: [{ account_id: { iban: IBAN }, currency: 'EUR', uid: 'new' }], sessionId: 'approved' })).toBe(true);
    expect(await db.em().findOneOrFail(BankConnection, { bankConnectionKey })).toMatchObject({ externalId: 'approved', status: BankConnectionStatus.AUTHORIZED });
    const review = await getLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey);
    expect(review.accounts[0]).toMatchObject({ candidates: [{ accountKey: account.accountKey, historyThrough: '2026-06-01' }], suggestedAccountKey: account.accountKey });
    expect((await accountsOf(household))[0]?.accountId).toBe('old');
    await expect(getLegacyBankMigration(db.em(), { ...scope, appuserKey: scope.appuserKey + 1 }, fresh.enableBankingConnectionKey)).rejects.toThrow();
    await expect(getLegacyBankMigration(db.em(), { ...scope, tenantKey: scope.tenantKey + 1 }, fresh.enableBankingConnectionKey)).rejects.toThrow();
    await expect(completeLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey, [{ action: 'add', candidate: 0 }])).rejects.toThrow('already has GoCardless history');

    const decision = { accountKey: account.accountKey, action: 'link' as const, candidate: 0, historyThrough: '2026-06-02' };
    await addTransaction(em, household, { account, amount: -5, date: new Date('2026-06-02T12:00:00Z'), status: 'BOOKED' });
    await expect(completeLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey, [{ ...decision, historyThrough: '2026-06-01' }])).rejects.toThrow('history changed');
    await expect(completeLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey, [decision])).resolves.toMatchObject({ accountsLinked: 1 });
    expect(await db.em().findOneOrFail(BankConnection, { bankConnectionKey })).toMatchObject({ status: BankConnectionStatus.LINKED });
    await expect(completeLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey, [decision])).resolves.toMatchObject({ accountsLinked: 1 });
    await expect(getLegacyBankMigration(db.em(), scope, fresh.enableBankingConnectionKey)).resolves.toMatchObject({ status: 'linked' });
    expect((await accountsOf(household)).map((row) => row.accountId)).toEqual(['new']);
  });

  it('keeps the old connection while it still holds an account the new consent did not include', async () => {
    const { household, oldConnection } = await householdWithEndedConsent();
    const em = db.em();
    em.create(Account, {
      accountFinancialInstitutionKey: await institution(em),
      accountId: 'savings-uid',
      accountName: 'Savings',
      accountNumber: 'PT50000201239999999999999',
      accountOwnerAppuserKey: household.appuser,
      balance: 0,
      closed: false,
      currencyKey: household.currency,
      enableBankingConnectionKey: oldConnection,
      isPrivate: false,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();

    await reconnect(household, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'new-uid' }]);

    const kept = await db.em().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey });
    expect(kept.deletedAt).toBeFalsy();
  });

  it('creates a separate account for another currency behind the same IBAN', async () => {
    const { account, household } = await householdWithEndedConsent();
    await currencyFor(db.em(), 'USD');

    await reconnect(household, [
      { account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'new-eur' },
      { account_id: { iban: IBAN }, currency: 'USD', name: 'Checking USD', uid: 'new-usd' },
    ]);

    const accounts = await accountsOf(household);
    expect(accounts).toHaveLength(2);
    expect(accounts.find((row) => row.accountKey === account.accountKey)?.accountId).toBe('new-eur');
  });

  it('never takes over an account with the same IBAN that belongs to another household', async () => {
    const { account: neighboursAccount } = await householdWithEndedConsent();
    const em = db.em();
    const household = await seedHousehold(em);

    await reconnect(household, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'my-uid' }]);

    const neighbours = await db.em().findOneOrFail(Account, { accountKey: neighboursAccount.accountKey });
    expect(neighbours.accountId).toBe('old-uid');
    expect(await accountsOf(household)).toHaveLength(1);
  });

  it('does not bring back an account the user removed', async () => {
    const { account, household } = await householdWithEndedConsent();
    const em = db.em();
    const removed = await em.findOneOrFail(Account, { accountKey: account.accountKey });
    removed.deletedAt = new Date();
    await em.flush();

    await reconnect(household, [{ account_id: { iban: IBAN }, currency: 'EUR', name: 'Checking', uid: 'new-uid' }]);

    const stillRemoved = await db.em().findOneOrFail(Account, { accountKey: account.accountKey });
    expect(stillRemoved.deletedAt).toBeInstanceOf(Date);
    expect((await accountsOf(household)).map((row) => row.accountKey)).not.toContain(account.accountKey);
  });
  describe('a card the bank sends without an IBAN', () => {
    const visa = (uid: string, overrides: Record<string, unknown> = {}) => ({ cash_account_type: 'CARD', currency: 'EUR', identification_hash: 'hash-visa', name: 'Visa Classic', uid, ...overrides });

    async function cardsOf(household: Household) {
      return db.em().fork().find(Account, { accountOwnerAppuserKey: household.appuser, deletedAt: null, tenantKey: household.tenant }, { orderBy: { accountKey: 'asc' }, populate: ['accountTypeKey', 'enableBankingConnectionKey'] });
    }

    /** A household with an Enable Banking card linked through the bank's first session. */
    async function householdWithCard(sessionAccounts: unknown[] = [visa('card-old')]) {
      const em = db.em();
      const household = await seedHousehold(em);
      if (!(await em.findOne(AccountType, { description: 'CREDIT_CARD' }))) em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
      await em.flush();
      const { newConnection: oldConnection, result } = await reconnect(household, sessionAccounts);
      return { cards: result.accounts, household, oldConnection };
    }

    /**
     * Cards linked before the link kept Enable Banking's identification hash (no hash stored), on a
     * connection whose consent the bank has ended, unless `live`.
     */
    async function householdWithCardLinkedBefore(names: string[], { live = false } = {}) {
      const { cards, household, oldConnection } = await householdWithCard(names.map((name, index) => visa(`card-old-${index}`, { identification_hash: undefined, name })));
      if (!live) {
        const em = db.em().fork();
        const ended = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey });
        ended.status = EnableBankingConnectionStatus.EXPIRED;
        await em.flush();
      }
      return { cards, household, oldConnection };
    }

    it('reuses the card account and its history under the new uid', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);
      await addTransaction(db.em(), household, { account: card, amount: -20, date: new Date('2026-06-01T12:00:00Z'), enableBankingTransactionId: 'tx-1', status: 'BOOKED' });

      const { newConnection, result } = await reconnect(household, [visa('card-new')], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(0);
      const accounts = await cardsOf(household);
      expect(accounts.map((row) => row.accountKey)).toEqual([card?.accountKey, household.account.accountKey].sort((a, b) => (a ?? 0) - (b ?? 0)));
      const reused = accounts.find((row) => row.accountKey === card?.accountKey);
      expect(reused?.accountId).toBe('card-new');
      expect(reused?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(newConnection.enableBankingConnectionKey);
      expect(await db.em().count(Transaction, { accountKey: card })).toBe(1);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey })).deletedAt).toBeInstanceOf(Date);
    });

    it('reuses the card the user renamed when the bank identifies it with the same hash', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCard();
      const em = db.em().fork();
      const renamed = await em.findOneOrFail(Account, { accountKey: card?.accountKey });
      renamed.accountName = 'My travel card';
      await em.flush();

      const { result } = await reconnect(household, [visa('card-new')], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(0);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-new');
    });

    // Whether it is the same card is the person's call (a card can be renamed): nothing is merged until they answer.
    it('does not merge another card of the same bank into it, asks instead, and keeps the old card as it was', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);

      const { result } = await reconnect(household, [visa('card-new', { identification_hash: 'hash-mastercard', name: 'Mastercard Gold' })], { reconnects: oldConnection });

      expect(result).toMatchObject({ accountsAdded: 0, questionsHeld: 1 });
      const kept = await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey }, { populate: ['enableBankingConnectionKey'] });
      expect(kept.accountId).toBe('card-old-0');
      expect(kept.deletedAt).toBeFalsy();
      expect(kept.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(oldConnection.enableBankingConnectionKey);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey })).deletedAt).toBeFalsy();
    });

    it('does not merge a card of the same name that the bank identifies with another hash', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCard();

      const { result } = await reconnect(household, [visa('card-new', { identification_hash: 'hash-second-visa' })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(1);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-old');
    });

    it('does not merge a card of another currency or one that is not a card', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);
      await currencyFor(db.em(), 'USD');

      const { result } = await reconnect(household, [visa('card-usd', { currency: 'USD', identification_hash: undefined }), visa('current', { cash_account_type: 'CACC', identification_hash: undefined })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(2);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-old-0');
    });

    it('does not guess between two cards of the same name, and asks which one it is instead of adding another', async () => {
      const { cards, household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic', 'Visa Classic']);

      const { result } = await reconnect(household, [visa('card-new', { identification_hash: undefined })], { reconnects: oldConnection });

      expect(result).toMatchObject({ accountsAdded: 0, questionsHeld: 1 });
      const kept = await db.em().fork().find(Account, { accountKey: { $in: cards.map((row) => row.accountKey) } });
      expect(kept.map((row) => row.accountId).sort()).toEqual(['card-old-0', 'card-old-1']);
    });

    it('takes no card by name for a new connection, nor retires the connection the card is on', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);

      const { result } = await reconnect(household, [visa('card-other-login', { identification_hash: undefined })]);

      expect(result).toMatchObject({ accountsAdded: 1, connectionsRetired: 0 });
      const kept = await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey }, { populate: ['enableBankingConnectionKey'] });
      expect(kept.accountId).toBe('card-old-0');
      expect(kept.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(oldConnection.enableBankingConnectionKey);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey })).deletedAt).toBeFalsy();
    });

    it('takes by name a card on the chosen connection while its consent still runs', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic'], { live: true });
      const em = db.em().fork();
      const ending = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey });
      ending.accessValidUntil = new Date(Date.now() + 3 * DAY);
      await em.flush();

      const { result } = await reconnect(household, [visa('card-new', { identification_hash: undefined })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(0);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-new');
    });

    it('does not take by name a card the user closed', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);
      const em = db.em().fork();
      const closed = await em.findOneOrFail(Account, { accountKey: card?.accountKey });
      closed.closed = true;
      await em.flush();

      const { result } = await reconnect(household, [visa('card-new', { identification_hash: undefined })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(1);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-old-0');
    });

    it('does not take a card one session account claims by its uid for another one', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);

      // The bank keeps the card's uid and adds a second card of the same name in the same session.
      const { result } = await reconnect(household, [visa('card-new', { identification_hash: undefined }), visa('card-old-0', { identification_hash: undefined })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(1);
      expect((await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey })).accountId).toBe('card-old-0');
    });

    it('follows a completed renewal chain when a second Reconnect link for the same connection completes, leaving one card and one live connection', async () => {
      const { cards: [card], household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);
      // Another login at the same bank with a card of the same name: must never be touched.
      const { newConnection: otherConnection, result: otherResult } = await reconnect(household, [visa('card-other', { identification_hash: undefined })]);
      const [otherCard] = otherResult.accounts;

      const { newConnection: firstRenewal, result: firstResult } = await reconnect(household, [visa('card-first', { identification_hash: undefined })], { reconnects: oldConnection });
      const { newConnection: secondRenewal, result: secondResult } = await reconnect(household, [visa('card-second', { identification_hash: undefined })], { reconnects: oldConnection });

      expect([firstResult.accountsAdded, secondResult.accountsAdded]).toEqual([0, 0]);
      const reloaded = await db.em().fork().findOneOrFail(Account, { accountKey: card?.accountKey }, { populate: ['enableBankingConnectionKey'] });
      expect(reloaded.accountId).toBe('card-second');
      expect(reloaded.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(secondRenewal.enableBankingConnectionKey);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: oldConnection.enableBankingConnectionKey })).deletedAt).toBeInstanceOf(Date);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: firstRenewal.enableBankingConnectionKey })).deletedAt).toBeInstanceOf(Date);
      expect((await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: secondRenewal.enableBankingConnectionKey })).deletedAt).toBeFalsy();
      const untouched = await db.em().fork().findOneOrFail(Account, { accountKey: otherCard?.accountKey }, { populate: ['enableBankingConnectionKey'] });
      expect(untouched.accountId).toBe('card-other');
      expect(untouched.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(otherConnection.enableBankingConnectionKey);
    });

    it('does not reach an unrelated connection when the renewing connection itself was removed', async () => {
      const { household, oldConnection } = await householdWithCardLinkedBefore(['Visa Classic']);
      const { newConnection: otherConnection, result: otherResult } = await reconnect(household, [visa('card-other', { identification_hash: undefined })]);
      const [otherCard] = otherResult.accounts;
      const { newConnection: firstRenewal } = await reconnect(household, [visa('card-first', { identification_hash: undefined })], { reconnects: oldConnection });
      await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: firstRenewal.enableBankingConnectionKey }, { deletedAt: new Date() });

      const { result } = await reconnect(household, [visa('card-late', { identification_hash: undefined })], { reconnects: oldConnection });

      expect(result.accountsAdded).toBe(1);
      const untouched = await db.em().fork().findOneOrFail(Account, { accountKey: otherCard?.accountKey }, { populate: ['enableBankingConnectionKey'] });
      expect(untouched.accountId).toBe('card-other');
      expect(untouched.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(otherConnection.enableBankingConnectionKey);
    });
  });
});
