import type { EntityManager } from '@mikro-orm/core';

import type { Appuser } from '@entity/Appuser';
import type { Category } from '@entity/Category';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { rateScope } from '@service/currency/exchange-rate';
import { CATEGORY_LINE_POPULATE, spendingLinesOf } from '@service/transaction/category-lines';
import { loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { type TransactionScope, transactionScopeWhere } from '@service/transaction/transaction-scope';

import { loadLoanRepaymentLinks, loadViewerCurrencyAmounts, REPORT_CURRENCY_POPULATE, type ReportCompleteness } from './report-currency';

/** One category line of spending, as a positive amount in the viewer's currency. */
export interface SpendingLine {
  amount: number;
  /** Null for an uncategorized line. */
  category: Category | null;
  transaction: Transaction;
}

export interface ViewerSpending {
  completeness: ReportCompleteness;
  /** The viewer's currency, which every line's amount is in. */
  currencyCode: string;
  lines: SpendingLine[];
}

/**
 * The spending lines of the money-out rows in `scope` (`transaction-scope.ts`), as the home
 * screen's category spending reads them: rows the viewer may see, whoever created them; each line
 * of a split in its own category; lines in categories that are not spending (investments, savings)
 * left out, and a row with no other line not counted at all; uncategorized lines kept, with a null
 * category. A linked loan repayment spends its interest and fees only.
 *
 * Members keep their own currencies: every amount, and a loan repayment's interest and fees (in the
 * loan's currency), is converted into the viewer's at the rate of the transaction's date. A row with
 * no rate is left out and counted in `completeness`, never added at face value.
 */
export async function loadViewerSpendingLines(em: EntityManager, input: { scope: TransactionScope; tenant: Tenant; viewer: Appuser }): Promise<ViewerSpending> {
  const { scope, tenant, viewer } = input;
  const transactions = await em.find(Transaction, transactionScopeWhere({ ...scope, direction: 'out' }), {
    populate: [...CATEGORY_LINE_POPULATE, ...REPORT_CURRENCY_POPULATE],
  });
  const spendingFlags = await loadCategorySpendingFlags(em, tenant.tenantKey);
  const repayments = await loadLoanRepaymentLinks(em, tenant, transactions);
  const amounts = await loadViewerCurrencyAmounts(em, viewer, rateScope(tenant), transactions, repayments);
  const lines = transactions.flatMap((transaction) => {
    // A row none of whose lines counts as spending is neither added nor counted as left out.
    if (spendingLinesOf(transaction, null, spendingFlags).length === 0) return [];
    const spending = amounts.spendingAmountOf(transaction, repayments.get(transaction.transactionKey) ?? []);
    if (spending === null) return [];
    return spendingLinesOf(transaction, spending, spendingFlags).map((line) => ({ amount: Math.abs(line.amount ?? 0), category: line.category, transaction }));
  });
  return { completeness: amounts.completeness(), currencyCode: amounts.currencyCode, lines };
}
