import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import { DI } from '@app/database/di';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { type BudgetMonth, budgetMonthOf, budgetPeriodRange, type BudgetPeriodSettings, shiftBudgetMonth } from '@service/budget/budget-period';
import { monthlyPlan } from '@service/budget/budget-rollover.service';
import { HOUSEHOLD_BUDGETS_FIRST } from '@service/budget/budget-visibility';
import { type BudgetRowFilter, measureBudgetRows } from '@service/budget/spending';
import { rateScope } from '@service/currency/exchange-rate';
import { parseMemberFilter } from '@service/household/member-attribution';
import { addMoney, subtractMoney } from '@utils/money';

import { formatAmount, reportPercentage, roundAmount, toCsv } from './csv';
import { completenessFromCounts, loadReportCurrencyAmounts, loadViewerCurrencyAmounts, type ReportResult, type UnconvertedCount } from './report-currency';
import type { ReportServiceInput } from './report-filters';
import { resolveReportTimeZone } from './report-months';

const DAY_MS = 86_400_000;

export interface BudgetVsActualRow {
  actual: number;
  budgeted: number;
  categoryKey: string;
  color: string;
  name: string;
  percentUsed: number;
  variance: number;
}

export function buildBudgetVsActualCsv(rows: BudgetVsActualRow[], currency: string): string {
  const header = ['categoryKey', 'name', 'color', 'budgeted', 'actual', 'variance', 'percentUsed'];
  const body = rows.map((row) => [
    row.categoryKey,
    row.name,
    row.color,
    formatAmount(row.budgeted, currency),
    formatAmount(row.actual, currency),
    formatAmount(row.variance, currency),
    row.percentUsed.toFixed(2),
  ]);
  return toCsv(header, body);
}

