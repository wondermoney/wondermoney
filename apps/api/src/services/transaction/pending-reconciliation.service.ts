/**
 * Account-level pending→posted reconciliation planner.
 *
 * Given the booked rows arriving in a sync and the account's currently-stored PENDING rows, decide
 * which pending each booked row would promote. Each pending can be claimed at most once, so two
 * identical booked rows never both promote the same pending. Ambiguous booked rows (more than one
 * candidate pending) are left alone — we never guess with money.
 *
 * The planner runs the exact pass over every booked row before the loose pass, so a loose match can
 * never take a pending a later booked row would have matched exactly. Each planned promotion carries
 * the pass that found it and the amount difference, for the audit trail.
 *
 * A booked row may carry a fallback date: another date a stored pending of it may have been dated
 * with (a credit card's row, now dated by the purchase, whose pending an earlier sync dated by its
 * booking). Once every booked row has been matched on its own date, the rows that found nothing are
 * matched again on their fallback date, both passes, against the pendings nothing claimed. A row
 * with no fallback date is planned exactly as before.
 *
 * This is planning only — it returns intended promotions. Applying them (mutating the pending row
 * in place → BOOKED) is a separate, flag-gated step; the first rollout logs these intents to the
 * audit table in dry-run mode so we can measure match quality before mutating anything.
 */
import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import type { AppuserTenant } from '@entity/AppuserTenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import type { TransactionStatus } from '@entity/TransactionStatus';
import { bankMerchantNames, type RuleWrittenFields, ruleWrittenFieldsOnAccount } from '@service/rules/rule-written-fields';
import logger from '@utils/logger';

import { counterpartyFromText, findPendingMatchInPass, type MatchableTransaction, type MatchOptions, type PendingMatchPass } from './pending-posted-match.service';
import { TransactionAuditService } from './transaction-audit.service';

/** Feature flag for pending→posted reconciliation. `apply` (default/live) · `dry_run` · `off` (kill switch). */
const PENDING_RECONCILIATION_FLAG = 'TRANSACTION_PENDING_RECONCILIATION';

export interface PlannedPromotion {
  /** Absolute amount difference between the booked and pending rows, in major units. */
  amountDifference: number;
  /** Index into the booked-rows array that would be promoted. */
  bookedIndex: number;
  /** Which matching pass found the candidate. */
  matchPass: PendingMatchPass;
  /** transactionKey of the stored pending row it would promote in place. */
  pendingKey: number;
}

export type ReconciliationMode = 'apply' | 'dry_run' | 'off';

/**
 * The name the bank gave a stored row, as the sync's content and transaction-id lookups compare it
 * with an incoming row: the one its latest sync recorded (`bankMerchantName`), so a row a rule or a
 * person renamed is still known by the bank's name, and the bank's current one when it re-sent the
 * row under another creditor. A row no sync has refreshed since that name was kept goes by its stored
 * merchant. Promotion also reads such a row's name before a rule (`bankMerchantNames`).
 */
export function bankMerchantNameOf(transaction: Pick<Transaction, 'bankMerchantName' | 'transactionMerchantKey'>): string | undefined {
  return transaction.bankMerchantName ?? transaction.transactionMerchantKey?.name;
}

/**
 * The settlement amount the bank gave a stored row: a person's edit of the amount keeps the bank's
 * in `uneditedSettlementAmount`. The booked version of a pending is matched on this one.
 */
export function bankSettlementAmountOf(transaction: Pick<Transaction, 'editedSettlementAmount' | 'settlementAmount' | 'uneditedSettlementAmount'>): number {
  const { editedSettlementAmount, settlementAmount, uneditedSettlementAmount } = transaction;
  return (editedSettlementAmount == null ? settlementAmount : uneditedSettlementAmount ?? settlementAmount) ?? 0;
}

/**
 * Resolve the rollout mode. Defaults to `apply` (live) so reconciliation runs on deploy; set the
 * env flag to `off` for an instant kill switch, or `dry_run` to observe without mutating.
 */
