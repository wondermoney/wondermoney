import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { PortfolioAccountLinkInput } from "@/lib/portfolio/account-link";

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

  return useMutation({
    mutationFn: ({ name, currencyId, broker, accountLink }: CreatePortfolioRequest) =>
      api.post<CreatePortfolioResponse>(`/v1/portfolio/`, {
        name,
        currencyId,
        broker,
        ...(accountLink ? { accountLink } : {}),
      }),
    // Returned, so `mutateAsync` resolves once the list holds the new
    // portfolio and the caller need not refetch it again.
    onSuccess: () => invalidateAfterPortfolioCreate(queryClient),
  });
};

export default useCreatePortfolio;
