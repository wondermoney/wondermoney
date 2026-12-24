import { amountPerOccurrence } from "@wondermoney/shared/budget-recurrence";

import { calculateParentBudgetedFromSubRows } from "@/lib/utils/budget";
import { getCategoryTranslationKey } from "@/lib/utils/categories";

import { getBudgetStarterCategorySuggestions } from "./profiles";
import type {
  ApplyBudgetStarterProfileToBudgetRowsInput,
  BudgetStarterCategoryRowLike,
  BudgetStarterCategorySuggestion,
  BudgetStarterCategorySuggestionApplyResult,
  BudgetStarterCategorySuggestionChange,
  BudgetStarterCategorySuggestionMatch,
} from "./types";

const starterSuggestionCategoryTargetNames: Record<string, readonly string[]> = { housing: ["rent-mortgage"], groceries: ["groceries"], transport: ["fuel"], utilities: ["electricity"], subscriptions: ["streaming-services"], dining: ["cafe-restaurants-bars"], health: ["health"], "savings-buffer": ["savings"], insurance: ["insurance"], "childcare-education": ["education"], "family-activities": ["leisure"], "taxes-buffer": ["taxes-and-government-fees"], "business-tools": ["accounting-and-financial-planning"], "professional-services": ["consulting-and-legal"] };

/** A row's name as the starter suggestions name their target categories. */
const starterTargetName = (row: BudgetStarterCategoryRowLike) => getCategoryTranslationKey(row.name).replace(/^categories\./, "");

/** The editable rows (subcategories) by target name; a suggestion applies only where the name is unique. */
function editableLeavesByName<T extends BudgetStarterCategoryRowLike>(rows: T[]): Map<string, T[]> {
  const leaves = new Map<string, T[]>();
  const collect = (nextRows: T[], depth: number) => {
    for (const row of nextRows) {
      if (row.subRows?.length) { collect(row.subRows as T[], depth + 1); continue; }
      if (depth === 0) continue;
      const name = starterTargetName(row);
      leaves.set(name, [...(leaves.get(name) ?? []), row]);
    }
  };
  collect(rows, 0);
  return leaves;
}

/** How many times a year the category each starter suggestion applies to occurs, by suggestion key; one that matches no category is left out. */
export function getStarterSuggestionOccurrences(
  rows: BudgetStarterCategoryRowLike[],
  suggestions: BudgetStarterCategorySuggestion[],
): Map<string, number> {
  const leaves = editableLeavesByName(rows);
  const occurrences = new Map<string, number>();
  for (const { key } of suggestions) {
    for (const name of starterSuggestionCategoryTargetNames[key] ?? []) {
      const matches = leaves.get(name) ?? [];
      if (matches.length === 1) occurrences.set(key, matches[0].recurrency ?? 12);
    }
  }
  return occurrences;
}

/** Applies each suggestion, an amount a month, to the category it names as that category's amount per occurrence. */
export function applyBudgetStarterCategorySuggestionsToBudgetRows<
  T extends BudgetStarterCategoryRowLike,
