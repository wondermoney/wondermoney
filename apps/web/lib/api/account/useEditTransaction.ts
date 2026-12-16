import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { TransferEdit } from "@/lib/account/transaction-transfer";
import { invalidateSpendingTotals } from "@/lib/utils/queryInvalidation";

import api from "../api";

export interface TransactionEditRequest extends TransferEdit {
  transactionKey: number;
  categoryKey?: string;
  notes?: string | null;
  transactionDate?: string;
  updatedAmount?: number;
}

const useEditTransaction = () => {
  return useMutation({
    mutationFn: ({
      transactionKey,
      categoryKey,
      notes,
      transactionDate,
      updatedAmount,
      transactionType,
      transferDestination,
    }: TransactionEditRequest) =>
      api.patch(`/v1/account/transaction/${transactionKey}`, {
        categoryKey,
        notes,
        transactionDate,
        updatedAmount,
        transactionType,
        transferDestination,
      }),
  });
};

export interface TransactionCategoryEditRequest {
  transactionKey: number;
  categoryKey: string;
}

/**
 * One row's category, picked inline in a list. A new category moves the
 * row's place under a category filter, the review count, the category
 * totals, the reports and the budgets, so all of them are refetched.
 */
export const useEditTransactionCategory = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      transactionKey,
      categoryKey,
    }: TransactionCategoryEditRequest) =>
      api.patch(`/v1/account/transaction/${transactionKey}`, { categoryKey }),
    onSuccess: () => invalidateSpendingTotals(queryClient),
  });
};

export default useEditTransaction;
