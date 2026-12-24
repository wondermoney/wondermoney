import crypto from 'node:crypto';

import type { FilterQuery } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import {
  buildTransactionEnrichmentConfig,
  type TransactionEnrichmentConfig,
} from '@app/jobs/transaction-enrichment.config';
import {
  enqueueTransactionEnrichmentGptJob,
} from '@app/jobs/transaction-enrichment.queue';
import { Tenant } from '@entity/Tenant';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import type { Enqueue } from '@service/queue/enqueue';
import { getRef } from '@utils/em-helpers';
import logger from '@utils/logger';

import { categorisableByDescriptionWhere } from './enrichment-eligibility';
import { buildTransactionEnrichmentIdempotencyKey } from './idempotency';

/**
 * Upper bound on how many candidate transactions a single ingestion event will enqueue for
 * enrichment. Keeps volume predictable per sync/import; anything above this is picked up by the
 * next ingestion.
 */
const CANDIDATE_BATCH_LIMIT = 200;

/**
 * Why a skipped enrichment got no answer it could use: the category the model chose was deleted
 * while it was thinking. The only outcome after which a row is queued again.
 */
export const CATEGORY_UNAVAILABLE_REASON = 'category_unavailable';

interface EnqueueTransactionEnrichmentDeps {
  config?: TransactionEnrichmentConfig;
  em?: EntityManager;
  enqueue?: Enqueue;
  logger?: Pick<Logger, 'info' | 'warn'>;
}

type EnrichmentSource = 'account-initial-sync' | 'manual-transaction' | 'transaction-import';

/**
 * Best-effort producer for the DeepSeek transaction-enrichment pipeline.
 *
 * Called after transaction ingestion (bank sync / CSV import) to enqueue eligible transactions for
 * async, post-sync, non-critical enrichment. Strictly fail-open: it never throws to the caller and
 * never blocks or slows the ingestion path. Dormant by default — when the kill switch is off or the
 * mode is `off`, it returns immediately without touching the database.
 */
