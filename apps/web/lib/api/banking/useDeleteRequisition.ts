import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateAccounts } from "@/lib/utils/queryInvalidation";

import api from "../api";

export interface RequisitionDeleteRequest {
  requisitionKey: string | number;
}

/** `consentMayRemainOpen`: only the person can end the consent, at Enable Banking or their bank. */
export interface RequisitionDeleteResult {
  consentMayRemainOpen?: boolean;
}

const useDeleteRequisition = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ requisitionKey }: RequisitionDeleteRequest) => {
      const { data } = await api.delete<RequisitionDeleteResult>(
        `/v1/banking/requisition/${requisitionKey}`,
        { params: { reportConsent: "true" } },
      );
      return data;
    },
    // Its accounts wait for no bank any more: their typed entries become normal ones.
    onSuccess: () => {
      void invalidateAccounts(queryClient);
    },
  });
};

export default useDeleteRequisition;
