import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/app';
import { Account } from '@entity/Account';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { visibleAccountWhere } from '@service/account/account-access';
import { NotFoundError } from '@utils/errors';

import {
  type BudgetSuggestion,
  type BudgetSuggestionCategory,
  type BudgetSuggestionMonth,
  summarizeBudgetSuggestions,
} from './budget-suggestions';
import { getBudgetSpending } from './spending';

export interface BudgetSuggestionsResult {
  categories: BudgetSuggestion[];
  currencyCode: string;
  months: number;
  targetMonth: { month: number; year: number };
}

export interface SuggestBudgetAmountsInput {
  /** The budget's accounts, of which the open ones count; empty falls back to every open account the viewer may see. */
  accountKeys: number[];
  budgetKey: number;
  months: 3 | 6 | 12;
  targetMonth: { month: number; year: number };
  tenantKey: number;
  viewerAppuserKey: number;
}

/**
 * Suggested monthly limits from the household's own spending. The window is the `months` complete
 * budget months before `targetMonth` (each with the days its start day gives it), so a partial
 * current month never counts, including the months before the budget existed. Spending is the
 * budget's spending in the budget's currency: transfers, loan principal and goal funding are left
 * out, refunds net against their month, and a partner's private accounts stay hidden.
 */
export async function suggestBudgetAmounts(
  input: SuggestBudgetAmountsInput,
  em: EntityManager = DI.em,
): Promise<BudgetSuggestionsResult> {
  const budget = await em.findOne(
    Budget,
    { budgetKey: input.budgetKey, deletedAt: null },
    { populate: ['currencyKey'] },
  );
  if (!budget) throw new NotFoundError('Budget not found');

  // A suggestion is a limit for the months ahead, where a closed account spends nothing: measure
  // the open ones only. With none linked, every open account the viewer may see; with only closed
  // ones linked, none.
  const accountKeys = (await em.find(Account, {
    ...visibleAccountWhere(input.viewerAppuserKey),
    ...(input.accountKeys.length > 0 && { accountKey: { $in: input.accountKeys } }),
    closed: false,
    deletedAt: undefined,
    tenantKey: { tenantKey: input.tenantKey },
  })).map((account) => account.accountKey);

  const { categories, templateKeys } = await budgetCategories(em, input.budgetKey, input.targetMonth);
  const currency = { code: budget.currencyKey.code, currencyKey: budget.currencyKey.currencyKey };
  const months: BudgetSuggestionMonth[] = [];

  // Every month of the window counts by its dates, whether or not the budget has rows for it: the
  // target month's categories are measured in each one, so a budget started this year still
  // suggests from the years of spending before it.
  for (let back = 1; back <= input.months && templateKeys.length > 0; back += 1) {
    const period = priorMonth(input.targetMonth, back);
    const { categories: spending } = await getBudgetSpending({
      accountKeys,
      currency,
      month: period,
      period: 'monthly',
      periodStartDay: budget.periodStartDay,
      templateKeys,
      tenantKey: input.tenantKey,
      viewerAppuserKey: input.viewerAppuserKey,
    });
    const byCategory = new Map<number, number>();
    for (const row of spending) {
      // Parent rows repeat their children's spending; a suggestion is per leaf category.
      if (row.child_category_name === null) continue;
      byCategory.set(row.category_key, row.category_amount);
    }
    months.push({ byCategory, month: `${period.year}-${String(period.month).padStart(2, '0')}` });
  }

  return {
    categories: summarizeBudgetSuggestions({ categories, months }),
    currencyCode: budget.currencyKey.code,
    months: input.months,
    targetMonth: input.targetMonth,
  };
}

/** The budget's leaf categories for the target month, in a stable order, and the month's rows that plan them. */
async function budgetCategories(
  em: EntityManager,
  budgetKey: number,
  targetMonth: { month: number; year: number },
): Promise<{ categories: BudgetSuggestionCategory[]; templateKeys: number[] }> {
  const rows = await em.find(
    BudgetTemplateCategory,
    { budgetKey: { budgetKey }, month: targetMonth.month, year: targetMonth.year },
    { populate: ['categoryKey', 'categoryKey.parentCategory'] },
  );
  const seen = new Map<number, string>();
  const templateKeys: number[] = [];
  for (const row of rows) {
    const category = row.categoryKey;
    // A parent category has no parent of its own; the budget plans leaf categories.
    if (category.parentCategory == null) continue;
    seen.set(category.categoryKey, category.name);
    templateKeys.push(row.budgetTemplateCategoryKey);
  }
  return { categories: [...seen].map(([categoryKey, categoryName]) => ({ categoryKey, categoryName })), templateKeys };
}

/** The month `back` complete months before `target`, crossing years. */
export function priorMonth(target: { month: number; year: number }, back: number): { month: number; year: number } {
  const index = target.year * 12 + (target.month - 1) - back;
  return { month: (index % 12) + 1, year: Math.floor(index / 12) };
}
