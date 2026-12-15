import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { PortfolioAccountLinkInput } from "@/lib/portfolio/account-link";

import api from "../api";
import { getPortfolioCreateInvalidationKeys } from "./portfolioInvalidation";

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
    // Returned, so a caller's own `onSuccess` (the create dialog selecting the
    // new portfolio) runs once the list holds it, without refetching it again.
    onSuccess: () =>
      Promise.all(
        getPortfolioCreateInvalidationKeys().map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
};

export default useCreatePortfolio;
