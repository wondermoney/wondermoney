import { type EntityManager, type FilterQuery, LockMode } from '@mikro-orm/core';

import { Account } from '@entity/Account';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { ExpenseGroupExpense } from '@entity/ExpenseGroupExpense';
import { ExpenseGroupSettlement } from '@entity/ExpenseGroupSettlement';
import { GoalActivity } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionTag } from '@entity/TransactionTag';
import { roundMoney, toNumber } from '@utils/money';

import { recalculateChainFromAccountBalance } from './balance-chain.service';
import { type DuplicateCandidate, type DuplicateIdKind, type DuplicateMerge, type DuplicateReviewReason, type DuplicateShape, idKindOf, planDuplicateRepair } from './enable-banking-duplicate-plan';
import { TransactionAuditService } from './transaction-audit.service';
import { reconcileTransfers } from './transfer-matching.service';

/**
 * Repairs the Enable Banking duplicates stored before the sync stopped keying rows on
 * `transaction_id`: finds them (`enable-banking-duplicate-plan.ts` holds the rules), reports them per
 * household, and with `apply` leaves one row per transaction. Run by an operator through
 * `database/scripts/repair-enable-banking-duplicates.ts`; there is no job.
 *
 * Applying a group, in one database transaction per account under the account's row lock (the lock
 * bank sync and deletes take):
 *
 * - The kept row takes the sync identity of the booked row the sync keys most stably, when it is
 *   another row (a pending a person categorized): its status, date, ids, bank amounts, and its merchant
 *   and description unless a person set them. The two rows swap ids, so every id the bank may send
 *   still names a row: the kept row's for the transaction, a removed row's for a copy, which stays
 *   removed as a deleted synced row does.
 * - When the kept row has no category and a removed copy has one, that category moves onto it; when a
 *   person marked a removed copy reviewed, the kept row is marked reviewed.
 * - Every other row of the group is soft-deleted. The removed rows were never touched by a person
 *   (otherwise the group is left for a look), so no note, split, tag or link goes with them.
 * - Every change gets an audit entry (`SYSTEM_EDIT` on the kept row, `SOFT_DELETED` on each removed
 *   one, source {@link AUDIT_SOURCE}), with the group's other rows in `flaggedAgainstTransactionKey`.
 * - The running balance chain is rebuilt from the account's stored balance, which is not changed.
 *
 * Then transfer matching runs over the household's affected days. Reads and writes are scoped by
 * household explicitly (the tenant filter is off outside a request).
 */

export const AUDIT_SOURCE = 'enable-banking-duplicate-repair';

export interface DuplicateGroupReport {
  accountKey: number;
  keep: DuplicateRowReport;
  remove: DuplicateRowReport[];
  shape: DuplicateShape;
  /** Why these rows are one transaction, and why this one is kept. */
  why: string;
}

export interface DuplicateReviewReport {
  accountKey: number;
  reason: DuplicateReviewReason;
  rows: DuplicateRowReport[];
}

export interface DuplicateRowReport {
  /** The bank's amount, signed, two decimals. */
  amount: string;
  currency: string;
  date: null | string;
  /** What a person did to the row; empty when nothing. */
  edited: string[];
  hidden: boolean;
  id: DuplicateIdKind;
  status: string;
  transactionKey: number;
}

export interface HouseholdDuplicateReport {
  accountsChecked: number;
  groups: DuplicateGroupReport[];
  review: DuplicateReviewReport[];
  rowsRemoved: number;
  tenantKey: number;
}

interface AccountResult {
  affectedDays: Date[];
  groups: DuplicateGroupReport[];
  review: DuplicateReviewReport[];
}

const SETTLED_OR_PENDING = ['BOOKED', 'PENDING'] as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Rows the planner compares are at most this far apart, so rows further from any look-alike are never read twice. */
const NEIGHBOUR_DAYS = 5;

