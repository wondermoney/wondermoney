import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";
import { insightsKey } from "./keys";

export type InsightType = "budget_pace" | "spending_vs_normal";
export type InsightSeverity = "critical" | "info" | "warning";

export interface SpendingVsNormalFacts {
  categoryKey: number;
  categoryName: string;
  /** Whether the category is built in; an older API sends none. */
  isSystemCategory?: boolean;
  categoryKeys: number[];
  currentAmount: string;
  baselineAmount: string;
  deviationPercent: string;
  direction: "above" | "below";
  daysElapsed: number;
  currency: string;
  fromDate: string;
  toDate: string;
}

export interface BudgetPaceFacts {
  budgetKey: number;
  budgetName: string;
  budgetTemplateCategoryKey: number;
  categoryKey: number;
  categoryName: string;
  /** Whether the category is built in; an older API sends none. */
  isSystemCategory?: boolean;
  parentCategoryName: null | string;
  parentIsSystemCategory?: boolean | null;
  currencyCode: string;
  amountBudgeted: string;
  amountSpent: string;
  projectedAmount: string;
  overBy: string;
  elapsedPercent: string;
  daysElapsed: number;
  daysInMonth: number;
}

export type Insight =
  | {
      facts: SpendingVsNormalFacts;
      id: string;
      period: string;
      severity: InsightSeverity;
      type: "spending_vs_normal";
    }
  | {
      facts: BudgetPaceFacts;
      id: string;
      period: string;
      severity: InsightSeverity;
      type: "budget_pace";
    };

export interface GetInsightsResponse {
  insights: Insight[];
}

/** `month` is `YYYY-MM`; omitted means the current month. */
export async function getInsights(
  month?: string,
  apiClient: AxiosInstance = api,
): Promise<GetInsightsResponse> {
  const { data } = await apiClient.get<GetInsightsResponse>("/v1/insights", {
    params: month ? { month } : undefined,
  });
  return data;
}

export default function useInsights<R = GetInsightsResponse>(
  month?: string,
  options?: Omit<
    UseQueryOptions<GetInsightsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: insightsKey(month),
    queryFn: () => getInsights(month),
    ...options,
  });
}
