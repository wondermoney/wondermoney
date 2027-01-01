import type { EntityManager } from '@mikro-orm/postgresql';

import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { convertRecurrencyIntoMonthsInYear, Recurrency } from '@utils/budget';
import { big, sumMoney, toNumber } from '@utils/money';

import { computeRollover, monthIndex, type RolloverMonthResult } from './budget-rollover';
import { type BudgetSpendingCategory, getBudgetRowSpending } from './spending';

/** One budget month whose rollover is read. */
export interface MonthRolloverInput extends RolloverScope {
  month: number;
  year: number;
}

/** A budget, as rollover reads it for one member. */
export interface RolloverScope {
  carryOverspend: boolean;
  currency: { code: string; currencyKey: number };
  /** The budget's start day: which days each month covers (`budget-period.ts`). */
  periodStartDay: number;
  /** The budget's stored rows, back to where the rollover read starts ({@link monthsOfRollover}): the months before the ones read are walked from these. */
  rows: RolloverBudgetRow[];
  tenantKey: number;
  viewerAppuserKey: number;
}

/** What a category may spend on top of its plan, in a month or over a year. */
export type RolloverFigures = Pick<RolloverMonthResult, 'adjustment' | 'rolledOver' | 'rolledOverIncomplete'>;

/** One stored budget row, as rollover needs it. */
export interface RolloverBudgetRow {
  /** The accounts linked to the row: a month's spending counts the accounts of all its rows. */
  accountKeys: number[];
  /** The month's own adjustment, 0 for none (`BudgetTemplateCategory.adjustment`). */
  adjustment: number;
  amountBudgeted: number;
  budgetTemplateCategoryKey: number;
  categoryKey: number;
  month: number;
  rolloverEnabled: boolean;
  year: number;
}

/**
 * The rollover of each category in one budget month, keyed by category, for the categories whose
 * row has rollover on ({@link getRowRollover}).
 */
export async function getMonthRollover({ month, year, ...scope }: MonthRolloverInput): Promise<Map<number, RolloverMonthResult>> {
  const byRow = await getRowRollover(scope, [{ month, year }]);
  return new Map(scope.rows.flatMap((row) => {
    const result = byRow.get(row.budgetTemplateCategoryKey);
    return result ? [[row.categoryKey, result] as const] : [];
  }));
}

/**
 * The rollover of each budget row of `months` that has rollover on, keyed by
 * `budgetTemplateCategoryKey`: what each of those months' budget page adds to the row's plan.
 *
 * Computed on read, never stored, so an edit to a past transaction, a budget amount or a rate shows
 * at once. For each such row it walks back over the unbroken run of earlier months with
 * rollover on, measures those months with the budget's own spending query (each month with the
 * accounts it counts), and runs {@link computeRollover} over the run.
 */
export async function getRowRollover(scope: RolloverScope, months: readonly { month: number; year: number }[]): Promise<Map<number, RolloverMonthResult>> {
  const targets = new Set(months.map(monthIndex));
  // Each category's months with rollover on that are read or carry into one that is, oldest first.
  const chains: RolloverBudgetRow[][] = [];
  for (const ofCategory of Map.groupBy(scope.rows, (row) => row.categoryKey).values()) {
    const enabled = new Map(ofCategory.filter((row) => row.rolloverEnabled).map((row) => [monthIndex(row), row]));
    const needed = new Map<number, RolloverBudgetRow>();
    for (const target of targets) {
      for (let index = target, row = enabled.get(index); row && !needed.has(index); index -= 1, row = enabled.get(index)) needed.set(index, row);
    }
    if (needed.size > 0) chains.push([...needed.values()].toSorted((left, right) => monthIndex(left) - monthIndex(right)));
  }

  // Only a month that carries into the next one needs its spending.
  const spending = await measureMonths(scope, chains.flatMap((chain) => chain.filter((row, index) => {
    const next = chain[index + 1];
    return next != null && monthIndex(next) === monthIndex(row) + 1;
  })));

  const result = new Map<number, RolloverMonthResult>();
  for (const chain of chains) {
    const computed = computeRollover(chain.map((row) => {
      const spent = spending.get(row.budgetTemplateCategoryKey);
      return { adjustment: row.adjustment, budgeted: row.amountBudgeted, month: row.month, rolloverEnabled: true, spendingComplete: spent?.complete ?? true, spent: spent?.spent ?? 0, year: row.year };
    }), { carryOverspend: scope.carryOverspend });
    for (const [index, row] of chain.entries()) {
      const ofRow = computed[index];
      if (ofRow && targets.has(monthIndex(row))) result.set(row.budgetTemplateCategoryKey, ofRow);
    }
  }
  return result;
}

