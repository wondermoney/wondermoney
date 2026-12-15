import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { LinkLoanRepaymentRequest } from "./types";

export interface LinkLoanRepaymentMutationRequest {
  loanId: number | string;
  payload: LinkLoanRepaymentRequest;
}

export function linkLoanRepayment({
  loanId,
  payload: { transactionKey, ...allocation },
}: LinkLoanRepaymentMutationRequest) {
  return api.post(`/v1/loan/${loanId}/repayments/link`, allocation, {
    params: { transactionKey },
  });
}

const useLinkLoanRepayment = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: linkLoanRepayment,
    onSuccess: (_data, variables) => {
      void invalidateAfterLoanChange(queryClient, variables.loanId);
    },
  });
};

export default useLinkLoanRepayment;