/** Plans, and with `apply` repairs, every household's accounts, or one household's (`tenantKey`). */
export async function repairEnableBankingDuplicates(em: EntityManager, options: { apply: boolean; tenantKey?: number }): Promise<HouseholdDuplicateReport[]> {
  const accounts = await em.fork().find(Account, { deletedAt: null, tenantKey: options.tenantKey ?? { $ne: null } } as FilterQuery<Account>, { fields: ['accountKey', 'tenantKey'], filters: false, orderBy: { accountKey: 'ASC' } });
  const households = new Map<number, { accountsChecked: number; affectedDays: Date[]; groups: DuplicateGroupReport[]; review: DuplicateReviewReport[] }>();
  for (const account of accounts) {
    const tenantKey = account.tenantKey.tenantKey;
    const household = households.get(tenantKey) ?? { accountsChecked: 0, affectedDays: [], groups: [], review: [] };
    households.set(tenantKey, household);
    // One transaction per account, so a failure leaves every other account as it was.
    const result = await em.fork().transactional((tx) => repairAccount(tx, account.accountKey, tenantKey, options.apply));
    household.accountsChecked += 1;
    household.groups.push(...result.groups);
    household.review.push(...result.review);
    household.affectedDays.push(...result.affectedDays);
  }

  const reports: HouseholdDuplicateReport[] = [];
  for (const [tenantKey, household] of households) {
    if (options.apply && household.affectedDays.length > 0) {
      // A removed row may have been half of a transfer pair, and the kept row may pair now.
      const times = household.affectedDays.map((day) => day.getTime());
      const ranges = [{ from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) }];
      await em.fork().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYSTEM, apply: true, ranges, source: 'transfer-matching', tenantKey }));
    }
    reports.push({ accountsChecked: household.accountsChecked, groups: household.groups, review: household.review, rowsRemoved: household.groups.reduce((sum, group) => sum + group.remove.length, 0), tenantKey });
  }
  return reports;
}

async function applyMerge(em: EntityManager, input: { account: Account; identity: Transaction; keep: Transaction; merge: DuplicateMerge; now: Date; removed: Transaction[]; reviewedByHand: boolean; tenantKey: number }): Promise<void> {
  const { identity, keep, merge, now, removed, tenantKey } = input;
  const accountKey = input.account.accountKey;
  const changes: Record<string, { from: unknown; to: unknown }> = {
    flaggedAgainstTransactionKey: { from: null, to: merge.remove },
    matchedOn: { from: null, to: merge.shape },
    reason: { from: null, to: 'enable_banking_duplicate_kept' },
  };

  if (identity !== keep) {
    const keptId = keep.enableBankingTransactionId; const identityId = identity.enableBankingTransactionId;
    changes['incomingEnableBankingTransactionId'] = { from: keptId ?? null, to: identityId ?? null };
    changes['incomingExternalTransactionId'] = { from: keep.externalTransactionId ?? null, to: identity.externalTransactionId ?? null };
    changes['transactionStatusKey'] = { from: keep.transactionStatusKey?.name ?? null, to: identity.transactionStatusKey?.name ?? null };
    changes['transactionDate'] = { from: keep.transactionDate?.toISOString() ?? null, to: identity.transactionDate?.toISOString() ?? null };
    // The id is unique per account: it is released before the kept row takes it.
    identity.enableBankingTransactionId = null as unknown as string;
    await em.flush();
    keep.enableBankingTransactionId = identityId;
    await em.flush();
    identity.enableBankingTransactionId = keptId;
    [keep.externalTransactionId, identity.externalTransactionId] = [identity.externalTransactionId, keep.externalTransactionId];
    [keep.internalTransactionId, identity.internalTransactionId] = [identity.internalTransactionId, keep.internalTransactionId];
    keep.transactionStatusKey = identity.transactionStatusKey;
    keep.transactionDate = identity.transactionDate;
    keep.originalAmount = identity.originalAmount;
    keep.originalCurrencyKey = identity.originalCurrencyKey;
    keep.settlementExchangeRate = identity.settlementExchangeRate;
    if (keep.editedSettlementAmount == null) {
      Object.assign(keep, { appuserCurrencyExchangeRate: identity.appuserCurrencyExchangeRate, appuserCurrencyKey: identity.appuserCurrencyKey, appuserSettlementAmount: identity.appuserSettlementAmount, fxStatus: identity.fxStatus, settlementAmount: identity.settlementAmount });
    } else {
      keep.uneditedSettlementAmount = identity.uneditedSettlementAmount ?? identity.settlementAmount;
    }
    if (!keep.merchantEditedByUser && identity.transactionMerchantKey) {
      changes['transactionMerchantKey'] = { from: keep.transactionMerchantKey?.transactionMerchantKey ?? null, to: identity.transactionMerchantKey.transactionMerchantKey };
      keep.transactionMerchantKey = identity.transactionMerchantKey;
    }
    if (!keep.descriptionEditedByUser) {
      keep.description = identity.description;
      keep.descriptionDirty = identity.descriptionDirty;
    }
    Object.assign(keep, { appuserCurrencyBalance: null, balance: null });
  }

  // A person marked a copy reviewed: the transaction stays out of the review inbox.
  if (input.reviewedByHand && !keep.reviewed) {
    changes['reviewed'] = { from: false, to: true };
    keep.reviewed = true;
  }
  const movedCategory = await moveCategoryIfMissing(em, keep, [identity, ...removed]);
  if (movedCategory) changes['categoryKey'] = { from: null, to: movedCategory };

  await TransactionAuditService.log(em, { accountKey, actorType: TransactionAuditActorType.SYSTEM, appuserKey: keep.appuserKey?.appuserKey ?? 0, changes, eventType: TransactionAuditEventType.SYSTEM_EDIT, source: AUDIT_SOURCE, tenantKey, transactionKey: keep.transactionKey }, { flush: false });
  for (const row of removed) {
    const balance = row.balance == null ? null : toNumber(row.balance);
    row.deletedAt = now;
    Object.assign(row, { appuserCurrencyBalance: null, balance: null });
    await TransactionAuditService.log(em, {
      accountKey,
      actorType: TransactionAuditActorType.SYSTEM,
      appuserKey: row.appuserKey?.appuserKey ?? keep.appuserKey?.appuserKey ?? 0,
      changes: {
        balance: { from: balance, to: null },
        flaggedAgainstTransactionKey: { from: null, to: merge.keep },
        matchedOn: { from: null, to: merge.shape },
        reason: { from: null, to: 'enable_banking_duplicate_removed' },
        settlementAmount: { from: row.settlementAmount == null ? null : toNumber(row.settlementAmount), to: null },
      },
      eventType: TransactionAuditEventType.SOFT_DELETED,
      source: AUDIT_SOURCE,
      tenantKey,
      transactionKey: row.transactionKey,
    }, { flush: false });
  }
}

