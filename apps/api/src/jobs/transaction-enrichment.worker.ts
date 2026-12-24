import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { JobWithMetadata } from 'pg-boss';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import {
  buildTransactionEnrichmentConfig,
  type TransactionEnrichmentConfig,
} from '@app/jobs/transaction-enrichment.config';
import {
  parseTransactionEnrichmentGptPayload,
  TRANSACTION_ENRICHMENT_GPT_QUEUE,
} from '@app/jobs/transaction-enrichment.queue';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source as AppuserTransactionCategorySource } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionCategoryStats, Source as TransactionCategoryStatsSource } from '@entity/TransactionCategoryStats';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { isAiHidden } from '@service/ai/ai-availability';
import { estimateTransactionEnrichmentCostUsd } from '@service/transaction-enrichment/cost';
import { isUncategorisableByDescription } from '@service/transaction-enrichment/enrichment-eligibility';
import { requestTransactionEnrichmentSuggestion } from '@service/transaction-enrichment/suggestion';
import { reserveTransactionEnrichmentBudget } from '@service/transaction-enrichment/transaction-enrichment-budget.service';
import { CATEGORY_UNAVAILABLE_REASON } from '@service/transaction-enrichment/transaction-enrichment-enqueue.service';
import { clearsWriteThreshold, isUninformativeCategory } from '@service/transaction-enrichment/write-guardrail';
import { assignableCategoryWhere } from '@service/transaction/household-category';
import { assignableSignals } from '@service/transaction/learned-category-signals';
import { isSplit } from '@service/transaction/transaction-split.service';
import { getRef } from '@utils/em-helpers';
import logger from '@utils/logger';

const TERMINAL_STATUSES: readonly TransactionEnrichmentStatus[] = [
  TransactionEnrichmentStatus.COMPLETED,
  TransactionEnrichmentStatus.DLQ,
  TransactionEnrichmentStatus.FAILED,
  TransactionEnrichmentStatus.SHADOW,
  TransactionEnrichmentStatus.SKIPPED,
];

/** How an enrichment ends in write mode, by what came of its suggestion. */
const WRITE_OUTCOMES = {
  applied: { eligibilityReason: 'applied', status: TransactionEnrichmentStatus.COMPLETED },
  // Nobody's answer on this row: the next ingestion may queue it again.
  category_unavailable: { eligibilityReason: CATEGORY_UNAVAILABLE_REASON, status: TransactionEnrichmentStatus.SKIPPED },
  not_eligible: { status: TransactionEnrichmentStatus.SHADOW },
} as const;

interface SuggestionToApply {
  /** The account's owner, whose category it becomes. */
  appuserKey: number | undefined;
  result: { categorySuggestionKey: null | number; confidence: number };
  /** Whether the transaction was already marked reviewed when the model was asked. */
  reviewedBefore: boolean;
  tenantKey: number;
  threshold: number;
  transactionKey: number;
}

interface TransactionEnrichmentWorkerDependencies {
  config?: TransactionEnrichmentConfig;
  logger?: Pick<Logger, 'info' | 'warn'>;
  now?: () => Date;
  requestSuggestion?: typeof requestTransactionEnrichmentSuggestion;
  reserveBudget?: typeof reserveTransactionEnrichmentBudget;
}

/**
 * Worker for the AI transaction-enrichment pipeline.
 *
 * Runs post-sync/non-critical. Fail-safe and idempotent: the ONLY path that triggers a pg-boss
 * retry is a `throw` on a transient transport error (429 / >=500); every other outcome returns a
 * boolean and consumes the job. Gated by a single kill switch (`enabled`). In `write` mode it applies
 * a confident suggestion to a still-uncategorized transaction (marked `ai_suggested`, left for the
 * user to confirm); in `shadow` mode it records the suggestion and applies nothing. No prompt/response
 * text or PII is ever logged.
 */
