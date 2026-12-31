import {
  API_ERROR_CODE,
  getApiAmountLimit,
  getApiErrorCode,
} from "@/lib/api/errors";

/**
 * Why the API refused to change a transaction, where trying again cannot help. The keys are also
 * the message keys under `transactionEditRefused`.
 */
export type TransactionEditRefusal =
  | { key: "above-original"; limit: { amount: number; currency: string } }
  | { key: "changed" | "linked" | "loan-repayment" };

export function transactionEditRefusal(
  error: unknown,
  /** Whether the request changed the transaction itself: any other can miss a tag, a category or a destination. */
  { ofTransaction }: { ofTransaction: boolean },
): TransactionEditRefusal | null {
  switch (getApiErrorCode(error)) {
    case API_ERROR_CODE.TRANSACTION_AMOUNT_ABOVE_ORIGINAL: {
      const limit = getApiAmountLimit(error);
      return limit && { key: "above-original", limit };
    }
    case API_ERROR_CODE.TRANSACTION_HAS_LOAN_REPAYMENT:
      return { key: "loan-repayment" };
    case API_ERROR_CODE.TRANSACTION_LINKED_IN_OWN_CURRENCY:
      return { key: "linked" };
    // Converted to its account's currency, matched with the bank's, or deleted since the row was loaded.
    case API_ERROR_CODE.TRANSACTION_CURRENCY_MISMATCH:
    case API_ERROR_CODE.TRANSACTION_DATE_NOT_EDITABLE:
      return { key: "changed" };
    case API_ERROR_CODE.NOT_FOUND:
      return ofTransaction ? { key: "changed" } : null;
    default:
      return null;
  }
}
