import { monthlyLoanInterest } from '@service/loan/amortization-schedule';
import { addMoney, big, DISPLAY_SCALE, roundDisplay, subtractMoney, sumMoney } from '@utils/money';

/**
 * Debt payoff strategy comparison for debt-paydown goals.
 *
 * The single-debt payoff projection lives in `@service/loan/payoff-projection` so goals and
 * loans share one engine. Interest rates are integer basis points (bps), matching Loan
 * (`annualInterestRateBps`): 19.99% => 1999. Money amounts are rounded to 2dp, consistent
 * with the loan repayment allocation math.
 */

const MAX_MONTHS = 1200; // 100-year guard against runaway simulations.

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

interface DebtInput {
  annualInterestRateBps: number;
  balance: number;
  id: number;
  minimumPayment: number;
}

interface SimDebt {
  annualInterestRateBps: number;
  balance: number;
  cleared: boolean;
  id: number;
  minimumPayment: number;
  months: null | number;
  totalInterest: number;
}

/**
 * Simulate paying a set of debts in a fixed priority order. Every debt pays its minimum
 * each month; the pooled `extraBudget` plus unused minimums go to active debts in priority order.
 */
function simulate(order: DebtInput[], extraBudget: number): StrategyResult {
  // Post each scheduled minimum in cents before allocating and rolling over unused money.
  const debts: SimDebt[] = order.map((debt) => {
    const balance = Math.max(roundDisplay(debt.balance), 0);
    return {
      ...debt,
      balance,
      cleared: balance === 0,
      minimumPayment: roundDisplay(debt.minimumPayment),
      months: balance === 0 ? 0 : null,
      totalInterest: 0,
    };
  });
  const monthlyExtra = roundDisplay(extraBudget);

  let month = 0;
  while (debts.some((debt) => !debt.cleared) && month < MAX_MONTHS) {
    month += 1;

    // Accrue interest on every active debt.
    for (const debt of debts) {
      if (debt.cleared) continue;
      const interest = monthlyLoanInterest(big(debt.balance), debt.annualInterestRateBps);
      debt.balance = addMoney(debt.balance, interest, DISPLAY_SCALE);
      debt.totalInterest = addMoney(debt.totalInterest, interest, DISPLAY_SCALE);
    }

    let pool = monthlyExtra;
    for (const debt of debts) {
      const minimum = Math.min(debt.minimumPayment, debt.balance);
      debt.balance = subtractMoney(debt.balance, minimum, DISPLAY_SCALE);
      const unused = subtractMoney(debt.minimumPayment, minimum, DISPLAY_SCALE);
      pool = addMoney(pool, unused, DISPLAY_SCALE);
    }

    for (const debt of debts) {
      if (debt.cleared) continue;
      const payment = Math.min(pool, debt.balance);
      pool = subtractMoney(pool, payment, DISPLAY_SCALE);
      debt.balance = subtractMoney(debt.balance, payment, DISPLAY_SCALE);
      if (debt.balance <= 0) {
        debt.balance = 0;
        debt.cleared = true;
        debt.months = month;
      }
    }
  }

  const months = debts.reduce((max, debt) => Math.max(max, debt.months ?? MAX_MONTHS), 0);
  return {
    months,
    order: debts.map((debt) => debt.id),
    perDebt: debts.map((debt) => ({ id: debt.id, months: debt.months, totalInterest: debt.totalInterest })),
    totalInterest: sumMoney(debts.map((debt) => debt.totalInterest), DISPLAY_SCALE),
  };
}

/**
 * Compare the avalanche (highest interest rate first) and snowball (lowest balance first)
 * payoff strategies across a set of debts sharing a pooled extra monthly budget.
 */
export function compareStrategies(input: {
  debts: DebtInput[];
  extraBudget: number;
}): { avalanche: StrategyResult; snowball: StrategyResult } {
  const avalancheOrder = [...input.debts].sort((a, b) => b.annualInterestRateBps - a.annualInterestRateBps || a.balance - b.balance);
  const snowballOrder = [...input.debts].sort((a, b) => a.balance - b.balance || b.annualInterestRateBps - a.annualInterestRateBps);

  return {
    avalanche: simulate(avalancheOrder, input.extraBudget),
    snowball: simulate(snowballOrder, input.extraBudget),
  };
}
