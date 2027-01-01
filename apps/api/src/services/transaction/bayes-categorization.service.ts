/**
 * The local, token-free categorization pass.
 *
 * It runs after the deterministic categorizer and before AI enrichment, on the rows an ingestion
 * just created. It trains one naive-Bayes model per household and viewer from the viewer's own
 * confirmed categories, then labels a row only when the model is sure. Nothing is persisted about
 * the model itself: it is rebuilt per batch, which keeps v1 stateless.
 *
 * This is not AI. It reads the database and computes locally, so it runs even for a person who
 * hid AI; only a row it leaves unassigned can reach the enrichment queue.
 */
import { UniqueConstraintViolationException } from '@mikro-orm/core';
import type { EntityManager, FilterQuery } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { isUncategorisableByDescription } from '@service/transaction-enrichment/enrichment-eligibility';
import { applyCategorizationOutcome } from '@service/transaction/categorization-confidence';
import { assignableCategoryWhere } from '@service/transaction/household-category';
import { lockTransactionRows } from '@service/transaction/transaction-lock';
import { transactionScopeWhere } from '@service/transaction/transaction-scope';
import { errorText } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import logger from '@utils/logger';

import {
  type BayesModel,
  bayesThresholds,
  type BayesThresholds,
  type BayesTrainingSample,
  decideBayes,
  isBayesCategorizationEnabled,
  scoreBayes,
  trainBayesModel,
} from './bayes-categorizer';

/** How far back the model looks. A cap keeps a long history from turning one sync into a scan. */
const TRAINING_ROW_LIMIT = 5000;
/** How many of the rows it is sure about are written at a time. */
const WRITE_BATCH_SIZE = 100;

export interface BayesCategorizationTarget {
  tenantKey: number;
  viewerAppuserKey: number;
}

/** A training row, with the date the eval script orders its holdout by. */
export interface LoadedTrainingSample extends BayesTrainingSample {
  transactionDate: Date | null;
}

/** One trained model plus the thresholds it is applied with; reuse it for the whole batch. */
export interface BayesCategorizationBatch {
  model: BayesModel | null;
  thresholds: BayesThresholds;
  viewerAppuserKey: number;
}

export interface BayesCategorizationOptions {
  /** Overrides the environment switch, for callers that already know. */
  enabled?: boolean;
  thresholds?: BayesThresholds;
}

/**
 * Train the viewer's model once for a batch. Returns null when the pass is switched off, so a
 * caller can skip the work entirely.
 */
export async function prepareBayesCategorization(
  em: EntityManager,
  target: BayesCategorizationTarget,
  options: BayesCategorizationOptions = {},
): Promise<BayesCategorizationBatch | null> {
  if (!(options.enabled ?? isBayesCategorizationEnabled())) return null;
  const samples = await loadBayesTrainingSamples(em, target);
  return {
    model: trainBayesModel(samples),
    thresholds: options.thresholds ?? bayesThresholds(),
    viewerAppuserKey: target.viewerAppuserKey,
  };
}

/**
 * Label the batch's rows the model is sure about. Rows that already have a category, that the
 * model abstains on, or that no categorizer can legitimately label (withdrawals and transfers)
 * are left alone. Returns how many rows were assigned.
 */
export async function applyBayesCategorization(
  em: EntityManager,
  batch: BayesCategorizationBatch | null,
  transactions: readonly Transaction[],
): Promise<number> {
  if (!batch?.model || transactions.length === 0) return 0;

  const { model, thresholds, viewerAppuserKey } = batch;
  const isSure = (transaction: Transaction) => predict(model, thresholds, transaction) !== null;
  const existing = await em.find(AppuserTransactionCategory, { appuserKey: getRef(em, Appuser, viewerAppuserKey), deletedAt: undefined, transactionKey: { $in: [...transactions] } });
  const categorized = new Set(existing.map((assignment) => assignment.transactionKey.transactionKey));
  const sure = transactions.filter((transaction) => !categorized.has(transaction.transactionKey) && isSure(transaction));
  let assigned = 0;

  for (let start = 0; start < sure.length; start += WRITE_BATCH_SIZE) {
    const together = sure.slice(start, start + WRITE_BATCH_SIZE);
    try {
      assigned += await categorizeSure(em, { model, thresholds, viewerAppuserKey }, together);
    } catch {
      // One by one, because one row must never cost the sync its other suggestions.
      for (const transaction of together) {
        try {
          assigned += await categorizeSure(em, { model, thresholds, viewerAppuserKey }, [transaction]);
        } catch (error) {
          // A row a concurrent writer already categorized is skipped; anything else is logged.
          if (error instanceof UniqueConstraintViolationException) continue;
          logger.warn({ error: errorText(error), transactionKey: transaction.transactionKey }, 'Bayes categorization failed for a transaction');
        }
      }
    }
  }

  return assigned;
}

/** The category the model is sure of, for a row that may get one. */
function predict(model: BayesModel, thresholds: BayesThresholds, transaction: Transaction) {
  if (transaction.categorizationConfidence === CategorizationConfidence.HIGH) return null;
  if (isUncategorisableByDescription(transaction)) return null;
  return decideBayes(scoreBayes(model, featuresOfTransaction(transaction)), thresholds);
}

