import {
  keepPreviousData,
  type QueryClient,
  useMutation,
  useQuery,
} from "@tanstack/react-query";

import { invalidateMovedTransactions } from "@/lib/utils/queryInvalidation";

import api from "../api";

/**
 * Matching a transaction a person entered with the bank's copy of the same payment, so one is left.
 * The API suggests pairs (`Transaction.matchSuggestion`); a person confirms one, keeps both, or
 * chooses the bank's transaction themselves. A match cannot be undone.
 */

/** The bank's transaction, as a suggestion or a candidate describes it. */
export interface MatchTransaction {
  transactionKey: number;
  description: string | null;
  merchantName: string | null;
  /** The bank has not posted it yet. */
  pending: boolean;
  /** Signed, in `settlementCurrencyKey`. */
  settlementAmount: number | null;
  settlementCurrencyKey: { code: string } | null;
  /** ISO. */
  transactionDate: string | null;
  /** ISO; the bank's own date while `transactionDate` is one a person chose. An older API omits it. */
  bankTransactionDate?: string | null;
}

const candidatesRootKey = ["transaction-match-candidates"];

/**
 * The bank's transactions an entry may be matched with: its account's, in its currency and
 * direction, the same amount first. A `search` (trimmed and debounced) drops the date window.
 */
export function useMatchCandidates(
  transactionKey: number,
  search: string,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [...candidatesRootKey, transactionKey, search],
    queryFn: async () => {
      const { data } = await api.get<{ candidates: MatchTransaction[] }>(
        `/v1/account/transaction/${transactionKey}/match/candidates`,
        { params: { search: search || undefined } },
      );
      return Array.isArray(data?.candidates) ? data.candidates : [];
    },
    enabled: options.enabled ?? true,
    // The previous list stays while the next search loads, rather than flashing empty.
    placeholderData: keepPreviousData,
  });
}

export interface MatchRequest {
  /** The transaction a person entered: the one that stays. */
  transactionKey: number;
  bankTransactionId: number;
  /** `match`: they are one payment. `keep-both`: they are two, and the pair is not suggested again. */
  answer: "keep-both" | "match";
}

/** Errors: 409 `transaction_match_not_possible`, `transaction_match_linked` (`details.links`); 404. */
export function useAnswerMatch() {
  return useMutation({
    mutationFn: async ({
      transactionKey,
      bankTransactionId,
      answer,
    }: MatchRequest) => {
      const path = answer === "match" ? "match" : "match/dismiss";
      await api.post(`/v1/account/transaction/${transactionKey}/${path}`, {
        bankTransactionId,
      });
    },
  });
}

/** A match removes a row and moves the other: everything a deleted row was in, and what the entry shows. */
export const invalidateMatchedTransactions = async (
  qc: QueryClient,
  transactionKey: number,
) => {
  await Promise.all([
    invalidateMovedTransactions(qc),
    ...["transaction-history", "transaction-attachments"].map((root) =>
      qc.invalidateQueries({ queryKey: [root, transactionKey] }),
    ),
    qc.invalidateQueries({ queryKey: candidatesRootKey }),
    qc.invalidateQueries({ queryKey: ["account-transaction-review-summary"] }),
  ]);
};
