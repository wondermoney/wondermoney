import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateMovedTransactions } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { TRANSACTION_MERCHANTS_QUERY_KEY } from "./useTransactionMerchants";

export interface AccountDeleteRequest {
  accountKey: string | number;
}

/**
 * The account's rows leave every list, chart and total with it, and the loans they repaid. The
 * merchants used on no other account leave the merchant lists.
 */
const useDeleteAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountKey }: AccountDeleteRequest) =>
      api.delete(`/v1/account/${accountKey}`),
    onSuccess: () =>
      Promise.all([
        invalidateMovedTransactions(queryClient),
        queryClient.invalidateQueries({
          queryKey: TRANSACTION_MERCHANTS_QUERY_KEY,
        }),
      ]),
  });
};

export default useDeleteAccount;
