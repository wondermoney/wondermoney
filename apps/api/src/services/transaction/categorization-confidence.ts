import type { EntityManager } from '@mikro-orm/core';

import { CategorizationConfidence, type Transaction } from '@entity/Transaction';
import type { DeterministicCategorizationReason } from '@service/transaction/transaction-deterministic-categorization.service';
import { writeIsolated } from '@utils/isolated-write';

export type CategorizationReason = 'ai_suggested' | 'bayes_suggested' | 'user_edit' | DeterministicCategorizationReason;

/** The subset of a Transaction the confidence writers touch — keeps the helpers unit-testable with a plain object. */
export type CategorizableTransaction = Pick<Transaction, 'categorizationConfidence' | 'categorizationReason' | 'reviewed'>;

/**
 * The single source of truth mapping a categorization reason to a confidence tier.
 * Returns null for "no-op" reasons (the categorizer didn't actually evaluate a signal), meaning
 * the caller should leave the transaction's existing confidence untouched.
 */
export function categorizationConfidenceFor(reason: CategorizationReason): CategorizationConfidence | null {
  switch (reason) {
    case 'ai_suggested':
      // An AI-applied category the user should confirm; medium tier, stays in the review queue.
      return CategorizationConfidence.MEDIUM;
    case 'bayes_suggested':
      // A local, token-free suggestion from the viewer's own history: also medium, also for review.
      return CategorizationConfidence.MEDIUM;
    case 'category_invalid':
    case 'merchant_ambiguous':
    case 'stats_tie':
      return CategorizationConfidence.LOW;
    case 'merchant_no_mapping':
    case 'unsafe_text':
      return CategorizationConfidence.NONE;
    case 'stats_default':
    case 'stats_top_count':
      return CategorizationConfidence.MEDIUM;
    case 'user_edit':
    case 'user_mapping':
      return CategorizationConfidence.HIGH;
    default:
      // disabled / already_categorized / duplicate / duplicate-assignment — no signal was evaluated.
      return null;
  }
}

/**
 * Automated-path writer (sync / CSV / backfill): stamp the confidence tier + reason, and — only for
 * `high` — auto-clear the transaction from the review queue.
 */
export function applyCategorizationOutcome(transaction: Partial<CategorizableTransaction>, reason: CategorizationReason): void {
  const tier = categorizationConfidenceFor(reason);
  if (tier === null) return;
  transaction.categorizationConfidence = tier;
  transaction.categorizationReason = reason;
  if (tier === CategorizationConfidence.HIGH) transaction.reviewed = true;
}

/** {@link applyCategorizationOutcome} on a stored transaction, flushed, and undone when the database refuses it. */
export async function writeCategorizationOutcome(em: EntityManager, transaction: Transaction, reason: CategorizationReason): Promise<void> {
  const outcome: Partial<CategorizableTransaction> = {};
  applyCategorizationOutcome(outcome, reason);
  if (Object.keys(outcome).length > 0) await writeIsolated<Transaction>(em, transaction, outcome);
}

/**
 * User-path writer: the human explicitly chose the category, so confidence is `high` with reason
 * `user_edit`. Does NOT touch `reviewed` — the user-categorization paths set that themselves.
 */
export function markUserCategorized(transaction: CategorizableTransaction): void {
  transaction.categorizationConfidence = CategorizationConfidence.HIGH;
  transaction.categorizationReason = 'user_edit';
}