>(
  rows: T[],
  suggestions: BudgetStarterCategorySuggestion[],
  currency: string,
): BudgetStarterCategorySuggestionApplyResult<T> {
  if (suggestions.length === 0 || rows.length === 0) {
    return { rows, matchedCount: 0, matchedRows: [], changedCount: 0, changedRows: [] };
  }

  const suggestionsByTargetName = new Map<string, number>();
  for (const suggestion of suggestions) {
    const targetNames = starterSuggestionCategoryTargetNames[suggestion.key];
    if (!targetNames) continue;
    for (const targetName of targetNames) suggestionsByTargetName.set(targetName, suggestion.monthlyAmount);
  }

  const editableLeaves = editableLeavesByName(rows);

  const mapRows = (nextRows: T[], depth = 0): [T[], number, BudgetStarterCategorySuggestionMatch[], number, BudgetStarterCategorySuggestionChange[]] => {
    let changedCount = 0;
    let matchedCount = 0;
    const matchedRows: BudgetStarterCategorySuggestionMatch[] = [];
    const changedRows: BudgetStarterCategorySuggestionChange[] = [];

    const mappedRows = nextRows.map((row) => {
      const hasChildren = !!row.subRows?.length;
      const [mappedSubRows, subRowsMatchedCount, subRowsMatchedRows, subRowsChangedCount, subRowsChangedRows] = hasChildren ? mapRows(row.subRows as T[], depth + 1) : [row.subRows ?? [], 0, [] as BudgetStarterCategorySuggestionMatch[], 0, [] as BudgetStarterCategorySuggestionChange[]];

      matchedCount += subRowsMatchedCount;
      matchedRows.push(...subRowsMatchedRows);
      changedCount += subRowsChangedCount;
      changedRows.push(...subRowsChangedRows);

      const normalizedRowName = starterTargetName(row);
      const suggestedMonthlyAmount = suggestionsByTargetName.get(normalizedRowName);
      const suggestedAmount = suggestedMonthlyAmount === undefined ? undefined : amountPerOccurrence(suggestedMonthlyAmount, row.recurrency ?? 12, currency);
      const isEditableRow = depth > 0 && !hasChildren;
      const hasUniqueEditableMatch = editableLeaves.get(normalizedRowName)?.length === 1;
      const shouldUpdateAmount = isEditableRow && hasUniqueEditableMatch && suggestedAmount !== undefined && row.budgeted !== suggestedAmount;
      const didMatchEditableRow = isEditableRow && hasUniqueEditableMatch && suggestedAmount !== undefined;

      if (didMatchEditableRow) { matchedCount += 1; matchedRows.push({ categoryKey: row.key, amount: row.budgeted }); }
      if (shouldUpdateAmount) { changedCount += 1; changedRows.push({ categoryKey: row.key, amount: suggestedAmount }); }

      if (!shouldUpdateAmount && subRowsChangedCount === 0) return row;

      return { ...row, budgeted: hasChildren ? calculateParentBudgetedFromSubRows(mappedSubRows) : shouldUpdateAmount ? suggestedAmount : row.budgeted, subRows: hasChildren ? mappedSubRows : row.subRows };
    });

    return [mappedRows, matchedCount, matchedRows, changedCount, changedRows];
  };

  const [mappedRows, matchedCount, matchedRows, changedCount, changedRows] = mapRows(rows);

  return changedCount > 0 ? { rows: mappedRows, matchedCount, matchedRows, changedCount, changedRows } : { rows, matchedCount, matchedRows, changedCount: 0, changedRows };
}

export function applyBudgetStarterProfileToBudgetRows<T extends BudgetStarterCategoryRowLike>({
  rows,
  currency,
  profileKey,
  averageMonthlyIncome,
  householdSize,
  dependentCount,
}: ApplyBudgetStarterProfileToBudgetRowsInput<T>) {
  const suggestions = getBudgetStarterCategorySuggestions({ currency, profileKey, averageMonthlyIncome, householdSize, dependentCount });
  return { suggestions, ...applyBudgetStarterCategorySuggestionsToBudgetRows(rows, suggestions, currency) };
}

/**
 * Set the given leaf rows' amounts per occurrence, recomputing each parent from its children. A
 * suggestion for a category the table does not show is ignored.
 */
export function applyBudgetAmountSuggestionsToBudgetRows<
  T extends BudgetStarterCategoryRowLike,
>(rows: T[], suggestions: { amount: number; categoryKey: number }[]): T[] {
  if (suggestions.length === 0 || rows.length === 0) return rows;
  const amountByKey = new Map(suggestions.map((suggestion) => [suggestion.categoryKey, suggestion.amount]));

  const mapRows = (nextRows: T[]): T[] => nextRows.map((row) => {
    const hasChildren = !!row.subRows?.length;
    if (hasChildren) {
      const subRows = mapRows(row.subRows as T[]);
      return { ...row, budgeted: calculateParentBudgetedFromSubRows(subRows), subRows };
    }
    const amount = amountByKey.get(row.key);
    return amount === undefined ? row : { ...row, budgeted: amount };
  });

  return mapRows(rows);
}
