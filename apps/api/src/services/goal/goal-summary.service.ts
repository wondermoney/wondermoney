import { projectPayoff } from '@service/loan/payoff-projection';
import { isDateOnlyTransactionDate } from '@service/transaction/transaction-date-range';
import { addMoney, big, roundUpToCurrency, subtractMoney, sumMoney } from '@utils/money';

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

export interface GoalDebtInput {
  annualInterestRateBps?: null | number;
  currentBalance?: null | number;
  /** When `currentBalance` was entered (`Goal.currentBalanceEnteredAt`). */
  currentBalanceEnteredAt?: Date | null;
  /** The end of the last day whose payments `currentBalance` includes (`Goal.currentBalanceIncludesUntil`); null when it is not known. */
  currentBalanceIncludesUntil?: null | string;
  extraPayment?: null | number;
  minimumPayment?: null | number;
  /** What the goal paid toward the debt, without what was unlinked or refunded. */
  spending?: readonly GoalSpending[];
}

/** The balance a person entered on a debt goal, and what it includes. */
export type EnteredBalance = Pick<RemainingGoalDebtInput, 'currentBalanceEnteredAt' | 'currentBalanceIncludesUntil'>;

/** Money spent from a goal on a payment. */
export interface GoalSpending {
  /** What still counts of it: nothing of a deleted payment, less of a refunded one. */
  amount: number;
  /** The payment's date; null when a restored export kept only `inBalanceWhenSpent`. */
  date: Date | null;
  /** Whether the balance already included the payment when the goal's money was linked to it. */
  inBalanceWhenSpent: boolean | null;
  /** What left the goal. */
  spent: number;
  /** When the goal's money was linked to it. */
  spentAt: Date;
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

export interface GoalSummaryInput {
  assignedThisMonth: number;
  availableAmount: number;
  /** What was put in this month less what was moved back out; spending is not in it. */
  contributedThisMonth: number;
  /** The goal's, by code: what it needs is rounded up to the smallest amount of it. */
  currency: string;
  debt?: GoalDebtInput;
  isDebt?: boolean;
  monthlyContributionTarget?: null | number;
  now: Date;
  paused: boolean;
  spentAmount: number;
  /** What was spent this month less what was unlinked this month; a debt goal is read from `debt.spending`. */
  spentThisMonth: number;
  targetAmount: number;
  targetDate?: Date | null;
}

export type GoalSummaryStatus = 'behind' | 'funded' | 'on_track' | 'paused';

export interface RemainingGoalDebtInput {
  /** The money still reserved in the goal. */
  availableAmount: number;
  currentBalance: null | number | undefined;
  currentBalanceEnteredAt: Date | null | undefined;
  currentBalanceIncludesUntil: null | string | undefined;
  originalAmount: number;
  spending: readonly GoalSpending[];
}

/** What was missing when this month began, and what was put toward it since. */
interface MonthFigures { contributed: number; missingAtStart: number }

export function buildGoalSummary(input: GoalSummaryInput): GoalSummary {
  const debtProjection = input.isDebt ? buildDebtProjection(input) : undefined;
  const remainingToTarget = debtProjection?.currentBalance ?? Math.max(subtractMoney(input.targetAmount, input.availableAmount), 0);
  const savingProgress = input.targetAmount > 0 ? Math.min((input.availableAmount / input.targetAmount) * 100, 100) : 0;
  const progressPercentage = debtProjection?.progressPercentage ?? savingProgress;
  const fundedHistorically = addMoney(input.availableAmount, input.spentAmount);
  const manualTarget = input.monthlyContributionTarget ?? null;
  const month = input.isDebt ? debtMonth(input) : savingsMonth(input);
  const deadlineTarget = manualTarget === null ? requiredByDeadline(input, month.missingAtStart) : null;
  const requiredMonthlyContribution = manualTarget ?? deadlineTarget;
  let monthlyShortfall: null | number = null;
  if (manualTarget !== null) monthlyShortfall = Math.max(subtractMoney(manualTarget, input.assignedThisMonth), 0);
  else if (deadlineTarget !== null) monthlyShortfall = Math.max(Math.min(subtractMoney(deadlineTarget, month.contributed), remainingToTarget), 0);
  // An earlier amount can have more decimals than the currency: what is left of it can't be typed.
  if (monthlyShortfall !== null) monthlyShortfall = roundUpToCurrency(monthlyShortfall, input.currency);

  let status: GoalSummaryStatus = 'on_track';
  if (input.paused) status = 'paused';
  else if (remainingToTarget === 0) status = 'funded';
  else if (monthlyShortfall !== null && monthlyShortfall > 0) status = 'behind';
  // Not a status of its own: released apps would read a new value as unknown.
  else if (debtProjection?.paysOff === false) status = 'behind';

  return {
    assignedThisMonth: input.assignedThisMonth,
    availableAmount: input.availableAmount,
    ...(debtProjection ? { debtProjection } : {}),
    fundedHistorically,
    monthlyShortfall,
    progressPercentage,
    remainingToTarget,
    requiredMonthlyContribution,
    spentAmount: input.spentAmount,
    status,
  };
}

/**
 * What is still owed on a debt goal: the balance the person entered, less what the goal has paid
 * that the balance does not include, less the money still reserved in it. Moving reserve to such a
 * payment therefore changes nothing.
 */
export function remainingGoalDebt(input: RemainingGoalDebtInput): number {
  return Math.max(debtLessReserve(input), 0);
}

function buildDebtProjection(input: GoalSummaryInput): DebtProjection {
  const originalBalance = input.targetAmount;
  const currentBalance = remainingGoalDebt(debtOf(input));
  const paidOffAmount = Math.max(subtractMoney(originalBalance, currentBalance), 0);
  const annualInterestRateBps = input.debt?.annualInterestRateBps ?? 0;
  const monthlyPayment = addMoney(input.debt?.minimumPayment ?? 0, input.debt?.extraPayment ?? 0);
  const progressPercentage = originalBalance > 0 ? Math.min((paidOffAmount / originalBalance) * 100, 100) : 0;

  const projection = projectPayoff({ annualInterestRateBps, balance: currentBalance, monthlyPayment });
  let payoffDate: null | string = null;
  if (projection.months !== null) {
    const date = new Date(Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth() + projection.months, 1));
    payoffDate = date.toISOString().slice(0, 10);
  }

