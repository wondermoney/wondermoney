import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { AddedEntryAnswer } from "@/lib/account/added-entry-question";
import type { TransferEdit } from "@/lib/account/transaction-transfer";
import { invalidateRetypedTransactions } from "@/lib/utils/queryInvalidation";

import api from "../api";

export interface TransactionEditRequest extends TransferEdit {
  transferIncoming?: { amount?: number };
  pairedEntry?: AddedEntryAnswer;
  pairedEntryAmount?: number;
  pairedEntryQuestion?: string;
  transactionKey: number;
  categoryKey?: string;
  notes?: string | null;
  /** `YYYY-MM-DD`; null goes back to the bank's own date. */
  transactionDate?: string | null;
  updatedAmount?: number;
  /**
   * The currency `updatedAmount` is in, for a row in another currency than its account's: the row's,
   * or the account's, to say what the account was charged.
   */
  settlementCurrency?: string;
}

/** The saved row. Its amount may come back in the account's currency. */
interface EditedTransactionResponse {
  transaction: {
    settlementAmount: number;
    settlementCurrencyKey: { code: string };
    /** A transfer whose amount becomes 0 is none any more. */
    transactionTypeKey?: { name: string } | null;
  };
}

const useEditTransaction = () => {
  return useMutation({
    mutationFn: ({
      transactionKey,
      categoryKey,
      notes,
      settlementCurrency,
      transactionDate,
      updatedAmount,
      transactionType,
      transferDestination,
      transferIncoming,
      pairedEntry,
      pairedEntryAmount,
      pairedEntryQuestion,
    }: TransactionEditRequest) =>
      api.patch<EditedTransactionResponse>(`/v1/account/transaction/${transactionKey}`, {
        categoryKey,
        notes,
        settlementCurrency,
        transactionDate,
        updatedAmount,
        transactionType,
        transferDestination,
        ...(transferIncoming && { transferIncoming }),
        // Either can leave the entry added with a transfer behind; the sheet asks (`usePairedEntryChoice`).
        ...((updatedAmount !== undefined || transactionDate !== undefined) && { asksAboutEntry: true }),
        pairedEntry,
        pairedEntryAmount,
        pairedEntryQuestion,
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
 * totals, the reports, the budgets, the bills and the expense groups, so all of
 * them are refetched.
 */
export const useEditTransactionCategory = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      transactionKey,
      categoryKey,
    }: TransactionCategoryEditRequest) =>
      api.patch(`/v1/account/transaction/${transactionKey}`, { categoryKey }),
    onSuccess: () => invalidateRetypedTransactions(queryClient),
  });
};

export default useEditTransaction;
