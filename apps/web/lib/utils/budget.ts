import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";

import { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import type { BudgetRow, BudgetRowLike, BudgetSubRow } from "@/lib/budget/rows";

import {
  convertMonthlyAmountToAnuallizedMonthlyAmount,
  convertRecurrencyIntoMonthsInYear,
} from "./recurrency";

export const getMonthlyBudgetedValue = (row: BudgetRowLike) =>
  convertMonthlyAmountToAnuallizedMonthlyAmount(row.budgeted, row.recurrency);

/**
 * What the row may spend this month: its monthly plan (as the Planned column
 * shows it) plus what last month carried in and the month's adjustment. Equals the API's
 * `category_available` for a monthly row; for a parent or a non-monthly row
 * the plan part is the spread figure the screen shows, not the raw entered
 * amount the API adds to. Without rollover this is the plan.
 */
export const getMonthlyAvailableValue = (row: BudgetRowLike) =>
  getMonthlyBudgetedValue(row) + (row.rolledOver ?? 0) + (row.adjustment ?? 0);

/**
 * What the row has left this month: available minus spent (negative when over),
 * and 0 for a difference too small to show in `currency`.
 */
export const getBudgetRowRemaining = (row: BudgetRowLike, currency: string) =>
  zeroIfUnshown(getMonthlyAvailableValue(row) - (row.spent ?? 0), currency);

/** Below this a sum of amounts is zero: what floating point leaves of 0.1 + 0.2 - 0.3. */
const ZERO_TOLERANCE = 1e-6;

/**
 * `value` as a share of `base` (1 = all of it), or null when there is nothing
 * to be a share of: a base that is zero, negative (a carried overspend past
 * the plan) or missing. Dividing by one gives NaN, infinity, or a share whose
 * sign contradicts the amount.
 */
export const shareOf = (
  value: number,
  base: number | null | undefined,
): number | null => (base && base > ZERO_TOLERANCE ? value / base : null);

/** Spent as a share of what the row may spend; null when it may spend nothing. */
export const getBudgetRowProgress = (row: BudgetRowLike) =>
  shareOf(row.spent ?? 0, getMonthlyAvailableValue(row));

export const calculateParentBudgetedFromSubRows = (subRows: BudgetRowLike[]) =>
  subRows.reduce((sum, subRow) => sum + getMonthlyBudgetedValue(subRow), 0);

export const getBudgetRowMonthlyBudgetedTotal = (data: BudgetRowLike[]) => {
  return data.reduce((acc, row) => {
    if (row.subRows && row.subRows.length > 0) {
      return acc + calculateParentBudgetedFromSubRows(row.subRows);
    }

    return acc + getMonthlyBudgetedValue(row);
  }, 0);
};

const rolloverOf = (category: BudgetCategory) => ({
  rolledOver: category.category_rolled_over ?? 0,
  adjustment: category.category_adjustment ?? 0,
  rolloverEnabled: category.category_rollover_enabled ?? false,
  rolloverIncomplete: category.category_rollover_incomplete ?? false,
});

export const convertBudgetTemplatesIntoRows = (
  categories: BudgetCategory[],
) => {
  const childCategoriesByParent = new Map<number | string, BudgetCategory[]>();
  for (const category of categories) {
    if (category.child_category_name !== null) {
      const parent = category.parent_category_key ?? category.parent_category_name;
      const children = childCategoriesByParent.get(parent) ?? [];
      children.push(category);
      childCategoriesByParent.set(parent, children);
    }
  }

  // Create parent rows and child rows, using the childCategoriesByParent map
  const tableRows: BudgetRow[] = [];
  for (const category of categories) {
    const isParentCategory = category.child_category_name === null;
    const categoryName =
      category.child_category_name || category.parent_category_name;

    if (isParentCategory) {
      const parentRow: BudgetRow = {
        key: category.category_key,
        name: categoryName,
        budgeted: category.category_budgeted_amount,
        recurrency: category.category_recurrency
          ? convertRecurrencyIntoMonthsInYear(category.category_recurrency)
          : undefined,
        spent: category.category_amount,
        icon: category.category_icon,
        textColor: category.category_text_color,
        bgColor: category.category_bg_color,
        isSystemCategory: category.category_is_system_category,
        ...rolloverOf(category),
        subRows: [],
      };
      tableRows.push(parentRow);

      const childCategories = [
        ...(childCategoriesByParent.get(category.category_key) ?? []),
        ...(childCategoriesByParent.get(categoryName) ?? []),
      ];
      for (const childCategory of childCategories) {
        const childRow: BudgetSubRow = {
          key: childCategory.category_key,
          name: childCategory.child_category_name ?? "",
          budgeted: childCategory.category_budgeted_amount,
          recurrency: childCategory.category_recurrency
            ? convertRecurrencyIntoMonthsInYear(
                childCategory.category_recurrency,
              )
            : 12,
          spent: childCategory.category_amount,
          icon: childCategory.category_icon,
          textColor: childCategory.category_text_color,
          bgColor: childCategory.category_bg_color,
          isSystemCategory: childCategory.category_is_system_category,
          ...rolloverOf(childCategory),
        };
        parentRow.subRows.push(childRow);
      }

      // The API's parent amount is the raw sum of its children, so a yearly
      // €600 counted as €600 a month. Plan what the children plan per month,
      // the same figure the footer total adds up.
      if (parentRow.subRows.length > 0) {
        parentRow.budgeted = calculateParentBudgetedFromSubRows(
          parentRow.subRows,
        );
        parentRow.recurrency = undefined;
      }
    }
  }

  return tableRows;
};

/**
 * The totals of a month or a year. `totalPlanned` is the plan alone (the Planned column's
 * sum); `totalAvailable` adds what rollover carried in and the adjustments, and is what remaining
 * and `totalPercentage` (remaining as a share of available; null when nothing
 * is available) measure against.
 */
export const calculatePlannedAndSpentValue = (
  data: BudgetRowLike[],
  currency: string,
) => {
  const totalPlanned = getBudgetRowMonthlyBudgetedTotal(data);
  let totalSpent = 0;
  let totalRolledOver = 0;
  let totalAdjustment = 0;

  for (const row of data) {
    totalSpent += row.spent ?? 0;
    // A parent's carry and adjustment are already the sum of its subcategories'.
    totalRolledOver += row.rolledOver ?? 0;
    totalAdjustment += row.adjustment ?? 0;
  }

  const totalAvailable = totalPlanned + totalRolledOver + totalAdjustment;
  const remainingShare = shareOf(
    zeroIfUnshown(totalAvailable - totalSpent, currency),
    totalAvailable,
  );

  return {
    totalPlanned,
    totalRolledOver,
    totalAdjustment,
    totalAvailable,
    totalSpent,
    totalPercentage: remainingShare === null ? null : remainingShare * 100,
  };
};
