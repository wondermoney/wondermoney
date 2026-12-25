import { type EntityManager, type FilterQuery, LockMode } from '@mikro-orm/core';
import { orderBy } from 'lodash-es';

import { Account } from '@entity/Account';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { ExpenseGroupExpense } from '@entity/ExpenseGroupExpense';
import { ExpenseGroupSettlement } from '@entity/ExpenseGroupSettlement';
import { GoalActivity } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { Transaction } from '@entity/Transaction';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import { TransactionAttachmentUpload } from '@entity/TransactionAttachmentUpload';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionEnrichment } from '@entity/TransactionEnrichment';
import { TransactionImportRow } from '@entity/TransactionImportRow';
import { TransactionReimbursement } from '@entity/TransactionReimbursement';
import { TransactionSplit } from '@entity/TransactionSplit';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionTag } from '@entity/TransactionTag';
import { clearReviewThatFits, lockLoansRepaidBy, repaysUnlockedLoan, reviewRepaymentPastBalance } from '@service/loan/loan-balance-guard';
import { liveLoanLinkWhere } from '@service/loan/loan-link';
import { addMoney, roundMoney, sumMoney, toNumber } from '@utils/money';

import { chainAccountAmount, chainAppuserAmount, recalculateChainFromAccountBalance } from './balance-chain.service';
import { contentBase, type DuplicateCandidate, type DuplicateIdKind, type DuplicateMerge, type DuplicateReviewReason, type DuplicateShape, idKindOf, planDuplicateRepair, type ReconnectEvidence, type ReconnectWindow, SEEN_TOGETHER_MS } from './enable-banking-duplicate-plan';
import { TransactionAuditService } from './transaction-audit.service';
import { lockTransactionRows } from './transaction-lock';
import { reconcileTransfers } from './transfer-matching.service';

/**
 * Repairs the Enable Banking duplicates stored before the sync stopped keying rows on
 * `transaction_id`: finds them (`enable-banking-duplicate-plan.ts` holds the rules), reports them per
 * household, and with `apply` leaves one row per transaction. Run by an operator through
 * `database/scripts/repair-enable-banking-duplicates.ts`; there is no job.
 *
 * Applying a group, in one database transaction per account under the account's row lock (the lock
 * deletes and amount edits take; bank sync does not take it, so syncs are paused while it applies):
 *
 * - The kept row takes the sync identity of the booked row the sync keys most stably, when it is
 *   another row (a pending a person categorized): its status, date, ids, bank amounts, and its merchant
 *   and description unless a person set them. The two rows swap ids, so every id the bank may send
 *   still names a row: the kept row's for the transaction, a removed row's for a copy, which stays
 *   removed as a deleted synced row does.
 * - When the kept row has no category and a removed copy has one, that category moves onto it; when a
 *   person marked a removed copy reviewed, the kept row is marked reviewed.
 * - Every other row of the group is soft-deleted. The removed rows hold nothing a person added and no
 *   link (otherwise the group is left for a look). An import row that matched a removed copy, and
 *   the copy's enrichment when the kept row has none, move to the kept row.
 * - Every change gets an audit entry (`SYSTEM_EDIT` on the kept row, `SOFT_DELETED` on each removed
 *   one, source {@link AUDIT_SOURCE}), with the group's other rows in `flaggedAgainstTransactionKey`.
 * - The running balance chain is rebuilt from the account's stored balance, which is not changed. When
 *   that balance was derived from the chain (`balanceDerivedAt`: the bank sent none), it counted the
 *   booked copies: it loses their amounts and gains the kept row's when that row was a pending (it
 *   enters the chain), then the chain is rebuilt back from it.
 *
 * A reconnect copy (`reconnect_copy`) is proven by the account's reconnects ({@link reconnectEvidenceOf}):
 * when the connection the account is on was started, and each one it renews in turn, the last write of
 * the first sync after each (rows it created, rows it refreshed or booked, until a pause longer than
 * {@link SEEN_TOGETHER_MS}) and the oldest day it stored; and by every row on the account stored under
 * each content hash, deleted ones and any status included.
 *
 * Right after an account commits, transfer matching runs over the days of every repair of that account
 * (this run's and earlier runs', from the audit entries), so a run stopped part-way leaves every
 * committed account matched and a rerun redoes a matching that failed. An account that fails is reported and skipped; the
 * others go on. Reads and writes are scoped by household explicitly (the tenant filter is off outside
 * a request).
 */

export const AUDIT_SOURCE = 'enable-banking-duplicate-repair';

export interface DuplicateGroupReport {
  accountKey: number;
  keep: DuplicateRowReport;
  /** A `reconnect_copy`: when the reconnect that splits the copies started, ISO 8601. */
  reconnectAt?: string;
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
  /** When the row was stored, ISO 8601. */
  createdAt?: string;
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
  /** Accounts the run could not finish: nothing of a failed repair was written; a failed transfer matching is redone by the next `--apply` run. */
  failures: { accountKey: number; error: string; step: 'repair' | 'transfer_matching' }[];
  groups: DuplicateGroupReport[];
  review: DuplicateReviewReport[];
  rowsRemoved: number;
  tenantKey: number;
}

