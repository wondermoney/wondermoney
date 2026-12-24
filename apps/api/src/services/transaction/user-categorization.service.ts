import type { EntityManager } from '@mikro-orm/postgresql';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import type { Category } from '@entity/Category';
import type { Transaction } from '@entity/Transaction';
import { Source as StatSource } from '@entity/TransactionCategoryStats';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import { stampTransactionEnrichmentOutcome } from '@service/transaction-enrichment/transaction-enrichment-outcome.service';
import { markUserCategorized } from '@service/transaction/categorization-confidence';
import { decrementMerchantCategoryStat, incrementMerchantCategoryStat, learnAppuserMerchantCategory } from '@service/transaction/merchant-category-stats.service';
import { lockTransactionRows } from '@service/transaction/transaction-lock';
import { removeSplitsBeforeCategorizing } from '@service/transaction/transaction-split.service';

export interface UserCategorizationInput {
  /** The household member making the choice — their merchant votes and learned mapping are updated. */
  actor: Appuser;
  /** Already resolved through `findAssignableCategory`. */
  category: Category;
  /**
   * The transactions were created in this same change (an import), so they have no split to drop
   * and no AI suggestion to close, and their merchants are left for the caller to teach once the
   * whole change is written ({@link learnMerchantCategories}): a merchant learned part-way would
   * categorize the change's other rows of that merchant.
   */
  freshRows?: boolean;
  /** Persisted transactions with `appuserTransactionCategories.categoryKey` and `transactionMerchantKey` loaded. */
  transactions: Transaction[];
}

/** One transaction a member categorized, as {@link learnMerchantCategories} reads it. */
export interface MerchantCategoryChoice {
  category: Category;
  merchant: TransactionMerchant;
  transactionDate?: Date | null;
  transactionKey: number;
}

/**
 * A household member explicitly put `category` on these transactions. This is the one place that
 * knows everything that follows from that choice:
 *
 * - the category assignment (`AppuserTransactionCategory`) is moved, or created if there was none;
 * - categorization confidence is stamped `high` / `user_edit` (`reviewed` is the caller's call);
 * - an outstanding AI suggestion is marked accepted or overridden;
 * - the actor's merchant→category vote moves from the old category to the new one, and the
 *   per-user merchant mapping is learned — only where the transaction has a merchant;
 * - a split transaction stops being split: one category now covers its whole amount (a transaction
 *   shared in an expense group keeps its shares, all moved to the new category).
 *
 * With `freshRows` only the first two apply (see {@link UserCategorizationInput.freshRows}).
 *
 * Returns each transaction's previous category (`undefined` when it had none) by `transactionKey`,
 * so callers can write their audit entries.
 */
export async function applyUserCategorization(em: EntityManager, input: UserCategorizationInput): Promise<Map<number, Category | undefined>> {
  const { actor, category, freshRows = false, transactions } = input;
  const previousCategories = new Map<number, Category | undefined>();
  const write = async (tx: EntityManager) => {
    const late = freshRows ? new Map<number, AppuserTransactionCategory>() : await lockForCategorizing(tx, transactions);
    if (!freshRows) await removeSplitsBeforeCategorizing(tx, transactions, actor.appuserKey, category);

    for (const transaction of transactions) {
      const assignment = transaction.appuserTransactionCategories.getItems()[0] ?? late.get(transaction.transactionKey);
      previousCategories.set(transaction.transactionKey, assignment?.categoryKey);
      if (assignment) {
        assignment.categoryKey = category;
        tx.persist(assignment);
      } else {
        const created = new AppuserTransactionCategory();
        created.appuserKey = actor;
        created.transactionKey = transaction;
        created.categoryKey = category;
        created.source = Source.USER;
        // Setting the owning side also adds `created` to the loaded inverse collection (MikroORM
        // propagation), so the caller's in-memory transaction reflects the new category.
        tx.persist(created);
      }
      markUserCategorized(transaction);
      tx.persist(transaction);
    }
    await tx.flush();
  };
  await (freshRows || em.isInTransaction() ? write(em) : em.transactional(write));
  if (freshRows) return previousCategories;

  const learned: MerchantCategoryChoice[] = [];
  for (const transaction of transactions) {
    await stampTransactionEnrichmentOutcome(em, transaction.transactionKey, category.categoryKey);
    const merchant = transaction.transactionMerchantKey;
    if (!merchant) continue;
    // Each write is an atomic upsert/update, so concurrent or double-submitted edits can't race on
    // the per-user unique constraint (API-QB).
    const previous = previousCategories.get(transaction.transactionKey);
    if (previous) await decrementMerchantCategoryStat(em, merchant, previous, actor);
    learned.push({ category, merchant, transactionDate: transaction.transactionDate, transactionKey: transaction.transactionKey });
  }
  await learnMerchantCategories(em, actor, learned);

  return previousCategories;
}

