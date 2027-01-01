import type { EntityManager } from '@mikro-orm/postgresql';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Appuser } from '@entity/Appuser';
import type { Category } from '@entity/Category';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { changeTransactionTags } from '@service/tag/tag.service';
import { MANUAL_CATEGORIZATION_SOURCE, TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { lockAccountsOf, lockTransactionRows } from '@service/transaction/transaction-lock';
import { rematchTransfersAfterEdit } from '@service/transaction/transfer-matching.service';
import { applyUserCategorization } from '@service/transaction/user-categorization.service';
import { errorText } from '@utils/database-error';
import logger from '@utils/logger';

/** What `applyBulkTransactionChange` needs loaded on each transaction. */
export const BULK_CHANGE_POPULATE = ['appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] as const;

export interface BulkTransactionActor {
  /** The member making the change: their merchant votes move, and the audit names them. */
  appuser: Appuser;
  tenant: Tenant;
}

export interface BulkTransactionChange {
  addTagIds?: number[];
  /** Already resolved through `findAssignableCategory`. Categorizing also marks the rows reviewed. */
  category?: Category | null;
  hidden?: boolean;
  removeTagIds?: number[];
  /** Only `true` does anything: this change never marks a row unreviewed. */
  reviewed?: boolean;
}

/**
 * Categorize, mark reviewed, hide or unhide, and tag or untag many transactions at once.
 *
 * The one implementation behind `PATCH /v1/account/transaction` and an applied assistant proposal,
 * so the two leave the same rows and the same audit entries behind. `transactions` were loaded by
 * the caller through the tenant filter (`loadTransactionSelection`) with
 * {@link BULK_CHANGE_POPULATE}. `auditSource` is the audit's `source`: `bulk-update` for the
 * endpoint, `assistant-proposal` for a confirmed proposal.
 *
 * Returns the keys of the transactions whose category this change moved (empty without a
 * category, and leaving out rows that already had it).
 */
export async function applyBulkTransactionChange(
  em: EntityManager,
  actor: BulkTransactionActor,
  transactions: Transaction[],
  change: BulkTransactionChange,
  options: { auditSource?: string } = {},
): Promise<{ recategorizedTransactionKeys: number[] }> {
  const { appuser, tenant } = actor;
  const { category = null, hidden, reviewed } = change;
  const selectedKeys = transactions.map((transaction) => transaction.transactionKey);

  // Tags are resolved (404 for a tag that is not the household's) before anything is written.
  const tags = { add: change.addTagIds ?? [], remove: change.removeTagIds ?? [] };
  const tagChanges = tags.add.length > 0 || tags.remove.length > 0
    ? await em.transactional(async (tx) => {
        await lockTransactionRows(tx, tenant.tenantKey, selectedKeys);
        const applied = await changeTransactionTags(tx, { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey }, transactions, tags);
        await tx.flush();
        return applied;
      })
    : new Map<number, { from: number[]; to: number[] }>();
  // Bulk categorize persists the assignment and learns the merchant mapping exactly like the
  // single-transaction path — both go through applyUserCategorization, which also hands back each
  // transaction's *original* category so the audit `from` recorded below stays correct.
  const originalCategoryByTransaction = category
    ? await applyUserCategorization(em, { actor: appuser, category, transactions })
    : new Map<number, Category | undefined>();

  // The `reviewed` flag is uniform across every selected transaction, so this is a single bulk UPDATE
  // rather than one per transaction. nativeUpdate bypasses the tenant filter, so scope explicitly by
  // tenant (the ids were already validated against the household via the filtered load).
  const shouldSetReviewed = !!reviewed || !!category;
  // Only include the fields the caller actually intends to change. `hidden` is bidirectional
  // (true/false), unlike `reviewed` which this only ever sets to true — building this
  // unconditionally would silently reset `reviewed` to false on a hidden-only call.
  const transactionUpdate: { hidden?: boolean; reviewed?: boolean } = {};
  if (shouldSetReviewed) transactionUpdate.reviewed = true;
  if (hidden !== undefined) transactionUpdate.hidden = hidden;
  if (Object.keys(transactionUpdate).length > 0 && selectedKeys.length > 0) {
    await em.transactional(async (tx) => {
      await lockTransactionRows(tx, tenant.tenantKey, selectedKeys);
      await tx.nativeUpdate(
        Transaction,
        {
          deletedAt: undefined,
          tenantKey: tenant,
          transactionKey: { $in: selectedKeys },
        },
        transactionUpdate,
        // The selected rows may be hidden ones (to unhide them); the keys already scope the update.
        { filters: { [HIDDEN_FILTER]: false } },
      );
    });
  }

  // Best-effort audit of the bulk review/category/hidden/tag change (one row per transaction),
  // written in one flush rather than one per row: a filter can select thousands.
  const entries: Parameters<typeof TransactionAuditService.log>[1][] = [];
  for (const transaction of transactions) {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const tagChange = tagChanges.get(transaction.transactionKey);
    if (tagChange) changes['tagKeys'] = tagChange;
    if (shouldSetReviewed && !transaction.reviewed) {
      changes['reviewed'] = { from: transaction.reviewed, to: true };
    }
    if (hidden !== undefined && transaction.hidden !== hidden) {
      changes['hidden'] = { from: transaction.hidden, to: hidden };
    }
    if (category) {
      const currentCategory = originalCategoryByTransaction.get(transaction.transactionKey);
      changes['categoryKey'] = { from: currentCategory ? currentCategory.categoryKey : null, to: category.categoryKey };
    }
    if (Object.keys(changes).length === 0) continue;
    entries.push({
      actorAppuserKey: appuser.appuserKey,
      actorType: TransactionAuditActorType.USER,
      appuserKey: appuser.appuserKey,
      changes,
      eventType: category ? TransactionAuditEventType.CATEGORIZED : TransactionAuditEventType.USER_EDIT,
      source: options.auditSource ?? MANUAL_CATEGORIZATION_SOURCE.BULK_UPDATE,
      tenantKey: tenant.tenantKey,
      transactionKey: transaction.transactionKey,
    });
  }
  if (entries.length > 0) {
    // Best-effort, as each entry always was: a failed audit write does not undo or fail the change.
    try {
      await em.transactional(async (tx) => {
        // The entries hold their rows in the order selected, which a matching run may be pairing.
        await lockAccountsOf(tx, tenant.tenantKey, entries.map((entry) => entry.transactionKey));
        for (const entry of entries) await TransactionAuditService.log(tx, entry, { flush: false });
        await tx.flush();
      });
    } catch (error) {
      logger.warn({ audited: entries.length, errorMessage: errorText(error) }, 'Bulk update audit log write failed');
    }
  }
  const recategorized = category
    ? transactions.filter((transaction) => originalCategoryByTransaction.get(transaction.transactionKey)?.categoryKey !== category.categoryKey)
    : [];
  // A category in Income keeps a row out of a transfer pair, and one out of it lets the row pair:
  // match again over the earliest recategorized date on, so pairs end or form with this change.
  if (recategorized.length > 0) await rematchTransfersAfterEdit(em, { dates: recategorized.map((transaction) => transaction.transactionDate), tenantKey: tenant.tenantKey });
  return { recategorizedTransactionKeys: recategorized.map((transaction) => transaction.transactionKey) };
}
