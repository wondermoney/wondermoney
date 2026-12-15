import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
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
      void invalidateAfterLoanChange(queryClient, variables.loanId);
    },
  });
};

export default useUpdateLoanRepayment;
