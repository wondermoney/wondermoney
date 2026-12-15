import {
  convertMonthlyAmountToAnuallizedMonthlyAmount,
  convertRecurrencyIntoMonthsInYear,
} from "@/lib/utils/recurrency";

import type {
  StoredMonthlyEquivalentIncome,
  WizardIncome,
} from "./types";

const DEFAULT_RECURRING_INCOME_FREQUENCY = "MONTHLY";

export function incomePaymentsPerYear(income: WizardIncome): number {
  if (!income.isRecurrent) return 1;
  return convertRecurrencyIntoMonthsInYear(income.recurrency ?? DEFAULT_RECURRING_INCOME_FREQUENCY);
}

export function calculateAnnualIncome(incomes: WizardIncome[]) {
  return incomes.reduce((total, income) => total + income.amount * incomePaymentsPerYear(income), 0);
}

export function calculateAverageMonthlyIncome(incomes: WizardIncome[]) {
  return calculateAnnualIncome(incomes) / 12;
}

// Budget API response income amounts currently use the monthly-equivalent
// value submitted by the wizard, so recurrency must not be applied again.
export function calculateStoredMonthlyEquivalentAnnualIncome(
  incomes: StoredMonthlyEquivalentIncome[],
) {
  return incomes.reduce((acc, income) => acc + income.amount * 12, 0);
}

export function toBudgetCreateIncomes(incomes: WizardIncome[]) {
  return incomes.map((income) => ({
    ...income,
    ...(income.isRecurrent && { recurrency: income.recurrency ?? DEFAULT_RECURRING_INCOME_FREQUENCY }),
    amount: convertMonthlyAmountToAnuallizedMonthlyAmount(income.amount, incomePaymentsPerYear(income)),
  }));
}

export function replaceIncomeById<T extends WizardIncome>(
  incomes: T[],
  nextIncome: T,
) {
  return incomes.map((income) =>
    income.id === nextIncome.id ? nextIncome : income,
  );
}

export function shouldAddCreatedCategoryToBudget({
  parentCategoryKey,
  budgetAmount,
}: {
  parentCategoryKey?: string | null;
  budgetAmount?: number;
}) {
  return !!parentCategoryKey && !!budgetAmount && budgetAmount > 0;
}
