import type { MatchTransaction } from "@/lib/api/account/useTransactionMatch";
import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  getTransactionMatchLinks,
} from "@/lib/api/errors";

/** Waits for a person: not reviewed, or possibly the bank's transaction entered twice. */
export const needsReview = (
  transaction: Pick<Transaction, "matchSuggestion" | "reviewed">,
): boolean => !transaction.reviewed || transaction.matchSuggestion != null;

/** What a transaction is called beside its copy; null when it has no text. */
export function matchTransactionTitle(
  transaction: Pick<MatchTransaction, "description" | "merchantName">,
): string | null {
  return (
    transaction.merchantName?.trim() || transaction.description?.trim() || null
  );
}

/** The entry, in the shape of the bank's transaction it is compared with. */
export function enteredSide(transaction: Transaction): MatchTransaction {
  return {
    description: transaction.description,
    merchantName: transaction.transactionMerchantKey?.name ?? null,
    pending: false,
    settlementAmount: transaction.settlementAmount,
    settlementCurrencyKey: transaction.settlementCurrencyKey,
    transactionDate: transaction.transactionDate,
    transactionKey: transaction.transactionKey,
  };
}

const LINK_KINDS = [
  "loan_repayment",
  "reimbursement",
  "expense_group",
  "installment",
  "goal",
  "transfer",
] as const;
export type MatchLinkKind = (typeof LINK_KINDS)[number];

/**
 * Why a match was refused: what the bank's transaction is linked to, that the entry pays an installment
 * and the bank's is still pending, that the entry's loan repayment doesn't fit the bank's amount or date,
 * or that the two changed or never fit.
 */
export type MatchRefusal =
  | { kind: "linked"; links: MatchLinkKind[] }
  | { kind: "failed" | "loan-repayment" | "not-possible" | "pending" };

export function matchRefusal(error: unknown): MatchRefusal {
  const code = getApiErrorCode(error);
  if (code === API_ERROR_CODE.TRANSACTION_MATCH_LINKED) {
    const sent = getTransactionMatchLinks(error);
    const links = LINK_KINDS.filter((kind) => sent.includes(kind));
    if (links.length > 0) return { kind: "linked", links };
  }
  if (code === API_ERROR_CODE.TRANSACTION_PENDING) return { kind: "pending" };
  if (code === API_ERROR_CODE.TRANSACTION_HAS_LOAN_REPAYMENT)
    return { kind: "loan-repayment" };
  return {
    kind:
      code === API_ERROR_CODE.TRANSACTION_MATCH_NOT_POSSIBLE ||
      code === API_ERROR_CODE.TRANSACTION_MATCH_LINKED ||
      code === API_ERROR_CODE.NOT_FOUND
        ? "not-possible"
        : "failed",
  };
}
