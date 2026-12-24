import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateMovedTransactions } from "@/lib/utils/queryInvalidation";

import api from "../api";

export interface AccountDeleteRequest {
  accountKey: string | number;
}

/** The account's rows leave every list, chart and total with it, and the loans they repaid. */
const useDeleteAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountKey }: AccountDeleteRequest) =>
      api.delete(`/v1/account/${accountKey}`),
    onSuccess: () => invalidateMovedTransactions(queryClient),
  });
};

export default useDeleteAccount;