async function repairAccount(em: EntityManager, accountKey: number, tenantKey: number, apply: boolean): Promise<AccountResult> {
  const result: AccountResult = { affectedDays: [], groups: [], review: [] };
  const account = await em.findOneOrFail(Account, { accountKey, tenantKey: { tenantKey } }, { filters: false, ...(apply ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {}) });
  const statuses = await em.find(TransactionStatus, { name: { $in: [...SETTLED_OR_PENDING] } });
  if (statuses.length === 0) return result;
  // Hidden rows too: a hidden copy still sits in the running balance chain.
  const live = await em.find(Transaction, {
    accountKey,
    deletedAt: null,
    enableBankingTransactionId: { $ne: null },
    settlementCurrencyKey: { $ne: null },
    tenantKey,
    transactionDate: { $ne: null },
    transactionStatusKey: { $in: statuses },
  } as FilterQuery<Transaction>, { filters: false, orderBy: { transactionKey: 'ASC' }, populate: ['settlementCurrencyKey', 'transactionMerchantKey', 'transactionStatusKey'] });
  const rows = withLookAlikes(live);
  if (rows.length === 0) return result;

  const touches = await touchesOf(em, rows, tenantKey);
  const syncedAt = await syncTimesOf(em, rows, tenantKey);
  const candidates = rows.map((row): DuplicateCandidate => ({
    amount: bankAmountOf(row),
    currencyCode: row.settlementCurrencyKey?.code ?? '',
    day: isoDay(row.transactionDate),
    description: row.descriptionDirty ?? row.description,
    enableBankingTransactionId: row.enableBankingTransactionId ?? '',
    externalTransactionId: row.externalTransactionId,
    hidden: row.hidden,
    merchant: row.transactionMerchantKey?.name,
    status: row.transactionStatusKey?.name === 'PENDING' ? 'PENDING' : 'BOOKED',
    syncedAt: syncedAt.get(row.transactionKey) ?? [],
    touches: touches.get(row.transactionKey) ?? [],
    transactionKey: row.transactionKey,
    updatedAt: row.updatedAt.getTime(),
  }));
  const plan = planDuplicateRepair(candidates);
  const byKey = new Map(rows.map((row) => [row.transactionKey, row]));
  const candidateByKey = new Map(candidates.map((candidate) => [candidate.transactionKey, candidate]));
  const report = (key: number): DuplicateRowReport => {
    const row = byKey.get(key); const candidate = candidateByKey.get(key);
    if (!row || !candidate) throw new Error(`Row ${key} was not read`);
    return { amount: candidate.amount.toFixed(2), currency: candidate.currencyCode, date: candidate.day, edited: candidate.touches, hidden: candidate.hidden, id: idKindOf(candidate), status: candidate.status, transactionKey: key };
  };

  // A row without an owner cannot be audited: its group is reported, never written unaudited.
  const ownerless = plan.merges.filter((merge) => [merge.keep, ...merge.remove].some((key) => !byKey.get(key)?.appuserKey));
  const merges = plan.merges.filter((merge) => !ownerless.includes(merge));
  const review = [...plan.review, ...ownerless.map((merge) => ({ reason: 'no_owner' as const, transactionKeys: [merge.keep, ...merge.remove].sort((a, b) => a - b) }))];
  result.review = review.map((item) => ({ accountKey, reason: item.reason, rows: item.transactionKeys.map(report) }));
  result.groups = merges.map((merge) => ({ accountKey, keep: report(merge.keep), remove: merge.remove.map(report), shape: merge.shape, why: whyOf(merge, candidateByKey) }));
  if (!apply || merges.length === 0) return result;

  const now = new Date();
  for (const merge of merges) {
    const keep = byKey.get(merge.keep); const identity = byKey.get(merge.identityFrom);
    const removed = merge.remove.map((key) => byKey.get(key)).filter((row): row is Transaction => row !== undefined);
    if (!keep || !identity || removed.length !== merge.remove.length) continue;
    for (const row of [keep, ...removed]) if (row.transactionDate) result.affectedDays.push(row.transactionDate);
    const reviewedByHand = merge.remove.some((key) => candidateByKey.get(key)?.touches.includes('reviewed'));
    await applyMerge(em, { account, identity, keep, merge, now, removed, reviewedByHand, tenantKey });
  }
  await em.flush();
  // Tail anchor (no `anchor`): the account's stored balance stays, the rows' running balances follow.
  await recalculateChainFromAccountBalance(em, account);
  await em.flush();
  return result;
}

