import { budgetReview } from "@wondermoney/shared/budget-recurrence";

import type { GetBudgetTemplateByYearAndMonthResponse } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import useHousehold from "@/lib/api/household/useHousehold";
import useProfile from "@/lib/api/user/useProfile";
import type { BudgetRow } from "@/lib/budget/rows";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { getMonthlyBudgetedValue } from "@/lib/utils/budget";
import { Recurrency } from "@/lib/utils/recurrency";

type Month = {
  data: GetBudgetTemplateByYearAndMonthResponse;
  rows: BudgetRow[];
  totalPlanned?: number;
};

/** The month's review, or null while it can't be offered. */
export function useBudgetMonthReview(month: Month) {
  const { settled, review } = useBudgetMonthReviewState(month);
  return settled ? review : null;
}

/**
 * For a form that is already open. `concealed`: the person may not see the figures. Without
 * `settled` the profile or household is being read again, so nothing new is offered.
 */
export function useBudgetMonthReviewState({ data, rows, totalPlanned }: Month) {
  const { hidden } = usePrivacyMode();
  const profile = useProfile({ fetch: false });
  const household = useHousehold();
  const { budget, completeness } = data;
  const concealed = hidden || profile.data?.demo === true;
  const settled =
    profile.data?.demo === false &&
    !profile.isError &&
    !household.isError &&
    !household.isFetching;
  if (concealed) return { concealed, settled, review: null };
  // The legacy row mapper supplies a fallback recurrence. Never offer an edit based on a guess.
  if (
    budget.categories.some(
      (c) =>
        c.child_category_name !== null &&
        !Object.values(Recurrency).some((r) => r === c.category_recurrency),
    )
  )
    return { concealed, settled, review: null };

  const accountKeys = budget.accounts.map((a) => a.accountKey);
  const review = budgetReview({
    household: household.data,
    accountKeys,
    budgetId: budget.budgetKey,
    year: budget.year,
    month: budget.month,
    period: budget.period,
    currency: budget.currencyCode,
    complete:
      completeness?.isComplete === true &&
      completeness.currencyCode === budget.currencyCode &&
      data.rolloverComplete !== false &&
      totalPlanned !== undefined &&
      Number.isFinite(totalPlanned),
    lines: rows.flatMap((group) =>
      group.subRows.map((row) => ({
        row,
        id: row.key,
        spent: row.spent,
        budgeted: getMonthlyBudgetedValue(row),
        rolledOver: row.rolledOver ?? 0,
        adjustment: row.adjustment ?? 0,
        rolloverEnabled: row.rolloverEnabled ?? false,
        rolloverIncomplete: row.rolloverIncomplete,
      })),
    ),
  });
  return { concealed, settled, review };
}
