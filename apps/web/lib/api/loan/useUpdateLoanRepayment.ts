import { useMutation, useQueryClient } from "@tanstack/react-query";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { UpdateLoanRepaymentRequest } from "./types";

export interface UpdateLoanRepaymentMutationRequest {
  loanId: number;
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
      api.patch(`/v1/loan/${loanId}/repayments/${repaymentLinkId}`, payload, {
        params: viewerTimeZoneParams(),
      }),
    onSuccess: (_data, variables) =>
      invalidateAfterLoanChange(queryClient, variables.loanId, {
        repaymentChanged: true,
      }),
  });
};

export default useUpdateLoanRepayment;
