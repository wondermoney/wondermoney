import type { MonthComparisonMonths, ReportFilters } from "./types";

const reportsRoot = ["reports"] as const;

/**
 * Central query-key vocabulary for the reports domain.
 *
 * Every report endpoint shares the same filter envelope, so each key names the
 * endpoint segment and includes the filters that change the result.
 */
export const reportsKeys = {
  all: reportsRoot,
  budgetVsActualRoot: [...reportsRoot, "budget-vs-actual"] as const,
  spendingByCategory: (params: ReportFilters) =>
    [...reportsKeys.all, "spending-by-category", params] as const,
  cashflow: (params: ReportFilters) =>
    [...reportsKeys.all, "cashflow", params] as const,
  monthComparison: (params: ReportFilters & MonthComparisonMonths) =>
    [...reportsKeys.all, "month-comparison", params] as const,
  spendingVsNormal: (params: ReportFilters & { month: string }) =>
    [...reportsKeys.all, "spending-vs-normal", params] as const,
  sankey: (params: ReportFilters) =>
    [...reportsKeys.all, "sankey", params] as const,
  netWorthHistory: (params: ReportFilters) =>
    [...reportsKeys.all, "net-worth-history", params] as const,
  budgetVsActual: (params: ReportFilters) =>
    [...reportsKeys.budgetVsActualRoot, params] as const,
  portfolioPerformance: (params: ReportFilters) =>
    [...reportsKeys.all, "portfolio-performance", params] as const,
} as const;
