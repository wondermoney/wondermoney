import { useMutation, useQueryClient } from "@tanstack/react-query";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";

export interface DeleteLoanRepaymentMutationRequest {
  loanId: number;
  repaymentLinkId: number | string;
}

const useDeleteLoanRepayment = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      loanId,
      repaymentLinkId,
    }: DeleteLoanRepaymentMutationRequest) =>
      api.delete(`/v1/loan/${loanId}/repayments/${repaymentLinkId}`, {
        params: viewerTimeZoneParams(),
      }),
    onSuccess: (_data, variables) =>
      invalidateAfterLoanChange(queryClient, variables.loanId, {
        repaymentChanged: true,
      }),
  });
};

export default useDeleteLoanRepayment;
