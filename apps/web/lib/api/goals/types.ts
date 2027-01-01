export type GoalStatus = "active" | "archived" | "completed" | "paused";

export type GoalSummaryStatus = "behind" | "funded" | "on_track" | "paused";

export type GoalType = "debt_paydown" | "save_up";

export interface DebtProjection {
  currentBalance: number;
  monthlyPayment: number;
  months: null | number;
  originalBalance: number;
  paidOffAmount: number;
  payoffDate: null | string;
  paysOff: boolean;
  progressPercentage: number;
  totalInterest: number;
}

export interface StrategyDebtResult {
  id: number;
  months: null | number;
  totalInterest: number;
}

export interface StrategyResult {
  months: number;
  order: number[];
  perDebt: StrategyDebtResult[];
  totalInterest: number;
}

export interface DebtStrategyDebt {
  annualInterestRateBps: number;
  balance: number;
  id: number;
  minimumPayment: number;
  name: string;
}

export interface DebtStrategyResponse {
  avalanche: null | StrategyResult;
  currencyCode?: string;
  debts: DebtStrategyDebt[];
  extraBudget: number;
  snowball: null | StrategyResult;
  unconvertedCurrencies?: string[];
}

export type GoalActivityType =
  | "archived"
  | "assigned"
  | "completed"
  | "goal_created"
  | "goal_updated"
  | "manual_adjustment"
  | "moved_in"
  | "moved_out"
  | "paused"
  | "resumed"
  | "spent_from_goal"
  | "transaction_funding_reversed";

export type GoalKey = number;

export interface CurrencyRef {
  code?: string;
  currencyKey?: number;
}

export interface EntityRef {
  [key: string]: unknown;
}

export interface Goal {
  annualInterestRateBps?: null | number;
  archivedAt?: string | null;
  accountLinks?: {
    accountKey: { accountKey: number; accountName?: string | null } | number;
    goalAccountLinkKey: number;
  }[];
  completedAt?: string | null;
  createdAt?: string;
  loanKey?: null | number;
  currencyKey?: CurrencyRef | number;
  currencyCode?: string;
  currentBalance?: null | number;
  description?: null | string;
  extraPayment?: null | number;
  goalKey: GoalKey;
  icon?: null | string;
  minimumPayment?: null | number;
  monthlyContributionTarget?: null | number;
  name: string;
  priority?: number;
  status: GoalStatus;
  summary?: GoalSummary;
  targetAmount: number;
  targetDate?: Date | null | string;
  type?: GoalType;
  updatedAt?: string;
}

export interface GoalSummary {
  assignedThisMonth: number;
  availableAmount: number;
  debtProjection?: DebtProjection;
  fundedHistorically: number;
  monthlyShortfall: null | number;
  progressPercentage: number;
  remainingToTarget: number;
  requiredMonthlyContribution: null | number;
  spentAmount: number;
  status: GoalSummaryStatus;
}

export interface GoalActivity {
  amount: null | number;
  /** The member the entry is recorded for. */
  appuserKey: number;
  categoryKey: null | number;
  createdAt: string;
  createdByAppuserKey: null | number;
  /** The currency of `amount`; null for an entry that moves no money. */
  currencyCode: null | string;
  destinationKey: null | number;
  destinationType: null | string;
  goalActivityKey: number;
  goalKey: GoalKey;
  /**
   * On a `spent_from_goal` entry: the funding, for undoing it. Null once it is undone, and
   * to someone who can't change the payment's account; absent from older servers.
   */
  goalTransactionFundingKey?: null | number;
  note: null | string;
  occurredAt: Date | string;
  sourceKey: null | number;
  sourceType: null | string;
  /**
   * On a `spent_from_goal` entry whose transaction has since expired (the bank retracted it)
   * while this goal still funds it. Absent from older servers.
   */
  transactionExpired?: boolean;
  transactionKey: null | number;
  type: GoalActivityType;
}

/** Money a goal paid toward a transaction. */
export interface GoalTransactionFunding {
  amount: number;
  createdAt: string;
  currencyCode: string;
  goalKey: GoalKey;
  goalTransactionFundingKey: number;
  reversedAt: null | string;
  transactionKey: number;
}

export interface GetGoalsParams {
  includeArchived?: boolean;
}

export interface GetGoalsResponse {
  goals: Goal[];
}

export interface GetGoalResponse {
  goal: Goal;
  summary: GoalSummary;
}

export interface GetGoalActivityResponse {
  activities: GoalActivity[];
  limit: number;
  offset: number;
  total: number;
}

export interface CreateGoalRequest {
  annualInterestRatePercent?: number;
  loanKey?: null | number;
  currencyId?: number;
  currentBalance?: number;
  description?: null | string;
  extraPayment?: number;
  minimumPayment?: number;
  monthlyContributionTarget?: null | number;
  name: string;
  priority?: number;
  targetAmount?: number;
  targetDate?: Date | null | string;
  /** The person's IANA zone, sent with `currentBalance`: which day today is for them. */
  timezone?: string;
  type?: GoalType;
}

export interface UpdateGoalRequest {
  annualInterestRatePercent?: number;
  loanKey?: null | number;
  currencyId?: number;
  currentBalance?: number;
  description?: null | string;
  extraPayment?: number;
  minimumPayment?: number;
  monthlyContributionTarget?: null | number;
  name?: string;
  priority?: number;
  targetAmount?: number;
  targetDate?: Date | null | string;
  /** The person's IANA zone, sent with `currentBalance`: which day today is for them. */
  timezone?: string;
  type?: GoalType;
}

export interface CreateGoalResponse {
  goal: Goal;
}

export interface UpdateGoalResponse {
  goal: Goal;
}

export interface AssignGoalMoneyRequest {
  amount: number;
  /** What `amount` is in: the goal's. */
  currency?: string;
  /** One line, for everyone who sees the goal. */
  note?: string;
}

export interface MoveGoalMoneyOutRequest {
  amount: number;
  /** What `amount` is in: the goal's. */
  currency?: string;
  /** One line, for everyone who sees the goal. */
  note?: string;
}

export interface FundGoalTransactionRequest {
  amount: number;
  transactionKey: number;
}

export interface FundGoalTransactionResponse {
  funding: GoalTransactionFunding;
}

export interface GoalAccountRequest {
  accountKey: number;
}

/** What budget categories kept from earlier months and have not spent. */
export interface HeldInBudget {
  amount: number;
  /** False when some spending behind it could not be converted, so the amount is not exact. */
  isComplete: boolean;
}

/** The most goals can still pay toward a transaction, by currency: each is the whole of what is left. */
export interface GoalLeftToPayResponse {
  amounts: { currency: string; max: number }[];
  /** False when what a goal paid can't be told any longer: nothing more can be paid then. */
  isComplete: boolean;
}

export interface GetAvailableToAssignResponse {
  availableToAssign: number;
  currency?: string;
  /** `isComplete` is also false for an account that has no balance yet. */
  exchangeRateMissing?: boolean;
  isComplete?: boolean;
  unconvertedAccounts?: number;
  /** Still part of `availableToAssign`. Null when there is nothing to show; older servers send none. */
  heldInBudget?: HeldInBudget | null;
}
