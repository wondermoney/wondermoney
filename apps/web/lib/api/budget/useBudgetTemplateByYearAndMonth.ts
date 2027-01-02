import {
  useQueries,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { BudgetPeriod } from "@/lib/budget/period";
import type { BudgetVisibility } from "@/lib/budget/visibility";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import api from "../api";
import type { AmountsCompleteness } from "../completeness";

export interface BudgetCategory {
  child_category_name: string | null;
  parent_category_name: string;
  /** Older servers identify parents by name only. */
  parent_category_key?: number | null;
  category_amount: number;
  category_recurrency: string | null;
  category_budgeted_amount: number;
  child_category_icon: string;
  child_category_text_color: string;
  child_category_bg_color: string;
  category_is_system_category: boolean;
  category_icon: string;
  category_text_color: string;
  category_bg_color: string;
  category_key: number;
  /**
   * Rollover fields. In a month, what last month left over (negative when it
   * overspent); over a year, what the year before left to its first month; 0
   * when rollover is off or nothing carries. A parent row sums its
   * subcategories'. Older servers leave them out of a year.
   */
  category_rolled_over?: number;
  /** The amount set for this month on top of the plan, negative when it takes out; 0 for none. Over a year, its months' added up. */
  category_adjustment?: number;
  /** `category_budgeted_amount + category_rolled_over + category_adjustment`, on the raw (entered) amount. */
  category_available?: number;
  /** Rollover is on (a parent row: for any of its subcategories). */
  category_rollover_enabled?: boolean;
  /**
   * The carry rests on a month with spending that could not be converted to
   * the budget's currency, so it may be too high.
   */
  category_rollover_incomplete?: boolean;
}

export type BudgetIncome = {
  /** Sent by current servers; the oldest income has the lowest key. */
  budgetTemplateIncomeKey?: number;
  /** YYYYMM for a payment that counts only in that budget month. */
  oneTimeMonth?: number | null;
  name: string;
  amount: number;
  recurrency: string;
};

/** What a month takes off Left to plan for goals, in the budget's currency. */
export interface GoalContributions {
  amount: number;
  /** Goals left out of `amount` for want of an exchange rate, and their currencies. */
  unconvertedGoals: number;
  unconvertedCurrencies: string[];
}

export interface TemplateBudget {
  budgetKey: number;
  currencyCode: SupportedCurrencyCodes;
  name: string;
  description?: string;
  month: number;
  year: number;
  accounts: {
    accountKey: number;
    /** Null when the account has no name. */
    accountName: string | null;
  }[];
  categories: BudgetCategory[];
  incomes: BudgetIncome[];
  /** Null in a past month and in a budget that doesn't count goals; absent from older servers. */
  goalContributions?: GoalContributions | null;
  /** The days this budget month covers, which the start day decides. */
  period?: BudgetPeriod;
  /** The day of the month a budget month starts on, 1 to 28 (1: the calendar month). */
  periodStartDay?: number;
  /** Overspending carries into the next month (off: only unspent money does). */
  rolloverCarriesOverspend?: boolean;
  /** Missing from older servers: read it through `budgetVisibilityOf`. */
  visibility?: BudgetVisibility;
}

export interface GetBudgetTemplateByYearAndMonthResponse {
  hasPreviousMonth: boolean;
  hasNextMonth: boolean;
  budget: TemplateBudget;
  /** False when a carried amount rests on spending that could not be converted. */
  rolloverComplete?: boolean;
  /** Rows with no amount in the budget's currency, left out of the spending. */
  completeness?: AmountsCompleteness;
}

export interface GetBudgetTemplateByYearAndMonthRequest {
  budgetKey: number;
  month: number;
  year: number;
}

export async function getBudgetTemplateByYearAndMonth(
  params: GetBudgetTemplateByYearAndMonthRequest,
  apiClient: AxiosInstance = api,
): Promise<GetBudgetTemplateByYearAndMonthResponse> {
  const { data } = await apiClient.get<GetBudgetTemplateByYearAndMonthResponse>(
    `/v1/budget/${params.budgetKey}/${params.year}/${params.month}`,
  );
  return data;
}

const budgetTemplateByYearAndMonthKey = ({
  budgetKey,
  month,
  year,
}: GetBudgetTemplateByYearAndMonthRequest) =>
  ["budget-template-year-month", budgetKey, month, year] as const;

export default function useBudgetTemplateByYearAndMonth<
  R = GetBudgetTemplateByYearAndMonthResponse,
>(
  params: GetBudgetTemplateByYearAndMonthRequest,
  options?: Omit<
    UseQueryOptions<GetBudgetTemplateByYearAndMonthResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: budgetTemplateByYearAndMonthKey(params),
    queryFn: () => getBudgetTemplateByYearAndMonth(params),
    ...options,
  });
}

/**
 * One month of several budgets, fetched in parallel under the same keys as
 * {@link useBudgetTemplateByYearAndMonth}, so a budget's month screen opens
 * from the cache this fills. The results keep the order of `params`.
 */
export function useBudgetTemplatesByYearAndMonth(
  params: GetBudgetTemplateByYearAndMonthRequest[],
) {
  return useQueries({
    queries: params.map((request) => ({
      queryKey: budgetTemplateByYearAndMonthKey(request),
      queryFn: () => getBudgetTemplateByYearAndMonth(request),
    })),
  });
}