/** When `keep` has no category and a copy has one (the identity row first), that category moves onto it. Returns the category's key. */
async function moveCategoryIfMissing(em: EntityManager, keep: Transaction, copies: Transaction[]): Promise<null | number> {
  const categories = await em.find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { $in: [keep, ...copies] } }, { filters: false });
  const of = (row: Transaction) => categories.filter((category) => category.transactionKey.transactionKey === row.transactionKey);
  if (of(keep).length > 0) return null;
  const donor = copies.find((row) => row !== keep && of(row).length > 0);
  if (!donor) return null;
  const moving = of(donor);
  for (const category of moving) category.transactionKey = keep;
  keep.categorizationConfidence = donor.categorizationConfidence;
  keep.categorizationReason = donor.categorizationReason;
  keep.processed = donor.processed;
  return moving[0]?.categoryKey.categoryKey ?? null;
}

/** The rows with a look-alike (same currency and bank amount) within the planner's reach; the rest cannot be duplicates. */
function withLookAlikes(rows: Transaction[]): Transaction[] {
  const buckets = new Map<string, Transaction[]>();
  for (const row of rows) {
    const key = `${row.settlementCurrencyKey?.code ?? ''}|${bankAmountOf(row).toFixed(2)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), row]);
  }
  const time = (row: Transaction) => row.transactionDate?.getTime() ?? 0;
  return [...buckets.values()].flatMap((bucket) => bucket.filter((row) => bucket.some((other) => other !== row && Math.abs(time(other) - time(row)) <= (NEIGHBOUR_DAYS + 1) * MS_PER_DAY)));
}

/** The settlement amount the bank sent: a person's edit keeps the bank's in `uneditedSettlementAmount`. */
function bankAmountOf(row: Transaction): number {
  const amount = row.editedSettlementAmount != null && row.uneditedSettlementAmount != null ? row.uneditedSettlementAmount : row.settlementAmount;
  return roundMoney(toNumber(amount ?? 0), 2);
}

function isoDay(date: Date | undefined): string {
  return (date ?? new Date(0)).toISOString().slice(0, 10);
}

/**
 * What a person did to each row: an edit in the audit log, a category chosen by hand, a note, an
 * amount, merchant, description or "Spent by" they set, and anything linked to it.
 */
async function touchesOf(em: EntityManager, rows: Transaction[], tenantKey: number): Promise<Map<number, string[]>> {
  const keys = rows.map((row) => row.transactionKey);
  const touches = new Map<number, Set<string>>();
  const add = (key: number | undefined, label: string) => {
    if (key === undefined) return;
    touches.set(key, (touches.get(key) ?? new Set()).add(label));
  };
  for (const row of rows) {
    if (row.notes?.trim()) add(row.transactionKey, 'notes');
    if (row.editedSettlementAmount != null) add(row.transactionKey, 'amount');
    if (row.merchantEditedByUser) add(row.transactionKey, 'merchant');
    if (row.descriptionEditedByUser) add(row.transactionKey, 'description');
    if (row.attributedAppuserKey || row.attributedToShared) add(row.transactionKey, 'spent_by');
    if (row.transferDestinationAccountKey || row.transferDestinationGoalKey || row.transferDestinationPortfolioKey) add(row.transactionKey, 'transfer_destination');
    if (row.statementDateOverride) add(row.transactionKey, 'statement_date');
    if (row.installmentPlanKey || row.installmentUnlinkedPlanKey) add(row.transactionKey, 'installment');
  }
  const edits = await em.find(TransactionAuditLog, { actorType: TransactionAuditActorType.USER, tenantKey: { tenantKey }, transactionKey: { $in: rows } }, { fields: ['changes', 'transactionKey'] });
  for (const edit of edits) {
    const fields = Object.keys(edit.changes ?? {});
    for (const field of fields.length > 0 ? fields : ['edited']) add(edit.transactionKey.transactionKey, AUDITED_TOUCH[field] ?? 'edited');
  }
  const manual = await em.find(AppuserTransactionCategory, { deletedAt: null, source: { $in: [Source.MANUAL, Source.USER] }, transactionKey: { $in: rows } }, { filters: false });
  for (const category of manual) add(category.transactionKey.transactionKey, 'category');

  const linked = async (entity: new () => object, label: string, field: string, where: Record<string, unknown> = { deletedAt: null }) => {
    const found: object[] = await em.find(entity, { ...where, [field]: { $in: keys } }, { filters: false });
    for (const link of found) add((link as unknown as Record<string, Transaction | undefined>)[field]?.transactionKey, label);
  };
  await linked(TransactionSplit, 'splits', 'transactionKey');
  await linked(TransactionTag, 'tags', 'transactionKey', {});
  await linked(TransactionReimbursement, 'reimbursement', 'expenseTransactionKey');
  await linked(TransactionReimbursement, 'reimbursement', 'reimbursementTransactionKey');
  await linked(ExpenseGroupExpense, 'expense_group', 'transactionKey');
  await linked(ExpenseGroupSettlement, 'expense_group', 'transactionKey');
  await linked(LoanRepaymentLink, 'loan', 'transactionKey');
  await linked(RecurringOccurrence, 'recurring', 'transactionKey');
  await linked(GoalTransactionFunding, 'goal', 'transactionKey', { deletedAt: null, reversedAt: null });
  await linked(GoalActivity, 'goal', 'transactionKey');
  await linked(TransactionAttachment, 'attachment', 'transactionKey');
  return new Map([...touches].map(([key, labels]) => [key, [...labels].sort()]));
}

/** The audited fields a person's edit names, as the report labels them. */
const AUDITED_TOUCH: Record<string, string> = { categoryKey: 'category', hidden: 'hidden', notes: 'notes', reviewed: 'reviewed', splits: 'splits', tagKeys: 'tags' };

/** When a sync wrote each row: when it was created, and each refresh (`DEDUP_SKIPPED`). */
async function syncTimesOf(em: EntityManager, rows: Transaction[], tenantKey: number): Promise<Map<number, number[]>> {
  const times = new Map(rows.map((row) => [row.transactionKey, [row.createdAt.getTime()]]));
  const refreshes = await em.find(TransactionAuditLog, { eventType: TransactionAuditEventType.DEDUP_SKIPPED, tenantKey: { tenantKey }, transactionKey: { $in: rows } }, { fields: ['createdAt', 'transactionKey'] });
  for (const refresh of refreshes) times.get(refresh.transactionKey.transactionKey)?.push(refresh.createdAt.getTime());
  return times;
}

const SHAPE_WHY: Record<DuplicateShape, string> = {
  booked_beside_pending: 'a booked row beside its pending, which was never promoted into it',
  booked_twice: 'one booked transaction stored under more than one id',
  pending_per_transaction_id: 'a pending stored once per transaction_id the bank gave it, beside its booked version',
};

function whyOf(merge: DuplicateMerge, rows: Map<number, DuplicateCandidate>): string {
  const keep = rows.get(merge.keep);
  const reason = keep && keep.touches.length > 0
    ? `kept because it was edited (${keep.touches.join(', ')})`
    : `kept as the booked row the sync keys on its ${(keep ? idKindOf(keep) : 'entry_reference').replace('_', ' ')}`;
  return `${SHAPE_WHY[merge.shape]}: same account, amount, currency and merchant within the pending↔booked window; ${reason}`;
}
