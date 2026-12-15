import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import { DI } from '@app/database/di';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { Category } from '@entity/Category';
import { Transaction } from '@entity/Transaction';
import { type BudgetMonth, budgetMonthOf, budgetPeriodRange, type BudgetPeriodSettings, shiftBudgetMonth } from '@service/budget/budget-period';
import { monthlyPlan } from '@service/budget/budget-rollover.service';
import { HOUSEHOLD_BUDGETS_FIRST } from '@service/budget/budget-visibility';
import { rateScope } from '@service/currency/exchange-rate';
import { CATEGORY_LINE_POPULATE, spendingLinesOf } from '@service/transaction/category-lines';
import { loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { addMoney, subtractMoney } from '@utils/money';

import { reportPercentage, round2, toCsv } from './csv';
import { isMoneyOut, loadLoanRepaymentLinks, loadReportCurrencyAmounts, loadViewerCurrencyAmounts, REPORT_CURRENCY_POPULATE, type ReportResult } from './report-currency';
import { buildTransactionWhere, lineMatchesCategoryKeys, type ReportServiceInput } from './report-filters';
import { resolveReportTimeZone } from './report-months';

export interface BudgetVsActualRow {
  actual: number;
  budgeted: number;
  categoryKey: string;
  color: string;
  name: string;
  percentUsed: number;
  variance: number;
}

const CATEGORY_POPULATE = [...CATEGORY_LINE_POPULATE, ...REPORT_CURRENCY_POPULATE] as const;

export async function getBudgetVsActualReport(input: ReportServiceInput): Promise<ReportResult<BudgetVsActualRow[]>> {
  const { filters, tenant, user } = input;

  // The budgets the viewer can see (the tenant filter hides another member's personal budget). The
  // report compares against one: the household's first budget, else the viewer's first personal one.
  const budgets = await DI.em.find(Budget, { deletedAt: undefined, tenantKey: tenant }, { orderBy: HOUSEHOLD_BUDGETS_FIRST, populate: ['currencyKey'] });
  const budget = budgets[0];
  if (!budget) return { completeness: (await loadViewerCurrencyAmounts(DI.em, user, rateScope(tenant), [])).completeness(), data: [] };
  const nothingToReport = async () => ({ completeness: (await loadReportCurrencyAmounts(DI.em, budget.currencyKey.code, [], rateScope(tenant))).completeness(), data: [] });

  const templates = await DI.em.find(
    BudgetTemplateCategory,
    { budgetKey: budget },
    { populate: ['categoryKey', 'accounts'] },
  );
  if (templates.length === 0) return nothingToReport();

  // Without a period, the budget month today is in so far: from its first day, which the budget's start day decides.
  const timeZone = resolveReportTimeZone(filters.timezone);
  const toDate = filters.toDate ? new Date(filters.toDate) : new Date();
  const current = budgetMonthOf(budget, calendarDay(toDate, timeZone));
  const firstDay = budgetPeriodRange(budget, current.year, current.month).start.toISOString().slice(0, 10);
  const fromDate = filters.fromDate ? new Date(filters.fromDate) : fromZonedTime(`${firstDay}T00:00:00`, timeZone);
  const coveredMonths = getMonthsInRange(budget, fromDate, toDate, timeZone);

  const budgetedByCategory = new Map<number, number>();
  const categoryInfo = new Map<number, { color: string; name: string }>();
  const budgetAccountKeys = new Set<number>();
  for (const template of templates) {
    if (!coveredMonths.has(monthKey(template.year, template.month))) continue;
    budgetedByCategory.set(
      template.categoryKey.categoryKey,
      addMoney(budgetedByCategory.get(template.categoryKey.categoryKey), monthlyPlan(template.amountBudgeted ?? 0, template.recurrency)),
    );
    categoryInfo.set(template.categoryKey.categoryKey, {
      color: template.categoryKey.bgColor,
      name: template.categoryKey.name,
    });
    for (const account of template.accounts.getItems()) budgetAccountKeys.add(account.accountKey);
  }
  // No budget rows overlap the requested period: return an empty dataset rather
  // than erroring, so the web layer can render its "set up a budget" empty state.
  if (budgetedByCategory.size === 0) return nothingToReport();

  const selectedAccounts = filters.accountKeys?.map(Number);
  const accountKeys = selectedAccounts?.length ? selectedAccounts : [...budgetAccountKeys];
  const trackedAccounts = accountKeys.filter((key) => budgetAccountKeys.size === 0 || budgetAccountKeys.has(key));
  const boundedFilters = { ...filters, fromDate: fromDate.toISOString(), toDate: toDate.toISOString() };
  const where = buildTransactionWhere(boundedFilters, tenant, user, { accountKeys: trackedAccounts });
  const transactions = accountKeys.length > 0 && trackedAccounts.length === 0
    ? []
    : await DI.em.find(Transaction, where, { populate: CATEGORY_POPULATE });
  const repayments = await loadLoanRepaymentLinks(DI.em, tenant, transactions);
  // The budgeted amounts are in the budget's currency, so the actual spending is too, whoever views
  // it (as on the budget pages).
  const amounts = await loadReportCurrencyAmounts(DI.em, budget.currencyKey.code, transactions, rateScope(tenant), repayments);
  const spendingFlags = await loadCategorySpendingFlags(DI.em, tenant.tenantKey);

  const categoryKeysFilter = filters.categoryKeys;
  const actualByCategory = new Map<number, number>();
  for (const transaction of transactions.filter(isMoneyOut)) {
    // Each line of a split counts towards its own category's budget; with a category filter, only
    // the matching lines count. A line in a category that is not spending is left out.
    const budgetedLines = spendingLinesOf(transaction, null, spendingFlags).filter((line) => line.category !== null && lineMatchesCategoryKeys(line, categoryKeysFilter) && resolveBudgetCategoryKey(budgetedByCategory, line.category) !== null);
    if (budgetedLines.length === 0) continue;
    // In the budget's currency (a loan repayment by its interest and fees, from the loan's
    // currency); a row with no converted amount, or no rate into the budget's currency, is left
    // out and counted.
    const effectiveAmount = amounts.spendingAmountOf(transaction, repayments.get(transaction.transactionKey) ?? []);
    if (effectiveAmount === null) continue;
    for (const line of spendingLinesOf(transaction, effectiveAmount, spendingFlags)) {
      if (line.category === null || !lineMatchesCategoryKeys(line, categoryKeysFilter)) continue;
      const budgetCategoryKey = resolveBudgetCategoryKey(budgetedByCategory, line.category);
      if (budgetCategoryKey === null) continue;
      actualByCategory.set(budgetCategoryKey, addMoney(actualByCategory.get(budgetCategoryKey) ?? 0, Math.abs(line.amount ?? 0)));
    }
  }

  const selectedBudgetKeys = categoryKeysFilter
    ? new Set((await DI.em.find(Category, { categoryKey: { $in: categoryKeysFilter.map(Number) }, deletedAt: null }))
      .map((category) => resolveBudgetCategoryKey(budgetedByCategory, category)))
    : null;
  const rows = [...budgetedByCategory.entries()]
    .filter(([categoryKey]) => selectedBudgetKeys === null || selectedBudgetKeys.has(categoryKey))
    .map(([categoryKey, budgeted]) => {
      const info = categoryInfo.get(categoryKey);
      const actual = round2(actualByCategory.get(categoryKey) ?? 0);
      const budgetedRounded = round2(budgeted);
      return {
        actual,
        budgeted: budgetedRounded,
        categoryKey: String(categoryKey),
        color: info?.color ?? '#000000',
        name: info?.name ?? 'Uncategorized',
        percentUsed: budgetedRounded > 0 ? reportPercentage(actual, budgetedRounded) : 0,
        variance: subtractMoney(budgetedRounded, actual),
      };
    })
    .sort((a, b) => b.budgeted - a.budgeted);

  return { completeness: amounts.completeness(), data: rows };
}

/**
 * Budgets live on parent categories while transactions are categorized on child
 * categories, so a transaction counts toward the budgeted category when its
 * assigned category (or that category's parent) is the budgeted one.
 */
export function buildBudgetVsActualCsv(rows: BudgetVsActualRow[]): string {
  const header = ['categoryKey', 'name', 'color', 'budgeted', 'actual', 'variance', 'percentUsed'];
  const body = rows.map((row) => [
    row.categoryKey,
    row.name,
    row.color,
    row.budgeted.toFixed(2),
    row.actual.toFixed(2),
    row.variance.toFixed(2),
    row.percentUsed.toFixed(2),
  ]);
  return toCsv(header, body);
}

/**
 * The covered-month set and the budget template rows are joined on
 * this key, so both sides must build it the same way. Zero-padded, which the
 * old `${year}-${month + 1}` form was not.
 *
 * The key never leaves this service; it is not part of the response.
 */
function monthKey(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/**
 * The budget months the requested period touches: those of its first and last calendar day, read
 * in the caller's zone, and every month between. A day's budget month is the one its start day
 * puts it in (`budget-period.ts`); with start day 1 that is the day's calendar month.
 *
 * Walking year/month as integers rather than stepping a `Date` keeps this free
 * of zoned-date arithmetic: only the two endpoints are resolved through `Intl`.
 */
function getMonthsInRange(budget: BudgetPeriodSettings, from: Date, to: Date, timeZone: string): Set<string> {
  const months = new Set<string>();
  const last = budgetMonthOf(budget, calendarDay(to, timeZone));
  for (let month: BudgetMonth = budgetMonthOf(budget, calendarDay(from, timeZone)); month.year * 12 + month.month <= last.year * 12 + last.month; month = shiftBudgetMonth(month, 1)) {
    months.add(monthKey(month.year, month.month));
  }
  return months;
}

/** UTC midnight of the calendar day `instant` is on in `timeZone`. */
function calendarDay(instant: Date, timeZone: string): Date {
  return new Date(`${formatInTimeZone(instant, timeZone, 'yyyy-MM-dd')}T00:00:00.000Z`);
}

function resolveBudgetCategoryKey(
  budgetedByCategory: ReadonlyMap<number, number>,
  assignedCategory: { categoryKey: number; parentCategory?: null | { categoryKey: number } },
): null | number {
  if (budgetedByCategory.has(assignedCategory.categoryKey)) return assignedCategory.categoryKey;
  const parentKey = assignedCategory.parentCategory?.categoryKey;
  if (parentKey !== undefined && budgetedByCategory.has(parentKey)) return parentKey;
  return null;
}