/**
 * What a year adds to its plans, per category with rollover on in any of `months` (the stored months
 * of one year, or its first ones): what its first month carries in from the year before, as that
 * month shows it ({@link getMonthRollover}), and the adjustments of every month. What the months
 * between carry to each other stays inside the year, so it is never added.
 */
export async function getYearRollover(scope: RolloverScope, months: readonly { month: number; year: number }[]): Promise<Map<number, RolloverFigures>> {
  const covered = new Set(months.map(monthIndex));
  const first = months.toSorted((left, right) => monthIndex(left) - monthIndex(right))[0];
  if (!first) return new Map();
  const carried = await getMonthRollover({ ...scope, month: first.month, year: first.year });
  const rolling = scope.rows.filter((row) => row.rolloverEnabled && covered.has(monthIndex(row)));
  return new Map([...Map.groupBy(rolling, (row) => row.categoryKey)].map(([categoryKey, rows]) => [categoryKey, {
    adjustment: sumMoney(rows.map((row) => row.adjustment)),
    rolledOver: carried.get(categoryKey)?.rolledOver ?? 0,
    rolledOverIncomplete: carried.get(categoryKey)?.rolledOverIncomplete ?? false,
  }]));
}

/**
 * Spending of `rows`, each in its own month. A budget month counts the accounts linked to any of its
 * rows, so months are grouped by that account set and each group is one spending query.
 */
async function measureMonths(input: RolloverScope, rows: RolloverBudgetRow[]) {
  const accountsByMonth = new Map<number, Set<number>>();
  for (const row of input.rows) {
    const accounts = accountsByMonth.get(monthIndex(row)) ?? new Set<number>();
    for (const accountKey of row.accountKeys) accounts.add(accountKey);
    accountsByMonth.set(monthIndex(row), accounts);
  }
  const groups = new Map<string, { accountKeys: number[]; templateKeys: number[] }>();
  for (const row of rows) {
    const accountKeys = [...(accountsByMonth.get(monthIndex(row)) ?? [])].sort((left, right) => left - right);
    const key = accountKeys.join(',');
    const group = groups.get(key) ?? { accountKeys, templateKeys: [] };
    group.templateKeys.push(row.budgetTemplateCategoryKey);
    groups.set(key, group);
  }
  const results = await Promise.all([...groups.values()].map((group) => getBudgetRowSpending({
    accountKeys: group.accountKeys,
    currency: input.currency,
    periodStartDay: input.periodStartDay,
    templateKeys: group.templateKeys,
    tenantKey: input.tenantKey,
    viewerAppuserKey: input.viewerAppuserKey,
  })));
  return new Map(results.flatMap((result) => [...result]));
}

/**
 * The available amount (budget plus rollover and adjustment) of each budget row in one month that has rollover on,
 * keyed by `budgetTemplateCategoryKey`, for budget emails and badges. The carry is the one the app
 * shows `viewerAppuserKey`. Runs outside a request (the worker), so the budgets are read without
 * the tenant filter and each is measured within its own household.
 */
export interface BudgetCategoryWithRollover extends BudgetSpendingCategory {
  /**
   * The amount set for this month on top of the plan, negative when it takes out; 0 for none.
   * Not part of `category_rolled_over` or the plan.
   */
  category_adjustment: number;
  /**
   * What the month may spend: its monthly plan (`category_budgeted_amount` spread by its
   * recurrency, as the month shows it) plus `category_rolled_over` and `category_adjustment`. A
   * parent row adds up its subcategories'.
   */
  category_available: number;
  /** What last month left over (negative when it overspent); 0 without rollover. */
  category_rolled_over: number;
  /** The row has rollover on (a parent row: any of its subcategories). */
  category_rollover_enabled: boolean;
  /** The carried amount rests on a month with spending that could not be converted. */
  category_rollover_incomplete: boolean;
}

