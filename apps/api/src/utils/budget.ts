import type { Category } from '@entity/Category';
import { big, toNumber } from '@utils/money';

export enum Recurrency {
  ANNUALLY = 'ANNUALLY',
  BI_ANNUALLY = 'BI_ANNUALLY',
  MONTHLY = 'MONTHLY',
  MONTHLY_14 = 'MONTHLY_14',
  QUARTERLY = 'QUARTERLY',
}

export function getMonthsFromRecurrency(recurrency: Recurrency) {
  switch (recurrency) {
    case Recurrency.ANNUALLY:
      return 1;
    case Recurrency.BI_ANNUALLY:
      return 2;
    case Recurrency.MONTHLY:
      return 12;
    case Recurrency.MONTHLY_14:
      return 14;
    case Recurrency.QUARTERLY:
      return 4;
  }
}

export const convertRecurrencyIntoMonthsInYear = (recurrency: string): number => {
  switch (recurrency) {
    case 'ANNUALLY':
      return 1;
    case 'BI_ANNUALLY':
      return 2;
    case 'MONTHLY':
      return 12;
    case 'MONTHLY_14':
      return 14;
    case 'QUARTERLY':
      return 4;
    default:
      return 1;
  }
};

export const convertRecurrencyMonthsIntoString = (recurrency: number): Recurrency => {
  switch (recurrency) {
    case 1:
      return Recurrency.ANNUALLY;
    case 2:
      return Recurrency.BI_ANNUALLY;
    case 4:
      return Recurrency.QUARTERLY;
    case 12:
      return Recurrency.MONTHLY;
    case 14:
      return Recurrency.MONTHLY_14;
    default:
      return Recurrency.ANNUALLY;
  }
};

export const convertToMonthlyAmount = (amount: number, recurrency: Recurrency | string): number => {
  const monthsInYear =
    typeof recurrency === 'string'
      ? convertRecurrencyIntoMonthsInYear(recurrency)
      : getMonthsFromRecurrency(recurrency);

  return (amount * monthsInYear) / 12;
};

/**
 * Calculate total monthly household income from an array of incomes with different recurrencies
 * @param incomes Array of income objects with amount and recurrency
 * @returns Total monthly household income
 */
export const calculateTotalMonthlyIncome = (
  incomes: { amount: number; isRecurrent?: boolean; recurrency: Recurrency | string; }[],
): number => {
  return incomes.reduce((acc, income) => {
    // Convert income to monthly amount based on its recurrency
    const monthlyAmount =
      income.isRecurrent !== false && income.recurrency
        ? convertToMonthlyAmount(income.amount, income.recurrency)
        : income.amount; // Assume one-time incomes are already monthly
    return acc + monthlyAmount;
  }, 0);
};

const MONTHS_IN_YEAR = 12;

function calculateAmountBudgeted({
  category,
  numAdults,
  numDependents,
  totalHouseholdAnualizedMonthlyIncome,
}: {
  category: Category;
  numAdults: number;
  numDependents: number;
  totalHouseholdAnualizedMonthlyIncome: number;
}) {
  const householdSize = numAdults + numDependents;

  // An income multiplier is a share of one month's income per occurrence. Readers
  // spread that amount over the year using the template's recurrence.
  const share = big(category.defaultHouseholdMultiplier)
    .plus(big(category.defaultIndividualMultiplier).times(householdSize))
    .plus(big(category.defaultIndividualAdultMultiplier).times(numAdults))
    .plus(big(category.defaultIndividualDependentMultiplier).times(numDependents));

  const individualAmounts = big(category.defaultIndividualAmount).times(householdSize)
    .plus(big(category.defaultIndividualAdultAmount).times(numAdults))
    .plus(big(category.defaultIndividualDependentAmount).times(numDependents));

  return toNumber(
    big(category.defaultHouseholdAmount)
      .plus(share.times(totalHouseholdAnualizedMonthlyIncome))
      .plus(individualAmounts.times(getMonthsFromRecurrency(category.recurrency)).div(MONTHS_IN_YEAR)),
  );
}

export { calculateAmountBudgeted };
