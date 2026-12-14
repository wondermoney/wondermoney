import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateNetWorth } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { invalidateSecuredAssets } from "./secured-assets";
import type { CreateLoanRequest } from "./types";

const useCreateLoan = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateLoanRequest) => api.post(`/v1/loan`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["loans", "overview"] });
      // Net worth today and over time.
      void invalidateNetWorth(queryClient);
      void invalidateSecuredAssets(queryClient);
    },
  });
};

export default useCreateLoan;