/**
 * Teach the actor's merchant statistics and learned mappings from transactions they categorized:
 * one vote per transaction, written once per (merchant, category), and each merchant's learned
 * category is that of its most recent transaction (by date, then the later-stored one), whatever
 * order the choices come in. The rows are written in (merchant, category) order, so two changes
 * teaching the same merchants at once take their row locks in the same order.
 */
export async function learnMerchantCategories(em: EntityManager, actor: Appuser, choices: readonly MerchantCategoryChoice[]): Promise<void> {
  const votes = new Map<string, { category: Category; count: number; merchant: TransactionMerchant }>();
  const latest = new Map<number, MerchantCategoryChoice>();
  for (const choice of choices) {
    const key = `${choice.merchant.transactionMerchantKey}:${choice.category.categoryKey}`;
    const vote = votes.get(key) ?? { category: choice.category, count: 0, merchant: choice.merchant };
    vote.count += 1;
    votes.set(key, vote);
    const current = latest.get(choice.merchant.transactionMerchantKey);
    if (!current || isLater(choice, current)) latest.set(choice.merchant.transactionMerchantKey, choice);
  }
  const byMerchantThenCategory = (a: { category: Category; merchant: TransactionMerchant }, b: { category: Category; merchant: TransactionMerchant }) =>
    a.merchant.transactionMerchantKey - b.merchant.transactionMerchantKey || a.category.categoryKey - b.category.categoryKey;
  for (const { category, count, merchant } of [...votes.values()].sort(byMerchantThenCategory)) await incrementMerchantCategoryStat(em, merchant, category, actor, StatSource.USER, count);
  for (const { category, merchant } of [...latest.values()].sort(byMerchantThenCategory)) await learnAppuserMerchantCategory(em, actor, merchant, category);
}

/**
 * Lock the rows being categorized (`transaction-lock.ts`), then read the categories that appeared on
 * them after the caller loaded them without one: the AI's, or a partner's, which this choice replaces.
 */
function isLater(choice: MerchantCategoryChoice, than: MerchantCategoryChoice): boolean {
  const at = choice.transactionDate?.getTime() ?? Number.NEGATIVE_INFINITY;
  const thanAt = than.transactionDate?.getTime() ?? Number.NEGATIVE_INFINITY;
  return at === thanAt ? choice.transactionKey > than.transactionKey : at > thanAt;
}

async function lockForCategorizing(tx: EntityManager, transactions: Transaction[]): Promise<Map<number, AppuserTransactionCategory>> {
  const byTenant = Map.groupBy(transactions, (transaction) => transaction.tenantKey?.tenantKey);
  for (const [tenantKey, rows] of byTenant) {
    if (tenantKey !== undefined) await lockTransactionRows(tx, tenantKey, rows.map((row) => row.transactionKey));
  }
  const without = transactions.filter((transaction) => transaction.appuserTransactionCategories.getItems().length === 0);
  if (without.length === 0) return new Map();
  const late = await tx.find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { $in: without } }, { filters: { [HIDDEN_FILTER]: false }, populate: ['categoryKey'] });
  return new Map(late.map((assignment) => [assignment.transactionKey.transactionKey, assignment]));
}
