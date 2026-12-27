import type { EntityManager } from '@mikro-orm/core';

import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import type { Transaction } from '@entity/Transaction';
import { TransactionEnrichment } from '@entity/TransactionEnrichment';
import { TransactionImportRow } from '@entity/TransactionImportRow';

/**
 * What moves onto the row that stays when two rows turn out to be one transaction: shared by the
 * Enable Banking duplicate repair and by matching a typed entry with the bank's copy
 * (`transaction-match.service.ts`). The caller holds the rows' locks and flushes.
 */

interface MovedCategoryUndo {
  appuserTransactionCategoryKeys: number[];
  categoryKey: null | number;
  donorTransactionKey: number;
  previousConfidence: null | string;
  previousProcessed: boolean;
  previousReason: null | string;
}

interface RepointedUndo {
  enrichments: null | { donorTransactionKey: number; keys: number[] };
  importRows: { importRowKey: number; transactionKey: number }[];
}

/**
 * What points at a removed copy without being a person's link moves to the kept row: an import row
 * that matched it (so the import still says the line is already there), and its enrichment when the
 * kept row has none. Returns the moved keys and their previous owners so the merge can be undone.
 */
export async function repointToKept(em: EntityManager, keep: Transaction, copies: Transaction[]): Promise<RepointedUndo> {
  const removed = copies.filter((row) => row !== keep);
  if (removed.length === 0) return { enrichments: null, importRows: [] };
  const imports = await em.find(TransactionImportRow, { matchedTransactionKey: { $in: removed } }, { filters: false });
  const importRows: { importRowKey: number; transactionKey: number }[] = [];
  for (const row of imports) {
    const previousKey = row.matchedTransactionKey?.transactionKey;
    if (previousKey !== undefined) importRows.push({ importRowKey: row.transactionImportRowKey, transactionKey: previousKey });
    row.matchedTransactionKey = keep;
  }
  const enrichments = await em.find(TransactionEnrichment, { deletedAt: null, transactionKey: { $in: [keep, ...removed] } }, { filters: false });
  if (enrichments.some((enrichment) => enrichment.transactionKey.transactionKey === keep.transactionKey)) return { enrichments: null, importRows };
  const donor = removed.find((row) => enrichments.some((enrichment) => enrichment.transactionKey.transactionKey === row.transactionKey));
  if (!donor) return { enrichments: null, importRows };
  const movedEnrichmentKeys: number[] = [];
  for (const enrichment of enrichments) {
    if (enrichment.transactionKey.transactionKey === donor.transactionKey) {
      movedEnrichmentKeys.push(enrichment.transactionEnrichmentKey);
      enrichment.transactionKey = keep;
    }
  }
  return {
    enrichments: movedEnrichmentKeys.length > 0 ? { donorTransactionKey: donor.transactionKey, keys: movedEnrichmentKeys } : null,
    importRows,
  };
}

/** When `keep` has no category and a copy has one (the identity row first), that category moves onto it. Returns undo metadata. */
export async function moveCategoryIfMissing(em: EntityManager, keep: Transaction, copies: Transaction[]): Promise<MovedCategoryUndo | null> {
  const categories = await em.find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { $in: [keep, ...copies] } }, { filters: false });
  const of = (row: Transaction) => categories.filter((category) => category.transactionKey.transactionKey === row.transactionKey);
  if (of(keep).length > 0) return null;
  const donor = copies.find((row) => row !== keep && of(row).length > 0);
  if (!donor) return null;
  const moving = of(donor);
  const previousConfidence = keep.categorizationConfidence ?? null;
  const previousReason = keep.categorizationReason ?? null;
  const previousProcessed = keep.processed;
  for (const category of moving) category.transactionKey = keep;
  keep.categorizationConfidence = donor.categorizationConfidence;
  keep.categorizationReason = donor.categorizationReason;
  keep.processed = donor.processed;
  return {
    appuserTransactionCategoryKeys: moving.map((category) => category.appuserTransactionCategoryKey),
    categoryKey: moving[0]?.categoryKey.categoryKey ?? null,
    donorTransactionKey: donor.transactionKey,
    previousConfidence,
    previousProcessed,
    previousReason,
  };
}
