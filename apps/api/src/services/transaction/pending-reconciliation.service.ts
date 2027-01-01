/**
 * Account-level pending→posted reconciliation planner.
 *
 * Given the booked rows arriving in a sync and the account's currently-stored PENDING rows, decide
 * which pending each booked row would promote. Each pending can be claimed at most once, so two
 * identical booked rows never both promote the same pending. When unsure, both rows are left alone:
 * an extra pending is seen and expires, while a payment booked into another one's row is lost.
 *
 * Of several candidates one is taken only when a pending left the bank's feed (`listed`), as a hold
 * does when it books, and is not dated after the booked row (`settle`, `pairAllGone`):
 *
 * - candidates the bank sent alike (same day, amount and names) are interchangeable, so one of them
 *   books for each that left: two identical holds become two booked rows;
 * - of candidates dated or named apart, the one that left the feed books, not those still listed;
 * - candidates that have all left it, with as many booked rows and no other claim, book in date order.
 *
 * A pending the person hid books only when it is the only one the booked row could ever be. One that
 * had a twin (`contested`) never does: the payment would book out of sight.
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
import { errorText } from '@utils/database-error';
import logger from '@utils/logger';

import { bankDateOf } from './bank-transaction-date';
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

/** A stored pending to plan. */
export interface PendingMatchable extends MatchableTransaction {
  /** Whether a booked row stored earlier may be its booked version too: it then books only once it left the feed, and never when hidden. */
  contested?: boolean;
  /** Whether the person hid it. */
  hidden?: boolean;
  /** Whether the bank still lists it as pending; taken as listed when omitted. */
  listed?: boolean;
  transactionKey: number;
}

/** `singleOnly`: leave every booked row with several candidates alone, whatever the feed says. */
export function planPromotions(
  bookedRows: BookedMatchable[],
  pendingRows: PendingMatchable[],
  options?: MatchOptions & { singleOnly?: boolean },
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

const alike = (rows: PendingMatchable[]) => rows.every((row) => rows[0] !== undefined && sentAlike(rows[0], row));
const isUnedited = (pending: PendingMatchable) => pending.shownAmount === undefined || pending.shownAmount === pending.settlementAmount;

/** Whether a pending is dated after the booked row, so that it is hardly the hold that row settled. */
export function isDatedAfter(pending: MatchableTransaction, booked: BookedMatchable): boolean {
  const bookedOn = Math.max(booked.transactionDate.getTime(), booked.fallbackTransactionDate?.getTime() ?? 0);
  return pending.transactionDate.getTime() > bookedOn;
}

/** The only candidate still shown at the bank's amount: it goes before those a person edited, unless the person hid it. */
function onlyUnedited(candidates: PendingMatchable[]): PendingMatchable | undefined {
  const [pending, ...others] = candidates.filter(isUnedited);
  return others.length === 0 && !pending?.hidden ? pending : undefined;
}

/** Which pendings of one plan are free, and which of several candidates may still be taken; see the module docblock. */
interface AmbiguousRow { booked: MatchableTransaction; bookedIndex: number; candidates: PendingMatchable[] }

class PendingPool {
  readonly available: PendingMatchable[];
  /** Those `contested`, and those left over when another candidate beside them was taken: see `isHeld`. */
  private readonly contested: Set<PendingMatchable>;
  private readonly gone: Set<PendingMatchable>;

  constructor(pendings: PendingMatchable[]) {
    this.available = [...pendings];
    this.contested = new Set(pendings.filter((pending) => pending.contested));
    this.gone = new Set(pendings.filter((pending) => pending.listed === false));
  }

  hasLeft(pending: PendingMatchable): boolean { return this.gone.has(pending); }

  /** Remembers the hidden ones among several candidates, so that none books later as the only one left. */
  contestHidden(candidates: PendingMatchable[]): void { for (const pending of candidates) if (pending.hidden) this.contested.add(pending); }

  /** Whether a booked row must leave this pending alone although it is its only candidate left. */
  isHeld(pending: PendingMatchable): boolean { return this.contested.has(pending) && (Boolean(pending.hidden) || !this.gone.has(pending)); }

  /** The one of several candidates `booked` takes, when the feed tells. */
  settle(booked: MatchableTransaction, candidates: PendingMatchable[]): PendingMatchable | undefined {
    const gone = candidates.filter((pending) => this.gone.has(pending));
    const same = alike(candidates);
    if (gone.length === 0 || (!same && (!alike(gone) || candidates.some((pending) => pending.hidden)))) return undefined;
    // Alike, which one is missing from the feed says only how many booked.
    const [taken] = [...(same ? candidates : gone)].sort((a, b) =>
      Number(a.hidden ?? false) - Number(b.hidden ?? false) || Number(isUnedited(b)) - Number(isUnedited(a)) || Number(this.gone.has(b)) - Number(this.gone.has(a)) || b.transactionKey - a.transactionKey);
    if (!taken || taken.hidden || isDatedAfter(taken, booked)) return undefined;
    // One left the feed and one books: a twin taken in its place leaves it standing for the one listed.
    if (!this.gone.has(taken) && gone[0]) this.gone.delete(gone[0]);
    for (const pending of candidates) if (pending !== taken) this.contested.add(pending);
    return taken;
  }
}

/** Booked rows and the pendings they may be, when all of those left the feed, there are as many, and no other booked row may be one of them: paired in date order. */
function pairAllGone(ambiguous: AmbiguousRow[], pool: PendingPool): { bookedIndex: number; pending: PendingMatchable }[] {
  const groups = new Map<string, AmbiguousRow[]>();
  for (const row of ambiguous) {
    const candidates = row.candidates.filter((pending) => pool.available.includes(pending));
    const key = candidates.map((pending) => pending.transactionKey).sort((a, b) => a - b).join();
    groups.set(key, [...(groups.get(key) ?? []), { ...row, candidates }]);
  }
  const claims = new Map<PendingMatchable, number>();
  for (const [row] of groups.values()) for (const pending of row?.candidates ?? []) claims.set(pending, (claims.get(pending) ?? 0) + 1);
  return [...groups.values()].flatMap((rows) => {
    const pendings = [...(rows[0]?.candidates ?? [])].sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime() || a.transactionKey - b.transactionKey);
    if (pendings.length !== rows.length || pendings.some((pending) => !pool.hasLeft(pending) || pending.hidden || claims.get(pending) !== 1)) return [];
    const booked = [...rows].sort((a, b) => a.booked.transactionDate.getTime() - b.booked.transactionDate.getTime() || a.bookedIndex - b.bookedIndex);
    const pairs = booked.flatMap((row, index) => (pendings[index] && !isDatedAfter(pendings[index], row.booked) ? [{ bookedIndex: row.bookedIndex, pending: pendings[index] }] : []));
    return pairs.length === rows.length ? pairs : [];
  });
}

