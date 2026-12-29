import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  invalidateBankWait,
  transactionListsRead,
} from "@/lib/utils/queryInvalidation";

import api from "../api";
import { API_ERROR_CODE, getApiErrorCode } from "../errors";

export interface BankWaitAnswerRequest {
  transactionKey: number;
  /** The bank's balance already has the entry; false takes that back. */
  included: boolean;
}

/** The entry was matched, deleted or lost its bank connection since it was listed. */
export function isBankWaitGone(error: unknown): boolean {
  const code = getApiErrorCode(error);
  return (
    code === API_ERROR_CODE.TRANSACTION_NOT_WAITING ||
    code === API_ERROR_CODE.NOT_FOUND
  );
}

/**
 * Says whether the bank's balance already has an entry a person typed. It stays pending until the rows
 * on screen are read again, so the entry never shows its old state with the answer saved. An entry that
 * no longer waits (409 `transaction_not_waiting`) refreshes the same screens.
 */
export function useAnswerBankWait() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ transactionKey, included }: BankWaitAnswerRequest) => {
      await api.put(`/v1/account/transaction/${transactionKey}/bank-balance`, {
        included,
      });
    },
    onSuccess: async (_, { transactionKey }) => {
      void invalidateBankWait(queryClient, transactionKey);
      await transactionListsRead(queryClient);
    },
    onError: (error, { transactionKey }) => {
      if (isBankWaitGone(error))
        void invalidateBankWait(queryClient, transactionKey);
    },
  });
}