  return {
    currentBalance,
    monthlyPayment,
    months: projection.months,
    originalBalance,
    paidOffAmount,
    payoffDate,
    paysOff: projection.paysOff,
    progressPercentage,
    totalInterest: projection.totalInterest,
  };
}

/** Whether the entered balance already includes a payment. */
export function balanceIncludes(balance: EnteredBalance, spending: GoalSpending): boolean {
  // What was spent by then is in the balance for good, though the bank may date the payment later. So is
  // what the balance included when it was linked, for that balance and every later one.
  if (spentBeforeBalance(balance, spending) || spending.inBalanceWhenSpent === true) return true;
  if (balance.currentBalanceIncludesUntil == null) return false;
  // Any other goes by its date: one of that day or before is included, whenever it reached the app.
  return spending.date !== null && !isAfterDayEnd(spending.date, balance.currentBalanceIncludesUntil);
}

function spentBeforeBalance({ currentBalanceEnteredAt }: EnteredBalance, { spentAt }: GoalSpending): boolean {
  return currentBalanceEnteredAt != null && spentAt <= currentBalanceEnteredAt;
}

/** Below zero when more is set aside than is owed. */
function debtBeforeReserve(input: Omit<RemainingGoalDebtInput, 'availableAmount'>): number {
  const { currentBalance, currentBalanceIncludesUntil, originalAmount, spending } = input;
  const spent = sumMoney(spending.map(({ amount }) => amount));
  if (currentBalance == null) return subtractMoney(originalAmount, spent);
  if (currentBalanceIncludesUntil != null) return subtractMoney(currentBalance, sumMoney(spending.filter((entry) => !balanceIncludes(input, entry)).map(({ amount }) => amount)));
  // Whether the balance includes the spending is unknown, so the larger of the two counts as paid.
  // A debt that grew past its original amount is measured from the balance.
  return Math.min(currentBalance, subtractMoney(Math.max(originalAmount, currentBalance), spent));
}

