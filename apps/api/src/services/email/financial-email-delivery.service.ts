import type { EntityManager } from '@mikro-orm/postgresql';

import type { RenderedEmailOutcome } from '@service/email/email';
import { isWithinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';

export interface CrossingReservation {
  budgetKey: number;
  budgetTemplateCategoryKey: number;
  month: number;
  tenantKey: number;
  threshold: 80 | 100;
  year: number;
}

export type FinancialDeliveryResult =
  | { deliveryKey: string; newlyAcquiredCrossingKeys: string[]; result: 'reserved'; snapshot: Record<string, unknown> }
  | { reason: 'already_claimed' | 'no_new_claims' | 'weekly_cap_reached'; result: 'suppressed' }
  | { result: 'accepted' }
  | { result: 'permanent_failed' }
  | { result: 'retryable_failed' }
  | { result: 'unknown' };

/** How long a claim waits for a worker that never started its send before another may take it. */
const STALE_CLAIM_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 3;

interface ClaimState { attemptCount: number; providerRequestStartedAt: Date | null; retryable: boolean | null; status: string; updatedAt: Date }

/** Raw SQL in a transaction must use its connection, so row locks protect the state changes. */
export class FinancialEmailReservationService {
  constructor(private readonly em: EntityManager) {}

  async failBeforeProvider(appuserKey: number, deliveryKey: string, reason: string) {
    await this.withRecipientLock(appuserKey, async (tx) => {
      await tx.getConnection().execute(
        `update "sent_email" set "status" = 'failed', "retryable" = true, "terminal_reason" = ?, "updated_at" = now()
       where "appuser_appuser_key" = ? and ("email_type" = ? or "metadata"->>'ownerDeliveryKey' = ?)
         and "status" = 'sending' and "provider_request_started_at" is null
         and "terminal_reason" is distinct from ?`,
        [reason, appuserKey, deliveryKey, deliveryKey, 'crossing_claim_taken_over'],
        'all',
        tx.getTransactionContext(),
      );
    });
  }

  async inspectBudgetClaims(appuserKey: number, crossings: CrossingReservation[]) {
    const keys = [...new Set(crossings.map(budgetCrossingKey))];
    if (!keys.length) return { newCrossingKeys: [], reason: 'no_new_claims' as const };
    const rows = await this.em.getConnection().execute<(ClaimState & { emailType: string })[]>(
      'select "email_type" as "emailType", "status", "retryable", "attempt_count" as "attemptCount", "provider_request_started_at" as "providerRequestStartedAt", "updated_at" as "updatedAt" from "sent_email" where "appuser_appuser_key" = ? and "email_type" in (?)',
      [appuserKey, keys],
    );
    const byKey = new Map(rows.map((row) => [row.emailType, row]));
    const newCrossingKeys = await claimCrossings(crossings, (key) => {
      const row = byKey.get(key);
      return !row || isReclaimable(row);
    });
    return { newCrossingKeys, reason: newCrossingKeys.length ? 'new_claims' as const : 'no_new_claims' as const };
  }

  async inspectMonthlyEnvelope(appuserKey: number, year: number, month: number) {
    const key = monthlyEnvelopeKey(year, month);
    const result = await this.em.getConnection().execute<ClaimState>(
      'select "status", "retryable", "attempt_count" as "attemptCount", "provider_request_started_at" as "providerRequestStartedAt", "updated_at" as "updatedAt" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ?',
      [appuserKey, key],
      'get',
    );
    const row = result as ClaimState | undefined;
    if (!row) return { reason: 'new_envelope' as const };
    return { reason: isReclaimable(row) ? 'retryable' as const : 'already_claimed' as const };
  }

  async inspectWeeklyEnvelope(appuserKey: number, isoWeekYear: number, isoWeek: number) {
    const key = weeklyEnvelopeKey(isoWeekYear, isoWeek);
    const result = await this.em.getConnection().execute<ClaimState>(
      'select "status", "retryable", "attempt_count" as "attemptCount", "provider_request_started_at" as "providerRequestStartedAt", "updated_at" as "updatedAt" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ?',
      [appuserKey, key],
      'get',
    );
    const row = result as ClaimState | undefined;
    if (!row) return { reason: 'new_envelope' as const };
    return { reason: isReclaimable(row) ? 'retryable' as const : 'already_claimed' as const };
  }

  async loadRetrySnapshot(appuserKey: number, deliveryKey: string): Promise<null | Record<string, unknown>> {
    const result = await this.em.getConnection().execute<{ metadata: null | Record<string, unknown> }>(
      `select "metadata" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ?
         and "status" = 'failed' and "retryable" = true and "attempt_count" < 3`,
      [appuserKey, deliveryKey],
      'get',
    );
    return (result as undefined | { metadata: null | Record<string, unknown> })?.metadata ?? null;
  }

  async persistRenderedSnapshot(appuserKey: number, deliveryKey: string, snapshot: Record<string, unknown>) {
    return this.withRecipientLock(appuserKey, async (tx) => {
      const result = await tx.getConnection().execute<{ affectedRows?: number; rowCount?: number }>(
        `update "sent_email" set "metadata" = ?, "updated_at" = now()
       where "appuser_appuser_key" = ? and "email_type" = ? and "status" = 'sending' and "provider_request_started_at" is null`,
        [JSON.stringify(snapshot), appuserKey, deliveryKey],
        'run',
        tx.getTransactionContext(),
      );
      return (result.affectedRows ?? result.rowCount ?? 0) === 1;
    });
  }

  async recordProviderStart(appuserKey: number, deliveryKey: string, startedAt = new Date()) {
    return this.withRecipientLock(appuserKey, async (tx) => {
      const envelopeResult = await tx.getConnection().execute<{ status: string }>(
        `select "status" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ?
         and "status" = 'sending' and "provider_request_started_at" is null
         and "terminal_reason" is distinct from ? for update`,
        [appuserKey, deliveryKey, 'crossing_claim_taken_over'],
        'get',
        tx.getTransactionContext(),
      );
      if (!(envelopeResult as undefined | { status: string })) return false;
      // A crossing an earlier attempt of this envelope used up stays failed under it, and is not in this email.
      const claims = await tx.getConnection().execute<{ providerRequestStartedAt: Date | null }[]>(
        `select "provider_request_started_at" as "providerRequestStartedAt"
         from "sent_email" where "appuser_appuser_key" = ? and "metadata"->>'ownerDeliveryKey' = ? and "status" = 'sending' for update`,
        [appuserKey, deliveryKey],
        'all',
        tx.getTransactionContext(),
      );
      if (claims.some((claim) => claim.providerRequestStartedAt != null)) return false;
      await tx.getConnection().execute(
        `update "sent_email" set "provider_request_started_at" = ?, "updated_at" = ?
         where "appuser_appuser_key" = ? and ("email_type" = ? or "metadata"->>'ownerDeliveryKey' = ?)
           and "status" = 'sending'`,
        [startedAt, startedAt, appuserKey, deliveryKey, deliveryKey],
        'all',
        tx.getTransactionContext(),
      );
      return true;
    });
  }

  /**
   * Reserves the day's budget email and, one by one, the crossings it may report. A crossing that
   * was sent, refused for good, has an unclear outcome or is held by another worker is left out;
   * it never holds back the others.
   */
  async reserveBudget(input: { appuserKey: number; crossings: CrossingReservation[]; localDate: string; now?: Date; snapshot: Record<string, unknown> }): Promise<FinancialDeliveryResult> {
    const deliveryKey = budgetEnvelopeKey(input.localDate);
    if (input.crossings.length === 0) return { reason: 'no_new_claims', result: 'suppressed' };
    return this.withRecipientLock(input.appuserKey, async (tx) => {
      if (!(await isWithinOptionalEmailWeeklyCap(tx, input.appuserKey, input.now ?? new Date(), { excludeEmailType: deliveryKey }))) {
        return { reason: 'weekly_cap_reached', result: 'suppressed' } as const;
      }
      const aggregate = await acquireSentEmail(tx, input.appuserKey, deliveryKey, input.snapshot);
      if (!aggregate.acquired) return { reason: 'already_claimed', result: 'suppressed' } as const;
      const newlyAcquiredCrossingKeys = await claimCrossings(input.crossings, async (crossingKey) =>
        (await acquireSentEmail(tx, input.appuserKey, crossingKey, { ownerDeliveryKey: deliveryKey }, deliveryKey)).acquired);
      if (newlyAcquiredCrossingKeys.length === 0) {
        await tx.getConnection().execute(
          'delete from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ? and "status" = ? and "provider_request_started_at" is null',
          [input.appuserKey, deliveryKey, 'sending'],
          'all',
          tx.getTransactionContext(),
        );
        return { reason: 'no_new_claims', result: 'suppressed' } as const;
      }
      return { deliveryKey, newlyAcquiredCrossingKeys, result: 'reserved', snapshot: aggregate.snapshot ?? input.snapshot } as const;
    });
  }

  async reserveMonthly(input: { appuserKey: number; month: number; now?: Date; snapshot: Record<string, unknown>; year: number }): Promise<FinancialDeliveryResult> {
    const deliveryKey = monthlyEnvelopeKey(input.year, input.month);
    return this.withRecipientLock(input.appuserKey, async (tx) => {
      if (!(await isWithinOptionalEmailWeeklyCap(tx, input.appuserKey, input.now ?? new Date(), { excludeEmailType: deliveryKey }))) {
        return { reason: 'weekly_cap_reached', result: 'suppressed' } as const;
      }
      const reserved = await acquireSentEmail(tx, input.appuserKey, deliveryKey, input.snapshot);
      return reserved.acquired ? { deliveryKey, newlyAcquiredCrossingKeys: [], result: 'reserved', snapshot: reserved.snapshot ?? input.snapshot } : { reason: 'already_claimed', result: 'suppressed' };
    });
  }

  async reserveWeekly(input: { appuserKey: number; isoWeek: number; isoWeekYear: number; now?: Date; snapshot: Record<string, unknown> }): Promise<FinancialDeliveryResult> {
    const deliveryKey = weeklyEnvelopeKey(input.isoWeekYear, input.isoWeek);
    return this.withRecipientLock(input.appuserKey, async (tx) => {
      if (!(await isWithinOptionalEmailWeeklyCap(tx, input.appuserKey, input.now ?? new Date(), { excludeEmailType: deliveryKey }))) {
        return { reason: 'weekly_cap_reached', result: 'suppressed' } as const;
      }
      const reserved = await acquireSentEmail(tx, input.appuserKey, deliveryKey, input.snapshot);
      return reserved.acquired ? { deliveryKey, newlyAcquiredCrossingKeys: [], result: 'reserved', snapshot: reserved.snapshot ?? input.snapshot } : { reason: 'already_claimed', result: 'suppressed' };
    });
  }

  async transitionOutcome(appuserKey: number, deliveryKey: string, outcome: RenderedEmailOutcome): Promise<FinancialDeliveryResult> {
    if (outcome.type === 'intercepted') outcome = { type: 'unknown' };
    return this.withRecipientLock(appuserKey, async (tx) => {
      let retryLimitExhausted = false;
      if (outcome.type === 'rejected' && outcome.retryable) {
        const attemptResult = await tx.getConnection().execute<{ attemptCount: number }>(
          'select "attempt_count" as "attemptCount" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ? for update',
          [appuserKey, deliveryKey],
          'get',
          tx.getTransactionContext(),
        );
        retryLimitExhausted = ((attemptResult as undefined | { attemptCount: number })?.attemptCount ?? 3) >= 3;
      }
      const transition = outcome.type === 'accepted'
        ? { providerOutcome: 'accepted', result: 'accepted' as const, retryable: false, status: 'sent', terminalReason: null }
        : outcome.type === 'unknown'
          ? { providerOutcome: 'unknown', result: 'unknown' as const, retryable: false, status: 'unknown', terminalReason: 'provider_outcome_unknown' }
          : outcome.retryable && !retryLimitExhausted
            ? { providerOutcome: 'rejected', result: 'retryable_failed' as const, retryable: true, status: 'failed', terminalReason: null }
            : { providerOutcome: 'rejected', result: 'permanent_failed' as const, retryable: false, status: 'failed', terminalReason: retryLimitExhausted ? 'retry_limit_exhausted' : 'provider_rejected_permanent' };
      await tx.getConnection().execute(
        `update "sent_email" set "status" = ?, "provider_outcome" = ?, "provider_message_ids" = ?, "retryable" = ?, "terminal_reason" = ?,
                "metadata" = case when ?::text = 'sent' then jsonb_build_object('deliveryKey', "email_type") else "metadata" end, "updated_at" = now()
         where "appuser_appuser_key" = ? and "email_type" = ?`,
        [transition.status, transition.providerOutcome, outcome.type === 'accepted' ? JSON.stringify(outcome.providerMessageIds) : null, transition.retryable, transition.terminalReason, transition.status, appuserKey, deliveryKey],
        'all',
        tx.getTransactionContext(),
      );
      await tx.getConnection().execute(
        `update "sent_email" set "status" = ?, "provider_outcome" = ?, "provider_message_ids" = null, "retryable" = ?, "terminal_reason" = ?,
                "metadata" = case when ?::text = 'sent' then jsonb_build_object('ownerDeliveryKey', ?::text) else "metadata" end, "updated_at" = now()
         where "appuser_appuser_key" = ? and "metadata"->>'ownerDeliveryKey' = ? and "status" = 'sending'`,
        [transition.status, transition.providerOutcome, transition.retryable, transition.terminalReason, transition.status, deliveryKey, appuserKey, deliveryKey],
        'all',
        tx.getTransactionContext(),
      );
      return { result: transition.result };
    });
  }

  /** Lock the recipient before any envelope or crossing, including a crossing's former owner. */
  private withRecipientLock<T>(appuserKey: number, work: (tx: EntityManager) => Promise<T>): Promise<T> {
    return this.em.transactional(async (tx) => {
      await tx.getConnection().execute(
        'select "appuser_key" from "appuser" where "appuser_key" = ? for no key update',
        [appuserKey],
        'get',
        tx.getTransactionContext(),
      );
      return work(tx);
    });
  }
}

export function budgetCrossingKey(crossing: CrossingReservation) {
  return `ba:c:${crossing.tenantKey}:${crossing.budgetKey}:${crossing.budgetTemplateCategoryKey}:${crossing.year}${String(crossing.month).padStart(2, '0')}:${crossing.threshold}`;
}

export function budgetEnvelopeKey(localDate: string) {
  return `ba:d:${localDate.replaceAll('-', '')}`;
}

export function monthlyEnvelopeKey(year: number, month: number) {
  return `ms:m:${year}${String(month).padStart(2, '0')}`;
}

export function weeklyEnvelopeKey(isoWeekYear: number, isoWeek: number) {
  return `wi:w:${isoWeekYear}-W${String(isoWeek).padStart(2, '0')}`;
}

async function acquireSentEmail(
  em: EntityManager,
  appuserKey: number,
  emailType: string,
  metadata: Record<string, unknown>,
  newOwnerDeliveryKey?: string,
): Promise<{ acquired: boolean; snapshot?: Record<string, unknown> }> {
  const inserted = await insertSentEmail(em, appuserKey, emailType, metadata);
  if (inserted) return { acquired: true, snapshot: metadata };
  const existingResult = await em.getConnection().execute<ClaimState & { metadata: null | Record<string, unknown> }>(
    'select "status", "retryable", "metadata", "attempt_count" as "attemptCount", "provider_request_started_at" as "providerRequestStartedAt", "updated_at" as "updatedAt" from "sent_email" where "appuser_appuser_key" = ? and "email_type" = ? and "terminal_reason" is distinct from ? for update',
    [appuserKey, emailType, 'crossing_claim_taken_over'],
    'get',
    em.getTransactionContext(),
  );
  const existing = existingResult as (ClaimState & { metadata: null | Record<string, unknown> }) | undefined;
  if (!existing || !isReclaimable(existing)) return { acquired: false };
  const formerOwner = typeof existing.metadata?.['ownerDeliveryKey'] === 'string' ? existing.metadata['ownerDeliveryKey'] : undefined;
  if (newOwnerDeliveryKey && formerOwner && formerOwner !== newOwnerDeliveryKey) {
    await em.getConnection().execute(
      'update "sent_email" set "status" = \'failed\', "retryable" = false, "terminal_reason" = ?, "updated_at" = now() where "appuser_appuser_key" = ? and "email_type" = ?',
      ['crossing_claim_taken_over', appuserKey, formerOwner],
      'all',
      em.getTransactionContext(),
    );
  }
  const nextMetadata = newOwnerDeliveryKey ? metadata : (existing.metadata ?? metadata);
  await em.getConnection().execute(
    'update "sent_email" set "status" = ?, "retryable" = null, "terminal_reason" = null, "attempt_count" = "attempt_count" + 1, "metadata" = ?::jsonb, "provider_request_started_at" = null, "provider_outcome" = null, "updated_at" = now() where "appuser_appuser_key" = ? and "email_type" = ?',
    ['sending', JSON.stringify(nextMetadata), appuserKey, emailType],
    'all',
    em.getTransactionContext(),
  );
  return { acquired: true, snapshot: nextMetadata };
}

/**
 * Claims each crossing on its own, a category's highest threshold first. An email about a category
 * reports the highest threshold it passed, so when that one can't be claimed (it was already sent,
 * or may have been) the lower ones are not claimed either: they would only repeat that email.
 */
async function claimCrossings(crossings: readonly CrossingReservation[], claim: (key: string) => boolean | Promise<boolean>): Promise<string[]> {
  const claimed = new Set<string>();
  const covered = new Set<string>();
  for (const crossing of crossings.toSorted((a, b) => b.threshold - a.threshold)) {
    const key = budgetCrossingKey(crossing);
    const category = key.slice(0, key.lastIndexOf(':'));
    if (claimed.has(key) || covered.has(category)) continue;
    if (await claim(key)) claimed.add(key);
    else covered.add(category);
  }
  return [...claimed];
}

async function insertSentEmail(em: EntityManager, appuserKey: number, emailType: string, metadata: Record<string, unknown>) {
  const result = await em.getConnection().execute<{ sentEmailKey: number }>(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "metadata", "created_at", "updated_at")
     values (?, ?, now(), 'sending', 1, ?::jsonb, now(), now())
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [appuserKey, emailType, JSON.stringify(metadata)],
    'get',
    em.getTransactionContext(),
  );
  return result as undefined | { sentEmailKey: number };
}

/** Whether a recorded email surely never left and may be tried again: its worker stopped before the send, or the provider refused it for now. */
function isReclaimable(row: ClaimState): boolean {
  if (row.status === 'sending') return row.providerRequestStartedAt == null && Date.now() - new Date(row.updatedAt).getTime() >= STALE_CLAIM_MS;
  return row.status === 'failed' && row.retryable === true && row.attemptCount < MAX_ATTEMPTS;
}
