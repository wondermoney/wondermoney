import { useQueryClient } from "@tanstack/react-query";

import type { PortfolioAccountLinkInput } from "@/lib/portfolio/account-link";
import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";
import { invalidateAfterPortfolioCreate } from "./portfolioInvalidation";

interface CreatePortfolioRequest {
  name: string;
  currencyId: string;
  broker?: string;
  accountLink?: PortfolioAccountLinkInput | null;
}

interface CreatePortfolioResponse {
  portfolio: {
    portfolioKey: number;
  };
}

const useCreatePortfolio = () => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [["portfolios"]],
    mutationFn: (
      { name, currencyId, broker, accountLink }: CreatePortfolioRequest,
      keyed,
    ) =>
      api.post<CreatePortfolioResponse>(
        `/v1/portfolio/`,
        { name, currencyId, broker, ...(accountLink ? { accountLink } : {}) },
        keyed,
      ),
    // Returned, so `mutateAsync` resolves once the list holds the new
    // portfolio and the caller need not refetch it again.
    onSuccess: () => invalidateAfterPortfolioCreate(queryClient),
  });
};

export default useCreatePortfolio;