interface AccountResult {
  groups: DuplicateGroupReport[];
  review: DuplicateReviewReport[];
}

interface MovedCategoryUndo {
  appuserTransactionCategoryKeys: number[];
  categoryKey: null | number;
  donorTransactionKey: number;
  previousConfidence: null | string;
  previousProcessed: boolean;
  previousReason: null | string;
}

interface RepointedUndo {
  enrichments: null | { donorTransactionKey: number; keys: number[] };
  importRows: { importRowKey: number; transactionKey: number }[];
}

const SETTLED_OR_PENDING = ['BOOKED', 'PENDING'] as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Rows the planner compares are at most this far apart, so rows further from any look-alike are never read twice. */
const NEIGHBOUR_DAYS = 5;
/** How far after a reconnect its first sync is looked for, and how many writes of each kind are read. */
const FIRST_RUN_SCAN_MS = 6 * 60 * 60 * 1000;
const FIRST_RUN_SCAN_ROWS = 20_000;
/** How many connections back a chain of reconnects is followed. */
const MAX_RECONNECTS = 50;

/** Plans, and with `apply` repairs, every household's accounts, or one household's (`tenantKey`). */
export async function repairEnableBankingDuplicates(em: EntityManager, options: { apply: boolean; tenantKey?: number }): Promise<HouseholdDuplicateReport[]> {
  const accounts = await em.fork().find(Account, { deletedAt: null, tenantKey: options.tenantKey ?? { $ne: null } } as FilterQuery<Account>, { fields: ['accountKey', 'tenantKey'], filters: false, orderBy: { accountKey: 'ASC' } });
  const households = new Map<number, HouseholdDuplicateReport>();
  for (const account of accounts) {
    const tenantKey = account.tenantKey.tenantKey;
    const household = households.get(tenantKey) ?? { accountsChecked: 0, failures: [], groups: [], review: [], rowsRemoved: 0, tenantKey };
    households.set(tenantKey, household);
    household.accountsChecked += 1;
    let result: AccountResult;
    try {
      // One transaction per account, so a failure leaves this account as it was and every other one consistent.
      result = await em.fork().transactional((tx) => repairAccount(tx, account.accountKey, tenantKey, options.apply));
    } catch (error) {
      household.failures.push({ accountKey: account.accountKey, error: errorText(error), step: 'repair' });
      continue;
    }
    household.groups.push(...result.groups);
    household.review.push(...result.review);
    household.rowsRemoved += result.groups.reduce((sum, group) => sum + group.remove.length, 0);
    if (!options.apply) continue;
    try {
      // A removed row may have been half of a transfer pair, and the kept row may pair now. The days of
      // every repair of this account so far, this run's and earlier ones', so a rerun redoes a matching
      // an earlier run could not finish. Matching the same days again changes nothing.
      const days = await repairedDaysOf(em.fork(), account.accountKey, tenantKey);
      if (days.length === 0) continue;
      const ranges = days.map((day) => ({ from: day, to: day }));
      await em.fork().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYSTEM, apply: true, ranges, source: 'transfer-matching', tenantKey }));
    } catch (error) {
      household.failures.push({ accountKey: account.accountKey, error: errorText(error), step: 'transfer_matching' });
    }
  }
  return [...households.values()];
}

