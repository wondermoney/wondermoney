import type { CategorizedTransaction } from '@service/budget/aggregation-classifier';
import type { BudgetAllocationRow } from '@service/budget/aggregation-types';
import type { BudgetRowSpending } from '@service/budget/spending';

export type InsightSeverity = 'critical' | 'info' | 'warning';

export type InsightType = 'budget_pace' | 'spending_vs_normal';

/** A calendar month, `YYYY-MM`, in the household's Lisbon calendar. */
export type InsightPeriod = string;

/** A budget allocation on course to overrun, with the month-end projection. */
export interface BudgetPaceFacts {
  amountBudgeted: string;
  amountSpent: string;
  budgetKey: number;
  budgetName: string;
  budgetTemplateCategoryKey: number;
  categoryKey: number;
  categoryName: string;
  currencyCode: string;
  daysElapsed: number;
  daysInMonth: number;
  elapsedPercent: string;
  /** Built in, so its name is a key to translate; false for a household's own. */
  isSystemCategory?: boolean;
  overBy: string;
  parentCategoryName: null | string;
  parentIsSystemCategory?: boolean | null;
  projectedAmount: string;
}

export interface BudgetPaceInput {
  allocations: readonly BudgetAllocationRow[];
  daysElapsed: number;
  daysInMonth: number;
  month: number;
  spending: ReadonlyMap<number, BudgetRowSpending>;
  year: number;
}

export type Insight =
  | {
      facts: BudgetPaceFacts;
      id: string;
      period: InsightPeriod;
      severity: InsightSeverity;
      type: 'budget_pace';
    }
  | {
      facts: SpendingVsNormalFacts;
      id: string;
      period: InsightPeriod;
      severity: InsightSeverity;
      type: 'spending_vs_normal';
    };

export interface SpendingBaselineMonth {
  month: number;
  transactions: readonly CategorizedTransaction[];
  year: number;
}

/** A top-level category spending faster (or slower) than its own three-month normal. */
export interface SpendingVsNormalFacts {
  baselineAmount: string;
  categoryKey: number;
  categoryKeys: number[];
  categoryName: string;
  currency: string;
  currentAmount: string;
  daysElapsed: number;
  deviationPercent: string;
  direction: 'above' | 'below';
  fromDate: string;
  /** Built in, so its name is a key to translate; false for a household's own. */
  isSystemCategory?: boolean;
  toDate: string;
}

export interface SpendingVsNormalInput {
  baselineComplete: boolean;
  baselineMonths: readonly SpendingBaselineMonth[];
  currency: string;
  currentTransactions: readonly CategorizedTransaction[];
  daysElapsed: number;
  fromDate: string;
  month: number;
  /**
   * The calendar the day-of-month cutoff is read in. Defaults to `Europe/Lisbon`, the calendar the
   * home insight has always used; a report passes the caller's `timezone` filter.
   */
  timeZone?: string;
  toDate: string;
  year: number;
}