export async function handleTransactionEnrichmentGptJob(
  job: JobWithMetadata<unknown>,
  dependencies: TransactionEnrichmentWorkerDependencies = {},
): Promise<boolean> {
  const log = dependencies.logger ?? logger;
  const now = dependencies.now ?? (() => new Date());

  let payload;
  try {
    payload = parseTransactionEnrichmentGptPayload(job.data);
  } catch {
    log.warn({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment job payload is invalid');
    return false;
  }

  const config = dependencies.config ?? buildTransactionEnrichmentConfig();
  if (!config.enabled || config.mode === 'off') {
    log.info({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment pipeline is off; consuming job');
    return true;
  }

  const em = DI.em;
  const requestSuggestion = dependencies.requestSuggestion ?? requestTransactionEnrichmentSuggestion;
  const reserveBudget = dependencies.reserveBudget ?? reserveTransactionEnrichmentBudget;

  // One try/catch guards ALL DB + model work. Only a genuine transient transport failure
  // (AiCompletionError 429/>=500) rethrows to trigger a pg-boss retry. Everything else — DB errors
  // from findOne/find/flush, parse/validation, terminal 4xx — is deterministic: mark the row FAILED
  // and consume the job, so a guaranteed-to-fail input never re-reserves budget or re-calls the
  // model across the retry limit.
  let enrichment: null | TransactionEnrichment = null;
  try {
    enrichment = await em.findOne(TransactionEnrichment, { transactionEnrichmentKey: payload.transactionEnrichmentKey });
    if (!enrichment) {
      log.warn({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment row not found');
      return false;
    }
    if (TERMINAL_STATUSES.includes(enrichment.status)) {
      log.info({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE, status: enrichment.status }, 'Transaction enrichment row already terminal; skipping');
      return true;
    }

    const tenantKey = resolveTenantKey(enrichment.tenantKey);
    const transactionKey = resolveTransactionKey(enrichment.transactionKey);

    const transaction = await em.findOne(Transaction, { transactionKey }, { populate: ['transactionMerchantKey', 'accountKey', 'accountKey.accountOwnerAppuserKey'] });
    if (!transaction) {
      log.warn({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment target transaction not found');
      return false;
    }

    // The person who owns the account may have hidden AI after this job was enqueued. Nothing
    // from their accounts goes to a model; the deterministic categorizers are unaffected.
    const accountOwner = resolveAccountOwner(transaction);
    if (accountOwner && isAiHidden(accountOwner)) {
      enrichment.status = TransactionEnrichmentStatus.SKIPPED;
      enrichment.eligibilityReason = 'ai_hidden';
      await em.flush();
      log.info({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment skipped: account owner hid AI');
      return true;
    }

    const categories = await loadCandidateCategories(em, tenantKey, resolveAccountOwnerKey(transaction));

    enrichment.attemptCount += 1;
    enrichment.lastAttemptAt = now();

    // Budget reservation BEFORE any model call. Exhausted → skip, never call the model.
    //
    // Reserved once per enrichment, not once per attempt. `attemptCount` is incremented
    // and flushed on the retryable-transport path, so a value above 1 means this job
    // already holds a reservation from a previous attempt — re-reserving would charge a
    // 3-retry job four units of the tenant's daily cap for one enrichment, and could
    // exhaust a tenant's budget on a model outage without producing a single result.
    const alreadyReserved = enrichment.attemptCount > 1;
    if (tenantKey === undefined || (!alreadyReserved && !(await reserveBudget(em, tenantKey, utcDay(now()), config.dailyTenantBudget)))) {
      enrichment.status = TransactionEnrichmentStatus.SKIPPED;
      enrichment.eligibilityReason = 'budget_exhausted';
      await em.flush();
      log.info({ jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE }, 'Transaction enrichment skipped: daily tenant budget exhausted');
      return true;
    }

    const suggestion = await requestSuggestion({
      candidateText: buildCandidateText(transaction),
      categories,
      direction: resolveDirection(transaction),
      modelVersion: config.modelVersion,
      promptVersion: config.promptVersion,
    });

    enrichment.promptTokens = suggestion.tokens.promptTokens;
    enrichment.completionTokens = suggestion.tokens.completionTokens;
    enrichment.totalTokens = suggestion.tokens.totalTokens;
    enrichment.estimatedCostUsd = estimateTransactionEnrichmentCostUsd(suggestion.tokens.promptTokens, suggestion.tokens.completionTokens);
    enrichment.confidence = suggestion.result.confidence;
    enrichment.merchantSuggestion = suggestion.result.merchantSuggestion ?? undefined;
    enrichment.reasonCode = suggestion.result.reasonCode;
    enrichment.inputHash = suggestion.inputHash;
    if (suggestion.result.categorySuggestionKey !== null) {
      enrichment.categorySuggestionKey = getRef(em, Category, suggestion.result.categorySuggestionKey);
    }
    enrichment.completedAt = now();
    // `write` mode applies a confident suggestion to a still-uncategorized transaction; a
    // recorded-but-not-applied suggestion stays `SHADOW`. `shadow` mode never applies.
    if (config.mode === 'write') {
      // What the model answered and cost is kept whatever becomes of the write.
      await em.flush();
      const outcome = await applySuggestion(em, enrichment.transactionEnrichmentKey, {
        appuserKey: resolveAccountOwnerKey(transaction),
        result: suggestion.result,
        // As it was loaded, before the model was asked.
        reviewedBefore: transaction.reviewed,
        tenantKey,
        threshold: config.writeConfidenceThreshold,
        transactionKey,
      });
      Object.assign(enrichment, WRITE_OUTCOMES[outcome]);
    } else {
      enrichment.status = TransactionEnrichmentStatus.SHADOW;
    }

    await em.flush();
    log.info(
      {
        attemptCount: enrichment.attemptCount,
        completionTokens: enrichment.completionTokens,
        correlationId: payload.correlationId,
        estimatedCostUsd: enrichment.estimatedCostUsd,
        jobId: job.id,
        modelVersion: config.modelVersion,
        promptTokens: enrichment.promptTokens,
        promptVersion: config.promptVersion,
        queue: TRANSACTION_ENRICHMENT_GPT_QUEUE,
        status: enrichment.status,
        totalTokens: enrichment.totalTokens,
      },
      'Transaction enrichment suggestion recorded',
    );
    return true;
  } catch (error) {
    if (isRetryableTransportError(error)) {
      // Persist the attempt bookkeeping (best-effort), then throw so pg-boss retries with backoff
      // (and DLQs once retryLimit is exhausted). Never record an error status on a transient failure.
      if (enrichment) {
        try {
          await em.flush();
        } catch {
          // Attempt bookkeeping is best-effort; the retry itself is what matters.
        }
      }
      log.warn(
        { attemptCount: enrichment?.attemptCount, jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE, status: transportStatus(error) },
        'Transaction enrichment transient transport failure; retrying',
      );
      throw error;
    }
    if (!enrichment) {
      // A DB error before the row loaded: deterministic, do not retry.
      log.warn(
        { errorCode: safeErrorCode(error), jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE },
        'Transaction enrichment failed before the row could be loaded',
      );
      return false;
    }
    enrichment.status = TransactionEnrichmentStatus.FAILED;
    enrichment.errorCode = safeErrorCode(error);
    try {
      await em.flush();
    } catch {
      // The FAILED status write is best-effort; still consume the job (no retry of a deterministic failure).
    }
    log.warn(
      { attemptCount: enrichment.attemptCount, errorCode: enrichment.errorCode, jobId: job.id, queue: TRANSACTION_ENRICHMENT_GPT_QUEUE },
      'Transaction enrichment terminal failure',
    );
    return true;
  }
}

/**
 * Write mode: put the suggested category on the transaction when `writeSuggestedCategory` allows it,
 * and end the enrichment with what came of it, in one transaction. It runs on its own entity
 * manager, so a failed write leaves nothing behind on the caller's entities for a later flush.
 */
function applySuggestion(em: typeof DI.em, transactionEnrichmentKey: number, suggestion: SuggestionToApply): Promise<keyof typeof WRITE_OUTCOMES> {
  return em.fork().transactional(async (tx) => {
    const outcome = await writeSuggestedCategory(tx, suggestion);
    await tx.nativeUpdate(TransactionEnrichment, { transactionEnrichmentKey }, { ...WRITE_OUTCOMES[outcome], updatedAt: new Date() });
    return outcome;
  });
}

function buildCandidateText(transaction: Transaction): null | string {
  const merchant = transaction.transactionMerchantKey as unknown as undefined | { name?: string };
  return merchant?.name ?? transaction.description ?? null;
}

function isRetryableTransportError(error: unknown): boolean {
  const status = transportStatus(error);
  return status !== undefined && (status === 429 || status >= 500);
}

// Below this many distinct categories in the user's own correction history, the personalized list
// is too narrow to be a reliable candidate set (e.g. a brand-new user); fall back to the full list.
const MIN_PERSONALIZED_CATEGORIES = 3;
// Upper bound on how many personalized categories are offered as candidates.
const MAX_PERSONALIZED_CATEGORIES = 15;

async function loadCandidateCategories(
  em: typeof DI.em,
  tenantKey: number | undefined,
  appuserKey: number | undefined,
): Promise<{ categoryKey: number; label: string }[]> {
  if (tenantKey === undefined) return [];

  const personalized = appuserKey === undefined ? [] : await loadPersonalizedCandidateCategories(em, tenantKey, appuserKey);
  if (personalized.length >= MIN_PERSONALIZED_CATEGORIES) return personalized;

  const categories = await em.find(Category, assignableCategoryWhere(tenantKey));
  return categories.map((category) => ({ categoryKey: category.categoryKey, label: category.name }));
}

/**
 * Personalize the candidate list to the categories this user actually uses: ranks
 * by the same per-user correction-vote counts (`TransactionCategoryStats`, source=user) that already
 * drive the deterministic categorizer's stats fallback — an aggregated signal, so no
 * raw transaction history is ever read or sent to the model, only category labels. Votes outlive
 * the category they are for: those for one the household can no longer use don't count.
 */
async function loadPersonalizedCandidateCategories(
  em: typeof DI.em,
  tenantKey: number,
  appuserKey: number,
): Promise<{ categoryKey: number; label: string }[]> {
  const stats = await em.find(
    TransactionCategoryStats,
    { appuserKey: getRef(em, Appuser, appuserKey), deletedAt: undefined, source: TransactionCategoryStatsSource.USER },
  );

  const totalsByCategory = new Map<number, { count: number; label: string }>();
  for (const { category, signal } of await assignableSignals(em, tenantKey, stats)) {
    const existing = totalsByCategory.get(category.categoryKey);
    if (existing) existing.count += signal.count;
    else totalsByCategory.set(category.categoryKey, { count: signal.count, label: category.name });
  }

  return [...totalsByCategory.entries()]
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, MAX_PERSONALIZED_CATEGORIES)
    .map(([categoryKey, { label }]) => ({ categoryKey, label }));
}

function resolveAccountOwner(transaction: Transaction): undefined | { preferences?: Record<string, unknown> } {
  const account = transaction.accountKey as unknown as undefined | { accountOwnerAppuserKey?: undefined | { preferences?: Record<string, unknown> } };
  return account?.accountOwnerAppuserKey ?? undefined;
}

function resolveAccountOwnerKey(transaction: Transaction): number | undefined {
  const owner = resolveAccountOwner(transaction) as undefined | { appuserKey?: number };
  return owner && typeof owner.appuserKey === 'number' ? owner.appuserKey : undefined;
}

function resolveDirection(transaction: Transaction): 'credit' | 'debit' | 'unknown' {
  const amount = transaction.settlementAmount;
  if (typeof amount !== 'number' || Number.isNaN(amount) || amount === 0) return 'unknown';
  return amount > 0 ? 'credit' : 'debit';
}

function resolveTenantKey(tenantKey: unknown): number | undefined {
  if (typeof tenantKey === 'number') return tenantKey;
  if (tenantKey && typeof tenantKey === 'object' && 'tenantKey' in tenantKey) {
    const value = (tenantKey as { tenantKey?: number }).tenantKey;
    return typeof value === 'number' ? value : undefined;
  }
  return undefined;
}

function resolveTransactionKey(transactionKey: unknown): number {
  if (typeof transactionKey === 'number') return transactionKey;
  if (transactionKey && typeof transactionKey === 'object' && 'transactionKey' in transactionKey) {
    return (transactionKey as { transactionKey: number }).transactionKey;
  }
  return Number(transactionKey);
}

function safeErrorCode(error: unknown): string {
  const status = transportStatus(error);
  if (status !== undefined) return `transport_${status}`;
  if (error instanceof Error && error.message === 'transaction enrichment response missing') return 'empty_model_response';
  if (error instanceof Error && error.message === 'transaction enrichment invalid response') return 'invalid_model_response';
  return 'enrichment_failed';
}

function transportStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) return status;
  }
  return undefined;
}

/**
 * The budget day is a **UTC** calendar day, which for Portuguese users means the daily cap
 * resets at 01:00 local in summer rather than at midnight.
 *
 * Left as UTC deliberately. `transaction_enrichment_budget` is keyed `(tenant_key, day)`,
 * so moving the boundary to Europe/Lisbon would let every tenant reserve against two
 * different day keys during the changeover — briefly doubling the cap this exists to
 * enforce — and it changes the meaning of existing rows. It is a cost-accounting nit, not
 * a correctness bug: no user-visible behaviour depends on where the boundary falls.
 */
function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Apply a confident AI suggestion to a still-uncategorized transaction (write mode).
 *
 * The model takes seconds to answer and people don't wait for it, so everything is read again here,
 * under locks. The transaction must still be one the queue would pick: live, not hidden, split,
 * categorized by any household member or with `high` confidence (a person's or a rule's choice),
 * nor now described as a transfer or a withdrawal. One marked reviewed since the model was asked is
 * left alone too; one reviewed before that, as a rule may do, is not. The category must still be
 * one the household may use. The applied category is marked `ai_suggested` and left `reviewed=false`, so it
 * shows up in the review inbox for the user to confirm or correct — the human always stays in the
 * loop.
 *
 * Lock order: the transaction, then its category row, then the category. Splits, transfer matching,
 * rules and a person's choice take it too (`transaction-lock.ts`), and deleting a category locks no
 * transaction, so none of them can wait in a circle.
 */
async function writeSuggestedCategory(em: EntityManager, { appuserKey, result, reviewedBefore, tenantKey, threshold, transactionKey }: SuggestionToApply): Promise<keyof typeof WRITE_OUTCOMES> {
  if (!clearsWriteThreshold(result, threshold) || appuserKey === undefined) return 'not_eligible';

  // Waits for a choice another session has written but not committed.
  const transaction = await em.findOne(Transaction, { deletedAt: null, hidden: false, transactionKey }, { lockMode: LockMode.PESSIMISTIC_WRITE });
  if (!transaction || (transaction.reviewed && !reviewedBefore)) return 'not_eligible';
  if (transaction.categorizationConfidence === CategorizationConfidence.HIGH || isUncategorisableByDescription(transaction)) return 'not_eligible';
  // User categorization stores the assignment under the acting member, not the account owner.
  const existing = await em.findOne(AppuserTransactionCategory, { deletedAt: null, transactionKey: transaction });
  if (existing || (await isSplit(em, transaction))) return 'not_eligible';

  // The share lock waits for a deletion in progress and holds off a new one until this commits.
  const suggested = await em.findOne(
    Category,
    { ...assignableCategoryWhere(tenantKey), categoryKey: result.categorySuggestionKey },
    { lockMode: LockMode.PESSIMISTIC_READ },
  );
  if (!suggested) return 'category_unavailable';
  // Never write `OTHER`, at any confidence (see `isUninformativeCategory`).
  if (isUninformativeCategory(suggested)) return 'not_eligible';

  const assignment = new AppuserTransactionCategory();
  assignment.appuserKey = getRef(em, Appuser, appuserKey);
  assignment.transactionKey = transaction;
  assignment.categoryKey = suggested;
  assignment.source = AppuserTransactionCategorySource.OPENAI;
  em.persist(assignment);

  transaction.categorizationConfidence = CategorizationConfidence.MEDIUM;
  transaction.categorizationReason = 'ai_suggested';
  transaction.reviewed = false;
  return 'applied';
}
