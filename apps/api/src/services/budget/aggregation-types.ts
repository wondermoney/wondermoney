import type { InstantRange, LisbonBudgetPeriod, LisbonWeeklyPeriod } from './aggregation-periods';
import type { BudgetMonth } from './budget-period';
import type { BudgetRowSpending } from './spending';

export interface AggregationDiagnostics {
  ambiguousCategoryAssignments: number;
  duplicateTransactionRows: number;
  /** Transactions left out because every line is in a category that is not spending. */
  excludedNonSpending: number;
  excludedTransfers: number;
  invalidAccounts: number;
  invalidLoanLinks: number;
  invalidTransactionDates: number;
  missingConvertedAmounts: number;
  uncategorizedTransactions: number;
}

export interface AggregationSuppressedResult {
  appuserKey: number;
  diagnostics: AggregationDiagnostics;
  facts: [];
  period: LisbonBudgetPeriod | LisbonWeeklyPeriod;
  reason: 'inactive_membership' | 'no_useful_sections';
  status: 'suppressed';
  tenantKey: number;
  weeklyComponents?: WeeklySpendingComponents;
}

export interface BudgetAggregationResult {
  appuserKey: number;
  diagnostics: AggregationDiagnostics;
  facts: BudgetThresholdFact[];
  period: LisbonBudgetPeriod;
  status: 'ok';
  suppressedBudgets: SuppressedBudget[];
  tenantKey: number;
}

export interface BudgetAllocationRow {
  accountDeleted: boolean | null;
  accountKey: null | number;
  accountTenantKey: null | number;
  /**
   * What the month may spend: `amountBudgeted` plus the rollover carried in from last month and the month's adjustment
   * (`budget-rollover.service.ts`). Absent when the row has rollover off.
   */
  amountAvailable?: string;
  amountBudgeted: string;
  budgetKey: number;
  budgetName: string;
  budgetTemplateCategoryKey: number;
  categoryKey: number;
  categoryName: string;
  currencyCode: string;
  /** Built in, so its name is a key to translate; false for a household's own. */
  isSystemCategory?: boolean;
  parentCategoryKey: null | number;
  parentCategoryName: null | string;
  parentIsSystemCategory?: boolean | null;
  /** The row's budget month: named as its budget names it, which its start day decides. */
  month: number;
  year: number;
  /**
   * The days of the row's budget month (`budgetPeriodRange`, from its budget's start day): only
   * transactions in it count towards the row.
   */
  period: InstantRange;
  /** The rollover depends on past spending that still needs a currency conversion. */
  rolloverIncomplete?: boolean;
}

/**
 * Which budget month to read: the one named, for every budget; or, with `day` (UTC midnight of a
 * calendar day), each budget's month that holds that day, which its start day decides.
 */
export type BudgetMonthSelector = BudgetMonth | { day: Date };

export interface BudgetRemainingFacts {
  remaining: string;
  spent: string;
  totalBudgeted: string;
}

export interface BudgetRemainingResult {
  appuserKey: number;
  diagnostics: AggregationDiagnostics;
  facts: BudgetRemainingFacts;
  period: LisbonBudgetPeriod;
  status: 'ok';
  tenantKey: number;
}

export type BudgetSuppressionReason =
  | 'budget_account_tenant_mismatch'
  | 'budget_account_unavailable'
  | 'budget_no_accounts';

export interface BudgetThresholdFact {
  actualPercentage: string;
  /** The month's available amount: its budget, plus last month's rollover and the month's adjustment when rollover is on. */
  amountBudgeted: string;
  amountSpent: string;
  budgetKey: number;
  budgetName: string;
  budgetTemplateCategoryKey: number;
  categoryKey: number;
  categoryName: string;
  claimThresholds: (80 | 100)[];
  currencyCode: string;
  isSystemCategory?: boolean;
  month: number;
  parentCategoryName: null | string;
  remainingOrOverAmount: string;
  state: BudgetThresholdState;
  threshold: 80 | 100;
  year: number;
}

export type BudgetThresholdState = 'at_limit' | 'near' | 'over';

export interface MonthlyStoryAggregationResult {
  appuserKey: number;
  diagnostics: AggregationDiagnostics;
  facts: MonthlyStoryFacts;
  period: LisbonBudgetPeriod;
  status: 'ok';
  tenantKey: number;
}

export interface MonthlyStoryCategoryDelta {
  baselineAmount: string;
  categoryKey: number;
  direction: 'decrease' | 'increase';
  displayName: string;
  isSystemCategory?: boolean;
  percentOfBaseline: null | string;
  subjectAmount: string;
}

export interface MonthlyStoryFacts {
  budgetPressure: 'near' | 'over' | 'within_plan' | null;
  categoryDeltas: MonthlyStoryCategoryDelta[];
  incomeBaseline: string;
  incomeSubject: string;
  recurringChanges: MonthlyStoryRecurringChange[];
  savingsRateBaseline: null | string;
  savingsRateSubject: null | string;
  spendingBaseline: string;
  spendingSubject: string;
}

export type MonthlyStoryInsufficientReason = 'insufficient_history' | 'zero_activity';