/**
 * Write the categories in one database transaction, on an entity manager of its own. The rows, on any
 * of the household's accounts, are locked and read again first: one a person has categorized or changed
 * since is decided on as it is now.
 */
function categorizeSure(em: EntityManager, { model, thresholds, viewerAppuserKey }: BayesCategorizationBatch & { model: BayesModel }, sure: readonly Transaction[]): Promise<number> {
  return em.fork({ keepTransactionContext: true }).transactional(async (tx) => {
    const keys = sure.map((transaction) => transaction.transactionKey);
    for (const tenantKey of [...new Set(sure.flatMap((transaction) => transaction.tenantKey?.tenantKey ?? []))].sort((a, b) => a - b)) await lockTransactionRows(tx, tenantKey, keys);
    const viewer = getRef(tx, Appuser, viewerAppuserKey);
    const rows = await tx.find(Transaction, { deletedAt: null, transactionKey: { $in: keys } }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    const existing = await tx.find(AppuserTransactionCategory, { appuserKey: viewer, deletedAt: undefined, transactionKey: { $in: [...rows] } });
    const categorized = new Set(existing.map((assignment) => assignment.transactionKey.transactionKey));
    const categories = new Map<string, Category | null>();
    let assigned = 0;
    for (const transaction of rows) {
      // A category a person chose, or took away, is theirs, whoever in the household did.
      if (categorized.has(transaction.transactionKey) || transaction.categorizationReason === 'user_edit') continue;
      const prediction = predict(model, thresholds, transaction);
      const category = prediction && await resolveCategory(tx, categories, prediction.categoryKey, transaction);
      if (!category) continue;
      const assignment = new AppuserTransactionCategory();
      assignment.appuserKey = viewer;
      assignment.transactionKey = transaction;
      assignment.categoryKey = category;
      assignment.source = Source.DETERMINISTIC;
      tx.persist(assignment);
      applyCategorizationOutcome(transaction, 'bayes_suggested');
      assigned += 1;
    }
    await tx.flush();
    return assigned;
  });
}

/**
 * The viewer's own confirmed categories in the household, oldest-to-newest irrelevant: the model
 * only counts. Scoped by tenant and by account privacy through the shared transaction scope, so a
 * co-member's private rows never train the viewer's model.
 */
export async function loadBayesTrainingSamples(
  em: EntityManager,
  target: BayesCategorizationTarget,
): Promise<LoadedTrainingSample[]> {
  const rows = await em.find(
    Transaction,
    {
      ...transactionScopeWhere({
        includeHidden: false,
        includeNonSpending: true,
        includeTransfers: false,
        statuses: 'not-expired',
        tenantKey: target.tenantKey,
        viewerAppuserKey: target.viewerAppuserKey,
      }),
      deletedAt: undefined,
      tenantKey: target.tenantKey,
    } as FilterQuery<Transaction>,
    { limit: TRAINING_ROW_LIMIT, orderBy: { transactionDate: 'DESC' }, populate: ['appuserTransactionCategories'] },
  );

  const samples: LoadedTrainingSample[] = [];
  for (const transaction of rows) {
    if (isUncategorisableByDescription(transaction)) continue;
    const assignment = transaction.appuserTransactionCategories.getItems().find(
      (item) => !item.deletedAt
        && item.appuserKey.appuserKey === target.viewerAppuserKey
        && (item.source === Source.USER || item.source === Source.MANUAL || transaction.categorizationConfidence === CategorizationConfidence.HIGH),
    );
    const categoryKey = assignment?.categoryKey.categoryKey;
    if (typeof categoryKey !== 'number') continue;

    const amount = transaction.appuserSettlementAmount ?? transaction.editedSettlementAmount ?? transaction.settlementAmount ?? null;
    if (amount === null) continue;

    samples.push({
      accountKey: transaction.accountKey?.accountKey ?? null,
      amount,
      categoryKey,
      description: transaction.description ?? transaction.descriptionDirty ?? null,
      direction: amount >= 0 ? 'in' : 'out',
      merchantKey: transaction.transactionMerchantKey?.transactionMerchantKey ?? null,
      transactionDate: transaction.transactionDate ?? null,
    });
  }
  return samples;
}

function featuresOfTransaction(transaction: Transaction) {
  const amount = transaction.appuserSettlementAmount ?? transaction.editedSettlementAmount ?? transaction.settlementAmount ?? null;
  return {
    accountKey: transaction.accountKey?.accountKey ?? null,
    amount,
    description: transaction.description ?? transaction.descriptionDirty ?? null,
    direction: (amount ?? 0) >= 0 ? ('in' as const) : ('out' as const),
    merchantKey: transaction.transactionMerchantKey?.transactionMerchantKey ?? null,
  };
}

/**
 * A category the row's household may use: any live one of the household, whoever in it created
 * it, or a system one. Cached for the batch, by household and category.
 */
async function resolveCategory(
  em: EntityManager,
  cache: Map<string, Category | null>,
  categoryKey: number,
  transaction: Transaction,
): Promise<Category | null> {
  const tenantKey = transaction.tenantKey?.tenantKey;
  const cacheKey = `${tenantKey ?? 'none'}:${categoryKey}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  const category = await em.findOne(Category, { ...assignableCategoryWhere(tenantKey), categoryKey });
  cache.set(cacheKey, category);
  return category;
}
