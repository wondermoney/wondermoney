import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addCategory, addMerchant, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Tag } from '@entity/Tag';
import { CategorizationConfidence, FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionTag } from '@entity/TransactionTag';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { EnableBankingProvider } from '@service/bank-providers/enable-banking.provider';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { outstandingPrincipalsOn } from '@service/loan/loan-balance';
import { LoanAdjustmentType, LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { recalculateChainFromAccountBalance } from '@service/transaction/balance-chain.service';
import { AUDIT_SOURCE, repairEnableBankingDuplicates } from '@service/transaction/enable-banking-duplicate-repair.service';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { getRef } from '@utils/em-helpers';
import { toNumber } from '@utils/money';

/*
 * The Enable Banking duplicate repair on a real database: what a dry run reports and leaves alone,
 * what applying it keeps, that a second run finds nothing, that one household's run never reaches
 * another's, and that the next sync neither stores the removed copies again nor loses the kept row.
 */

const ACCOUNT_UID = 'eb-account-dupes';
const HOUR = 60 * 60 * 1000;

function daysAgo(n: number): Date {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() - n);
  return day;
}

describe('repairing Enable Banking duplicates', () => {
  const db = useTestDatabase();

  /** A household whose account is linked to Enable Banking, as the sync stores it. */
  async function linkedHousehold(em: EntityManager) {
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    const connection = em.create(BankConnection, { accessValidUntil: new Date(Date.now() + 90 * 24 * HOUR), appuserKey: household.appuser, externalId: `session-${household.tenant.tenantKey}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, { accessValidUntil: connection.accessValidUntil, appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', bankConnectionKey: connection, sessionId: `session-${household.tenant.tenantKey}`, state: `state-${household.tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    Object.assign(household.account, { accountId: ACCOUNT_UID, bankConnectionKey: connection, enableBankingConnectionKey: enableBanking });
    await em.flush();
    return { connection, enableBanking, household };
  }

  /**
   * What the sync stored before it stopped keying rows on `transaction_id`: the −30 € Pingo Doce
   * purchase pending under `p-0` and `p-1` (one sync each) and booked a day later under its
   * `entry_reference`, each written by its own sync run.
   */
  async function storedBeforeTheFix(em: EntityManager, household: Household) {
    const merchant = await addMerchant(em, household, 'Pingo Doce');
    const legacy = async (id: string, transactionId: string, status: 'BOOKED' | 'PENDING', day: Date, hoursAgo: number) => {
      const row = await addTransaction(em, household, { amount: -30, date: day, enableBankingTransactionId: id, merchant, status });
      Object.assign(row, { createdAt: new Date(Date.now() - hoursAgo * HOUR), descriptionDirty: 'COMPRA 4321 PINGO DOCE LISBOA', externalTransactionId: transactionId });
      await em.flush();
      return row;
    };
    const first = await legacy('p-0', 'p-0', 'PENDING', daysAgo(2), 30);
    const second = await legacy('p-1', 'p-1', 'PENDING', daysAgo(2), 24);
    const booked = await legacy('ER-1', 'b-0', 'BOOKED', daysAgo(1), 18);
    return { booked, first, second };
  }

  /** Every row of the household, deleted ones included. */
  async function rowsOf(household: Household) {
    const rows = await db.em().fork().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionStatusKey'] });
    return rows.map((row) => ({ balance: row.balance ?? null, date: row.transactionDate?.toISOString().slice(0, 10), deleted: Boolean(row.deletedAt), id: row.enableBankingTransactionId ?? null, key: row.transactionKey, status: row.transactionStatusKey?.name, updatedAt: row.updatedAt.toISOString() }));
  }

  it('lists every group in a dry run, with the row it would keep, and changes nothing', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { booked, first, second } = await storedBeforeTheFix(em, household);
    const before = await rowsOf(household);
    const auditsBefore = await db.em().fork().count(TransactionAuditLog, {});

    const reports = await repairEnableBankingDuplicates(db.em().fork(), { apply: false, tenantKey: household.tenant.tenantKey });

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ rowsRemoved: 2, tenantKey: household.tenant.tenantKey });
    expect(reports[0]?.groups).toEqual([expect.objectContaining({
      keep: expect.objectContaining({ amount: '-30.00', currency: 'EUR', id: 'entry_reference', status: 'BOOKED', transactionKey: booked.transactionKey }),
      remove: [expect.objectContaining({ status: 'PENDING', transactionKey: first.transactionKey }), expect.objectContaining({ status: 'PENDING', transactionKey: second.transactionKey })],
      shape: 'pending_per_transaction_id',
      why: expect.any(String),
    })]);
    expect(await rowsOf(household)).toEqual(before);
    expect(await db.em().fork().count(TransactionAuditLog, {})).toBe(auditsBefore);
  });

  it('finds a copy a person dated otherwise, and keeps that date beside the booked one', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { first } = await storedBeforeTheFix(em, household);
    await em.nativeUpdate(Transaction, { transactionKey: first.transactionKey }, { bankTransactionDate: daysAgo(2), transactionDate: daysAgo(20) }, { filters: false });

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report).toMatchObject({ failures: [], rowsRemoved: 2 });
    const live = await db.em().fork().find(Transaction, { deletedAt: null, tenantKey: household.tenant }, { filters: false });
    expect(live).toEqual([expect.objectContaining({ bankTransactionDate: daysAgo(1), enableBankingTransactionId: 'ER-1', transactionDate: daysAgo(20), transactionKey: first.transactionKey })]);
  });

  it('marks a repayment for review when the date it takes from its booked copy no longer fits the loan', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { second } = await storedBeforeTheFix(em, household);
    // On the pending's day the loan owes 30; from the booked copy's day on, the lender says 10.
    const loan = em.create(Loan, { currencyKey: household.currency, name: 'Car', openingBalanceDate: daysAgo(30), openingPrincipalBalance: 30, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    em.create(LoanAdjustment, { amount: 10, createdByAppuserKey: household.appuser, effectiveDate: daysAgo(1), loanKey: loan, tenantKey: household.tenant, type: LoanAdjustmentType.BALANCE_CORRECTION }, { partial: true });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan, paymentDate: daysAgo(2), principalAmount: 30, tenantKey: household.tenant, totalPaymentAmount: 30, transactionKey: second }, { partial: true });
    await em.flush();

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report).toMatchObject({ failures: [], rowsRemoved: 2 });
    const [link] = await db.em().fork().find(LoanRepaymentLink, { loanKey: loan }, { filters: false });
    expect(link).toMatchObject({ needsReview: true, principalAmount: 30, transactionKey: { transactionKey: second.transactionKey } });
    expect((await outstandingPrincipalsOn(db.em().fork(), [loan], daysAgo(1))).get(loan.loanKey)).toBe(10);
  });

  it('counts a repayment it marked for review again when a later merge makes room for it', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const twice = async (name: string, amount: number, day: number) => {
      const merchant = await addMerchant(em, household, name);
      const copy = async (id: string, status: 'BOOKED' | 'PENDING', date: Date, hoursAgo: number) => {
        const row = await addTransaction(em, household, { amount, date, enableBankingTransactionId: id, merchant, status });
        Object.assign(row, { createdAt: new Date(Date.now() - hoursAgo * HOUR), descriptionDirty: `COMPRA 4321 ${name}`, externalTransactionId: id });
        await em.flush();
        return row;
      };
      await copy(`${name}-p0`, 'PENDING', daysAgo(day), 30);
      const kept = await copy(`${name}-p1`, 'PENDING', daysAgo(day), 24);
      await copy(`ER-${name}`, 'BOOKED', daysAgo(day - 1), 18);
      return kept;
    };
    const car = await twice('CAR', -30, 3);
    const extra = await twice('EXTRA', -20, 2);
    // The lender says 30 two days ago. The 20 paid that day moves to the next one, when 20 more was borrowed.
    const loan = em.create(Loan, { currencyKey: household.currency, name: 'Car', openingBalanceDate: daysAgo(30), openingPrincipalBalance: 30, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    em.create(LoanAdjustment, { amount: 30, createdByAppuserKey: household.appuser, effectiveDate: daysAgo(2), loanKey: loan, tenantKey: household.tenant, type: LoanAdjustmentType.BALANCE_CORRECTION }, { partial: true });
    em.create(LoanAdjustment, { amount: 20, createdByAppuserKey: household.appuser, effectiveDate: daysAgo(1), loanKey: loan, tenantKey: household.tenant, type: LoanAdjustmentType.PRINCIPAL_INCREASE }, { partial: true });
    for (const [row, principalAmount, day] of [[car, 30, 3], [extra, 20, 2]] as const) {
      em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: household.appuser, loanKey: loan, paymentDate: daysAgo(day), principalAmount, tenantKey: household.tenant, totalPaymentAmount: principalAmount, transactionKey: row }, { partial: true });
    }
    await em.flush();

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report?.groups.map((group) => group.keep.transactionKey)).toEqual([car.transactionKey, extra.transactionKey]);
    const links = await db.em().fork().find(LoanRepaymentLink, { loanKey: loan }, { filters: false });
    expect(links.map((link) => link.needsReview)).toEqual([false, false]);
    expect((await outstandingPrincipalsOn(db.em().fork(), [loan], daysAgo(0))).get(loan.loanKey)).toBe(0);
  });

  it('keeps the pending a person categorized, with its note, tag and split, as the booked transaction', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { booked, first, second } = await storedBeforeTheFix(em, household);
    const groceries = await addCategory(em, household, 'Groceries');
    const food = await addCategory(em, household, 'Food');
    em.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: groceries, source: Source.USER, transactionKey: second }, { partial: true });
    const tag = em.create(Tag, { color: '#336699', name: 'Holiday', tenantKey: household.tenant }, { partial: true });
    em.create(TransactionTag, { tagKey: tag, tenantKey: household.tenant, transactionKey: second }, { partial: true });
    em.create(TransactionSplit, { amount: -20, categoryKey: groceries, position: 0, tenantKey: household.tenant, transactionKey: second }, { partial: true });
    em.create(TransactionSplit, { amount: -10, categoryKey: food, position: 1, tenantKey: household.tenant, transactionKey: second }, { partial: true });
    second.notes = 'Dinner with friends';
    await em.flush();

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report?.groups.map((group) => [group.keep.transactionKey, group.remove.map((row) => row.transactionKey)])).toEqual([[second.transactionKey, [first.transactionKey, booked.transactionKey]]]);
    const fresh = db.em().fork();
    const kept = await fresh.findOneOrFail(Transaction, { transactionKey: second.transactionKey }, { filters: false, populate: ['transactionStatusKey'] });
    expect(kept).toMatchObject({ enableBankingTransactionId: 'ER-1', externalTransactionId: 'b-0', notes: 'Dinner with friends' });
    expect(kept.deletedAt ?? null).toBeNull();
    expect(kept.transactionStatusKey?.name).toBe('BOOKED');
    expect(kept.transactionDate?.toISOString()).toBe(booked.transactionDate?.toISOString());
    // The account's balance stays the bank's, and the one booked row carries it.
    expect(Number(kept.balance)).toBe(1000);
    expect(await fresh.count(AppuserTransactionCategory, { deletedAt: null, transactionKey: second })).toBe(1);
    expect(await fresh.count(TransactionTag, { transactionKey: second }, { filters: false })).toBe(1);
    expect(await fresh.count(TransactionSplit, { deletedAt: null, transactionKey: second }, { filters: false })).toBe(2);
    const removed = await fresh.find(Transaction, { transactionKey: { $in: [first.transactionKey, booked.transactionKey] } }, { filters: false });
    expect(removed.every((row) => row.deletedAt != null)).toBe(true);
    // The removed booked copy holds the kept row's former id, so no id the bank sends names nothing.
    expect(removed.find((row) => row.transactionKey === booked.transactionKey)?.enableBankingTransactionId).toBe('p-1');

    const audits = await fresh.find(TransactionAuditLog, { source: AUDIT_SOURCE }, { orderBy: { transactionAuditLogKey: 'ASC' } });
    expect(audits.map((audit) => [audit.transactionKey.transactionKey, audit.eventType])).toEqual([
      [second.transactionKey, TransactionAuditEventType.SYSTEM_EDIT],
      [first.transactionKey, TransactionAuditEventType.SOFT_DELETED],
      [booked.transactionKey, TransactionAuditEventType.SOFT_DELETED],
    ]);
    expect(audits[0]?.changes).toMatchObject({ incomingEnableBankingTransactionId: { from: 'p-1', to: 'ER-1' }, transactionStatusKey: { from: 'PENDING', to: 'BOOKED' } });
  });

  it('gives the kept row a removed copy\'s category, and the review a person gave a copy', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { booked, first } = await storedBeforeTheFix(em, household);
    const groceries = await addCategory(em, household, 'Groceries');
    em.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: groceries, source: Source.OPENAI, transactionKey: first }, { partial: true });
    first.reviewed = true;
    await em.flush();
    await TransactionAuditService.log(em, { actorAppuserKey: household.appuser.appuserKey, actorType: TransactionAuditActorType.USER, appuserKey: household.appuser.appuserKey, changes: { reviewed: { from: false, to: true } }, eventType: TransactionAuditEventType.USER_EDIT, source: 'bulk-update', tenantKey: household.tenant.tenantKey, transactionKey: first.transactionKey });

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report?.groups[0]?.keep.transactionKey).toBe(booked.transactionKey);
    const fresh = db.em().fork();
    const categories = await fresh.find(AppuserTransactionCategory, { deletedAt: null }, { filters: false });
    expect(categories.map((category) => category.transactionKey.transactionKey)).toEqual([booked.transactionKey]);
    expect((await fresh.findOneOrFail(Transaction, { transactionKey: booked.transactionKey }, { filters: false })).reviewed).toBe(true);
  });

  it('finds nothing on a second run', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    await storedBeforeTheFix(em, household);

    await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
    const after = await rowsOf(household);
    const [again] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(again).toMatchObject({ groups: [], review: [], rowsRemoved: 0 });
    expect(await rowsOf(household)).toEqual(after);
  });

  it('never reads or changes another household\'s rows', async () => {
    const em = db.em();
    const mine = await linkedHousehold(em);
    const theirs = await linkedHousehold(em);
    await storedBeforeTheFix(em, mine.household);
    await storedBeforeTheFix(em, theirs.household);
    const theirsBefore = await rowsOf(theirs.household);

    const reports = await repairEnableBankingDuplicates(db.em().fork(), { apply: true, tenantKey: mine.household.tenant.tenantKey });

    expect(reports.map((report) => report.tenantKey)).toEqual([mine.household.tenant.tenantKey]);
    expect((await rowsOf(mine.household)).filter((row) => !row.deleted)).toHaveLength(1);
    expect(await rowsOf(theirs.household)).toEqual(theirsBefore);
    expect(await db.em().fork().count(TransactionAuditLog, { source: AUDIT_SOURCE, tenantKey: theirs.household.tenant })).toBe(0);
  });

  it('leaves two identical purchases on different days apart', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const merchant = await addMerchant(em, household, 'Cafe Central');
    for (const [id, day] of [['tx-a', 3], ['tx-b', 2]] as const) {
      const row = await addTransaction(em, household, { amount: -2.5, date: daysAgo(day), enableBankingTransactionId: id, merchant, status: 'BOOKED' });
      row.externalTransactionId = id;
    }
    await em.flush();
    const before = await rowsOf(household);

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report).toMatchObject({ groups: [], review: [], rowsRemoved: 0 });
    expect(await rowsOf(household)).toEqual(before);
  });

  it('reports, and leaves alone, a group with a row nobody owns, which could not be audited', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const { first } = await storedBeforeTheFix(em, household);
    first.appuserKey = undefined;
    await em.flush();
    const before = await rowsOf(household);

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report).toMatchObject({ groups: [], review: [{ reason: 'no_owner' }], rowsRemoved: 0 });
    expect(await rowsOf(household)).toEqual(before);
  });

  /** A booked row stored under a legacy `transaction_id`, written by a sync `hoursAgo`. */
  async function bookedUnder(em: EntityManager, household: Household, input: { account?: Household['account']; amount: number; balance?: number; day: Date; hoursAgo: number; merchant: Awaited<ReturnType<typeof addMerchant>>; transactionId: string; type?: TransactionType }) {
    const row = await addTransaction(em, household, { account: input.account, amount: input.amount, appuserCurrencyBalance: input.balance, date: input.day, enableBankingTransactionId: input.transactionId, merchant: input.merchant, status: 'BOOKED', type: input.type });
    Object.assign(row, { createdAt: new Date(Date.now() - input.hoursAgo * HOUR), externalTransactionId: input.transactionId });
    await em.flush();
    return row;
  }

  it.each([
    ['refreshed after Monday\'s was booked', { createdHoursAgo: 20, refreshed: true, touched: false }],
    ['first written by the sync that booked Monday\'s', { createdHoursAgo: 26 + 1 / 60, refreshed: false, touched: false }],
    ['first written by the sync that booked Monday\'s, with a note', { createdHoursAgo: 26 + 1 / 60, refreshed: false, touched: true }],
  ])('never merges a pending the bank listed beside a booked purchase like it: %s', async (_when, tuesdayInput) => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const merchant = await addMerchant(em, household, 'Cafe Central');
    // Monday's coffee, booked 26 hours ago; Tuesday's coffee, the same price, still pending.
    const monday = await addTransaction(em, household, { amount: -0.8, date: daysAgo(1), enableBankingTransactionId: 'ER-MON', merchant, status: 'BOOKED' });
    Object.assign(monday, { createdAt: new Date(Date.now() - 26 * HOUR), externalTransactionId: 'tx-mon' });
    const tuesday = await addTransaction(em, household, { amount: -0.8, date: daysAgo(2), enableBankingTransactionId: 'enable_banking:tuesday', merchant, status: 'PENDING' });
    Object.assign(tuesday, { createdAt: new Date(Date.now() - tuesdayInput.createdHoursAgo * HOUR), externalTransactionId: 'tx-tue', notes: tuesdayInput.touched ? 'With Ana' : undefined });
    await em.flush();
    if (tuesdayInput.refreshed) await TransactionAuditService.log(em, { accountKey: household.account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: household.appuser.appuserKey, eventType: TransactionAuditEventType.DEDUP_SKIPPED, source: 'account-initial-sync', tenantKey: household.tenant.tenantKey, transactionKey: tuesday.transactionKey });
    const before = await rowsOf(household);

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report).toMatchObject({ groups: [], review: [{ reason: 'pending_listed_beside_booked' }], rowsRemoved: 0 });
    expect(await rowsOf(household)).toEqual(before);
  });

  it('takes a copy out of a balance derived from the chain', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const merchant = await addMerchant(em, household, 'Pingo Doce');
    // The bank sent no balance: the sync derived 940 from a chain that counts the copy.
    Object.assign(household.account, { balance: 940, balanceDerivedAt: new Date() });
    await bookedUnder(em, household, { amount: -30, balance: 970, day: daysAgo(3), hoursAgo: 30, merchant, transactionId: 'tx-v1' });
    await bookedUnder(em, household, { amount: -30, balance: 940, day: daysAgo(3), hoursAgo: 20, merchant, transactionId: 'tx-v2' });

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report?.rowsRemoved).toBe(1);
    const account = await db.em().fork().findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false });
    expect(Number(account.balance)).toBe(970);
    expect((await rowsOf(household)).filter((row) => !row.deleted).map((row) => Number(row.balance))).toEqual([970]);
  });

  it('keeps a derived balance right when the kept row is a pending that replaces two booked copies', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const merchant = await addMerchant(em, household, 'Pingo Doce');
    // Derived 940 from a chain that counts both booked copies; the noted pending is not in the chain.
    Object.assign(household.account, { balance: 940, balanceDerivedAt: new Date() });
    await bookedUnder(em, household, { amount: -30, balance: 970, day: daysAgo(3), hoursAgo: 30, merchant, transactionId: 'tx-v1' });
    await bookedUnder(em, household, { amount: -30, balance: 940, day: daysAgo(3), hoursAgo: 20, merchant, transactionId: 'tx-v2' });
    const pending = await addTransaction(em, household, { amount: -30, date: daysAgo(4), enableBankingTransactionId: 'p-0', merchant, status: 'PENDING' });
    Object.assign(pending, { createdAt: new Date(Date.now() - 40 * HOUR), externalTransactionId: 'p-0', notes: 'Dinner' });
    await em.flush();

    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

    expect(report?.groups.map((group) => group.keep.transactionKey)).toEqual([pending.transactionKey]);
    const account = await db.em().fork().findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false });
    expect(Number(account.balance)).toBe(970);
    expect((await rowsOf(household)).filter((row) => !row.deleted).map((row) => [row.key, Number(row.balance)])).toEqual([[pending.transactionKey, 970]]);
  });

  it.each([['', false], [', on a rerun when the matching after the first run failed', true]])('pairs the kept row with the other side of a transfer its removed copy was paired with%s', async (_when, rerun) => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const types = { DEPOSIT: await type('DEPOSIT'), PAYMENT: await type('PAYMENT'), TRANSFER_IN: await type('TRANSFER_IN'), TRANSFER_OUT: await type('TRANSFER_OUT') };
    const savings = await addAccount(em, household, { name: 'Savings' });
    const merchant = await addMerchant(em, household, 'Own transfer');
    const noted = await bookedUnder(em, household, { amount: -500, day: daysAgo(3), hoursAgo: 30, merchant, transactionId: 'tx-v1', type: types.PAYMENT });
    noted.notes = 'Savings for the car';
    const copy = await bookedUnder(em, household, { amount: -500, day: daysAgo(3), hoursAgo: 20, merchant, transactionId: 'tx-v2', type: types.TRANSFER_OUT });
    const into = await addTransaction(em, household, { account: savings, amount: 500, date: daysAgo(3), enableBankingTransactionId: 'eb-savings-1', status: 'BOOKED', type: types.TRANSFER_IN });
    copy.transferCounterpartKey = into;
    into.transferCounterpartKey = copy;
    await em.flush();

    await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
    if (rerun) {
      // As though the matching after the first run had failed: the pair still names the removed copy.
      await db.em().fork().nativeUpdate(Transaction, { transactionKey: { $in: [noted.transactionKey, into.transactionKey] } }, { transferCounterpartKey: null }, { filters: false });
      await db.em().fork().nativeUpdate(Transaction, { transactionKey: into.transactionKey }, { transferCounterpartKey: copy }, { filters: false });
      await db.em().fork().nativeUpdate(Transaction, { transactionKey: copy.transactionKey }, { transferCounterpartKey: into }, { filters: false });
      await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
    }

    const fresh = db.em().fork();
    const [kept, other] = await Promise.all([noted, into].map((row) => fresh.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false, populate: ['transactionTypeKey'] })));
    expect([kept?.transferCounterpartKey?.transactionKey, kept?.transactionTypeKey?.name]).toEqual([into.transactionKey, 'TRANSFER_OUT']);
    expect([other?.transferCounterpartKey?.transactionKey, other?.transactionTypeKey?.name]).toEqual([noted.transactionKey, 'TRANSFER_IN']);
  });

  describe('then the next sync', () => {
    let feed: Record<string, unknown>[] = [];
    const client = {
      getAccountBalances: () => Promise.resolve({ balances: [] }),
      getAccountTransactions: () => Promise.resolve({ transactions: feed }),
    } as unknown as EnableBankingClient;
    const provider = new EnableBankingProvider({ clientFor: () => client });

    it.each([['the booked row', false], ['a pending a person noted', true]])('stores no copy again and keeps %s booked, while the bank still lists the pending', async (_kept, noted) => {
      const em = db.em();
      const { connection, household } = await linkedHousehold(em);
      const { booked, second } = await storedBeforeTheFix(em, household);
      if (noted) second.notes = 'Split with Ana';
      await em.flush();
      const kept = noted ? second : booked;
      const iso = (date: Date) => date.toISOString().slice(0, 10);
      const pending = { credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA 4321 PINGO DOCE LISBOA'], status: 'PDNG', transaction_amount: { amount: '30.00', currency: 'EUR' }, transaction_id: 'p-2', value_date: iso(daysAgo(2)) };
      const bookedRow = { ...pending, booking_date: iso(daysAgo(1)), entry_reference: 'ER-1', status: 'BOOK', transaction_id: 'b-1' };

      await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
      feed = [pending, bookedRow];
      await accountInitialSyncTransactionService.syncTransactionsForRequisition({
        connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
        fetchWindowDays: 30,
      }, { em: db.em().fork(), provider });

      const live = (await rowsOf(household)).filter((row) => !row.deleted);
      expect(live).toEqual([expect.objectContaining({ date: bookedRow.booking_date, id: 'ER-1', key: kept.transactionKey, status: 'BOOKED' })]);
    });

    it('stores no copy again when the kept row takes a booked identity keyed on the content hash', async () => {
      const em = db.em();
      const { connection, household } = await linkedHousehold(em);
      const iso = (date: Date) => date.toISOString().slice(0, 10);
      const pending = { credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA 4321 PINGO DOCE LISBOA'], status: 'PDNG', transaction_amount: { amount: '30.00', currency: 'EUR' }, transaction_id: 'p-2', value_date: iso(daysAgo(2)) };
      // Booked without an entry_reference: the sync keys it on its content.
      const booked = { ...pending, booking_date: iso(daysAgo(1)), status: 'BOOK', transaction_id: 'b-0' };
      const sync = (rows: Record<string, unknown>[]) => {
        feed = rows;
        return accountInitialSyncTransactionService.syncTransactionsForRequisition({
          connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
          fetchWindowDays: 30,
        }, { em: db.em().fork(), provider });
      };
      await sync([booked]);
      const [hashed] = (await rowsOf(household)).filter((row) => !row.deleted);
      expect(hashed?.id).toMatch(/^enable_banking:/);
      // Two pendings an older sync stored under the transaction_ids it was given, one with a note.
      const merchant = await em.findOneOrFail(TransactionMerchant, { name: 'Pingo Doce' });
      const legacyPending = async (id: string, hoursAgo: number) => {
        const row = await addTransaction(em, household, { amount: -30, date: daysAgo(2), enableBankingTransactionId: id, merchant, status: 'PENDING' });
        Object.assign(row, { createdAt: new Date(Date.now() - hoursAgo * HOUR), descriptionDirty: 'COMPRA 4321 PINGO DOCE LISBOA', externalTransactionId: id });
        await em.flush();
        return row;
      };
      await legacyPending('p-0', 30);
      const noted = await legacyPending('p-1', 24);
      noted.notes = 'Dinner';
      await em.flush();

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
      expect(report?.groups.map((group) => group.keep.transactionKey)).toEqual([noted.transactionKey]);
      await sync([pending, { ...booked, transaction_id: 'b-1' }]);

      const live = (await rowsOf(household)).filter((row) => !row.deleted);
      expect(live).toEqual([expect.objectContaining({ id: hashed?.id, key: noted.transactionKey, status: 'BOOKED' })]);
    });

    it('never merges two synced same-day booked purchases whose entry_reference equals their transaction_id', async () => {
      const em = db.em();
      const { connection, household } = await linkedHousehold(em);
      const day = daysAgo(2).toISOString().slice(0, 10);
      const sync = (rows: Record<string, unknown>[]) => {
        feed = rows;
        return accountInitialSyncTransactionService.syncTransactionsForRequisition({
          connection: { appuserId: household.appuser.appuserKey, bankConnectionKey: connection.bankConnectionKey, externalId: connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: household.tenant.tenantKey },
          fetchWindowDays: 30,
        }, { em: db.em().fork(), provider });
      };
      const coffee = (ref: string) => ({ booking_date: day, credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, entry_reference: ref, remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '1.20', currency: 'EUR' }, transaction_id: ref, value_date: day });

      // Sync each purchase in its own fetch separated in time so there is no sync-time overlap.
      await sync([coffee('REF-1')]);
      const [first] = await db.em().fork().find(Transaction, { tenantKey: household.tenant }, { filters: false });
      if (!first) throw new Error('first coffee not stored');
      await db.em().fork().nativeUpdate(Transaction, { transactionKey: first.transactionKey }, { createdAt: new Date(Date.now() - 6 * HOUR) }, { filters: false });
      await sync([coffee('REF-1'), coffee('REF-2')]);
      // Clear DEDUP_SKIPPED audit entries so the two rows have zero sync-time overlap.
      await db.em().fork().nativeDelete(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED });

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true, tenantKey: household.tenant.tenantKey });

      expect(report).toMatchObject({ groups: [], review: [], rowsRemoved: 0 });
      const stored = await db.em().fork().find(Transaction, { deletedAt: null, tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'ASC' } });
      expect(stored.map((row) => [row.enableBankingTransactionId, row.enableBankingEntryReference, row.externalTransactionId])).toEqual([
        ['REF-1', 'REF-1', 'REF-1'],
        ['REF-2', 'REF-2', 'REF-2'],
      ]);
    });
  });

  it('records enough previous state in its audit entries to undo a merge without a backup', async () => {
    const em = db.em();
    const { household } = await linkedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    const pendingMerchant = await addMerchant(em, household, 'COMPRA 4321 PINGO DOCE LISBOA');
    const bookedMerchant = await addMerchant(em, household, 'Pingo Doce');
    const groceries = await addCategory(em, household, 'Groceries');

    const pending = await addTransaction(em, household, { amount: -30, date: daysAgo(3), enableBankingTransactionId: 'p-0', merchant: pendingMerchant, status: 'PENDING' });
    Object.assign(pending, {
      appuserCurrencyExchangeRate: 1.05,
      appuserCurrencyKey: household.currency,
      appuserSettlementAmount: -31.5,
      balance: null,
      createdAt: new Date(Date.now() - 30 * HOUR),
      description: 'Pending coffee',
      descriptionDirty: 'COMPRA 4321 PINGO DOCE LISBOA',
      externalTransactionId: 'p-0',
      fxStatus: FxStatus.PROVISIONAL,
      internalTransactionId: 'int-pending',
      notes: 'Kept note',
      originalAmount: -32,
      originalCurrencyKey: usd,
      reviewed: false,
      settlementExchangeRate: 0.9375,
    });
    const booked = await addTransaction(em, household, { amount: -30, date: daysAgo(1), enableBankingTransactionId: 'ER-1', merchant: bookedMerchant, status: 'BOOKED' });
    Object.assign(booked, {
      appuserCurrencyExchangeRate: 1,
      appuserCurrencyKey: household.currency,
      appuserSettlementAmount: -30,
      balance: 1000,
      categorizationConfidence: CategorizationConfidence.HIGH,
      categorizationReason: 'rule',
      createdAt: new Date(Date.now() - 18 * HOUR),
      description: 'Booked Pingo Doce',
      descriptionDirty: 'PINGO DOCE',
      enableBankingEntryReference: 'ER-1',
      externalTransactionId: 'b-0',
      fxStatus: FxStatus.EXACT,
      internalTransactionId: 'int-booked',
      originalAmount: -30,
      originalCurrencyKey: household.currency,
      processed: true,
      reviewed: true,
      settlementExchangeRate: 1,
    });
    em.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: groceries, source: Source.OPENAI, transactionKey: booked }, { partial: true });
    em.create(TransactionEnrichment, { idempotencyKey: 'enrich-booked', inputHash: 'hash-1', modelVersion: 'm1', promptVersion: 'p1', status: TransactionEnrichmentStatus.COMPLETED, tenantKey: household.tenant, transactionKey: booked }, { partial: true });
    await em.flush();
    await TransactionAuditService.log(em, { actorAppuserKey: household.appuser.appuserKey, actorType: TransactionAuditActorType.USER, appuserKey: household.appuser.appuserKey, changes: { reviewed: { from: false, to: true } }, eventType: TransactionAuditEventType.USER_EDIT, source: 'bulk-update', tenantKey: household.tenant.tenantKey, transactionKey: booked.transactionKey });

    const snapshot = async () => {
      const fresh = db.em().fork();
      const txns = await fresh.find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['transactionStatusKey'] });
      const cats = await fresh.find(AppuserTransactionCategory, { deletedAt: null }, { filters: false, orderBy: { appuserTransactionCategoryKey: 'ASC' } });
      const enrichments = await fresh.find(TransactionEnrichment, { deletedAt: null }, { filters: false, orderBy: { transactionEnrichmentKey: 'ASC' } });
      const num = (value: null | number | undefined) => (value == null ? null : toNumber(value));
      return {
        categories: cats.map((cat) => [cat.appuserTransactionCategoryKey, cat.transactionKey.transactionKey]),
        enrichments: enrichments.map((enrichment) => [enrichment.transactionEnrichmentKey, enrichment.transactionKey.transactionKey]),
        transactions: txns.map((row) => ({
          appuserCurrencyExchangeRate: num(row.appuserCurrencyExchangeRate),
          appuserCurrencyKey: row.appuserCurrencyKey?.currencyKey ?? null,
          appuserSettlementAmount: num(row.appuserSettlementAmount),
          categorizationConfidence: row.categorizationConfidence ?? null,
          categorizationReason: row.categorizationReason ?? null,
          date: row.transactionDate?.toISOString() ?? null,
          deleted: Boolean(row.deletedAt),
          description: row.description ?? null,
          enableBankingEntryReference: row.enableBankingEntryReference ?? null,
          enableBankingTransactionId: row.enableBankingTransactionId ?? null,
          externalTransactionId: row.externalTransactionId ?? null,
          fxStatus: row.fxStatus ?? null,
          internalTransactionId: row.internalTransactionId ?? null,
          key: row.transactionKey,
          merchantKey: row.transactionMerchantKey?.transactionMerchantKey ?? null,
          notes: row.notes ?? null,
          originalAmount: num(row.originalAmount),
          originalCurrencyKey: row.originalCurrencyKey?.currencyKey ?? null,
          processed: row.processed,
          reviewed: row.reviewed,
          settlementAmount: num(row.settlementAmount),
          settlementExchangeRate: num(row.settlementExchangeRate),
          status: row.transactionStatusKey?.name ?? null,
        })),
      };
    };

    const before = await snapshot();
    const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true, tenantKey: household.tenant.tenantKey });
    expect(report?.groups.map((group) => group.keep.transactionKey)).toEqual([pending.transactionKey]);

    // Undo purely from the TransactionAuditLog rows written by AUDIT_SOURCE.
    const undoEm = db.em().fork();
    const audits = await undoEm.find(TransactionAuditLog, { source: AUDIT_SOURCE, tenantKey: household.tenant }, { orderBy: { transactionAuditLogKey: 'ASC' } });
    const keepAudit = audits.find((audit) => audit.eventType === TransactionAuditEventType.SYSTEM_EDIT);
    const removedAudits = audits.filter((audit) => audit.eventType === TransactionAuditEventType.SOFT_DELETED);
    expect(keepAudit).toBeDefined();
    expect(removedAudits).toHaveLength(1);
    const changes = keepAudit?.changes ?? {};

    const keptRow = await undoEm.findOneOrFail(Transaction, { transactionKey: keepAudit?.transactionKey.transactionKey }, { filters: false });
    const identityKey = changes['identityTransactionKey']?.to as number | undefined;
    const identityRow = identityKey ? await undoEm.findOneOrFail(Transaction, { transactionKey: identityKey }, { filters: false }) : null;

    if (identityRow) {
      // Swap unique enableBankingTransactionId back in two steps.
      const prevKeepId = changes['incomingEnableBankingTransactionId']?.from as null | string;
      const prevIdentityId = changes['incomingEnableBankingTransactionId']?.to as null | string;
      keptRow.enableBankingTransactionId = null as unknown as string;
      await undoEm.flush();
      identityRow.enableBankingTransactionId = prevIdentityId ?? undefined;
      await undoEm.flush();
      keptRow.enableBankingTransactionId = prevKeepId ?? undefined;

      keptRow.enableBankingEntryReference = (changes['incomingEnableBankingEntryReference']?.from as null | string) ?? undefined;
      identityRow.enableBankingEntryReference = (changes['incomingEnableBankingEntryReference']?.to as null | string) ?? undefined;
      keptRow.externalTransactionId = (changes['incomingExternalTransactionId']?.from as null | string) ?? undefined;
      identityRow.externalTransactionId = (changes['incomingExternalTransactionId']?.to as null | string) ?? undefined;
      keptRow.internalTransactionId = (changes['incomingInternalTransactionId']?.from as null | string) ?? undefined;
      identityRow.internalTransactionId = (changes['incomingInternalTransactionId']?.to as null | string) ?? undefined;

      const prevStatusName = changes['transactionStatusKey']?.from as null | string;
      if (prevStatusName) keptRow.transactionStatusKey = await undoEm.findOneOrFail(TransactionStatus, { name: prevStatusName });
      const prevDate = changes['transactionDate']?.from as null | string;
      keptRow.transactionDate = prevDate ? new Date(prevDate) : undefined;
      keptRow.originalAmount = (changes['originalAmount']?.from as null | number) ?? undefined;
      const prevOrigCurrency = changes['originalCurrencyKey']?.from as null | number;
      keptRow.originalCurrencyKey = prevOrigCurrency ? getRef(undoEm, Currency, prevOrigCurrency) : undefined;
      keptRow.settlementExchangeRate = (changes['settlementExchangeRate']?.from as null | number) ?? undefined;
      if ('settlementAmount' in changes) {
        keptRow.settlementAmount = (changes['settlementAmount'].from as null | number) ?? undefined;
        keptRow.appuserSettlementAmount = (changes['appuserSettlementAmount']?.from as null | number) ?? null;
        keptRow.appuserCurrencyExchangeRate = (changes['appuserCurrencyExchangeRate']?.from as null | number) ?? undefined;
        const prevAppCurrency = changes['appuserCurrencyKey']?.from as null | number;
        keptRow.appuserCurrencyKey = prevAppCurrency ? getRef(undoEm, Currency, prevAppCurrency) : undefined;
        keptRow.fxStatus = (changes['fxStatus']?.from as FxStatus | null) ?? null;
      }
      if ('transactionMerchantKey' in changes) {
        const prevMerchant = changes['transactionMerchantKey'].from as null | number;
        keptRow.transactionMerchantKey = prevMerchant ? getRef(undoEm, TransactionMerchant, prevMerchant) : undefined;
      }
      if ('description' in changes) keptRow.description = (changes['description'].from as null | string) ?? undefined;
    }
    if ('reviewed' in changes) keptRow.reviewed = Boolean(changes['reviewed'].from);
    if ('movedCategory' in changes) {
      const moved = changes['movedCategory'].from as { categorizationConfidence: CategorizationConfidence | null; categorizationReason: null | string; donorTransactionKey: number; keys: number[]; processed: boolean };
      const cats = await undoEm.find(AppuserTransactionCategory, { appuserTransactionCategoryKey: { $in: moved.keys } }, { filters: false });
      for (const cat of cats) cat.transactionKey = getRef(undoEm, Transaction, moved.donorTransactionKey);
      keptRow.categorizationConfidence = moved.categorizationConfidence ?? undefined;
      keptRow.categorizationReason = moved.categorizationReason ?? undefined;
      keptRow.processed = moved.processed;
    }
    if ('repointedEnrichments' in changes) {
      const moved = changes['repointedEnrichments'].from as { donorTransactionKey: number; keys: number[] };
      const enrichments = await undoEm.find(TransactionEnrichment, { transactionEnrichmentKey: { $in: moved.keys } }, { filters: false });
      for (const enrichment of enrichments) enrichment.transactionKey = getRef(undoEm, Transaction, moved.donorTransactionKey);
    }
    for (const removedAudit of removedAudits) {
      const removedRow = await undoEm.findOneOrFail(Transaction, { transactionKey: removedAudit.transactionKey.transactionKey }, { filters: false });
      removedRow.deletedAt = undefined;
    }
    await undoEm.flush();
    const account = await undoEm.findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false });
    await recalculateChainFromAccountBalance(undoEm, account);
    await undoEm.flush();

    expect(await snapshot()).toEqual(before);
  });

  describe('a booked row the first sync after a reconnect stored again', () => {
    const OLD = `enable_banking:${'a'.repeat(64)}`;
    const NEW = `enable_banking:${'b'.repeat(64)}`;
    const MINUTE = 60 * 1000;
    const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * MINUTE);

    /** A household whose account moved onto a new connection, started `hoursAgo`: a reconnect. */
    async function reconnectedHousehold(em: EntityManager, hoursAgo = 3) {
      const linked = await linkedHousehold(em);
      const reconnectAt = new Date(Date.now() - hoursAgo * HOUR);
      linked.enableBanking.createdAt = reconnectAt;
      await em.flush();
      const merchant = await addMerchant(em, linked.household, 'Cafe Central');
      return { ...linked, merchant, reconnectAt };
    }

    /** A 2.50 € coffee ten days ago, keyed on a content hash, created by a sync at `createdAt`. */
    async function coffee(em: EntityManager, household: Household, merchant: TransactionMerchant, id: string, createdAt: Date) {
      const row = await addTransaction(em, household, { amount: -2.5, date: daysAgo(10), enableBankingTransactionId: id, merchant, status: 'BOOKED' });
      Object.assign(row, { createdAt, descriptionDirty: 'CAFE CENTRAL LISBOA' });
      await em.flush();
      return row;
    }

    /**
     * The coffee stored before the reconnect, and its copy the first sync after it stored under the new
     * identity, with a payment 25 days ago that sync stored too: its fetch reached back past the coffee.
     */
    async function storedTwice(em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) {
      const old = await coffee(em, input.household, input.merchant, OLD, at(input.reconnectAt, -9 * 24 * 60));
      const copy = await coffee(em, input.household, input.merchant, NEW, at(input.reconnectAt, 2));
      const reach = await addTransaction(em, input.household, { amount: -40, date: daysAgo(25), enableBankingTransactionId: 'ER-REACH', merchant: input.merchant, status: 'BOOKED' });
      reach.createdAt = at(input.reconnectAt, 1);
      await em.flush();
      return { copy, old, reach };
    }

    it('lists it in a dry run as a reconnect copy, with the times that prove it, and changes nothing', async () => {
      const em = db.em();
      const reconnected = await reconnectedHousehold(em);
      const { copy, old } = await storedTwice(em, reconnected);
      const before = await rowsOf(reconnected.household);
      const auditsBefore = await db.em().fork().count(TransactionAuditLog, {});

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: false, tenantKey: reconnected.household.tenant.tenantKey });

      expect(report).toMatchObject({ review: [], rowsRemoved: 1 });
      expect(report?.groups).toEqual([expect.objectContaining({
        keep: expect.objectContaining({ createdAt: copy.createdAt.toISOString(), id: 'content_hash', transactionKey: copy.transactionKey }),
        reconnectAt: reconnected.reconnectAt.toISOString(),
        remove: [expect.objectContaining({ createdAt: old.createdAt.toISOString(), transactionKey: old.transactionKey })],
        shape: 'reconnect_copy',
      })]);
      expect(await rowsOf(reconnected.household)).toEqual(before);
      expect(await db.em().fork().count(TransactionAuditLog, {})).toBe(auditsBefore);
    });

    it('keeps the copy a person noted, under the id the sync gives the transaction now, and finds nothing on a second run', async () => {
      const em = db.em();
      const reconnected = await reconnectedHousehold(em);
      const { copy, old, reach } = await storedTwice(em, reconnected);
      old.notes = 'With Ana';
      await em.flush();

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

      expect(report?.groups.map((group) => [group.shape, group.keep.transactionKey, group.remove.map((row) => row.transactionKey)])).toEqual([['reconnect_copy', old.transactionKey, [copy.transactionKey]]]);
      const rows = await rowsOf(reconnected.household);
      expect(rows.map((row) => [row.key, row.id, row.deleted])).toEqual([[old.transactionKey, NEW, false], [copy.transactionKey, OLD, true], [reach.transactionKey, 'ER-REACH', false]]);
      const audits = await db.em().fork().find(TransactionAuditLog, { source: AUDIT_SOURCE }, { orderBy: { transactionAuditLogKey: 'ASC' } });
      const reconnectAt = reconnected.reconnectAt.toISOString();
      expect(audits.map((audit) => [audit.transactionKey.transactionKey, audit.eventType, audit.changes?.['matchedOn']?.to, audit.changes?.['reconnectAt']?.to])).toEqual([
        [old.transactionKey, TransactionAuditEventType.SYSTEM_EDIT, 'reconnect_copy', reconnectAt],
        [copy.transactionKey, TransactionAuditEventType.SOFT_DELETED, 'reconnect_copy', reconnectAt],
      ]);

      const [again] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
      expect(again).toMatchObject({ groups: [], review: [], rowsRemoved: 0 });
      expect(await rowsOf(reconnected.household)).toEqual(rows);
    });

    it('never merges two identical same-day purchases stored under one identity', async () => {
      const em = db.em();
      const reconnected = await reconnectedHousehold(em);
      await coffee(em, reconnected.household, reconnected.merchant, OLD, at(reconnected.reconnectAt, -9 * 24 * 60));
      await coffee(em, reconnected.household, reconnected.merchant, `${OLD}:1`, at(reconnected.reconnectAt, -9 * 24 * 60));
      const before = await rowsOf(reconnected.household);

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

      expect(report).toMatchObject({ groups: [], review: [], rowsRemoved: 0 });
      expect(await rowsOf(reconnected.household)).toEqual(before);
    });

    it.each([
      ['no reconnect lies between the two rows', async (em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) => {
        input.enableBanking.createdAt = new Date(Date.now() - 30 * 24 * HOUR);
        await em.flush();
      }],
      ['the first sync after the reconnect also stored a second purchase like it', async (em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) => {
        await coffee(em, input.household, input.merchant, `${NEW}:1`, at(input.reconnectAt, 2));
      }],
      ['a sync wrote the older row after the reconnect', async (em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) => {
        const [old] = await em.find(Transaction, { enableBankingTransactionId: OLD }, { filters: false });
        await TransactionAuditService.log(em, { accountKey: input.household.account.accountKey, actorType: TransactionAuditActorType.SYNC, appuserKey: input.household.appuser.appuserKey, eventType: TransactionAuditEventType.DEDUP_SKIPPED, source: 'account-initial-sync', tenantKey: input.household.tenant.tenantKey, transactionKey: old?.transactionKey ?? 0 });
      }],
      ['a row the first sync after the reconnect stored under the newer hash was deleted since', async (em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) => {
        const second = await coffee(em, input.household, input.merchant, `${NEW}:1`, at(input.reconnectAt, 2));
        second.deletedAt = new Date();
        await em.flush();
      }],
      ['the first sync after the reconnect stored nothing more than three days older than the coffee', async (em: EntityManager) => {
        const [reach] = await em.find(Transaction, { enableBankingTransactionId: 'ER-REACH' }, { filters: false });
        if (reach) reach.transactionDate = daysAgo(12);
        await em.flush();
      }],
      ['a later sync, not the first after the reconnect, stored the newer row', async (em: EntityManager, input: Awaited<ReturnType<typeof reconnectedHousehold>>) => {
        const [copy] = await em.find(Transaction, { enableBankingTransactionId: NEW }, { filters: false });
        if (copy) copy.createdAt = at(input.reconnectAt, 90);
        // The first sync after the reconnect stored another purchase, then nothing for over an hour.
        await addTransaction(em, input.household, { amount: -40, date: daysAgo(4), enableBankingTransactionId: 'ER-OTHER', merchant: input.merchant, status: 'BOOKED' }).then((row) => { row.createdAt = at(input.reconnectAt, 1); });
        await em.flush();
      }],
    ])('leaves the two rows for a look when %s', async (_when, arrange) => {
      const em = db.em();
      const reconnected = await reconnectedHousehold(em);
      await storedTwice(em, reconnected);
      await arrange(em, reconnected);
      const before = await rowsOf(reconnected.household);

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });

      expect(report).toMatchObject({ groups: [], review: [expect.objectContaining({ reason: 'rows_unclear' })], rowsRemoved: 0 });
      expect(await rowsOf(reconnected.household)).toEqual(before);
    });

    it('proves the copy by an earlier reconnect of the connection the account is on', async () => {
      const em = db.em();
      const reconnected = await reconnectedHousehold(em, 30);
      const later = em.create(EnableBankingConnection, { accessValidUntil: reconnected.enableBanking.accessValidUntil, appuserKey: reconnected.household.appuser, aspspCountry: 'PT', aspspName: 'Test Bank', reconnectsEnableBankingConnectionKey: reconnected.enableBanking, sessionId: 'session-later', state: 'state-later', status: EnableBankingConnectionStatus.LINKED, tenantKey: reconnected.household.tenant }, { partial: true });
      reconnected.household.account.enableBankingConnectionKey = later;
      await em.flush();
      later.createdAt = new Date(Date.now() - HOUR);
      await em.flush();
      const { copy, old } = await storedTwice(em, reconnected);

      const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: false });

      expect(report?.groups).toEqual([expect.objectContaining({ keep: expect.objectContaining({ transactionKey: copy.transactionKey }), reconnectAt: reconnected.reconnectAt.toISOString(), remove: [expect.objectContaining({ transactionKey: old.transactionKey })], shape: 'reconnect_copy' })]);
    });

    it('never takes a reconnect time from another household\'s connection', async () => {
      const em = db.em();
      const theirs = await reconnectedHousehold(em, 30);
      const mine = await reconnectedHousehold(em, 1);
      // A link no Reconnect could make: the connection this one "renews" is another household's.
      mine.enableBanking.reconnectsEnableBankingConnectionKey = theirs.enableBanking;
      await em.flush();
      await storedTwice(em, { ...mine, reconnectAt: theirs.reconnectAt });

      const reports = await repairEnableBankingDuplicates(db.em().fork(), { apply: false, tenantKey: mine.household.tenant.tenantKey });

      expect(reports[0]).toMatchObject({ groups: [], review: [{ reason: 'rows_unclear' }], rowsRemoved: 0 });
    });

    describe('then the next sync', () => {
      let feed: Record<string, unknown>[] = [];
      const client = {
        getAccountBalances: () => Promise.resolve({ balances: [] }),
        getAccountTransactions: () => Promise.resolve({ transactions: feed }),
      } as unknown as EnableBankingClient;
      const provider = new EnableBankingProvider({ clientFor: () => client });

      it.each([['the copy the sync keys now', false], ['the row a person noted', true]])('stores nothing new and keeps %s', async (_kept, noted) => {
        const em = db.em();
        const reconnected = await reconnectedHousehold(em);
        const day = daysAgo(10).toISOString().slice(0, 10);
        const earlier = daysAgo(25).toISOString().slice(0, 10);
        feed = [
          { booking_date: day, credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, remittance_information: ['CAFE CENTRAL LISBOA'], status: 'BOOK', transaction_amount: { amount: '2.50', currency: 'EUR' }, value_date: day },
          { booking_date: earlier, credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, entry_reference: 'ER-REACH', remittance_information: ['PINGO DOCE'], status: 'BOOK', transaction_amount: { amount: '40.00', currency: 'EUR' }, value_date: earlier },
        ];
        const sync = () => accountInitialSyncTransactionService.syncTransactionsForRequisition({
          connection: { appuserId: reconnected.household.appuser.appuserKey, bankConnectionKey: reconnected.connection.bankConnectionKey, externalId: reconnected.connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: reconnected.household.tenant.tenantKey },
          fetchWindowDays: 30,
        }, { em: db.em().fork(), provider });
        // The first sync after the reconnect stores the coffee under the account's current identity...
        await sync();
        const fresh = db.em().fork();
        const stored = await fresh.find(Transaction, { tenantKey: reconnected.household.tenant }, { filters: false, populate: ['transactionMerchantKey'] });
        for (const row of stored) row.createdAt = at(reconnected.reconnectAt, 2);
        const copy = stored.find((row) => row.enableBankingTransactionId?.startsWith('enable_banking:'));
        if (!copy?.enableBankingTransactionId) throw new Error('the sync stored no hashed row');
        // ...beside the row the account's earlier identity stored, alike in everything stored.
        const old = fresh.create(Transaction, {
          accountKey: copy.accountKey, appuserCurrencyKey: copy.appuserCurrencyKey, appuserKey: copy.appuserKey, appuserSettlementAmount: copy.appuserSettlementAmount, createdAt: at(reconnected.reconnectAt, -9 * 24 * 60),
          description: copy.description, descriptionDirty: copy.descriptionDirty, enableBankingTransactionId: OLD, internalTransactionId: 'internal-old', notes: noted ? 'With Ana' : undefined, originalAmount: copy.originalAmount, originalCurrencyKey: copy.originalCurrencyKey,
          settlementAmount: copy.settlementAmount, settlementCurrencyKey: copy.settlementCurrencyKey, tenantKey: copy.tenantKey, transactionDate: copy.transactionDate, transactionMerchantKey: copy.transactionMerchantKey, transactionStatusKey: copy.transactionStatusKey, transactionTypeKey: copy.transactionTypeKey,
        }, { partial: true });
        await fresh.flush();
        await db.em().fork().nativeDelete(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED });
        const currentId = copy.enableBankingTransactionId;

        const [report] = await repairEnableBankingDuplicates(db.em().fork(), { apply: true });
        expect(report?.groups.map((group) => group.shape)).toEqual(['reconnect_copy']);
        await sync();

        const live = (await rowsOf(reconnected.household)).filter((row) => !row.deleted && row.id !== 'ER-REACH');
        expect(live).toEqual([expect.objectContaining({ id: currentId, key: noted ? old.transactionKey : copy.transactionKey, status: 'BOOKED' })]);
      });
    });
  });
});