/** The two passes over the booked rows' own dates. */
function planOnDates(
  bookedRows: MatchableTransaction[],
  pendingRows: PendingMatchable[],
  options?: MatchOptions & { singleOnly?: boolean },
): PlannedPromotion[] {
  const pool = new PendingPool(pendingRows);
  const plan: PlannedPromotion[] = [];
  const ambiguous: AmbiguousRow[] = [];
  const looseCandidates: number[] = [];
  const promote = (bookedIndex: number, pending: PendingMatchable, matchPass: PendingMatchPass) => {
    // The pass that found it, read again for the amount difference it records.
    const booked = bookedRows[bookedIndex];
    const matched = booked && findPendingMatchInPass(booked, [pending], matchPass, options);
    if (matched?.status !== 'promote') return;
    plan.push({ amountDifference: matched.amountDifference, bookedIndex, matchPass, pendingKey: pending.transactionKey });
    consume(pool.available, pending);
  };

  // Pass 1: every exact match claims its pending first, so a loose match can never take a pending
  // that a later booked row would have matched exactly.
  bookedRows.forEach((booked, bookedIndex) => {
    const result = findPendingMatchInPass(booked, pool.available, 'exact', options);
    if (result.status === 'no_match') { looseCandidates.push(bookedIndex); return; }
    if (result.status === 'ambiguous') pool.contestHidden(result.candidates);
    // An ambiguous exact match is left alone: falling through to the looser pass would guess.
    const single = result.status === 'promote' ? result.pending : onlyUnedited(result.candidates);
    const pending = single ?? (result.status === 'ambiguous' && !options?.singleOnly ? pool.settle(booked, result.candidates) : undefined);
    if (pending) { if (!pool.isHeld(pending)) promote(bookedIndex, pending, 'exact'); }
    else if (result.status === 'ambiguous') ambiguous.push({ booked, bookedIndex, candidates: result.candidates });
  });
  if (!options?.singleOnly) for (const { bookedIndex, pending } of pairAllGone(ambiguous, pool)) promote(bookedIndex, pending, 'exact');

  // Pass 2: the loose pass only sees booked rows with no exact candidate and pendings no exact
  // match claimed.
  for (const bookedIndex of looseCandidates) {
    const booked = bookedRows[bookedIndex];
    if (!booked) continue;
    const result = findPendingMatchInPass(booked, pool.available, 'loose', options);
    if (result.status === 'ambiguous') pool.contestHidden(result.candidates);
    if (result.status === 'promote' && !pool.isHeld(result.pending)) promote(bookedIndex, result.pending, 'loose');
  }

  return plan.sort((a, b) => a.bookedIndex - b.bookedIndex);
}

/**
 * A stored pending as the planner compares it, by the bank's own name, amount and date.
 * `isListed` says whether the bank still lists it (`listed`).
 */
export function pendingMatchableOf(pending: Transaction, bankName: string | undefined, isListed?: (pending: Transaction) => boolean): PendingMatchable {
  return {
    counterparty: bankName,
    counterpartyFromText: counterpartyFromText(bankName, pending.descriptionDirty),
    currencyCode: pending.settlementCurrencyKey?.code ?? '',
    hidden: pending.hidden,
    listed: isListed?.(pending),
    otherNames: [pending.descriptionDirty],
    settlementAmount: bankSettlementAmountOf(pending),
    shownAmount: pending.settlementAmount,
    transactionDate: bankDateOf(pending) ?? new Date(0),
    transactionKey: pending.transactionKey,
  };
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
  params: { account: Account; bookedRows: BookedMatchable[]; isListed?: (pending: Transaction) => boolean; options?: MatchOptions; pendingStatus: TransactionStatus; ruleWritten?: () => Promise<Map<number, RuleWrittenFields>>; tenant: Pick<AppuserTenant, 'appuserKey' | 'tenantKey'> },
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
    const matchablePendings = pendings.map((pending) => pendingMatchableOf(pending, bankNameOf(pending), params.isListed));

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
    logger.warn({ error: errorText(error) }, 'Pending reconciliation dry-run failed');
    return [];
  }
}
