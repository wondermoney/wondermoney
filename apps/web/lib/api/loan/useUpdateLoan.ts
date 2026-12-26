import { useMutation, useQueryClient } from "@tanstack/react-query";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { UpdateLoanRequest } from "./types";

export interface UpdateLoanMutationRequest {
  loanId: number;
  payload: UpdateLoanRequest;
}

const useUpdateLoan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ loanId, payload }: UpdateLoanMutationRequest) =>
      api.patch(`/v1/loan/${loanId}`, payload, {
        params: viewerTimeZoneParams(),
      }),
    onSuccess: (_data, variables) => {
      void invalidateAfterLoanChange(queryClient, variables.loanId);
    },
  });
};

export default useUpdateLoan;
