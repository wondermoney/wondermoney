import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateNetWorth } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { invalidateSecuredAssets } from "./secured-assets";
import type { UpdateLoanRequest } from "./types";

export interface UpdateLoanMutationRequest {
  loanId: number | string;
  payload: UpdateLoanRequest;
}

const useUpdateLoan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ loanId, payload }: UpdateLoanMutationRequest) =>
      api.patch(`/v1/loan/${loanId}`, payload),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["loans", "overview"] });
      queryClient.invalidateQueries({ queryKey: ["loan", variables.loanId] });
      // Net worth today and over time.
      void invalidateNetWorth(queryClient);
      void invalidateSecuredAssets(queryClient);
    },
  });
};

export default useUpdateLoan;
