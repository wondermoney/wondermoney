import type { QueryClient } from "@tanstack/react-query";

import { invalidateTags, tagsKey } from "@/lib/api/tag/useTags";
import {
  invalidateMovedTransactions,
  invalidateRetypedTransactions,
  invalidateSplitTransactions,
  invalidateTransactions,
} from "@/lib/utils/queryInvalidation";

/** What the transaction edit sheet saved, whether or not a later step failed. */
export interface TransactionEditSaved {
  amount: boolean;
  transfer: boolean;
  split: boolean;
  tags: boolean;
  date: boolean;
  notes?: boolean;
}

/**
 * One refresh for everything the transaction edit sheet saved, so no query is fetched twice:
 *
 * - an amount or a date moves the account's balance (or its running balance and history): the
 *   accounts, the forecast and every list and total, the loans it repays and the expense groups
 *   it is in (`invalidateMovedTransactions`);
 * - a transfer flag moves the spending totals, the bills and the expense groups
 *   (`invalidateRetypedTransactions`);
 * - a split moves the spending totals and the bills (`invalidateSplitTransactions`);
 * - tags show in the lists and the reports, so alone they refresh those with the tag list,
 *   and with any of the above only the tag list is left to add.
 *
 * Any saved change is in the row's activity history.
 */
export async function refreshAfterTransactionEdit(
  qc: QueryClient,
  transactionKey: number,
  saved: TransactionEditSaved,
) {
  const totals =
    saved.amount || saved.date
      ? invalidateMovedTransactions
      : saved.transfer
        ? invalidateRetypedTransactions
        : saved.split
          ? invalidateSplitTransactions
          : null;
  const anything = totals !== null || saved.tags || saved.notes;
  await Promise.all([
    totals?.(qc),
    saved.tags
      ? totals
        ? qc.invalidateQueries({ queryKey: tagsKey })
        : invalidateTags(qc)
      : undefined,
    saved.notes && !totals && !saved.tags ? invalidateTransactions(qc) : undefined,
    anything
      ? qc.invalidateQueries({
          queryKey: ["transaction-history", transactionKey],
        })
      : undefined,
  ]);
}
