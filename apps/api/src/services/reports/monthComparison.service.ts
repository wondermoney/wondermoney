import { subtractMoney } from '@utils/money';

import { getCashflowReport } from './cashflow.service';
import { formatAmount, reportPercentage, toCsv } from './csv';
import type { ReportCompleteness, ReportResult, TransactionReportResult } from './report-currency';
import type { ReportServiceInput } from './report-filters';
import { monthRange, resolveReportTimeZone } from './report-months';
import { getSpendingByCategoryReport, type SpendingByCategoryRow } from './spendingByCategory.service';

/**
 * Month-vs-month comparison.
 *
 * The report answers one question — what changed between two months, category by
 * category — by composing the two reports that already own the answer: the totals
 * are the cash-flow report's rows for each month, and the category rows are the
 * spending-by-category report's rows for each month. Nothing about money, currency
 * conversion, refunds, transfers, privacy or "counts as spending" is re-derived
 * here, so a comparison can never disagree with the report it is comparing.
 *
 * Each month is requested with its own calendar-month range in the caller's time
 * zone (`report-months.ts`), the same calendar the cash-flow report buckets in.
 * A month with no matching transaction is a measured zero in the comparison — the
 * two months were asked for explicitly, so "nothing happened" is an answer, unlike
 * the cash-flow series where an absent month means "nothing to say".
 */

export interface MonthComparisonCategoryRow {
  /** Spending in the base month. */
  base: number;
  categoryKey: string;
  color: string;
  /** Spending in the compare month. */
  compare: number;
  /** `base - compare`: positive when the category grew. */
  delta: number;
  /** `delta / compare`, as a percentage; null when the compare month has no spending there. */
  deltaPct: null | number;
  name: string;
}

export interface MonthComparisonData {
  base: MonthComparisonTotals;
  categories: MonthComparisonCategoryRow[];
  compare: MonthComparisonTotals;
}

export interface MonthComparisonMonths {
  /** The month being examined. */
  base: string;
  /** The month it is compared against. */
  compare: string;
}

export interface MonthComparisonTotals {
  expenses: number;
  income: number;
  /** `YYYY-MM`. */
  month: string;
  net: number;
  /** `(income - expenses) / income`; null when the month has no income. */
  savingsRate: null | number;
}

/** Re-exported so the month-comparison module keeps owning its public surface. */
export { monthRange };

/** Read the two reports over the exact same calendar month and filters. */
async function readMonth(input: ReportServiceInput, monthKey: string, timeZone: string) {
  const monthInput = { ...input, filters: { ...input.filters, ...monthRange(monthKey, timeZone) } };
  const cashflow = await getCashflowReport(monthInput);
  const spending = await getSpendingByCategoryReport(monthInput);
  // The range is exactly one month, so there is at most one row; an absent month is a measured zero.
  const row = cashflow.data.find((candidate) => candidate.month.slice(0, 7) === monthKey) ?? cashflow.data[0];
  const totals: MonthComparisonTotals = {
    expenses: row?.expenses ?? 0,
    income: row?.income ?? 0,
    month: monthKey,
    net: row?.net ?? 0,
    savingsRate: row?.savingsRate ?? null,
  };
  return { cashflow, spending, totals };
}

/** Each omitted transaction counts once, even when both reports left it out. */
function mergeCompleteness(first: TransactionReportResult<unknown>, ...remaining: TransactionReportResult<unknown>[]): ReportCompleteness {
  const reports = [first, ...remaining];
  const unconvertedTransactions = new Set(reports.flatMap((report) => [...report.unconvertedTransactionKeys])).size;
  return {
    currencyCode: first.completeness.currencyCode,
    isComplete: unconvertedTransactions === 0,
    unconvertedCurrencies: [...new Set(reports.flatMap(({ completeness }) => completeness.unconvertedCurrencies ?? []))].sort(),
    unconvertedTransactions,
  };
}

/**
 * Join the two months' category rows. A category present in only one month is still
 * compared, against zero: a new category is a rise and a vanished one a fall.
 */
export async function getMonthComparisonReport(input: ReportServiceInput, months: MonthComparisonMonths): Promise<ReportResult<MonthComparisonData>> {
  const timeZone = resolveReportTimeZone(input.filters.timezone);

  // Sequential rather than concurrent: both reports load the viewer's currency and exchange
  // rates through the request's EntityManager, and a report is not worth racing them for.
  const base = await readMonth(input, months.base, timeZone);
  const compare = months.base === months.compare ? base : await readMonth(input, months.compare, timeZone);

  return {
    completeness: mergeCompleteness(base.cashflow, base.spending, compare.cashflow, compare.spending),
    data: {
      base: base.totals,
      categories: compareCategories(base.spending.data, compare.spending.data),
      compare: compare.totals,
    },
  };
}

function compareCategories(baseRows: SpendingByCategoryRow[], compareRows: SpendingByCategoryRow[]): MonthComparisonCategoryRow[] {
  const baseByKey = new Map(baseRows.map((row) => [row.categoryKey, row]));
  const compareByKey = new Map(compareRows.map((row) => [row.categoryKey, row]));
  const keys = new Set([...baseByKey.keys(), ...compareByKey.keys()]);

  const rows: MonthComparisonCategoryRow[] = [];
  for (const categoryKey of keys) {
    const baseRow = baseByKey.get(categoryKey);
    const compareRow = compareByKey.get(categoryKey);
    const base = baseRow?.totalAmount ?? 0;
    const compare = compareRow?.totalAmount ?? 0;
    const delta = subtractMoney(base, compare);
    rows.push({
      base,
      categoryKey,
      color: baseRow?.color ?? compareRow?.color ?? '#000000',
      compare,
      delta,
      // A percentage of nothing is not a measurement: a category new this month has no baseline.
      deltaPct: compare === 0 ? null : reportPercentage(delta, compare),
      name: baseRow?.name ?? compareRow?.name ?? '',
    });
  }

  return rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name) || a.categoryKey.localeCompare(b.categoryKey));
}

function stripBom(section: string): string {
  return section.replace(/^\uFEFF/, '');
}

/**
 * The CSV is the same rows the JSON response returns, in two labelled sections: the
 * month totals, then the category deltas. Follows the Sankey export's section style.
 */
export function buildMonthComparisonCsv(data: MonthComparisonData, currency: string): string {
  const totals = `# totals\n${stripBom(
    toCsv(
      ['month', 'income', 'expenses', 'net', 'savingsRate'],
      [data.base, data.compare].map((row) => [
        row.month,
        formatAmount(row.income, currency),
        formatAmount(row.expenses, currency),
        formatAmount(row.net, currency),
        row.savingsRate === null ? '' : row.savingsRate.toFixed(2),
      ]),
    ),
  )}`;
  const categories = `# categories\n${stripBom(
    toCsv(
      ['categoryKey', 'name', 'color', 'base', 'compare', 'delta', 'deltaPct'],
      data.categories.map((row) => [
        row.categoryKey,
        row.name,
        row.color,
        formatAmount(row.base, currency),
        formatAmount(row.compare, currency),
        formatAmount(row.delta, currency),
        row.deltaPct === null ? '' : row.deltaPct.toFixed(2),
      ]),
    ),
  )}`;
  return `\uFEFF${totals}\n${categories}`;
}

/** The CSV export, rendered from the rows the JSON response returns. */
export async function getMonthComparisonCsv(input: ReportServiceInput, months: MonthComparisonMonths): Promise<string> {
  const { completeness, data } = await getMonthComparisonReport(input, months);
  return buildMonthComparisonCsv(data, completeness.currencyCode);
}
