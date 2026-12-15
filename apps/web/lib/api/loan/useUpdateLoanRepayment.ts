import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateNetWorth } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { invalidateSecuredAssets } from "./secured-assets";
import type { UpdateLoanRepaymentRequest } from "./types";

export interface UpdateLoanRepaymentMutationRequest {
  loanId: number | string;
  repaymentLinkId: number | string;
  payload: UpdateLoanRepaymentRequest;
}

const useUpdateLoanRepayment = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      loanId,
      repaymentLinkId,
      payload,
    }: UpdateLoanRepaymentMutationRequest) =>
      api.patch(`/v1/loan/${loanId}/repayments/${repaymentLinkId}`, payload),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["loans", "overview"] });
      queryClient.invalidateQueries({ queryKey: ["loan", variables.loanId] });
      queryClient.invalidateQueries({
        queryKey: ["loan", variables.loanId, "repayments"],
      });
      queryClient.invalidateQueries({
        queryKey: ["loan", variables.loanId, "repayment-candidates"],
      });
      // Net worth today and over time.
      void invalidateNetWorth(queryClient);
      void invalidateSecuredAssets(queryClient);
    },
  });
};

export default useUpdateLoanRepayment;
