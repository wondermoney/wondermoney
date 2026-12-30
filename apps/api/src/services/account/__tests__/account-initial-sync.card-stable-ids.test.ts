import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import service, { type BankSyncTransaction, buildStableId, enableBankingTransactionIdFor, stableIdentityOf, withStableIdOccurrences } from '@service/account/account-initial-sync-transaction.service';
import { connectionRef as conn, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';

/*
 * A row the bank sends with neither an `entry_reference` nor a `transaction_id` is identified by a
 * hash of its content. Some banks book a card's rows on the day they are read, so a card row's
 * booking date moves on every sync: on a card account the hash reads the day of the purchase
 * (`transaction_date`) instead of the booking and value dates. Every other account keeps the hash
 * its rows were always stored under.
 */

const ACCOUNT_ID = 'acc-card';
/** A card purchase without bank ids, as the bank lists it on the day `bookingDate`. */
const purchase = (overrides: Partial<BankSyncTransaction> = {}): BankSyncTransaction => ({ bookingDate: '2026-11-28', creditDebitIndicator: 'debit', creditorName: 'Example Grocer', remittanceInformationUnstructured: 'COMPRA EXAMPLE GROCER', transactionAmount: { amount: '-42.10', currency: 'EUR' }, transactionDate: '2026-11-25', ...overrides });

// What `purchase()` was stored under before card rows were hashed by the purchase day: its booking
// date (and value date) in the hash. Every id-less row synced so far, card or not, carries such an id.
const BOOKED_1128_ID = 'enable_banking:e4c7b45655cc3bc2fcc7baa2de68f915b608d9a6158eabeea6e66568dc613f37';
// `purchase()`'s identity on a card account: the purchase day, not the booking. Changing it would store
// every id-less card row again on the next sync.
const CARD_ID = 'enable_banking:9a9e86a347a01b4ae295df17e99cb6cf959b9e37bfcc6ce9cf9598e9a689bf5f';
// `purchase({ valueDate })` on any other account: booking and value dates, byte for byte as before.
const NON_CARD_ID = 'enable_banking:3b8931b85a2e480107ff81bd5ca3ef0ab2bd2bf726cba4fbd3441c74a6a99db8';

describe('stable ids of id-less rows on a card account', () => {
  it('keeps the identity of a row on any other account exactly as it was, purchase day or not', () => {
    const row = purchase({ valueDate: '2026-11-27' });
    expect(buildStableId(ACCOUNT_ID, row, 'enable_banking')).toBe(NON_CARD_ID);
    expect(buildStableId(ACCOUNT_ID, row, 'enable_banking', { card: false })).toBe(NON_CARD_ID);
    expect(withStableIdOccurrences(ACCOUNT_ID, [row, row], { card: false }).map((copy) => enableBankingTransactionIdFor(ACCOUNT_ID, copy, { card: false }))).toEqual([NON_CARD_ID, `${NON_CARD_ID}:1`]);
  });

  it('identifies a card row by the day of the purchase, whatever day the bank books it on', () => {
    const ids = [purchase(), purchase({ bookingDate: '2026-11-29' }), purchase({ bookingDate: '2026-11-29', valueDate: '2026-11-30' })].map((row) => buildStableId(ACCOUNT_ID, row, 'enable_banking', { card: true }));
    expect(ids).toEqual([CARD_ID, CARD_ID, CARD_ID]);
  });

  it('keeps the booking-dated identity for a card row that carries no purchase day', () => {
    expect(buildStableId(ACCOUNT_ID, purchase({ transactionDate: undefined }), 'enable_banking', { card: true })).toBe(BOOKED_1128_ID);
  });

  it('still tells apart card purchases that differ in amount, merchant, description or day', () => {
    const ids = [purchase(), purchase({ transactionAmount: { amount: '-42.11', currency: 'EUR' } }), purchase({ creditorName: 'Other Grocer' }), purchase({ remittanceInformationUnstructured: 'COMPRA 2' }), purchase({ transactionDate: '2026-11-26' })].map((row) => buildStableId(ACCOUNT_ID, row, 'enable_banking', { card: true }));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('syncing id-less rows on a card account', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  let testAppuserId = 0;
  let testTenantId = 0;
  /**
   * The identity the sync hashes the linked account's id-less rows with (the account, not its `uid`),
   * and the ids it stores `purchase()` under with it. The `*_ID` constants are the ids rows synced
   * before carry, hashed with the `uid`.
   */
  let accountIdentity = '';
  let ids = { booked1128: '', card: '', nonCard: '' };

  async function linkedHousehold({ card }: { card: boolean }) {
    const em = db.em();
    const household = await seedHousehold(em);
    testAppuserId = household.appuser.appuserKey;
    testTenantId = household.tenant.tenantKey;
    if (!(await em.findOne(TransactionType, { name: 'CARD_PAYMENT' }))) em.create(TransactionType, { displayName: 'Card payment', name: 'CARD_PAYMENT' }, { partial: true });
    const credential = em.create(EnableBankingCredential, { applicationId: `app-${household.appuser.appuserKey}`, appuserKey: household.appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: household.tenant }, { partial: true });
    const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: 'session-1', state: 'state-1', status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await giveBankConnection(em, connection);
    household.account.accountId = ACCOUNT_ID;
    household.account.enableBankingConnectionKey = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey });
    await em.persist(household.account).flush();
    accountIdentity = stableIdentityOf(household.account, true).id;
    ids = {
      booked1128: buildStableId(accountIdentity, purchase(), 'enable_banking', { card: false }),
      card: buildStableId(accountIdentity, purchase(), 'enable_banking', { card: true }),
      nonCard: buildStableId(accountIdentity, purchase({ valueDate: '2026-11-27' }), 'enable_banking', { card: false }),
    };
    if (card) await markCard(household.account);
    return { connection, em, household };
  }

  /** Types the account as a credit card, as the bank's `CARD` or turning on "Credit card account" does. */
  async function markCard(account: Account) {
    const em = db.em();
    const creditCard = (await em.findOne(AccountType, { description: 'CREDIT_CARD' })) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    await em.nativeUpdate(Account, { accountKey: account.accountKey }, { accountTypeKey: creditCard });
  }

  async function sync(connectionKey: number, feed: { booked?: BankSyncTransaction[]; pending?: BankSyncTransaction[] }, { genericIdColumn = false } = {}) {
    const client = { account: () => ({ getTransactions: () => Promise.resolve({ transactions: { booked: feed.booked ?? [], pending: feed.pending ?? [] } }) }) };
    const provider = providerFromClient(client);
    // A provider whose rows are keyed by the generic id column (`nordigenInternalTransactionId`).
    if (genericIdColumn) Object.assign(provider, { transactionIdentity: { column: 'nordigenInternalTransactionId', prefix: 'nordigen' } });
    // A fresh entity manager, as each sync job gets: the account's type is read from the database.
    return service.syncTransactionsForRequisition({ connection: conn(connectionKey, { appuserId: testAppuserId, tenantId: testTenantId }), fetchWindowDays: 3650 }, { em: db.em().fork(), provider });
  }

  const storedRows = async () => (await db.em().fork().find(Transaction, { deletedAt: undefined }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionStatusKey'] }));
  const allRows = async () => (await db.em().fork().find(Transaction, {}, { filters: false, orderBy: { transactionKey: 'ASC' } })).map((row) => ({ deleted: row.deletedAt != null, id: row.enableBankingTransactionId, key: row.transactionKey }));
  const dedupAudits = async (transactionKey: number | undefined) => (await db.em().fork().find(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED, transactionKey: { transactionKey } }, { filters: false })).length;
  const summary = async () => (await storedRows()).map((row) => ({ date: row.transactionDate?.toISOString().slice(0, 10), id: row.enableBankingTransactionId, key: row.transactionKey, status: row.transactionStatusKey?.name }));

  it('stores a card row once when the bank books it again on a later day', async () => {
    const { connection } = await linkedHousehold({ card: true });

    await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-28' })] });
    const result = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' })] });

    expect(result.transactionsCreated).toBe(0);
    expect((await summary()).map(({ date, id, status }) => ({ date, id, status }))).toEqual([{ date: '2026-11-25', id: ids.card, status: 'BOOKED' }]);
  });

  it('matches a card row stored under its booking-dated hash on the first sync after the change, and keeps it through a later booking move', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    const stored = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: BOOKED_1128_ID, status: 'BOOKED' });

    const first = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-28' })] });
    expect(first.transactionsCreated).toBe(0);
    // Re-keyed in place to the card identity, and re-dated by the purchase.
    expect(await summary()).toEqual([{ date: '2026-11-25', id: ids.card, key: stored.transactionKey, status: 'BOOKED' }]);
    const rekeyed = await db.em().fork().find(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED, transactionKey: { transactionKey: stored.transactionKey } }, { filters: false });
    expect(rekeyed.some((audit) => JSON.stringify(audit.changes).includes(ids.card))).toBe(true);

    const next = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-30' })] });
    expect(next.transactionsCreated).toBe(0);
    expect((await summary()).map((row) => row.key)).toEqual([stored.transactionKey]);
  });

  it('matches the rows an account stored before it became a card, and keeps them when their booking moves', async () => {
    const { connection, household } = await linkedHousehold({ card: false });
    await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });
    const [before] = await summary();
    expect(before?.id).toBe(ids.booked1128);

    await markCard(household.account);
    const switched = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });
    const moved = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' })] });

    expect(switched.transactionsCreated + moved.transactionsCreated).toBe(0);
    expect(await summary()).toEqual([{ date: '2026-11-25', id: ids.card, key: before?.key, status: 'BOOKED' }]);
  });

  it('matches the rows a card stored once the account is no longer a card', async () => {
    const { connection, em, household } = await linkedHousehold({ card: false });
    const stored = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-25T00:00:00Z'), enableBankingTransactionId: CARD_ID, status: 'BOOKED' });

    const result = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });

    expect(result.transactionsCreated).toBe(0);
    expect(await summary()).toEqual([{ date: '2026-11-28', id: ids.booked1128, key: stored.transactionKey, status: 'BOOKED' }]);
  });

  it('keeps two identical purchases on one day as two rows, through a booking move', async () => {
    const { connection } = await linkedHousehold({ card: true });

    const first = await sync(connection.enableBankingConnectionKey, { booked: [purchase(), purchase()] });
    const moved = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' }), purchase({ bookingDate: '2026-11-29' })] });

    expect([first.transactionsCreated, moved.transactionsCreated]).toEqual([2, 0]);
    expect((await summary()).map((row) => row.id)).toEqual([ids.card, `${ids.card}:1`]);
  });

  it('matches two identical purchases stored under their booking-dated hashes, one per booking day', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    const bookedFirst = purchase({ bookingDate: '2026-11-27' });
    const bookedSecond = purchase({ bookingDate: '2026-11-28' });
    // Booked on different days, the old hash told them apart with no repeat number.
    const storedIds = [buildStableId(ACCOUNT_ID, bookedFirst, 'enable_banking', { card: false }), BOOKED_1128_ID];
    const stored: Transaction[] = [];
    for (const [index, id] of storedIds.entries()) stored.push(await addTransaction(em, household, { amount: -42.1, date: new Date(`2026-11-2${7 + index}T00:00:00Z`), enableBankingTransactionId: id, status: 'BOOKED' }));

    const result = await sync(connection.enableBankingConnectionKey, { booked: [bookedFirst, bookedSecond] });

    expect(result.transactionsCreated).toBe(0);
    expect((await summary()).map((row) => [row.key, row.id])).toEqual([[stored[0]?.transactionKey, ids.card], [stored[1]?.transactionKey, `${ids.card}:1`]]);
  });

  it('books a pending card row in place, and keeps it one row while the bank lists it as pending and booked', async () => {
    const { connection } = await linkedHousehold({ card: true });
    const hold = purchase({ bookingDate: undefined });

    await sync(connection.enableBankingConnectionKey, { pending: [hold] });
    const [pending] = await summary();
    expect(pending).toMatchObject({ date: '2026-11-25', id: ids.card, status: 'PENDING' });

    const auditsBefore = await dedupAudits(pending?.key);
    const both = await sync(connection.enableBankingConnectionKey, { booked: [purchase()], pending: [hold] });
    // Only the booked row was matched and written: the pending copy, written first, would have set
    // the row back to PENDING and logged a match of its own.
    expect(await dedupAudits(pending?.key)).toBe(auditsBefore + 1);
    const booked = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' })] });
    const auditsBooked = await dedupAudits(pending?.key);
    const bothAgain = await sync(connection.enableBankingConnectionKey, { booked: [purchase()], pending: [hold] });

    expect(await dedupAudits(pending?.key)).toBe(auditsBooked + 1);
    expect([both.transactionsCreated, booked.transactionsCreated, bothAgain.transactionsCreated]).toEqual([0, 0, 0]);
    expect(await summary()).toEqual([{ date: '2026-11-25', id: ids.card, key: pending?.key, status: 'BOOKED' }]);
  });

  it('keeps a card row the user deleted deleted when the bank lists it again under its booking-dated hash', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    const deleted = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: BOOKED_1128_ID, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    await em.flush();

    const first = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });
    const moved = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' })] });

    expect([first.transactionsCreated, moved.transactionsCreated]).toEqual([0, 0]);
    // It takes the card identity, still deleted, so the unique id keeps refusing the insert.
    expect(await allRows()).toEqual([{ deleted: true, id: ids.card, key: deleted.transactionKey }]);
    // Only its id is written: it is not refreshed from the bank like a live row, nor logged as matched.
    const row = await db.em().fork().findOneOrFail(Transaction, { transactionKey: deleted.transactionKey }, { filters: false, populate: ['transactionStatusKey'] });
    expect([row.transactionStatusKey?.name, row.transactionDate?.toISOString().slice(0, 10)]).toEqual(['BOOKED', '2026-11-28']);
    expect(await dedupAudits(deleted.transactionKey)).toBe(0);
  });

  it('keeps a row the user deleted deleted on an account that is not a card, as before', async () => {
    const { connection, em, household } = await linkedHousehold({ card: false });
    const deleted = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: BOOKED_1128_ID, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    await em.flush();

    const result = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });

    expect(result.transactionsCreated).toBe(0);
    expect(await allRows()).toEqual([{ deleted: true, id: ids.booked1128, key: deleted.transactionKey }]);
  });

  it('keeps a row the user deleted while the account was a card deleted once it is not a card', async () => {
    const { connection, em, household } = await linkedHousehold({ card: false });
    const deleted = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-25T00:00:00Z'), enableBankingTransactionId: CARD_ID, status: 'BOOKED' });
    deleted.deletedAt = new Date();
    await em.flush();

    const result = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] });

    expect(result.transactionsCreated).toBe(0);
    expect(await allRows()).toEqual([{ deleted: true, id: ids.booked1128, key: deleted.transactionKey }]);
  });

  it('numbers a card row without a purchase day among the booking-dated twins it was stored with', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    // Booked the same day, one without a purchase day: the booking-dated hash numbered them `H` and `H:1`.
    const first = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: BOOKED_1128_ID, status: 'BOOKED' });
    const second = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), enableBankingTransactionId: `${BOOKED_1128_ID}:1`, status: 'BOOKED' });

    const result = await sync(connection.enableBankingConnectionKey, { booked: [purchase(), purchase({ transactionDate: undefined })] });

    expect(result.transactionsCreated).toBe(0);
    expect((await summary()).map((row) => [row.key, row.id])).toEqual([[first.transactionKey, ids.card], [second.transactionKey, `${ids.booked1128}:1`]]);
  });

  it('keeps a pending card row stored under its booking-dated hash pending, not expired, while the bank still lists it', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    // Old enough that a pending the feed no longer reports would expire.
    const hold = purchase({ bookingDate: undefined, transactionDate: '2026-01-05', valueDate: '2026-01-06' });
    const stored = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-01-06T00:00:00Z'), enableBankingTransactionId: buildStableId(ACCOUNT_ID, hold, 'enable_banking', { card: false }), status: 'PENDING' });

    const result = await sync(connection.enableBankingConnectionKey, { pending: [hold] });

    expect(result.transactionsCreated).toBe(0);
    expect(await summary()).toEqual([{ date: '2026-01-05', id: buildStableId(accountIdentity, hold, 'enable_banking', { card: true }), key: stored.transactionKey, status: 'PENDING' }]);
    const expired = await db.em().fork().find(TransactionAuditLog, { eventType: TransactionAuditEventType.PENDING_EXPIRED, transactionKey: { transactionKey: stored.transactionKey } }, { filters: false });
    expect(expired).toEqual([]);
  });

  it('does the same for a provider keyed by the generic id column: re-keys the booking-dated row, then keeps it through a booking move', async () => {
    const { connection, em, household } = await linkedHousehold({ card: true });
    const stored = await addTransaction(em, household, { amount: -42.1, date: new Date('2026-11-28T00:00:00Z'), status: 'BOOKED' });
    stored.nordigenInternalTransactionId = BOOKED_1128_ID.replace('enable_banking:', 'nordigen:');
    await em.flush();

    const first = await sync(connection.enableBankingConnectionKey, { booked: [purchase()] }, { genericIdColumn: true });
    const moved = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ bookingDate: '2026-11-29' })] }, { genericIdColumn: true });

    expect([first.transactionsCreated, moved.transactionsCreated]).toEqual([0, 0]);
    const rows = await storedRows();
    expect(rows.map((row) => [row.transactionKey, row.nordigenInternalTransactionId])).toEqual([[stored.transactionKey, CARD_ID.replace('enable_banking:', 'nordigen:')]]);
  });

  it('stores a row on an account that is not a card under the hash of its booking and value dates, as before', async () => {
    const { connection } = await linkedHousehold({ card: false });

    const first = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ valueDate: '2026-11-27' })] });
    const again = await sync(connection.enableBankingConnectionKey, { booked: [purchase({ valueDate: '2026-11-27' })] });

    expect([first.transactionsCreated, again.transactionsCreated]).toEqual([1, 0]);
    expect(await summary()).toMatchObject([{ date: '2026-11-28', id: ids.nonCard }]);
  });
});
