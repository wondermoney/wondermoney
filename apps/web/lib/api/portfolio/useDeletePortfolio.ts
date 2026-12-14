import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  invalidateNetWorth,
  invalidatePortfolioDetail,
  invalidatePortfolios,
} from "@/lib/utils/queryInvalidation";

import api from "../api";

export default function useDeletePortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (portfolioId: number) =>
      api.delete(`/v1/portfolio/${portfolioId}`),
    onSuccess: () => {
      invalidatePortfolios(queryClient);
      invalidatePortfolioDetail(queryClient);
      void queryClient.invalidateQueries({
        queryKey: ["portfolio-holding-lots"],
      });
      // Its points leave the net-worth history, or the change figure shows a
      // drop that never happened.
      void invalidateNetWorth(queryClient);
    },
  });
}