export function getReconciliationMode(): ReconciliationMode {
  const value = (process.env[PENDING_RECONCILIATION_FLAG] ?? 'apply').trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(value)) return 'off';
  if (['dry-run', 'dry_run', 'dryrun'].includes(value)) return 'dry_run';
  return 'apply';
}

/** A booked row to plan, with the other date its stored pending may carry; see the module docblock. */
export interface BookedMatchable extends MatchableTransaction {
  fallbackTransactionDate?: Date;
}

export function planPromotions(
  bookedRows: BookedMatchable[],
  pendingRows: (MatchableTransaction & { transactionKey: number })[],
  options?: MatchOptions,
): PlannedPromotion[] {
  const plan = planOnDates(bookedRows, pendingRows, options);
  const promotedBooked = new Set(plan.map((promotion) => promotion.bookedIndex));
  const claimedPendings = new Set(plan.map((promotion) => promotion.pendingKey));
  const retries = bookedRows.flatMap((row, bookedIndex) => {
    const fallback = row.fallbackTransactionDate;
    if (promotedBooked.has(bookedIndex) || !fallback || Number.isNaN(fallback.getTime()) || fallback.getTime() === row.transactionDate.getTime()) return [];
    return [{ bookedIndex, row: { ...row, transactionDate: fallback } }];
  });
  const unclaimed = pendingRows.filter((pending) => !claimedPendings.has(pending.transactionKey));
  if (retries.length === 0 || unclaimed.length === 0) return plan;
  const fallbackPlan = planOnDates(retries.map((retry) => retry.row), unclaimed, options).flatMap((promotion) => {
    const retry = retries[promotion.bookedIndex];
    return retry ? [{ ...promotion, bookedIndex: retry.bookedIndex }] : [];
  });
  return [...plan, ...fallbackPlan].sort((a, b) => a.bookedIndex - b.bookedIndex);
}

function consume<T>(available: T[], claimed: T): void {
  const index = available.indexOf(claimed);
  if (index !== -1) available.splice(index, 1);
}

/** The two passes over the booked rows' own dates. */
function planOnDates(
  bookedRows: MatchableTransaction[],
  pendingRows: (MatchableTransaction & { transactionKey: number })[],
  options?: MatchOptions,
): PlannedPromotion[] {
  const available = [...pendingRows];
  const plan: PlannedPromotion[] = [];
  const looseCandidates: number[] = [];

  // Pass 1: every exact match claims its pending first, so a loose match can never take a pending
  // that a later booked row would have matched exactly.
  bookedRows.forEach((booked, bookedIndex) => {
    let result = findPendingMatchInPass(booked, available, 'exact', options);
    // Of several alike, one still shown at the bank's amount goes before one a person edited.
    if (result.status === 'ambiguous') {
      const unedited = findPendingMatchInPass(booked, result.candidates.filter((pending) => pending.shownAmount === undefined || pending.shownAmount === pending.settlementAmount), 'exact', options);
      if (unedited.status === 'promote') result = unedited;
    }
    if (result.status === 'promote') {
      plan.push({ amountDifference: result.amountDifference, bookedIndex, matchPass: 'exact', pendingKey: result.pending.transactionKey });
      consume(available, result.pending);
      return;
    }
    // An ambiguous exact match is left alone: falling through to the looser pass would guess.
    if (result.status === 'no_match') looseCandidates.push(bookedIndex);
  });

  // Pass 2: the loose pass only sees booked rows with no exact candidate and pendings no exact
  // match claimed.
  for (const bookedIndex of looseCandidates) {
    const booked = bookedRows[bookedIndex];
    if (!booked) continue;
    const result = findPendingMatchInPass(booked, available, 'loose', options);
    if (result.status !== 'promote') continue;
    plan.push({ amountDifference: result.amountDifference, bookedIndex, matchPass: 'loose', pendingKey: result.pending.transactionKey });
    consume(available, result.pending);
  }

  return plan.sort((a, b) => a.bookedIndex - b.bookedIndex);
}

