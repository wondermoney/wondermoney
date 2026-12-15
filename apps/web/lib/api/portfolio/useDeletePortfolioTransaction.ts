import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterPortfolioTransaction } from "./portfolioInvalidation";

const useDeletePortfolioTransaction = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ portfolioId, transactionId }: { portfolioId: number; transactionId: number }) =>
      api.delete(`/v1/portfolio/${portfolioId}/transaction/${transactionId}`),
    onSuccess: () => invalidateAfterPortfolioTransaction(queryClient),
  });
};

export default useDeletePortfolioTransaction;
