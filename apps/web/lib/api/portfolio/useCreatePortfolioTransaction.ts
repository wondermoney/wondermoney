import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";
import { invalidateAfterPortfolioTransaction } from "./portfolioInvalidation";

interface CreatePortfolioTransactionRequest {
  portfolioId: string;
  quantity: number;
  unitPrice: number;
  /** What redeeming a savings certificate paid; `quantity` is the principal. */
  amountReceived?: number;
  settlementCurrencyId: string;
  brokerId?: number;
  financialTransactionTypeId: string;
  transactionDate: Date;
  assetSymbol: string;
  feeAmount?: number;
  feeCurrencyId?: string;
  originalUnitPrice?: number;
  originalCurrencyId?: string;
  notes?: string;
  taxExempt?: boolean;
}

const useCreatePortfolioTransaction = () => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [
      ["portfolio-transactions"],
      ["portfolios-transactions"],
      ["portfolio-holdings"],
    ],
    mutationFn: (params: CreatePortfolioTransactionRequest, keyed) => {
      const { portfolioId, ...rest } = params;
      return api.post(`/v1/portfolio/${portfolioId}/transaction`, rest, keyed);
    },
    // Returned, so the mutation is not done until every affected query has
    // been marked stale and its refetch started.
    onSuccess: () => invalidateAfterPortfolioTransaction(queryClient),
  });
};

export default useCreatePortfolioTransaction;
