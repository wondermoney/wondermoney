import { UniqueConstraintViolationException } from '@mikro-orm/core';

import { Appuser } from '@entity/Appuser';
import { AppuserMerchantCategory } from '@entity/AppuserMerchantCategory';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import type { Category } from '@entity/Category';
import { Transaction } from '@entity/Transaction';
import { TransactionCategoryStats, Source as TransactionCategoryStatsSource } from '@entity/TransactionCategoryStats';
import { TransactionMerchant } from '@entity/TransactionMerchant';

import { assignableSignals, latestMappedCategory, resolveVotes } from './learned-category-signals';

export type DeterministicCategorizationReason =
  | 'already_categorized'
  | 'category_invalid'
  | 'disabled'
  | 'duplicate'
  | 'duplicate-assignment'
  | 'merchant_ambiguous'
  | 'merchant_no_mapping'
  | 'stats_default'
  | 'stats_tie'
  | 'stats_top_count'
  | 'unsafe_text'
  | 'user_mapping'
;

export interface DeterministicCategorizationResult {
  assigned: boolean;
  category?: Category;
  reason: DeterministicCategorizationReason;
  source?: 'merchant' | 'stats_default' | 'stats_top_count' | 'user_mapping';
}

export interface EntityManagerLike {
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>): Promise<null | T>;
  persist(entity: unknown): { flush(): Promise<void> };
}

class TransactionDeterministicCategorizationService {
  async categorizeTransactionDeterministically(
    { appuser, transaction }: { appuser: Appuser; transaction: Transaction },
    { em, merchantsNamed }: { em: EntityManagerLike; /** The household's live merchants of this name, for a caller that has read them all (`merchantsByText`). */ merchantsNamed?: (text: string) => TransactionMerchant[] },
  ): Promise<DeterministicCategorizationResult> {
    if (!isEnabled(process.env['TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED'])) return { assigned: false, reason: 'disabled' };
    const existing = await em.findOne(AppuserTransactionCategory, { appuserKey: appuser, deletedAt: undefined, transactionKey: transaction });
    if (existing) return { assigned: false, reason: 'already_categorized' };

    const text = learnedTextOf(transaction);
    if (!text || !isSafeText(text)) return { assigned: false, reason: 'unsafe_text' };
    if (!transaction.tenantKey) return { assigned: false, reason: 'merchant_no_mapping' };

    const matchedMerchant = merchantsNamed ? merchantsNamed(text) : (await em.find(TransactionMerchant, { deletedAt: undefined, tenantKey: transaction.tenantKey })).filter((merchant) => normalizeText(merchant.name) === text);
    if (matchedMerchant.length > 1) return { assigned: false, reason: 'merchant_ambiguous' };

    const merchant = matchedMerchant[0];
    if (!merchant) return { assigned: false, reason: 'merchant_no_mapping' };

    // The person's mapping for the merchant wins. One to a category the household can no longer use
    // (deleted, or another household's) is passed over, and the merchant's votes decide instead.
    const mappings = await em.find(AppuserMerchantCategory, { appuserKey: appuser, deletedAt: undefined, transactionMerchantKey: merchant });
    const mapped = latestMappedCategory(await assignableSignals(em, transaction.tenantKey, mappings));
    if (mapped) return this.persistAssignment(em, appuser, transaction, mapped, 'user_mapping');

    // Stats are scoped to THIS user: in a household, only the requesting member's own
    // merchant→category votes may inform their suggestions — never a co-member's. `appuser` is a
    // required, non-null `Appuser` here (enforced by the type + every call site).
    const stats = await em.find(TransactionCategoryStats, { appuserKey: appuser, deletedAt: undefined, source: TransactionCategoryStatsSource.USER, transactionMerchantKey: merchant });
    // Learned signals exist but name no category the household can use: `category_invalid`.
    if (stats.length === 0) return { assigned: false, reason: mappings.length > 0 ? 'category_invalid' : 'merchant_no_mapping' };
    const outcome = await resolveVotes(em, transaction.tenantKey, stats);
    if (!outcome.category) return { assigned: false, reason: outcome.reason };
    return this.persistAssignment(em, appuser, transaction, outcome.category, outcome.reason);
  }

  private async persistAssignment(em: EntityManagerLike, appuser: Appuser, transaction: Transaction, category: Category, source: DeterministicCategorizationResult['source']): Promise<DeterministicCategorizationResult> {
    const assignment = new AppuserTransactionCategory();
    assignment.appuserKey = appuser;
    assignment.transactionKey = transaction;
    assignment.categoryKey = category;
    assignment.source = Source.DETERMINISTIC;
    try {
      await em.persist(assignment).flush();
      return { assigned: true, category, reason: source === 'user_mapping' ? 'user_mapping' : source === 'stats_default' ? 'stats_default' : 'stats_top_count', source };
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) return { assigned: false, reason: 'duplicate-assignment' };
      throw error;
    }
  }
}

/**
 * Whether learned categorization would recognise a new transaction with this description as this
 * merchant, and so apply the member's merchant mapping to it: it matches the whole description to
 * a merchant's name. A description with more in it (a card number, a city) is never matched.
 */
export function learnedMappingRecognises(description: null | string | undefined, merchantName: string): boolean {
  if (!isEnabled(process.env['TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED'])) return false;
  const text = normalizeText(description);
  return isSafeText(text) && text === normalizeText(merchantName);
}

/** The text of a transaction learned categorization compares with a merchant's name. */
export function learnedTextOf(transaction: Pick<Transaction, 'description' | 'descriptionDirty'>): string | undefined { return normalizeText(transaction.description ?? transaction.descriptionDirty); }

/** Merchants by the text learned categorization compares a description with. */
export function merchantsByText(merchants: readonly TransactionMerchant[]): Map<string, TransactionMerchant[]> {
  const byText = new Map<string, TransactionMerchant[]>();
  for (const merchant of merchants) {
    const text = normalizeText(merchant.name);
    if (text) byText.set(text, [...byText.get(text) ?? [], merchant]);
  }
  return byText;
}

function isEnabled(value: unknown): boolean {
  // On by default: deterministic categorization runs unless explicitly disabled via
  // TRANSACTION_DETERMINISTIC_CATEGORIZATION_ENABLED=false. No env var is needed to turn it on.
  if (typeof value !== 'string') return true;
  return !['0', 'false', 'no', 'off'].includes(value.trim().toLowerCase());
}

function isSafeText(value?: string): boolean {
  return !!value && value.length > 1 && value.length <= 255 && !/^(?:mb way|pt\d{2}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d?)$/i.test(value);
}

function normalizeText(value?: null | string): string | undefined {
  const normalized = value?.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  return normalized || undefined;
}

export default new TransactionDeterministicCategorizationService();