function debtLessReserve(input: RemainingGoalDebtInput): number {
  return subtractMoney(debtBeforeReserve(input), input.availableAmount);
}

function debtOf(input: GoalSummaryInput): RemainingGoalDebtInput {
  return {
    availableAmount: input.availableAmount,
    currentBalance: input.debt?.currentBalance,
    currentBalanceEnteredAt: input.debt?.currentBalanceEnteredAt,
    currentBalanceIncludesUntil: input.debt?.currentBalanceIncludesUntil,
    originalAmount: input.targetAmount,
    spending: input.debt?.spending ?? [],
  };
}

function getMonthsRemaining(now: Date, targetDate?: Date | null): null | number {
  if (!targetDate) return null;
  return (targetDate.getUTCFullYear() - now.getUTCFullYear()) * 12 + (targetDate.getUTCMonth() - now.getUTCMonth());
}

/** Whether a payment is later than the day ending at `dayEnd`: by its date alone when it has no time. */
function isAfterDayEnd(date: Date, dayEnd: string): boolean {
  return isDateOnlyTransactionDate(date) ? date.toISOString().slice(0, 10) > dayEnd.slice(0, 10) : date.getTime() > Date.parse(dayEnd);
}

/**
 * What each month needs to meet a deadline `monthsRemaining` months away: what was missing when the
 * month began, over the months left, or all of it once the deadline's month is here. Rounded up to the
 * smallest amount of the currency, so that assigning the amount shown meets it.
 */
export function contributionByDeadline(missingAtStart: number, monthsRemaining: number, currency: string): number {
  return roundUpToCurrency(big(Math.max(missingAtStart, 0)).div(Math.max(monthsRemaining, 1)), currency);
}

/** This month's contributions are compared with it, so they are never taken off it too. */
function requiredByDeadline(input: GoalSummaryInput, missingAtStart: number): null | number {
  const monthsRemaining = getMonthsRemaining(input.now, input.targetDate);
  return monthsRemaining === null ? null : contributionByDeadline(missingAtStart, monthsRemaining, input.currency);
}

/** Spending from a savings goal takes money out of it. */
function savingsMonth(input: GoalSummaryInput): MonthFigures {
  const reservedAtStart = subtractMoney(addMoney(input.availableAmount, input.spentThisMonth), input.contributedThisMonth);
  return { contributed: input.contributedThisMonth, missingAtStart: subtractMoney(input.targetAmount, reservedAtStart) };
}

/**
 * Missing at the start is what was owed before this month's spending, less what was reserved when the
 * month began. When a balance entered since includes some of that spending, it is put back: the debt
 * was that much higher. Not if an earlier balance included it too, so what is needed never exceeds
 * what was missing. Spending that did not lower the debt is not contributed either: that money is gone.
 */
function debtMonth(input: GoalSummaryInput): MonthFigures {
  const debt = debtOf(input);
  const isThisMonth = ({ spentAt }: GoalSpending) => spentAt.getUTCFullYear() === input.now.getUTCFullYear() && spentAt.getUTCMonth() === input.now.getUTCMonth();
  const thisMonth = debt.spending.filter(isThisMonth);
  const spent = sumMoney(thisMonth.map((entry) => entry.spent));
  const reservedAtStart = subtractMoney(addMoney(input.availableAmount, spent), input.contributedThisMonth);
  const nowInBalance = thisMonth.filter((entry) => debt.currentBalance != null && spentBeforeBalance(debt, entry) && entry.inBalanceWhenSpent !== true);
  const owedAtStart = addMoney(debtBeforeReserve({ ...debt, spending: debt.spending.filter((entry) => !isThisMonth(entry)) }), sumMoney(nowInBalance.map(({ amount }) => amount)));
  const paidOff = subtractMoney(owedAtStart, debtBeforeReserve(debt));
  return { contributed: subtractMoney(addMoney(input.contributedThisMonth, paidOff), spent), missingAtStart: subtractMoney(owedAtStart, reservedAtStart) };
}
