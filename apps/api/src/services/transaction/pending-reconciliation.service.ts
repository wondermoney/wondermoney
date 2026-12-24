/**
 * Account-level pending→posted reconciliation planner.
 *
 * Given the booked rows arriving in a sync and the account's currently-stored PENDING rows, decide
 * which pending each booked row would promote. Each pending can be claimed at most once, so two
 * identical booked rows never both promote the same pending. Of several candidates, one is taken only
 * when it makes no difference or the feed tells them apart (`settleCandidates`, `pairWhenAllBooked`):
 *
 * - candidates the bank sent alike (same day, amount and names) are interchangeable, so one of them
 *   books and the others stay: two identical holds become two booked rows, never three;
 * - of candidates dated or named apart, the ones still listed as pending give way to the ones that
 *   left the feed (`listed`), since a booked hold leaves it;
 * - candidates that have all left the feed, with as many booked rows to take them, book in date order.
 *
 * Any other ambiguous booked row is left alone — we never guess with money.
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

/** A stored pending to plan. `listed`: whether the bank still lists it as pending; unknown when omitted. */
export interface PendingMatchable extends MatchableTransaction {
  listed?: boolean;
  transactionKey: number;
}

export function planPromotions(
  bookedRows: BookedMatchable[],
  pendingRows: PendingMatchable[],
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

/** Whether the bank sent two pendings alike, so that it makes no difference which of them books. */
function sentAlike(a: PendingMatchable, b: PendingMatchable): boolean {
  const sent = ({ counterparty, currencyCode, otherNames, settlementAmount, transactionDate }: PendingMatchable) =>
    JSON.stringify([counterparty ?? null, currencyCode, (otherNames ?? []).map((name) => name ?? null), settlementAmount, transactionDate.getTime()]);
  return sent(a) === sent(b);
}

/** Of candidates the bank sent alike: one that left the feed, else the last stored, whose repeat number a shorter feed drops first. */
function lastOfAlike(candidates: PendingMatchable[]): PendingMatchable | undefined {
  return [...candidates].sort((a, b) => Number(a.listed ?? true) - Number(b.listed ?? true) || b.transactionKey - a.transactionKey)[0];
}

/** The one of several candidates a booked row takes, or the candidates still in question; see the module docblock. */
function settleCandidates(candidates: PendingMatchable[]): PendingMatchable[] {
  const alike = (rows: PendingMatchable[]) => rows.every((row) => rows[0] !== undefined && sentAlike(rows[0], row));
  const gone = candidates.filter((pending) => pending.listed === false);
  const open = alike(candidates) || gone.length === 0 ? candidates : gone;
  // Of several, one still shown at the bank's amount goes before one a person edited.
  const unedited = open.filter((pending) => pending.shownAmount === undefined || pending.shownAmount === pending.settlementAmount);
  const left = unedited.length > 0 && (unedited.length === 1 || alike(unedited)) ? unedited : open;
  const taken = alike(left) ? lastOfAlike(left) : undefined;
  return taken ? [taken] : left;
}

/** Ambiguous booked rows, with the pendings each may be, that take all of those pendings between them: paired in date order. */
function pairWhenAllBooked(ambiguous: { bookedIndex: number; bookedOn: Date; candidates: PendingMatchable[] }[], available: PendingMatchable[]): { bookedIndex: number; pending: PendingMatchable }[] {
  const groups = new Map<string, typeof ambiguous>();
  for (const row of ambiguous) {
    const candidates = row.candidates.filter((pending) => available.includes(pending));
    const key = candidates.map((pending) => pending.transactionKey).sort((a, b) => a - b).join();
    groups.set(key, [...(groups.get(key) ?? []), { ...row, candidates }]);
  }
  return [...groups.values()].flatMap((rows) => {
    const pendings = [...(rows[0]?.candidates ?? [])].sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime() || a.transactionKey - b.transactionKey);
    if (pendings.length !== rows.length || pendings.some((pending) => pending.listed !== false)) return [];
    const booked = [...rows].sort((a, b) => a.bookedOn.getTime() - b.bookedOn.getTime() || a.bookedIndex - b.bookedIndex);
    return booked.flatMap(({ bookedIndex }, index) => (pendings[index] ? [{ bookedIndex, pending: pendings[index] }] : []));
  });
}

/** The two passes over the booked rows' own dates. */
function planOnDates(
  bookedRows: MatchableTransaction[],
  pendingRows: PendingMatchable[],
  options?: MatchOptions,
): PlannedPromotion[] {
  const available = [...pendingRows];
  const plan: PlannedPromotion[] = [];
  const ambiguous: { bookedIndex: number; bookedOn: Date; candidates: PendingMatchable[] }[] = [];
  const looseCandidates: number[] = [];
  const promote = (bookedIndex: number, pending: PendingMatchable, matchPass: PendingMatchPass) => {
    // The pass that found it, read again for the amount difference it records.
    const booked = bookedRows[bookedIndex];
    const matched = booked && findPendingMatchInPass(booked, [pending], matchPass, options);
    if (matched?.status !== 'promote') return;
    plan.push({ amountDifference: matched.amountDifference, bookedIndex, matchPass, pendingKey: pending.transactionKey });
    consume(available, pending);
  };

  // Pass 1: every exact match claims its pending first, so a loose match can never take a pending
  // that a later booked row would have matched exactly.
  bookedRows.forEach((booked, bookedIndex) => {
    const result = findPendingMatchInPass(booked, available, 'exact', options);
    if (result.status === 'no_match') { looseCandidates.push(bookedIndex); return; }
    const [pending, ...others] = result.status === 'promote' ? [result.pending] : settleCandidates(result.candidates);
    if (pending && others.length === 0) promote(bookedIndex, pending, 'exact');
    // An ambiguous exact match is left alone: falling through to the looser pass would guess.
    else if (pending) ambiguous.push({ bookedIndex, bookedOn: booked.transactionDate, candidates: [pending, ...others] });
  });
  for (const { bookedIndex, pending } of pairWhenAllBooked(ambiguous, available)) promote(bookedIndex, pending, 'exact');

  // Pass 2: the loose pass only sees booked rows with no exact candidate and pendings no exact
  // match claimed.
  for (const bookedIndex of looseCandidates) {
    const booked = bookedRows[bookedIndex];
    if (!booked) continue;
    const result = findPendingMatchInPass(booked, available, 'loose', options);
    if (result.status === 'no_match') continue;
    const [pending, ...others] = result.status === 'promote' ? [result.pending] : settleCandidates(result.candidates);
    if (pending && others.length === 0) promote(bookedIndex, pending, 'loose');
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