export async function loadBudgetRollover(
  em: EntityManager,
  input: { budgetKeys: number[]; month: number; viewerAppuserKey: number; year: number },
): Promise<Map<number, RolloverMonthResult>> {
  const available = new Map<number, RolloverMonthResult>();
  if (input.budgetKeys.length === 0) return available;
  const work = em.fork();
  const enabled = await work.count(BudgetTemplateCategory, { budgetKey: { budgetKey: { $in: input.budgetKeys } }, month: input.month, rolloverEnabled: true, year: input.year }, { filters: false });
  if (enabled === 0) return available;

  const budgets = await work.find(
    Budget,
    { budgetKey: { $in: input.budgetKeys }, deletedAt: null },
    { filters: false, populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'] },
  );
  for (const budget of budgets) {
    const rows = rolloverRowsOf(budget.budgetTemplatesCategory.getItems());
    const rollover = await getMonthRollover({
      carryOverspend: budget.rolloverCarriesOverspend,
      currency: budget.currencyKey,
      month: input.month,
      periodStartDay: budget.periodStartDay,
      rows,
      tenantKey: budget.tenantKey.tenantKey,
      viewerAppuserKey: input.viewerAppuserKey,
      year: input.year,
    });
    for (const row of rows) {
      const category = row.year === input.year && row.month === input.month ? rollover.get(row.categoryKey) : undefined;
      if (category) available.set(row.budgetTemplateCategoryKey, category);
    }
  }
  return available;
}

/**
 * A row's monthly plan: its amount spread over the year by its recurrency (120 a quarter is 40 a
 * month), as web and mobile show it. Rollover carries and adds to this figure.
 */
export function monthlyPlan(amount: number, recurrency: null | string | undefined): number {
  return toNumber(big(amount).times(convertRecurrencyIntoMonthsInYear(recurrency ?? Recurrency.MONTHLY)).div(12));
}

/**
 * The stored months that `month`'s rollover rests on, as a condition on the budget's rows: back to
 * the first month of the longest unbroken run of rollover that ends in `month`. Null when no
 * category rolls over in it. A budget keeps its rows for years, and loading them all with their
 * accounts costs far more than this read of which months roll over.
 */
export async function monthsOfRollover(em: EntityManager, budgetKey: number, month: { month: number; year: number }) {
  const rows = await em.find(BudgetTemplateCategory, { budgetKey: { budgetKey }, rolloverEnabled: true }, { disableIdentityMap: true, fields: ['categoryKey', 'month', 'year'] });
  const current = monthIndex(month);
  let first = current + 1;
  for (const ofCategory of Map.groupBy(rows, (row) => row.categoryKey.categoryKey).values()) {
    const stored = new Set(ofCategory.map(monthIndex));
    let start = current + 1;
    while (stored.has(start - 1)) start -= 1;
    first = Math.min(first, start);
  }
  if (first > current) return null;
  const from = { month: (first % 12) + 1, year: Math.floor(first / 12) };
  return {
    $and: [
      { $or: [{ year: { $gt: from.year } }, { month: { $gte: from.month }, year: from.year }] },
      { $or: [{ year: { $lt: month.year } }, { month: { $lte: month.month }, year: month.year }] },
    ],
  };
}

/** A budget's stored rows (with their accounts populated) as rollover reads them. */
export function rolloverRowsOf(templates: BudgetTemplateCategory[]): RolloverBudgetRow[] {
  return templates.map((template) => ({
    accountKeys: template.accounts.getItems().map((account) => account.accountKey),
    adjustment: template.adjustment ?? 0,
    amountBudgeted: monthlyPlan(template.amountBudgeted ?? 0, template.recurrency),
    budgetTemplateCategoryKey: template.budgetTemplateCategoryKey,
    categoryKey: template.categoryKey.categoryKey,
    month: template.month,
    rolloverEnabled: template.rolloverEnabled,
    year: template.year,
  }));
}

/**
 * Add each category's rollover and adjustment to the spending rows of a budget month, or of a year
 * ({@link getYearRollover}). A subcategory row takes its own; a parent row (no `child_category_name`)
 * adds up its subcategories'.
 */
export function withRollover(
  categories: BudgetSpendingCategory[],
  rollover: ReadonlyMap<number, RolloverFigures>,
): BudgetCategoryWithRollover[] {
  const withOwn = categories.map((row) => {
    if (row.child_category_name == null) return null;
    const own = rollover.get(row.category_key);
    const rolledOver = own?.rolledOver ?? 0;
    const adjustment = own?.adjustment ?? 0;
    return {
      ...row,
      category_adjustment: adjustment,
      category_available: sumMoney([monthlyPlan(row.category_budgeted_amount, row.category_recurrency), rolledOver, adjustment]),
      category_rolled_over: rolledOver,
      category_rollover_enabled: own != null,
      category_rollover_incomplete: own?.rolledOverIncomplete ?? false,
    };
  });
  const children = withOwn.filter((row) => row != null);
  return categories.map((row, index) => {
    const child = withOwn[index];
    if (child) return child;
    const subcategories = children.filter((candidate) => candidate.parent_category_key === row.category_key);
    return {
      ...row,
      category_adjustment: sumMoney(subcategories.map((candidate) => candidate.category_adjustment)),
      category_available: sumMoney(subcategories.map((candidate) => candidate.category_available)),
      category_rolled_over: sumMoney(subcategories.map((candidate) => candidate.category_rolled_over)),
      category_rollover_enabled: subcategories.some((candidate) => candidate.category_rollover_enabled),
      category_rollover_incomplete: subcategories.some((candidate) => candidate.category_rollover_incomplete),
    };
  });
}
