import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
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
      void invalidateAfterLoanChange(queryClient, variables.loanId);
    },
  });
};

export default useUpdateLoan;