export interface MonthlyStoryInsufficientResult {
  appuserKey: number;
  /** The month's own figures, when it has any: what there is to tell before months can be compared. */
  month?: MonthlyStoryMonthFacts;
  monthsAvailable: number;
  monthsNeeded: 3;
  period: LisbonBudgetPeriod;
  reason: MonthlyStoryInsufficientReason;
  status: 'insufficient_data';
  tenantKey: number;
}

export interface MonthlyStoryMonthFacts {
  incomeSubject: string;
  spendingSubject: string;
  /** The categories most was spent in, largest first. */
  topCategories: { amount: string; displayName: string; isSystemCategory?: boolean }[];
}

export interface MonthlyStoryRecurringChange {
  currencyCode?: string;
  displayName: string;
  kind: 'changed' | 'new';
  newAmount: string;
  previousAmount: null | string;
  recurringSeriesKey: number;
}

export interface SuppressedBudget {
  budgetKey: number;
  reason: BudgetSuppressionReason;
}

export interface TenantAggregationInput {
  appuserKey: number;
  scheduledFor: string;
  tenantKey: number;
}

export interface TenantAggregationRepository {
  hasActiveMembership(appuserKey: number, tenantKey: number): Promise<boolean>;
  /** Every budget of the household the member sees (`budget-visibility.ts`), whoever created it. */
  loadBudgetAllocations(appuserKey: number, tenantKey: number, month: BudgetMonthSelector): Promise<BudgetAllocationRow[]>;
  loadBudgetSpending(allocations: readonly BudgetAllocationRow[], scope: { appuserKey: number; before?: Date; tenantKey: number }): Promise<ReadonlyMap<number, BudgetRowSpending>>;
  /**
   * The category lines of every transaction the member sees in the household, as the reports read
   * them (`transaction-scope.ts`), on the days of `range` on the calendar of `timeZone`
   * (`transaction-date-range.ts`), with amounts in the member's currency. With `tagKeys`, `hasTag`
   * says which rows carry any of them; the others stay in the answer.
   */
  loadTransactions(appuserKey: number, tenantKey: number, range: InstantRange, timeZone: string, tagKeys?: readonly number[]): Promise<TransactionAggregationRow[]>;
}

export interface TransactionAggregationRow {
  accountDeleted: boolean;
  accountKey: number;
  accountTenantKey: number;
  assignmentDeleted: boolean | null;
  assignmentKey: null | number;
  /** Whose money the transaction is (`member-attribution.ts`): a member's key, null for Shared. */
  attribution?: null | number;
  categoryDeleted: boolean | null;
  categoryKey: null | number;
  categoryName: null | string;
  /** False for a line in a category that is not spending (its flag or its parent's is off). */
  countsAsSpending?: boolean | null;
  /**
   * Whether the reports count the transaction (`hasSpendingLineSql`): false when its category is not
   * spending, deleted since or not, and when it is split only among people outside the household.
   */
  hasSpendingLine?: boolean;
  /** Whether the transaction carries any of the tags asked for; absent when none were. */
  hasTag?: boolean;
  /** Built in, so its name is a key to translate; false for a household's own. */
  isSystemCategory?: boolean | null;
  /** The signed amount (money out is negative), net of reimbursements, in the member's currency; null when it cannot be converted. */
  effectiveAmount: null | string;
  /** This category line's share of `effectiveAmount` (the whole of it for an unsplit transaction). */
  lineAmount?: null | string;
  /** Loan interest and fees in the member's currency, or null when the conversion is missing. */
  loanCostAmount: null | string;
  loanLinkDeleted: boolean | null;
  loanLinkKey: null | number;
  loanLinkTenantKey: null | number;
  parentCategoryDeleted: boolean | null;
  parentCategoryKey: null | number;
  parentCategoryName: null | string;
  parentIsSystemCategory?: boolean | null;
  /** Set on the rows of a split transaction's lines; null for an unsplit transaction. */
  splitKey?: null | number;
  tenantKey: number;
  transactionDate: Date | null;
  transactionKey: number;
  transactionType: null | string;
}

export interface WeeklyAggregationResult {
  appuserKey: number;
  diagnostics: AggregationDiagnostics;
  facts: WeeklyInsightFacts;
  period: LisbonWeeklyPeriod;
  status: 'ok';
  suppressedBudgets: SuppressedBudget[];
  tenantKey: number;
  weeklyComponents: WeeklySpendingComponents;
}

export interface WeeklyInsightFacts {
  activeBudgetStatus: 'near' | 'over' | 'within_plan' | null;
  categoryTotals?: WeeklyTopCategory[];
  comparisonPercentage: null | string;
  comparisonWeekTotal: null | string;
  isoWeek: number;
  isoWeekYear: number;
  subjectWeekTotal: string;
  /** The category most was spent in; null when no spending of the week has a category. */
  topCategory: null | WeeklyTopCategory;
}

/** One household's part of a weekly summary: what was spent, which the money that came in does not lower. */
export interface WeeklySpendingComponents {
  activeBudgetStatus: 'near' | 'over' | 'within_plan' | null;
  categoryTotals: WeeklyTopCategory[];
  comparisonSpending: string;
  subjectSpending: string;
}

export interface WeeklyTopCategory {
  amount: string;
  categoryKey: number;
  displayName: string;
  isSystemCategory?: boolean;
  parentCategoryName?: null | string;
  parentIsSystemCategory?: boolean | null;
}
