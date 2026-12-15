import type { Rel } from '@mikro-orm/core';

import { Category } from '@entity/Category';
import type { Tenant } from '@entity/Tenant';

import { pickRecencyWeightedTopStat } from './category-stats-recency';
import { assignableCategoryWhere } from './household-category';

/** The entity manager shape the learned categorizers (import and sync) read through. */
interface CategoryReader {
  find(entity: typeof Category, where: Record<string, unknown>): Promise<Category[]>;
}

/** A learned signal with the category it names. */
export interface AssignableSignal<T> {
  category: Category;
  signal: T;
}

/** A member's learned signal for a merchant: a mapping (`AppuserMerchantCategory`) or a vote (`TransactionCategoryStats`). */
interface CategorySignal {
  categoryKey: unknown;
}

/** The outcome of a person's votes for a merchant: the category they settle on, or why there is none. */
export type VoteOutcome = { category: Category; reason: 'stats_default' | 'stats_top_count' } | { category?: undefined; reason: 'category_invalid' | 'stats_tie' };

interface MappingSignal extends CategorySignal {
  appuserMerchantCategoryKey?: number;
  updatedAt?: Date | null;
}

interface VoteSignal extends CategorySignal {
  count: number;
  default?: boolean;
  updatedAt?: Date | null;
}

/**
 * The signals whose category the row's household may use (`assignableCategoryWhere`: a live
 * category of the household, whoever in it created it, or a system one), each with that category,
 * in one query. A signal to a deleted category or another household's is dropped, so the remaining
 * signals decide: a mapping to a deleted category no longer hides the merchant's votes, and a vote
 * for one no longer outranks the votes for live categories.
 */
export async function assignableSignals<T extends CategorySignal>(em: CategoryReader, tenant: null | number | Rel<Tenant> | undefined, signals: readonly T[]): Promise<AssignableSignal<T>[]> {
  const keys = [...new Set(signals.map((signal) => categoryKeyOf(signal.categoryKey)).filter((key) => key !== undefined))];
  if (keys.length === 0) return [];
  const categories = await em.find(Category, { ...assignableCategoryWhere(tenant), categoryKey: { $in: keys } });
  const byKey = new Map(categories.map((category) => [category.categoryKey, category]));
  return signals.flatMap((signal) => {
    const key = categoryKeyOf(signal.categoryKey);
    const category = key === undefined ? undefined : byKey.get(key);
    return category ? [{ category, signal }] : [];
  });
}

/**
 * The category of the most recently changed mapping, or null when there is none. Learning keeps one
 * active mapping per person and merchant (`learnAppuserMerchantCategory` retires the others), but
 * data written before it did can hold two; the later one is the person's latest choice.
 */
export function latestMappedCategory<T extends MappingSignal>(mappings: readonly AssignableSignal<T>[]): Category | null {
  let latest: AssignableSignal<T> | undefined;
  for (const mapping of mappings) {
    if (!latest || isLater(mapping.signal, latest.signal)) latest = mapping;
  }
  return latest?.category ?? null;
}

function isLater(mapping: MappingSignal, than: MappingSignal): boolean {
  const at = mapping.updatedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const thanAt = than.updatedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  return at === thanAt ? (mapping.appuserMerchantCategoryKey ?? 0) > (than.appuserMerchantCategoryKey ?? 0) : at > thanAt;
}

/**
 * The category a person's votes for a merchant settle on, the same on import and on sync: of the
 * votes for categories the household may use, the one marked default, else the recency-weighted
 * top one (`pickRecencyWeightedTopStat`). Two defaults, or a shared top score, are a tie the
 * person resolves; votes that name no usable category at all are `category_invalid`.
 */
export async function resolveVotes(em: CategoryReader, tenant: null | number | Rel<Tenant> | undefined, stats: readonly VoteSignal[]): Promise<VoteOutcome> {
  const votes = await assignableSignals(em, tenant, stats);
  if (votes.length === 0) return { reason: 'category_invalid' };
  const defaults = votes.filter((vote) => vote.signal.default);
  if (defaults.length > 1) return { reason: 'stats_tie' };
  if (defaults[0]) return { category: defaults[0].category, reason: 'stats_default' };
  // Recency-weighted winner: a recent correction outweighs a stale pile of votes.
  const topStat = pickRecencyWeightedTopStat(votes.map((vote) => vote.signal));
  const top = votes.find((vote) => vote.signal === topStat);
  return top ? { category: top.category, reason: 'stats_top_count' } : { reason: 'stats_tie' };
}

/** A signal's category reference (an unloaded reference carries its key) as a key. */
function categoryKeyOf(reference: unknown): number | undefined {
  if (typeof reference !== 'object' || reference === null || !('categoryKey' in reference)) return undefined;
  const key = reference.categoryKey;
  return typeof key === 'number' ? key : undefined;
}