/**
 * The budget page's figures for the budget months a period touches, per category: each month's
 * monthly plan (a quarterly or yearly amount spread over the year, `monthlyPlan`) and what the
 * month spent, measured by the budget page's own query (`measureBudgetRows` in `spending.ts`):
 * refunds taken off, pending payments counted, hidden rows and transfers left out, an installment
 * in its schedule's month, on the accounts that month links.
 *
 * The report's filters narrow that: the period, accounts (within those the month links), members,
 * merchants, member currency, tags and categories. Its pending and transfer switches do not apply:
 * a budget's spending is what the budget counts. A month that links no account spent nothing, as
 * on the budget page.
 *
 * Budget months run on UTC calendar days (`budgetTransactionMatch`). The period's first and last
 * days are the viewer's, and are applied as those same calendar days, so a month read on its own
 * shows what its budget page shows whatever the viewer's time zone.
 */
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
    { populate: ['categoryKey', 'categoryKey.parentCategory', 'accounts'] },
  );
  if (templates.length === 0) return nothingToReport();

  // Without a period, the budget month today is in so far: from its first day, which the budget's start day decides.
  const timeZone = resolveReportTimeZone(filters.timezone);
  const toDate = filters.toDate ? new Date(filters.toDate) : new Date();
  const current = budgetMonthOf(budget, calendarDay(toDate, timeZone));
  const firstDay = budgetPeriodRange(budget, current.year, current.month).start.toISOString().slice(0, 10);
  const fromDate = filters.fromDate ? new Date(filters.fromDate) : fromZonedTime(`${firstDay}T00:00:00`, timeZone);
  const coveredMonths = getMonthsInRange(budget, fromDate, toDate, timeZone);

  // A month counts the accounts any of its rows link, as the budget page does.
  const monthTemplates = templates.filter((template) => coveredMonths.has(monthKey(template.year, template.month)));
  const linkedByMonth = new Map<string, Set<number>>();
  for (const template of monthTemplates) {
    const linked = linkedByMonth.get(monthKey(template.year, template.month)) ?? new Set<number>();
    for (const account of template.accounts.getItems()) linked.add(account.accountKey);
    linkedByMonth.set(monthKey(template.year, template.month), linked);
  }
  // The rows a budget month shows: a subcategory's, as only a subcategory is budgeted.
  const shown = monthTemplates.filter(({ categoryKey: category }) => category.deletedAt == null && category.parentCategory != null && category.parentCategory.deletedAt == null);
  // No budget rows overlap the requested period: return an empty dataset rather
  // than erroring, so the web layer can render its "set up a budget" empty state.
  if (shown.length === 0) return nothingToReport();

  const selectedCategories = filters.categoryKeys ? new Set(filters.categoryKeys.map(Number)) : null;
  const rows = selectedCategories ? shown.filter(({ categoryKey }) =>
    selectedCategories.has(categoryKey.categoryKey)
    || (categoryKey.parentCategory != null && selectedCategories.has(categoryKey.parentCategory.categoryKey)),
  ) : shown;

  // A month's accounts, within those the report selects; a month that links none counts nothing.
  const selectedAccounts = filters.accountKeys?.length ? new Set(filters.accountKeys.map(Number)) : null;
  const accountsOf = (month: string): number[] => {
    const linked = [...(linkedByMonth.get(month) ?? [])];
    return selectedAccounts ? linked.filter((key) => selectedAccounts.has(key)) : linked;
  };
  // Months with the same accounts are measured together.
  const groups = new Map<string, { accountKeys: number[]; templateKeys: number[] }>();
  for (const template of rows) {
    const accountKeys = accountsOf(monthKey(template.year, template.month)).toSorted((left, right) => left - right);
    if (accountKeys.length === 0) continue;
    const group = groups.get(accountKeys.join(',')) ?? { accountKeys, templateKeys: [] };
    group.templateKeys.push(template.budgetTemplateCategoryKey);
    groups.set(accountKeys.join(','), group);
  }
  const filter: BudgetRowFilter = {
    // The viewer's first and last days, as the UTC calendar days a budget month is made of.
    dateRange: { from: calendarDay(fromDate, timeZone), timeZone: 'UTC', to: new Date(calendarDay(toDate, timeZone).getTime() + DAY_MS - 1) },
    memberCurrencyCode: filters.currencyKey,
    merchantKeys: filters.merchantKeys?.map(Number),
    tagKeys: filters.tagKeys?.map(Number),
  };
  const spent = new Map<number, number>();
  const unconverted: UnconvertedCount[] = [];
  for (const group of groups.values()) {
    const measure = await measureBudgetRows({
      ...group,
      currency: budget.currencyKey,
      filter,
      members: parseMemberFilter(filters.memberKeys),
      periodStartDay: budget.periodStartDay,
      tenantKey: tenant.tenantKey,
      viewerAppuserKey: user.appuserKey,
    });
    for (const [key, amount] of measure.spent) spent.set(key, amount);
    unconverted.push(...measure.unconverted);
  }

  const byCategory = new Map<number, { actual: number; budgeted: number; color: string; name: string }>();
  for (const template of rows) {
    const category = template.categoryKey;
    const totals = byCategory.get(category.categoryKey) ?? { actual: 0, budgeted: 0, color: category.bgColor, name: category.name };
    totals.budgeted = addMoney(totals.budgeted, monthlyPlan(template.amountBudgeted ?? 0, template.recurrency));
    totals.actual = addMoney(totals.actual, spent.get(template.budgetTemplateCategoryKey) ?? 0);
    byCategory.set(category.categoryKey, totals);
  }

  const data = [...byCategory.entries()]
    .map(([categoryKey, totals]) => {
      const actual = roundAmount(totals.actual, budget.currencyKey.code);
      const budgeted = roundAmount(totals.budgeted, budget.currencyKey.code);
      return {
        actual,
        budgeted,
        categoryKey: String(categoryKey),
        color: totals.color,
        name: totals.name,
        percentUsed: budgeted > 0 ? reportPercentage(actual, budgeted) : 0,
        variance: subtractMoney(budgeted, actual),
      };
    })
    .sort((a, b) => b.budgeted - a.budgeted);

  return { completeness: completenessFromCounts(budget.currencyKey.code, unconverted), data };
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
