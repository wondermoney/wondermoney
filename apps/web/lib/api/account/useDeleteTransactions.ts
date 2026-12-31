import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateMovedTransactions } from "@/lib/utils/queryInvalidation";

import api from "../api";

/**
 * What a bulk delete did. Rows the bank sent are never deleted (the next sync
 * would send them again); they come back under `skipped`, with their ids, so
 * the client can offer to hide them instead.
 */
export interface DeleteTransactionsResponse {
  deletedTransactionIds: number[];
  skipped: { reason: "bank_synced"; transactionIds: number[] }[];
}

/** Rows `transactionIds`, or every row `filter` matches (at most 5,000). */
export interface DeleteTransactionsRequest {
  transactionIds?: number[];
  pairedEntry?: "keep" | "delete";
  filter?: Record<string, string | boolean>;
}

/** The bank-synced rows a delete skipped. */
export const skippedBankSyncedIds = (result: DeleteTransactionsResponse) =>
  result.skipped
    .filter((entry) => entry.reason === "bank_synced")
    .flatMap((entry) => entry.transactionIds);

/**
 * A delete moves running balances, account balances and every total, so all of
 * them are refetched, not only the list.
 */
export function useDeleteTransactions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      transactionIds,
      pairedEntry,
      filter,
    }: DeleteTransactionsRequest) => {
      const { data } = await api.delete<DeleteTransactionsResponse>(
        "/v1/account/transaction",
        { data: { transactionIds, filter, ...(pairedEntry && { pairedEntry }) } },
      );
      return data;
    },
    onSuccess: () => invalidateMovedTransactions(queryClient),
  });
}

/** One row. A bank-synced row answers 409 `transaction_bank_synced`. */
export function useDeleteTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (request: number | { transactionKey: number; pairedEntry: "keep" | "delete" }) => {
      if (typeof request === "number") await api.delete(`/v1/account/transaction/${request}`);
      else await api.delete(`/v1/account/transaction/${request.transactionKey}`, { params: { pairedEntry: request.pairedEntry } });
    },
    onSuccess: () => invalidateMovedTransactions(queryClient),
  });
}