/**
 * Dry-run reconciliation for one account during sync: load the account's stored PENDING rows, plan
 * which incoming booked rows would promote them, and record each intended promotion as a
 * `PENDING_PROMOTED` audit entry — WITHOUT mutating any transaction. This gives real match-rate
 * telemetry (and a paper trail of what a live rollout would do) before we ever rewrite money.
 * Best-effort throughout; never throws into the sync.
 */
export async function logDryRunPromotions(
  em: EntityManager,
  params: { account: Account; bookedRows: BookedMatchable[]; options?: MatchOptions; pendingStatus: TransactionStatus; ruleWritten?: () => Promise<Map<number, RuleWrittenFields>>; tenant: AppuserTenant },
): Promise<PlannedPromotion[]> {
  try {
    const pendings = await em.find(
      Transaction,
      { accountKey: params.account, deletedAt: undefined, transactionStatusKey: params.pendingStatus },
      // Hidden pendings too, as the live path (`applyPromotions`) reads them.
      { filters: { [HIDDEN_FILTER]: false }, populate: ['settlementCurrencyKey', 'transactionMerchantKey'] },
    );
    if (pendings.length === 0) return [];

    // The bank's own names, as the live path (`applyPromotions`) compares them.
    const tenantKey = params.tenant.tenantKey.tenantKey;
    const bankNameOf = await bankMerchantNames(em, tenantKey, pendings, params.ruleWritten ?? (() => ruleWrittenFieldsOnAccount(em, tenantKey, params.account.accountKey)));
    const matchablePendings = pendings.map((pending) => ({
      counterparty: bankNameOf(pending),
      counterpartyFromText: counterpartyFromText(bankNameOf(pending), pending.descriptionDirty),
      currencyCode: pending.settlementCurrencyKey?.code ?? '',
      otherNames: [pending.descriptionDirty],
      settlementAmount: bankSettlementAmountOf(pending),
      shownAmount: pending.settlementAmount,
      transactionDate: pending.transactionDate ?? new Date(0),
      transactionKey: pending.transactionKey,
    }));

    const plan = planPromotions(params.bookedRows, matchablePendings, params.options);
    const pendingByKey = new Map(pendings.map((pending) => [pending.transactionKey, pending]));

    for (const promotion of plan) {
      const pending = pendingByKey.get(promotion.pendingKey);
      if (!pending) continue;
      const booked = params.bookedRows[promotion.bookedIndex];
      const changes: Record<string, { from: unknown; to: unknown }> = {
        amountDifference: { from: null, to: promotion.amountDifference },
        matchPass: { from: null, to: promotion.matchPass },
        transactionStatusKey: { from: 'PENDING', to: 'BOOKED' },
      };
      if (promotion.matchPass === 'loose' && booked) {
        changes['settlementAmount'] = { from: bankSettlementAmountOf(pending), to: booked.settlementAmount };
      }
      await TransactionAuditService.log(em, {
        accountKey: params.account.accountKey,
        actorType: TransactionAuditActorType.SYNC,
        appuserKey: pending.appuserKey?.appuserKey ?? 0,
        changes,
        eventType: TransactionAuditEventType.PENDING_PROMOTED,
        source: 'pending-reconciliation:dry-run',
        tenantKey: pending.tenantKey?.tenantKey ?? 0,
        transactionKey: promotion.pendingKey,
      });
    }

    if (plan.length > 0) logger.info({ accountKey: params.account.accountKey, promotions: plan.length }, 'Pending reconciliation (dry-run): intended promotions logged');
    return plan;
  } catch (error) {
    logger.warn({ error: error instanceof Error ? error.message : 'unknown' }, 'Pending reconciliation dry-run failed');
    return [];
  }
}
