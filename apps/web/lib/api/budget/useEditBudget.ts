import { useMutation } from "@tanstack/react-query";

import api from "../api";

/**
 * Send at least one editable field. Omitted fields keep their stored values.
 */
export interface BudgetEditRequest {
  budgetKey: string | number;
  name?: string;
  description?: string;
  /** The day of the month a budget month starts on, 1 to 28. */
  periodStartDay?: number;
  rolloverCarriesOverspend?: boolean;
  /** Makes it the one household budget that counts goals, or stops it. */
  countsGoals?: boolean;
}

const useEditBudget = () => {
  return useMutation({
    mutationFn: ({
      budgetKey,
      name,
      description,
      periodStartDay,
      rolloverCarriesOverspend,
      countsGoals,
    }: BudgetEditRequest) =>
      api.patch(`/v1/budget/${budgetKey}`, {
        name,
        description,
        periodStartDay,
        rolloverCarriesOverspend,
        countsGoals,
      }),
  });
};

export default useEditBudget;