async function applyMerge(em: EntityManager, input: { account: Account; identity: Transaction; keep: Transaction; merge: DuplicateMerge; removed: Transaction[]; reviewedByHand: boolean; tenantKey: number }): Promise<void> {
  const { identity, keep, merge, removed, tenantKey } = input;
  const accountKey = input.account.accountKey;
  const reconnectAt: Record<string, { from: unknown; to: unknown }> = merge.reconnectAt === undefined ? {} : { reconnectAt: { from: null, to: new Date(merge.reconnectAt).toISOString() } };
  const changes: Record<string, { from: unknown; to: unknown }> = {
    flaggedAgainstTransactionKey: { from: null, to: merge.remove },
    matchedOn: { from: null, to: merge.shape },
    reason: { from: null, to: 'enable_banking_duplicate_kept' },
    ...reconnectAt,
  };

  if (identity !== keep) {
    const keptId = keep.enableBankingTransactionId; const identityId = identity.enableBankingTransactionId;
    changes['identityTransactionKey'] = { from: null, to: identity.transactionKey };
    changes['incomingEnableBankingTransactionId'] = { from: keptId ?? null, to: identityId ?? null };
    changes['incomingEnableBankingEntryReference'] = { from: keep.enableBankingEntryReference ?? null, to: identity.enableBankingEntryReference ?? null };
    changes['incomingExternalTransactionId'] = { from: keep.externalTransactionId ?? null, to: identity.externalTransactionId ?? null };
    changes['incomingInternalTransactionId'] = { from: keep.internalTransactionId ?? null, to: identity.internalTransactionId ?? null };
    changes['transactionStatusKey'] = { from: keep.transactionStatusKey?.name ?? null, to: identity.transactionStatusKey?.name ?? null };
    changes['transactionDate'] = { from: keep.transactionDate?.toISOString() ?? null, to: identity.transactionDate?.toISOString() ?? null };
    changes['originalAmount'] = { from: numOrNull(keep.originalAmount), to: numOrNull(identity.originalAmount) };
    changes['originalCurrencyKey'] = { from: currencyKeyOf(keep.originalCurrencyKey), to: currencyKeyOf(identity.originalCurrencyKey) };
    changes['settlementExchangeRate'] = { from: numOrNull(keep.settlementExchangeRate), to: numOrNull(identity.settlementExchangeRate) };
    changes['balance'] = { from: numOrNull(keep.balance), to: null };
    changes['appuserCurrencyBalance'] = { from: numOrNull(keep.appuserCurrencyBalance), to: null };
    // The id is unique per account: it is released before the kept row takes it.
    identity.enableBankingTransactionId = null as unknown as string;
    await em.flush();
    keep.enableBankingTransactionId = identityId;
    await em.flush();
    identity.enableBankingTransactionId = keptId;
    [keep.enableBankingEntryReference, identity.enableBankingEntryReference] = [identity.enableBankingEntryReference, keep.enableBankingEntryReference];
    [keep.externalTransactionId, identity.externalTransactionId] = [identity.externalTransactionId, keep.externalTransactionId];
    [keep.internalTransactionId, identity.internalTransactionId] = [identity.internalTransactionId, keep.internalTransactionId];
    keep.transactionStatusKey = identity.transactionStatusKey;
    keep.transactionDate = identity.transactionDate;
    keep.originalAmount = identity.originalAmount;
    keep.originalCurrencyKey = identity.originalCurrencyKey;
    keep.settlementExchangeRate = identity.settlementExchangeRate;
    if (keep.editedSettlementAmount == null) {
      changes['settlementAmount'] = { from: numOrNull(keep.settlementAmount), to: numOrNull(identity.settlementAmount) };
      changes['appuserSettlementAmount'] = { from: numOrNull(keep.appuserSettlementAmount), to: numOrNull(identity.appuserSettlementAmount) };
      changes['appuserCurrencyExchangeRate'] = { from: numOrNull(keep.appuserCurrencyExchangeRate), to: numOrNull(identity.appuserCurrencyExchangeRate) };
      changes['appuserCurrencyKey'] = { from: currencyKeyOf(keep.appuserCurrencyKey), to: currencyKeyOf(identity.appuserCurrencyKey) };
      changes['fxStatus'] = { from: keep.fxStatus ?? null, to: identity.fxStatus ?? null };
      Object.assign(keep, { appuserCurrencyExchangeRate: identity.appuserCurrencyExchangeRate, appuserCurrencyKey: identity.appuserCurrencyKey, appuserSettlementAmount: identity.appuserSettlementAmount, fxStatus: identity.fxStatus, settlementAmount: identity.settlementAmount, settlementBasis: identity.settlementBasis });
    } else {
      const nextUnedited = identity.uneditedSettlementAmount ?? identity.settlementAmount;
      changes['uneditedSettlementAmount'] = { from: numOrNull(keep.uneditedSettlementAmount), to: numOrNull(nextUnedited) };
      keep.uneditedSettlementAmount = nextUnedited;
    }
    if (!keep.merchantEditedByUser && identity.transactionMerchantKey) {
      changes['transactionMerchantKey'] = { from: keep.transactionMerchantKey?.transactionMerchantKey ?? null, to: identity.transactionMerchantKey.transactionMerchantKey };
      keep.transactionMerchantKey = identity.transactionMerchantKey;
      // The bank's name for the merchant it now holds, so the next sync knows it as the bank's.
      keep.bankMerchantName = identity.bankMerchantName ?? null;
    }
    if (!keep.descriptionEditedByUser) {
      changes['description'] = { from: keep.description ?? null, to: identity.description ?? null };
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
  if (movedCategory) {
    changes['categoryKey'] = { from: null, to: movedCategory.categoryKey };
    changes['movedCategory'] = {
      from: {
        categorizationConfidence: movedCategory.previousConfidence,
        categorizationReason: movedCategory.previousReason,
        donorTransactionKey: movedCategory.donorTransactionKey,
        keys: movedCategory.appuserTransactionCategoryKeys,
        processed: movedCategory.previousProcessed,
      },
      to: {
        categorizationConfidence: keep.categorizationConfidence ?? null,
        categorizationReason: keep.categorizationReason ?? null,
        processed: keep.processed,
        transactionKey: keep.transactionKey,
      },
    };
  }

  const repointed = await repointToKept(em, keep, [identity, ...removed]);
  if (repointed.importRows.length > 0) changes['repointedImportRows'] = { from: repointed.importRows, to: keep.transactionKey };
  if (repointed.enrichments) changes['repointedEnrichments'] = { from: repointed.enrichments, to: keep.transactionKey };

  await TransactionAuditService.log(em, { accountKey, actorType: TransactionAuditActorType.SYSTEM, appuserKey: keep.appuserKey?.appuserKey ?? 0, changes, eventType: TransactionAuditEventType.SYSTEM_EDIT, source: AUDIT_SOURCE, tenantKey, transactionKey: keep.transactionKey }, { flush: false });
  for (const row of removed) {
    const balance = numOrNull(row.balance);
    await TransactionAuditService.log(em, {
      accountKey,
      actorType: TransactionAuditActorType.SYSTEM,
      appuserKey: row.appuserKey?.appuserKey ?? keep.appuserKey?.appuserKey ?? 0,
      changes: {
        appuserCurrencyBalance: { from: numOrNull(row.appuserCurrencyBalance), to: null },
        balance: { from: balance, to: null },
        flaggedAgainstTransactionKey: { from: null, to: merge.keep },
        matchedOn: { from: null, to: merge.shape },
        reason: { from: null, to: 'enable_banking_duplicate_removed' },
        ...reconnectAt,
        settlementAmount: { from: numOrNull(row.settlementAmount), to: null },
      },
      eventType: TransactionAuditEventType.SOFT_DELETED,
      source: AUDIT_SOURCE,
      tenantKey,
      transactionKey: row.transactionKey,
    }, { flush: false });
  }
}

/** The distinct days of the rows this repair changed on an account, in any run (its audit entries). */
function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : 'Unknown error';
}

async function repairAccount(em: EntityManager, accountKey: number, tenantKey: number, apply: boolean): Promise<AccountResult> {
  const result: AccountResult = { groups: [], review: [] };
  // A kept row that repays a loan takes its booked copy's date and amount: lock the loans first (`transaction-lock.ts`).
  const repaying = apply ? await em.find(LoanRepaymentLink, { ...liveLoanLinkWhere(), transactionKey: { accountKey, tenantKey } } as FilterQuery<LoanRepaymentLink>, { disableIdentityMap: true, fields: ['transactionKey'], filters: false }) : [];
  const loans = await lockLoansRepaidBy(em, tenantKey, ...repaying.map((link) => link.transactionKey.transactionKey));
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
  const { bookedAt, syncedAt } = await syncTimesOf(em, rows, tenantKey);
  const candidates = rows.map((row): DuplicateCandidate => ({
    amount: bankAmountOf(row),
    bookedAt: bookedAt.get(row.transactionKey),
    createdAt: row.createdAt.getTime(),
    currencyCode: row.settlementCurrencyKey?.code ?? '',
    day: isoDay(row.transactionDate),
    description: row.descriptionDirty ?? row.description,
    descriptionDirty: row.descriptionDirty ?? null,
    enableBankingTransactionId: row.enableBankingTransactionId ?? '',
    entryReference: row.enableBankingEntryReference,
    externalTransactionId: row.externalTransactionId,
    hidden: row.hidden,
    merchant: row.transactionMerchantKey?.name,
    status: row.transactionStatusKey?.name === 'PENDING' ? 'PENDING' : 'BOOKED',
    syncedAt: syncedAt.get(row.transactionKey) ?? [],
    touches: touches.get(row.transactionKey) ?? [],
    transactionKey: row.transactionKey,
    updatedAt: row.updatedAt.getTime(),
  }));
  const plan = planDuplicateRepair(candidates, await reconnectEvidenceOf(em, account, tenantKey, rows));
  const byKey = new Map(rows.map((row) => [row.transactionKey, row]));
  const candidateByKey = new Map(candidates.map((candidate) => [candidate.transactionKey, candidate]));
  const report = (key: number): DuplicateRowReport => {
    const row = byKey.get(key); const candidate = candidateByKey.get(key);
    if (!row || !candidate) throw new Error(`Row ${key} was not read`);
    return { amount: candidate.amount.toFixed(2), createdAt: row.createdAt.toISOString(), currency: candidate.currencyCode, date: candidate.day, edited: candidate.touches, hidden: candidate.hidden, id: idKindOf(candidate), status: candidate.status, transactionKey: key };
  };

  // A row without an owner cannot be audited: its group is reported, never written unaudited.
  const ownerless = plan.merges.filter((merge) => [merge.keep, ...merge.remove].some((key) => !byKey.get(key)?.appuserKey));
  const merges = plan.merges.filter((merge) => !ownerless.includes(merge));
  const review = [...plan.review, ...ownerless.map((merge) => ({ reason: 'no_owner' as const, transactionKeys: [merge.keep, ...merge.remove].sort((a, b) => a - b) }))];
  result.review = review.map((item) => ({ accountKey, reason: item.reason, rows: item.transactionKeys.map(report) }));
  result.groups = merges.map((merge) => ({ accountKey, keep: report(merge.keep), ...(merge.reconnectAt === undefined ? {} : { reconnectAt: new Date(merge.reconnectAt).toISOString() }), remove: merge.remove.map(report), shape: merge.shape, why: whyOf(merge, candidateByKey) }));
  if (!apply || merges.length === 0) return result;

  const now = new Date();
  // Before the merges read and move categories, so one the AI or a split is writing is seen.
  await lockTransactionRows(em, tenantKey, merges.flatMap((merge) => [merge.keep, ...merge.remove]));
  const reviews: { date?: Date | null; link: LoanRepaymentLink }[] = [];
  for (const merge of merges) {
    const keep = byKey.get(merge.keep); const identity = byKey.get(merge.identityFrom);
    const removed = merge.remove.map((key) => byKey.get(key)).filter((row): row is Transaction => row !== undefined);
    if (!keep || !identity || removed.length !== merge.remove.length) continue;
    const reviewedByHand = merge.remove.some((key) => candidateByKey.get(key)?.touches.includes('reviewed'));
    if (await repaysUnlockedLoan(em, tenantKey, merge.keep, loans)) throw new Error(`Transaction ${merge.keep} was linked to a loan during the repair: run it again`);
    const marked = await reviewRepaymentPastBalance(em, loans, merge.keep, async () => {
      await applyMerge(em, { account, identity, keep, merge, removed, reviewedByHand, tenantKey });
      await em.flush();
    });
    reviews.push(...marked.map((link) => ({ date: keep.transactionDate, link })));
  }
  const removedKeys = new Set(merges.flatMap((merge) => merge.remove));
  if (account.balanceDerivedAt) {
    // A balance derived from the chain counted the booked copies: it loses them, and gains a kept
    // pending that is now booked. The chain is then rebuilt back from it, as after any sync.
    const inChain = (key: number) => candidateByKey.get(key)?.status === 'BOOKED';
    const entered = merges.map((merge) => byKey.get(merge.keep)).filter((row): row is Transaction => row !== undefined && !inChain(row.transactionKey));
    const left = [...removedKeys].filter(inChain).map((key) => byKey.get(key)).filter((row): row is Transaction => row !== undefined);
    const delta = (amount: (row: Transaction) => null | number | undefined) => {
      const amounts = [...entered.map(amount), ...left.map((row) => { const value = amount(row); return value == null ? value : -toNumber(value); })];
      return amounts.some((value) => value == null) ? null : sumMoney(amounts.map((value) => toNumber(value ?? 0)));
    };
    const balanceDelta = delta(chainAccountAmount);
    if (account.balance != null && balanceDelta != null) account.balance = addMoney(account.balance, balanceDelta);
    const appuserDelta = delta(chainAppuserAmount);
    if (account.appuserCurrencyBalance != null && appuserDelta != null) account.appuserCurrencyBalance = addMoney(account.appuserCurrencyBalance, appuserDelta);
  }
  markRemoved(merges, byKey, now);
  await em.flush();
  // As a sync does: a later merge can make room for a repayment an earlier one marked.
  for (const { link } of orderBy(reviews, [({ date }) => date?.getTime(), ({ link }) => link.transactionKey.transactionKey])) await clearReviewThatFits(em, loans, link);
  // Tail anchor (no `anchor`): the account's stored balance (the bank's, or the derived one just
  // corrected) stays, the rows' running balances follow.
  await recalculateChainFromAccountBalance(em, account);
  await em.flush();
  return result;
}

/**
 * What may prove a reconnect copy among `rows` (`ReconnectEvidence`). The reconnects: the connection the
 * account is on and each one it renews in turn (`reconnectsEnableBankingConnectionKey`), in its household,
 * deleted ones included. A connection is started (`createdAt`) before the link moves the account onto it,
 * so a row created before then was stored under the account's earlier identity. Only the reconnects some
 * of the rows keyed on a content hash were created on either side of are read further. Then, when one
 * is, every row on the account under those rows' hashes.
 */
async function reconnectEvidenceOf(em: EntityManager, account: Account, tenantKey: number, rows: Transaction[]): Promise<ReconnectEvidence> {
  const hashed = rows.filter((row) => row.transactionStatusKey?.name === 'BOOKED' && row.enableBankingTransactionId?.startsWith('enable_banking:'));
  const windows = hashed.length < 2 ? [] : await reconnectWindowsOf(em, account, tenantKey, hashed.map((row) => row.createdAt.getTime()));
  const storedUnderHash = windows.length === 0 ? new Map<string, number[]>() : await storedUnderHashOf(em, account.accountKey, tenantKey, hashed.map((row) => contentBase(row.enableBankingTransactionId ?? '')));
  return { storedUnderHash, windows };
}

/** How many hashes one lookup of the rows stored under them carries. */
const HASH_LOOKUP_CHUNK = 200;

/** The keys of every row on the account stored under each hash (`enable_banking:<hash>` and `<hash>:<n>`), deleted ones and any status included. */
async function storedUnderHashOf(em: EntityManager, accountKey: number, tenantKey: number, hashes: string[]): Promise<Map<string, number[]>> {
  const wanted = [...new Set(hashes)];
  const stored = new Map<string, number[]>(wanted.map((hash) => [hash, []]));
  for (let start = 0; start < wanted.length; start += HASH_LOOKUP_CHUNK) {
    const chunk = wanted.slice(start, start + HASH_LOOKUP_CHUNK);
    const found = await em.find(Transaction, { $or: chunk.map((hash) => ({ enableBankingTransactionId: { $like: `${hash}%` } })), accountKey, tenantKey } as FilterQuery<Transaction>, { disableIdentityMap: true, fields: ['enableBankingTransactionId', 'transactionKey'], filters: false });
    for (const row of found) stored.get(contentBase(row.enableBankingTransactionId ?? ''))?.push(row.transactionKey);
  }
  return stored;
}

/** The reconnects of the account some of the rows created at `created` were created on either side of; see `reconnectEvidenceOf`. */
async function reconnectWindowsOf(em: EntityManager, account: Account, tenantKey: number, created: number[]): Promise<ReconnectWindow[]> {
  const starts: Date[] = [];
  const seen = new Set<number>();
  let key = account.enableBankingConnectionKey?.enableBankingConnectionKey;
  while (key !== undefined && !seen.has(key) && seen.size < MAX_RECONNECTS) {
    seen.add(key);
    const connection = await em.findOne(EnableBankingConnection, { enableBankingConnectionKey: key, tenantKey: { tenantKey } }, { disableIdentityMap: true, fields: ['createdAt', 'reconnectsEnableBankingConnectionKey'], filters: false });
    if (!connection) break;
    starts.push(connection.createdAt);
    key = connection.reconnectsEnableBankingConnectionKey?.enableBankingConnectionKey;
  }
  const windows: ReconnectWindow[] = [];
  for (const start of starts) {
    const at = start.getTime();
    if (!created.some((time) => time < at) || !created.some((time) => time > at)) continue;
    const firstRun = await firstRunOf(em, account.accountKey, tenantKey, start);
    if (firstRun) windows.push({ at, firstRunEnd: firstRun.end, firstRunOldestDay: firstRun.oldestDay });
  }
  return windows;
}

/**
 * The first sync on the account after `start`: its last write (`end`) and the oldest day of the rows it
 * stored (`oldestDay`, how far back its fetch reached). Its writes are its synced rows created, refreshed
 * (`DEDUP_SKIPPED`) or booked (`PENDING_PROMOTED`), from the first one after `start` until a pause
 * longer than {@link SEEN_TOGETHER_MS}. Read up to {@link FIRST_RUN_SCAN_MS} after `start`; a run that
 * goes on longer ends there, which only leaves its later rows unproven. Undefined when it stored nothing.
 */
async function firstRunOf(em: EntityManager, accountKey: number, tenantKey: number, start: Date): Promise<undefined | { end: number; oldestDay: string }> {
  const window = { $gt: start, $lte: new Date(start.getTime() + FIRST_RUN_SCAN_MS) };
  const options = { disableIdentityMap: true, filters: false, limit: FIRST_RUN_SCAN_ROWS, orderBy: { createdAt: 'ASC' } } as const;
  const createdRows = await em.find(Transaction, { accountKey, createdAt: window, enableBankingTransactionId: { $ne: null }, tenantKey } as FilterQuery<Transaction>, { ...options, fields: ['createdAt', 'transactionDate'] });
  const writtenRows = await em.find(TransactionAuditLog, { accountKey: { accountKey }, createdAt: window, eventType: { $in: [TransactionAuditEventType.DEDUP_SKIPPED, TransactionAuditEventType.PENDING_PROMOTED] }, tenantKey: { tenantKey } }, { ...options, fields: ['createdAt'] });
  // A list cut short by the limit is whole only up to its last write.
  const bound = Math.min(...[createdRows, writtenRows].filter((list) => list.length === FIRST_RUN_SCAN_ROWS).map((list) => list.at(-1)?.createdAt.getTime() ?? Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  const times = [...createdRows, ...writtenRows].map((row) => row.createdAt.getTime()).filter((time) => time <= bound).sort((a, b) => a - b);
  let end = times[0];
  if (end === undefined) return undefined;
  for (const time of times) {
    if (time - end > SEEN_TOGETHER_MS) break;
    end = time;
  }
  const last = end;
  const days = createdRows.filter((row) => row.createdAt.getTime() <= last && row.transactionDate).map((row) => isoDay(row.transactionDate)).sort();
  const [oldestDay] = days;
  return oldestDay === undefined ? undefined : { end, oldestDay };
}

async function repairedDaysOf(em: EntityManager, accountKey: number, tenantKey: number): Promise<Date[]> {
  const entries = await em.find(TransactionAuditLog, { accountKey: { accountKey }, source: AUDIT_SOURCE, tenantKey: { tenantKey } }, { fields: ['transactionKey'] });
  if (entries.length === 0) return [];
  const rows = await em.find(Transaction, { tenantKey: { tenantKey }, transactionDate: { $ne: null }, transactionKey: { $in: [...new Set(entries.map((entry) => entry.transactionKey.transactionKey))] } }, { fields: ['transactionDate'], filters: false });
  const days = new Set(rows.map((row) => isoDay(row.transactionDate)));
  return [...days].sort().map((day) => new Date(`${day}T00:00:00.000Z`));
}

/** Soft-deletes the removed rows of every group (their audit entries are already written). */
function currencyKeyOf(currency: null | undefined | { currencyKey?: number }): null | number {
  return currency?.currencyKey ?? null;
}

function markRemoved(merges: DuplicateMerge[], byKey: Map<number, Transaction>, now: Date): void {
  for (const key of merges.flatMap((merge) => merge.remove)) {
    const row = byKey.get(key);
    if (!row) continue;
    row.deletedAt = now;
    Object.assign(row, { appuserCurrencyBalance: null, balance: null });
  }
}

function numOrNull(value: null | number | undefined): null | number {
  return value == null ? null : toNumber(value);
}

/**
 * What points at a removed copy without being a person's link moves to the kept row: an import row
 * that matched it (so the import still says the line is already there), and its enrichment when the
 * kept row has none. Returns the moved keys and their previous owners so the merge can be undone.
 */
async function repointToKept(em: EntityManager, keep: Transaction, copies: Transaction[]): Promise<RepointedUndo> {
  const removed = copies.filter((row) => row !== keep);
  if (removed.length === 0) return { enrichments: null, importRows: [] };
  const imports = await em.find(TransactionImportRow, { matchedTransactionKey: { $in: removed } }, { filters: false });
  const importRows: { importRowKey: number; transactionKey: number }[] = [];
  for (const row of imports) {
    const previousKey = row.matchedTransactionKey?.transactionKey;
    if (previousKey !== undefined) importRows.push({ importRowKey: row.transactionImportRowKey, transactionKey: previousKey });
    row.matchedTransactionKey = keep;
  }
  const enrichments = await em.find(TransactionEnrichment, { deletedAt: null, transactionKey: { $in: [keep, ...removed] } }, { filters: false });
  if (enrichments.some((enrichment) => enrichment.transactionKey.transactionKey === keep.transactionKey)) return { enrichments: null, importRows };
  const donor = removed.find((row) => enrichments.some((enrichment) => enrichment.transactionKey.transactionKey === row.transactionKey));
  if (!donor) return { enrichments: null, importRows };
  const movedEnrichmentKeys: number[] = [];
  for (const enrichment of enrichments) {
    if (enrichment.transactionKey.transactionKey === donor.transactionKey) {
      movedEnrichmentKeys.push(enrichment.transactionEnrichmentKey);
      enrichment.transactionKey = keep;
    }
  }
  return {
    enrichments: movedEnrichmentKeys.length > 0 ? { donorTransactionKey: donor.transactionKey, keys: movedEnrichmentKeys } : null,
    importRows,
  };
}

/** When `keep` has no category and a copy has one (the identity row first), that category moves onto it. Returns undo metadata. */
async function moveCategoryIfMissing(em: EntityManager, keep: Transaction, copies: Transaction[]): Promise<MovedCategoryUndo | null> {
  const categories = await em.find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { $in: [keep, ...copies] } }, { filters: false });
  const of = (row: Transaction) => categories.filter((category) => category.transactionKey.transactionKey === row.transactionKey);
  if (of(keep).length > 0) return null;
  const donor = copies.find((row) => row !== keep && of(row).length > 0);
  if (!donor) return null;
  const moving = of(donor);
  const previousConfidence = keep.categorizationConfidence ?? null;
  const previousReason = keep.categorizationReason ?? null;
  const previousProcessed = keep.processed;
  for (const category of moving) category.transactionKey = keep;
  keep.categorizationConfidence = donor.categorizationConfidence;
  keep.categorizationReason = donor.categorizationReason;
  keep.processed = donor.processed;
  return {
    appuserTransactionCategoryKeys: moving.map((category) => category.appuserTransactionCategoryKey),
    categoryKey: moving[0]?.categoryKey.categoryKey ?? null,
    donorTransactionKey: donor.transactionKey,
    previousConfidence,
    previousProcessed,
    previousReason,
  };
}

/**
 * The rows within the planner's reach of a look-alike, the rest cannot be duplicates: the same
 * currency and bank amount, or a pending and a booked row of the same currency and sign whose amounts
 * are within the loose margin (a pending that may have settled at another amount).
 */
function withLookAlikes(rows: Transaction[]): Transaction[] {
  const near = (a: Transaction, b: Transaction) => Math.abs((a.transactionDate?.getTime() ?? 0) - (b.transactionDate?.getTime() ?? 0)) <= (NEIGHBOUR_DAYS + 1) * MS_PER_DAY;
  const currency = (row: Transaction) => row.settlementCurrencyKey?.code ?? '';
  const pending = (row: Transaction) => row.transactionStatusKey?.name === 'PENDING';
  const alike = (a: Transaction, b: Transaction) => {
    const left = bankAmountOf(a); const right = bankAmountOf(b);
    if (left === right) return true;
    if (pending(a) === pending(b) || Math.sign(left) !== Math.sign(right)) return false;
    const pendingAmount = pending(a) ? left : right;
    return Math.abs(left - right) <= Math.max(Math.abs(pendingAmount) * 0.2, 1);
  };
  const byCurrency = new Map<string, Transaction[]>();
  for (const row of rows) byCurrency.set(currency(row), [...(byCurrency.get(currency(row)) ?? []), row]);
  const kept = new Set<Transaction>();
  // Each currency's rows by date; a row is compared only with the later rows within reach of it.
  for (const group of byCurrency.values()) {
    const sorted = [...group].sort((a, b) => (a.transactionDate?.getTime() ?? 0) - (b.transactionDate?.getTime() ?? 0));
    sorted.forEach((row, index) => {
      for (let next = index + 1; next < sorted.length; next += 1) {
        const other = sorted[next];
        if (!other || !near(row, other)) break;
        if (alike(row, other)) kept.add(row).add(other);
      }
    });
  }
  return rows.filter((row) => kept.has(row));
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
  // An upload issued for the row and not confirmed yet: a person is attaching a file to it.
  await linked(TransactionAttachmentUpload, 'attachment', 'transactionKey', {});
  return new Map([...touches].map(([key, labels]) => [key, [...labels].sort()]));
}

/** The audited fields a person's edit names, as the report labels them. */
const AUDITED_TOUCH: Record<string, string> = { categoryKey: 'category', hidden: 'hidden', notes: 'notes', reviewed: 'reviewed', splits: 'splits', tagKeys: 'tags' };

/**
 * When a sync wrote each row (when it was created, and each refresh: `DEDUP_SKIPPED`), and when each
 * booked row became booked: its last promotion from a pending (`PENDING_PROMOTED`), else its creation.
 */
async function syncTimesOf(em: EntityManager, rows: Transaction[], tenantKey: number): Promise<{ bookedAt: Map<number, number>; syncedAt: Map<number, number[]> }> {
  const syncedAt = new Map(rows.map((row) => [row.transactionKey, [row.createdAt.getTime()]]));
  const bookedAt = new Map(rows.filter((row) => row.transactionStatusKey?.name === 'BOOKED').map((row) => [row.transactionKey, row.createdAt.getTime()]));
  const entries = await em.find(TransactionAuditLog, { eventType: { $in: [TransactionAuditEventType.DEDUP_SKIPPED, TransactionAuditEventType.PENDING_PROMOTED] }, tenantKey: { tenantKey }, transactionKey: { $in: rows } }, { fields: ['createdAt', 'eventType', 'transactionKey'] });
  for (const entry of entries) {
    const key = entry.transactionKey.transactionKey; const at = entry.createdAt.getTime();
    if (entry.eventType === TransactionAuditEventType.DEDUP_SKIPPED) syncedAt.get(key)?.push(at);
    else if (bookedAt.has(key)) bookedAt.set(key, Math.max(bookedAt.get(key) ?? 0, at));
  }
  return { bookedAt, syncedAt };
}

const SHAPE_WHY: Record<DuplicateShape, string> = {
  booked_beside_pending: 'a booked row beside its pending, which was never promoted into it',
  booked_twice: 'one booked transaction stored under more than one id',
  pending_per_transaction_id: 'a pending stored once per transaction_id the bank gave it, beside its booked version',
  reconnect_copy: 'one booked transaction stored again by the first sync after a reconnect, under a hash of the account\'s new identity',
};

function whyOf(merge: DuplicateMerge, rows: Map<number, DuplicateCandidate>): string {
  const keep = rows.get(merge.keep);
  const reason = keep && keep.touches.length > 0
    ? `kept because it holds a person's changes or links (${keep.touches.join(', ')})`
    : `kept as the booked row the sync keys on its ${(keep ? idKindOf(keep) : 'entry_reference').replace('_', ' ')}`;
  const alike = merge.reconnectAt === undefined
    ? 'same account, amount, currency and merchant within the pending↔booked window'
    : `same account, day, amount, currency, merchant and bank text; the older stored before the reconnect started at ${new Date(merge.reconnectAt).toISOString()} and not written by a sync since, the newer stored by the first sync after it`;
  return `${SHAPE_WHY[merge.shape]}: ${alike}; ${reason}`;
}
