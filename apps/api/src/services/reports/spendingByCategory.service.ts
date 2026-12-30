import { DI } from '@app/database/di';
import { Transaction } from '@entity/Transaction';
import { rateScope } from '@service/currency/exchange-rate';
import { CATEGORY_LINE_POPULATE } from '@service/transaction/category-lines';
import { loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { addMoney, sumMoney } from '@utils/money';

import { formatAmount, reportPercentage, roundAmount, toCsv } from './csv';
import { isMoneyOut, loadLoanRepaymentLinks, loadViewerCurrencyAmounts, REPORT_CURRENCY_POPULATE, type TransactionReportResult } from './report-currency';
import { buildTransactionWhere, type ReportServiceInput, reportSpendingLines } from './report-filters';

export interface SpendingByCategoryRow {
  categoryKey: string;
  color: string;
  /** `totalAmount` before rounding, to add categories up from; not in the CSV. */
  exactAmount: number;
  name: string;
  parentKey: null | string;
  percentOfTotal: number;
  totalAmount: number;
  transactionCount: number;
}

/** What the period spent, over every category. */
export interface SpendingByCategoryTotals {
  totalAmount: number;
}

const UNCATEGORIZED_COLOR = '#000000';
const UNCATEGORIZED_KEY = '-1';

export function buildSpendingByCategoryCsv(rows: SpendingByCategoryRow[], currency: string): string {
  const header = ['categoryKey', 'parentKey', 'name', 'color', 'totalAmount', 'transactionCount', 'percentOfTotal'];
  const body = rows.map((row) => [
    row.categoryKey,
    row.parentKey,
    row.name,
    row.color,
    formatAmount(row.totalAmount, currency),
    row.transactionCount,
    row.percentOfTotal.toFixed(2),
  ]);
  return toCsv(header, body);
}

// The Home breakdown needs the exact contributing portions, including splits and loan
// interest. Collect them during the same authorized pass as the totals.
export interface SpendingContribution {
  amount: number;
  categoryKey: string;
  system: boolean;
  transaction: Transaction;
}

export async function getSpendingByCategoryReport(input: ReportServiceInput, collect?: (line: SpendingContribution) => void, includeMerchant = false): Promise<TransactionReportResult<SpendingByCategoryRow[], SpendingByCategoryTotals>> {
  const { filters, tenant, user } = input;

  const transactions = await DI.em.find(Transaction, buildTransactionWhere(filters, tenant, user), {
    populate: [...CATEGORY_LINE_POPULATE, ...REPORT_CURRENCY_POPULATE, ...(includeMerchant ? ['transactionMerchantKey' as const] : [])],
  });
  const repayments = await loadLoanRepaymentLinks(DI.em, tenant, transactions);
  const amounts = await loadViewerCurrencyAmounts(DI.em, user, rateScope(tenant), transactions, repayments);
  const spendingFlags = await loadCategorySpendingFlags(DI.em, tenant.tenantKey);
  const categoryKeys = filters.categoryKeys;

  const byCategory = new Map<string, Omit<SpendingByCategoryRow, 'exactAmount'>>();
  for (const transaction of transactions) {
    // A row none of whose lines the total would count (only in categories that are not spending,
    // or outside the category filter) is neither added nor counted as left out.
    if (!isMoneyOut(transaction) || reportSpendingLines(transaction, null, spendingFlags, categoryKeys).length === 0) continue;
    // In the viewer's currency (a loan repayment by its interest and fees, from the loan's
    // currency); a row with no converted amount, or no rate into the viewer's currency, is left out
    // and counted once (a split's lines share its one converted amount).
    const effectiveAmount = amounts.spendingAmountOf(transaction, repayments.get(transaction.transactionKey) ?? []);
    if (effectiveAmount === null) continue;
    // Each line of a split counts in its own category (and as one entry there), like a separate
    // transaction; with a category filter, only the matching lines count. A line in a category that
    // is not spending (investments, savings) is left out.
    for (const line of reportSpendingLines(transaction, effectiveAmount, spendingFlags, categoryKeys)) {
      const lineAmount = Math.abs(line.amount ?? 0);
      const assignedCategory = line.category;
      const categoryKey = assignedCategory ? String(assignedCategory.categoryKey) : UNCATEGORIZED_KEY;
      if (lineAmount > 0) collect?.({ amount: lineAmount, categoryKey, system: assignedCategory?.isSystemCategory ?? false, transaction });
      const current = byCategory.get(categoryKey);
      if (current) {
        current.totalAmount = addMoney(current.totalAmount, lineAmount);
        current.transactionCount += 1;
        continue;
      }
      byCategory.set(categoryKey, {
        categoryKey,
        color: assignedCategory?.bgColor ?? UNCATEGORIZED_COLOR,
        name: assignedCategory?.name ?? 'Uncategorized',
        parentKey: assignedCategory?.parentCategory ? String(assignedCategory.parentCategory.categoryKey) : null,
        percentOfTotal: 0,
        totalAmount: lineAmount,
        transactionCount: 1,
      });
    }
  }

  const rows = [...byCategory.values()];
  const grandTotal = sumMoney(rows.map((row) => row.totalAmount));
  rows.sort((a, b) => b.totalAmount - a.totalAmount || a.categoryKey.localeCompare(b.categoryKey));

  return amounts.transactionReport(rows.map((row) => ({
    categoryKey: row.categoryKey,
    color: row.color,
    exactAmount: row.totalAmount,
    name: row.name,
    parentKey: row.parentKey,
    percentOfTotal: grandTotal > 0 ? reportPercentage(row.totalAmount, grandTotal) : 0,
    totalAmount: roundAmount(row.totalAmount, amounts.currencyCode),
    transactionCount: row.transactionCount,
  })), { totalAmount: roundAmount(grandTotal, amounts.currencyCode) });
}
