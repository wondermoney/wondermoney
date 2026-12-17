import type { Appuser } from '@entity/Appuser';
import { AppuserMerchantCategory } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory, Source as AppuserTransactionCategorySource } from '@entity/AppuserTransactionCategory';
import type { Category } from '@entity/Category';
import { Transaction } from '@entity/Transaction';
import { TransactionCategoryStats, Source as TransactionCategoryStatsSource } from '@entity/TransactionCategoryStats';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { assignableSignals, latestMappedCategory, resolveVotes } from '@service/transaction/learned-category-signals';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import type { DeterministicCategorizationReason } from '@service/transaction/transaction-deterministic-categorization.service';

interface CategorizationEntityManager {
  find: <T>(entity: new () => T, where: Record<string, unknown>) => Promise<T[]>;
  findOne: <T>(entity: new () => T, where: Record<string, unknown>) => Promise<null | T>;
  persist: (entity: AppuserTransactionCategory) => { flush(): Promise<void> };
}

interface CategorizationOutcome {
  assigned: boolean;
  reason: DeterministicCategorizationReason;
}

class AccountCsvCategorizationService {
  async categorizeTransaction(em: CategorizationEntityManager, appuser: unknown, transaction: Transaction): Promise<CategorizationOutcome> {
    // A category is already there (a household rule set it): learned categorization never replaces it.
    const existing = await em.findOne(AppuserTransactionCategory, { deletedAt: undefined, transactionKey: transaction });
    if (existing) return { assigned: false, reason: 'already_categorized' };
    const transactionMerchant = transaction.transactionMerchantKey;
    const merchantName = transactionMerchant?.name ?? transaction.descriptionDirty ?? transaction.description ?? transaction.internalTransactionId;
    if (!merchantName) return { assigned: false, reason: 'merchant_no_mapping' };
    // The row's own merchant, else the household's live merchant of that name, case, accents and
    // spacing aside, as sync and imports name them (`findOrCreateHouseholdMerchant`). None without a
    // household: a missing `tenantKey` would become `tenant_key IS NULL`.
    const tenantKey = transaction.tenantKey;
    const normalizedName = normalizeMerchantName(merchantName);
    const merchant = transactionMerchant ?? (tenantKey == null || !normalizedName ? null : await em.findOne(TransactionMerchant, { deletedAt: null, normalizedName, tenantKey }));
    if (!merchant) return { assigned: false, reason: 'merchant_no_mapping' };

    // The person's mapping for the merchant wins. One to a category the household can no longer use
    // (deleted, or another household's) is passed over, and the merchant's votes decide instead.
    const mappings = await em.find(AppuserMerchantCategory, { appuserKey: appuser, deletedAt: undefined, transactionMerchantKey: merchant });
    const mapped = latestMappedCategory(await assignableSignals(em, transaction.tenantKey, mappings));
    if (mapped) return this.persist(em, appuser, transaction, mapped, 'user_mapping');

    // Stats scoped to THIS user — a household co-member's votes must not leak in. Fail closed if
    // the user is absent (`appuser` is untyped here).
    if (!isPresentAppuserKey(appuser)) return { assigned: false, reason: 'merchant_no_mapping' };
    // The person's own votes (`source: USER`), resolved as sync resolves them (`resolveVotes`).
    const stats = await em.find(TransactionCategoryStats, { appuserKey: appuser, deletedAt: undefined, source: TransactionCategoryStatsSource.USER, transactionMerchantKey: merchant });
    // Learned signals exist but name no category the household can use: `category_invalid`, as the
    // deterministic categorizer says it.
    if (stats.length === 0) return { assigned: false, reason: mappings.length > 0 ? 'category_invalid' : 'merchant_no_mapping' };
    const outcome = await resolveVotes(em, transaction.tenantKey, stats);
    if (!outcome.category) return { assigned: false, reason: outcome.reason };
    return this.persist(em, appuser, transaction, outcome.category, outcome.reason);
  }

  private async persist(em: Pick<CategorizationEntityManager, 'persist'>, appuser: unknown, transaction: Transaction, category: Category, reason: DeterministicCategorizationReason): Promise<CategorizationOutcome> {
    const assignment = new AppuserTransactionCategory();
    assignment.appuserKey = appuser as Appuser;
    assignment.transactionKey = transaction;
    assignment.categoryKey = category;
    assignment.source = AppuserTransactionCategorySource.DETERMINISTIC;
    await em.persist(assignment).flush();
    return { assigned: true, reason };
  }
}

// `appuser` arrives here typed `unknown`, so guard at runtime before it scopes the per-user stats
// read.
function isPresentAppuserKey(appuser: unknown): boolean {
  return typeof appuser === 'object' && appuser !== null && 'appuserKey' in appuser && (appuser as { appuserKey?: unknown }).appuserKey != null;
}

export default new AccountCsvCategorizationService();
