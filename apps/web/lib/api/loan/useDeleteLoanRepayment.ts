import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";

export interface DeleteLoanRepaymentMutationRequest {
  loanId: number | string;
  repaymentLinkId: number | string;
}

const useDeleteLoanRepayment = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      loanId,
      repaymentLinkId,
    }: DeleteLoanRepaymentMutationRequest) =>
      api.delete(`/v1/loan/${loanId}/repayments/${repaymentLinkId}`),
    onSuccess: (_data, variables) => {
      void invalidateAfterLoanChange(queryClient, variables.loanId);
    },
  });
};

export default useDeleteLoanRepayment;
