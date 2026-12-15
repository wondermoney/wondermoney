import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { CreateLoanRequest } from "./types";

const useCreateLoan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateLoanRequest) => api.post(`/v1/loan`, payload),
    onSuccess: () => {
      void invalidateAfterLoanChange(queryClient);
    },
  });
};

export default useCreateLoan;