export async function enqueueTransactionEnrichmentForTenant(
  tenantKey: number,
  source: EnrichmentSource,
  deps: EnqueueTransactionEnrichmentDeps = {},
): Promise<void> {
  const log = deps.logger ?? logger;

  try {
    // Build config INSIDE the try so a malformed TRANSACTION_ENRICHMENT_GPT_* env var can never
    // throw out of this producer into the ingestion path — fail-open even when misconfigured.
    const config = deps.config ?? buildTransactionEnrichmentConfig();

    // Kill switch + mode gate BEFORE any work: no boss, no DB query.
    if (!config.enabled || config.mode === 'off') return;

    const em = deps.em ?? DI.em;
    const enqueue = deps.enqueue;
    if (!enqueue) throw new Error('Transaction enrichment requires an enqueue dependency when enabled');

    // Accounts whose owner hid AI: nothing from them may reach a model. The deterministic
    // categorizers still run; only this model-backed pipeline skips them.
    const hiddenAiAccountKeys = await hiddenAiAccountKeysForTenant(em, tenantKey);

    // Exclude transactions that already have an enrichment row, whatever came of it, unless the
    // category it chose was deleted before it could be written. Shadow mode never changes
    // categorizationConfidence, so enriched rows stay in the NONE/LOW pool forever; without this
    // exclusion (plus a deterministic ORDER BY) a tenant with >LIMIT low-confidence txns would keep
    // re-fetching the same enriched page and the tail would never be reached. We fetch
    // the already-enriched transaction keys as a bounded array and pass them to `$nin` — a
    // QueryBuilder object can't be embedded directly into `em.find`'s where (it stringifies to
    // '[object Object]' and produces invalid SQL).
    const enrichedRows = await em
      .createQueryBuilder(TransactionEnrichment, 'te')
      .select('transactionKey')
      .where({ $or: [{ eligibilityReason: null }, { eligibilityReason: { $ne: CATEGORY_UNAVAILABLE_REASON } }], tenantKey: getRef(em, Tenant, tenantKey) })
      .execute<{ transactionKey: number }[]>();

    // `execute()` maps rows to *entity property* names, so these come back as `transactionKey`,
    // not as the `transaction_key` column. Reading `row.transaction_key` would give
    // `undefined` for every row, and `$nin` would become `transaction_key NOT IN (NULL, NULL, …)`,
    // which is UNKNOWN for every row in SQL: the candidate query would match nothing and a tenant
    // would starve silently from its first enrichment row on.
    //
    // The `filter` guards that. If this shape ever changes, an empty exclusion list
    // costs a redundant enqueue — idempotency-keyed, so harmless — instead of switching the feature
    // off. Fail toward doing the work, not toward silence.
    const enrichedTransactionKeys = enrichedRows
      .map((row) => row.transactionKey)
      .filter((key): key is number => typeof key === 'number');

    if (enrichedRows.length > 0 && enrichedTransactionKeys.length === 0) {
      log.warn(
        { enrichedRows: enrichedRows.length, tenantKey },
        'Transaction enrichment: every already-enriched key read as non-numeric; exclusion skipped',
      );
    }

    // Withdrawals and transfers never reach the model. A bank branch name resolves to a merchant,
    // so `LEV ATM 3170 BPI Braga` has one and looks like an ordinary card purchase, which is how the
    // model came to categorise cash withdrawals as FUEL. Everything that rules a row out is part of
    // this query: such rows stay uncategorized for good, so dropping them after the limit would let
    // the oldest ones fill every page and no newer purchase would ever be reached.
    const candidates = await em.find(
      Transaction,
      {
        categorizationConfidence: { $in: [CategorizationConfidence.NONE, CategorizationConfidence.LOW] },
        deletedAt: undefined,
        // A person looked at it and left it without a category.
        reviewed: false,
        tenantKey,
        transactionMerchantKey: { $ne: null },
        ...(hiddenAiAccountKeys.length > 0
          ? { $or: [{ accountKey: { $nin: hiddenAiAccountKeys } }, { accountKey: null }] }
          : {}),
        ...(enrichedTransactionKeys.length > 0 ? { transactionKey: { $nin: enrichedTransactionKeys } } : {}),
        ...categorisableByDescriptionWhere(),
      } as FilterQuery<Transaction>,
      { limit: CANDIDATE_BATCH_LIMIT, orderBy: { transactionKey: 'ASC' } },
    );
    // Say so. A silent return makes a pipeline that has stopped producing indistinguishable from
    // one with nothing to do. `enqueued: 0` in the logs is the signal; its absence means the
    // producer never ran, which is a different and equally useful fact.
    log.info(
      {
        candidates: candidates.length,
        enriched: enrichedTransactionKeys.length,
        hiddenAiAccounts: hiddenAiAccountKeys.length,
        source,
        tenantKey,
      },
      'Transaction enrichment candidates selected',
    );
    if (candidates.length === 0) return;

    for (const transaction of candidates) {
      const idempotencyKey = buildTransactionEnrichmentIdempotencyKey(
        transaction.transactionKey,
        tenantKey,
        config.promptVersion,
        config.modelVersion,
      );
      const enrichment = new TransactionEnrichment();
      enrichment.transactionKey = transaction;
      enrichment.tenantKey = getRef(em, Tenant, tenantKey);
      enrichment.idempotencyKey = idempotencyKey;
      enrichment.inputHash = '';
      enrichment.modelVersion = config.modelVersion;
      enrichment.promptVersion = config.promptVersion;
      enrichment.status = TransactionEnrichmentStatus.PENDING;
      await em.transactional(async (tx) => {
        // One live enrichment per idempotency key: a try whose category was deleted makes way for
        // this one, and stays as a deleted row with what it cost.
        await tx.nativeUpdate(
          TransactionEnrichment,
          { deletedAt: null, eligibilityReason: CATEGORY_UNAVAILABLE_REASON, tenantKey: getRef(tx, Tenant, tenantKey), transactionKey: transaction },
          { deletedAt: new Date(), updatedAt: new Date() },
        );
        await tx.persist(enrichment).flush();
      });

      await enqueueTransactionEnrichmentGptJob(
        {
          correlationId: crypto.randomUUID(),
          idempotencyKey,
          modelVersion: config.modelVersion,
          promptVersion: config.promptVersion,
          transactionEnrichmentKey: enrichment.transactionEnrichmentKey,
        },
        { enqueue },
      );
    }
  } catch (error) {
    log.warn(
      { error: error instanceof Error ? error.message : 'unknown', source, tenantKey },
      'Transaction enrichment enqueue failed',
    );
  } finally { /* fail-open producer never owns the queue lifecycle */ }
}

/**
 * The accounts in this household whose owner hid AI.
 *
 * Raw SQL because the preference is a jsonb document; the tenant and the soft delete are named
 * explicitly, as every raw query that bypasses the ORM filter must be.
 */
async function hiddenAiAccountKeysForTenant(em: EntityManager, tenantKey: number): Promise<number[]> {
  const rows = await em.getConnection().execute<{ accountKey: number | string }[]>(
    `select account."account_key" as "accountKey"
       from "account" account
       join "appuser" owner on owner."appuser_key" = account."account_owner_appuser_key"
      where account."tenant_key" = ? and account."deleted_at" is null
        and owner."preferences"->>'aiHidden' = 'true'`,
    [tenantKey],
  );
  return rows.map((row) => Number(row.accountKey)).filter((key) => Number.isInteger(key));
}
