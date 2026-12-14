import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterPortfolioTransaction } from "./portfolioInvalidation";

export default function useDeletePortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (portfolioId: number) =>
      api.delete(`/v1/portfolio/${portfolioId}`),
    // Its holdings, lots and dividends leave every portfolio view, and its points leave the
    // net-worth history (or the change figure shows a drop that never happened): the same
    // views as a transaction.
    onSuccess: () => invalidateAfterPortfolioTransaction(queryClient),
  });
}
