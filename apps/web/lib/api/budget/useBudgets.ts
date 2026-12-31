import type { BudgetVisibility } from "@/lib/budget/visibility";

export interface GoalCountingSetting {
  /** Its Left to plan takes off the household's goals. Absent from older servers. */
  countsGoals?: boolean;
  /** It is the only household budget, so there is nothing to choose. */
  countsGoalsAutomatically?: boolean;
}

export interface Budget extends GoalCountingSetting {
  budgetKey: number;
  name: string;
  description?: string;
  /** The day of the month a budget month starts on, 1 to 28 (1: the calendar month). */
  periodStartDay?: number;
  /** Sent by `GET /v1/budget/:budgetKey`; not by the budget list. */
  rolloverCarriesOverspend?: boolean;
  /** Missing from older servers: read it through `budgetVisibilityOf`. */
  visibility?: BudgetVisibility;
}
