import { useMutation, useQueryClient } from "@tanstack/react-query";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { LinkLoanRepaymentRequest } from "./types";

export interface LinkLoanRepaymentMutationRequest {
  loanId: number;
  payload: LinkLoanRepaymentRequest;
}

export function linkLoanRepayment({
  loanId,
  payload: { transactionKey, ...allocation },
}: LinkLoanRepaymentMutationRequest) {
  return api.post(`/v1/loan/${loanId}/repayments/link`, allocation, {
    params: { transactionKey, ...viewerTimeZoneParams() },
  });
}

const useLinkLoanRepayment = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: linkLoanRepayment,
    onSuccess: (_data, variables) =>
      invalidateAfterLoanChange(queryClient, variables.loanId, {
        repaymentChanged: true,
      }),
  });
};

export default useLinkLoanRepayment;
