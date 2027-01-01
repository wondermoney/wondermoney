import { useMutation } from "@tanstack/react-query";

import api from "../api";

export interface BudgetEditRequest {
  budgetKey: string | number;
  categoryKey: string | number;
  year: number;
  month: number;
  /** For the following months, send it with `recurrency`: each keeps its own recurrence otherwise. */
  amount?: number;
  recurrency?: string;
  /** With `applyToFollowingMonths` (default true) it applies to every later stored month too. */
  rolloverEnabled?: boolean;
  /** Set for `month` only, whatever `applyToFollowingMonths` says: negative takes out, null removes it. */
  adjustment?: number | null;
  /** Agreed to lose the adjustments of the months rollover is turned off for (see `BUDGET_ADJUSTMENT_REMOVAL_UNCONFIRMED`). */
  removeAdjustments?: boolean;
  applyToFollowingMonths?: boolean;
}

const useEditBudgetCategory = () => {
  return useMutation({
    mutationFn: ({
      budgetKey,
      categoryKey,
      year,
      month,
      amount,
      recurrency,
      applyToFollowingMonths,
      rolloverEnabled,
      adjustment,
      removeAdjustments,
    }: BudgetEditRequest) =>
      api.patch(`/v1/budget/${budgetKey}/${year}/${month}/${categoryKey}`, {
        amount,
        recurrency,
        applyToFollowingMonths,
        rolloverEnabled,
        adjustment,
        removeAdjustments,
      }),
  });
};

export default useEditBudgetCategory;
