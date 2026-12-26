import type { EntityManager } from '@mikro-orm/core';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Appuser } from '@entity/Appuser';
import { AppuserMerchantCategory } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { Transaction } from '@entity/Transaction';
import { TransactionCategoryStats, Source as VoteSource } from '@entity/TransactionCategoryStats';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { safeErrorReason } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import logger from '@utils/logger';

import { applyCategorizationOutcome } from './categorization-confidence';
import { assignableCategoryWhere } from './household-category';
import categorizer, { type EntityManagerLike, learnedTextOf, merchantsByText } from './transaction-deterministic-categorization.service';
import { lockTransactionRows } from './transaction-lock';

/** How many transactions are categorized, and written, at a time. */
const BATCH_SIZE = 100;

/**
 * Learned categorization of transactions just stored, in one household: what the categorizer reads is
 * read once for a batch, and what it decides is written in one database transaction. That locks the
 * transactions and reads them first, so one a person has categorized or changed since is decided on as
 * it is now. When the database refuses it, each transaction is categorized on its own, so only the
 * refused one is left out. Never throws: a transaction it fails on stays as it is. Returns how many got
 * a category.
 */
export async function categorizeNewTransactions(em: EntityManager, appuser: Appuser, tenantKey: number, transactionKeys: readonly number[]): Promise<number> {
  let assigned = 0;
  let merchants: Map<string, TransactionMerchant[]> | undefined;
  const categorize = async (keys: readonly number[]) => {
    merchants ??= merchantsByText(await em.fork({ keepTransactionContext: true }).find(TransactionMerchant, { deletedAt: undefined, tenantKey: { tenantKey } }));
    return categorizeLocked(em, appuser, tenantKey, keys, merchants);
  };
  for (let start = 0; start < transactionKeys.length; start += BATCH_SIZE) {
    const batch = transactionKeys.slice(start, start + BATCH_SIZE);
    try {
      assigned += await categorize(batch);
    } catch (error) {
      logger.warn({ reason: safeErrorReason(error) }, 'Deterministic categorization failed');
      if (batch.length === 1) continue;
      for (const transactionKey of batch) {
        try {
          assigned += await categorize([transactionKey]);
        } catch (failure) {
          logger.warn({ reason: safeErrorReason(failure) }, 'Deterministic categorization failed');
        }
      }
    }
  }
  return assigned;
}

/** On an entity manager of its own, dropped with what it holds when the database refuses the write. */
function categorizeLocked(em: EntityManager, appuser: Appuser, tenantKey: number, transactionKeys: readonly number[], merchants: Map<string, TransactionMerchant[]>): Promise<number> {
  return em.fork({ keepTransactionContext: true }).transactional(async (tx) => {
    await lockTransactionRows(tx, tenantKey, transactionKeys);
    const found = await tx.find(Transaction, { deletedAt: null, tenantKey: { tenantKey }, transactionKey: { $in: [...transactionKeys] } }, { filters: { [HIDDEN_FILTER]: false }, orderBy: { transactionKey: 'asc' } });
    // A category a person chose, or took away, is theirs, whoever in the household did.
    const batch = found.filter((transaction) => transaction.transactionMerchantKey && transaction.categorizationReason !== 'user_edit');
    if (batch.length === 0) return 0;
    const viewer = getRef(tx, Appuser, appuser.appuserKey);
    const { assignments, reader } = await readSignals(tx, viewer, tenantKey, batch, merchants);
    for (const transaction of batch) {
      const result = await categorizer.categorizeTransactionDeterministically({ appuser: viewer, transaction }, { em: reader, merchantsNamed: (text) => merchants.get(text) ?? [] });
      applyCategorizationOutcome(transaction, result.reason);
    }
    for (const assignment of assignments) tx.persist(assignment);
    await tx.flush();
    return assignments.length;
  });
}

function groupByMerchant<T extends { transactionMerchantKey: TransactionMerchant }>(signals: readonly T[]): Map<number, T[]> {
  const byMerchant = new Map<number, T[]>();
  for (const signal of signals) {
    const key = signal.transactionMerchantKey.transactionMerchantKey;
    byMerchant.set(key, [...byMerchant.get(key) ?? [], signal]);
  }
  return byMerchant;
}

/** What the categorizer reads, read for the whole batch, and the categories it gives, kept to be written together. */
async function readSignals(em: EntityManager, appuser: Appuser, tenantKey: number, batch: readonly Transaction[], merchants: Map<string, TransactionMerchant[]>): Promise<{ assignments: AppuserTransactionCategory[]; reader: EntityManagerLike }> {
  const existing = new Map((await em.find(AppuserTransactionCategory, { appuserKey: appuser, deletedAt: undefined, transactionKey: { $in: [...batch] } })).map((assignment) => [assignment.transactionKey.transactionKey, assignment]));
  const named = [...new Set(batch.flatMap((transaction) => merchants.get(learnedTextOf(transaction) ?? '') ?? []))];
  const mappings = named.length === 0 ? [] : await em.find(AppuserMerchantCategory, { appuserKey: appuser, deletedAt: undefined, transactionMerchantKey: { $in: named } });
  const votes = named.length === 0 ? [] : await em.find(TransactionCategoryStats, { appuserKey: appuser, deletedAt: undefined, source: VoteSource.USER, transactionMerchantKey: { $in: named } });
  const categoryKeys = [...new Set([...mappings, ...votes].map((signal) => signal.categoryKey.categoryKey))];
  const categories = categoryKeys.length === 0 ? [] : await em.find(Category, { ...assignableCategoryWhere(tenantKey), categoryKey: { $in: categoryKeys } });
  const [mappingsOf, votesOf] = [groupByMerchant(mappings), groupByMerchant(votes)];
  const assignments: AppuserTransactionCategory[] = [];

  const find = (entity: unknown, where: Record<string, unknown>): object[] => {
    if (entity === Category) return categories.filter((category) => (where['categoryKey'] as { $in: number[] }).$in.includes(category.categoryKey));
    const merchantKey = (where['transactionMerchantKey'] as TransactionMerchant).transactionMerchantKey;
    if (entity === AppuserMerchantCategory) return mappingsOf.get(merchantKey) ?? [];
    if (entity === TransactionCategoryStats) return votesOf.get(merchantKey) ?? [];
    throw new Error('Learned categorization read something its batch did not');
  };
  const reader: EntityManagerLike = {
    find: <T>(entity: new (...args: never[]) => T, where: Record<string, unknown>) => Promise.resolve(find(entity, where) as T[]),
    findOne: <T>(_entity: new (...args: never[]) => T, where: Record<string, unknown>) => Promise.resolve((existing.get((where['transactionKey'] as Transaction).transactionKey) ?? null) as null | T),
    persist: (assignment) => {
      assignments.push(assignment as AppuserTransactionCategory);
      return { flush: () => Promise.resolve() };
    },
  };
  return { assignments, reader };
}
