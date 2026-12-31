import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BudgetMoveRequest } from "@wondermoney/shared/budget-recurrence";

import { useRouter } from "@/i18n/navigation";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import api from "../api";
import type { TemplateBudget } from "./useBudgetTemplateByYearAndMonth";

type Month = Pick<TemplateBudget, "budgetKey" | "month" | "year">;

export function moveBudgetAmount(
  { budgetKey, month, year }: Month,
  body: BudgetMoveRequest,
) {
  return api.post(`/v1/budget/${budgetKey}/${year}/${month}/move`, body);
}

export function useMoveBudgetAmount(month: Month) {
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (body: BudgetMoveRequest) => moveBudgetAmount(month, body),
    retry: false,
    // A conflict needs the same fresh month as a successful move. The answer never waits for
    // it: with the server down the refresh keeps retrying.
    onSettled: () => {
      void invalidateBudgets(client, { refresh: () => router.refresh() });
    },
  });
}
