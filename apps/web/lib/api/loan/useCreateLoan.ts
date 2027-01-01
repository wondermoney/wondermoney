import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";
import { loanKeys } from "./keys";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type { CreateLoanRequest } from "./types";

const useCreateLoan = () => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [loanKeys.all],
    mutationFn: (payload: CreateLoanRequest, keyed) =>
      api.post(`/v1/loan`, payload, keyed),
    onSuccess: () => {
      void invalidateAfterLoanChange(queryClient);
    },
  });
};

export default useCreateLoan;
