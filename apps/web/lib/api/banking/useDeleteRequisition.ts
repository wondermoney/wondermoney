import { useMutation } from "@tanstack/react-query";

import api from "../api";

export interface RequisitionDeleteRequest {
  requisitionKey: string | number;
}

/** `consentMayRemainOpen`: only the person can end the consent, at Enable Banking or their bank. */
export interface RequisitionDeleteResult {
  consentMayRemainOpen?: boolean;
}

const useDeleteRequisition = () => {
  return useMutation({
    mutationFn: async ({ requisitionKey }: RequisitionDeleteRequest) => {
      const { data } = await api.delete<RequisitionDeleteResult>(
        `/v1/banking/requisition/${requisitionKey}`,
        { params: { reportConsent: "true" } },
      );
      return data;
    },
  });
};

export default useDeleteRequisition;
