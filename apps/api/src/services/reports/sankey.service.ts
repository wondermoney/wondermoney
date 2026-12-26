import { currencyDecimals } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import { Transaction } from '@entity/Transaction';
import { rateScope } from '@service/currency/exchange-rate';
import { CATEGORY_LINE_POPULATE } from '@service/transaction/category-lines';
import { loadCategorySpendingFlags } from '@service/transaction/category-spending';
import { accountNameOrNull } from '@utils/account-name';
import { addMoney, Money, sumMoney } from '@utils/money';

import { formatAmount, roundAmount, toCsv } from './csv';
import { loadLoanRepaymentLinks, loadViewerCurrencyAmounts, REPORT_CURRENCY_POPULATE, type ReportTotalsResult } from './report-currency';
import { buildTransactionWhere, type ReportServiceInput, reportSpendingLines } from './report-filters';

export interface SankeyData {
  links: SankeyLink[];
  nodes: SankeyNode[];
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface SankeyNode {
  color?: string;
  id: string;
  /** On a category's node: built in, so its label is a key to translate; false for a household's own. */
  isSystemCategory?: boolean;
  kind: 'account' | 'expense' | 'income';
  label: string;
  value?: number;
}

/** What the period took in and spent: the cash flow report's totals. */
export interface SankeyTotals {
  expenses: number;
  income: number;
}

const DEFAULT_INCOME_LIMIT = 8;
const DEFAULT_EXPENSE_LIMIT = 12;
const DEFAULT_ACCOUNT_LIMIT = 8;

const OTHER_INCOME_ID = '__other_income';
const OTHER_EXPENSE_ID = '__other_expense';
const OTHER_ACCOUNT_ID = '__other_account';
const OTHER_LABEL = 'Other';
const UNCATEGORIZED_KEY = 'uncategorized';

interface CategoryBucket {
  color?: string;
  id: string;
  includes: Set<string>;
  isSystemCategory?: boolean;
  label: string;
  value: number;
}

interface CategoryFlow {
  color?: string;
  isSystemCategory?: boolean;
  label: string;
  value: number;
}

interface ExpenseAccountSpend {
  accountKey: string;
  categoryKey: string;
  value: number;
}

const CATEGORY_POPULATE = [...CATEGORY_LINE_POPULATE, 'accountKey', ...REPORT_CURRENCY_POPULATE] as const;

export function buildSankeyCsv(data: SankeyData, currency: string): string {
  const nodesSection = `# nodes\n${stripBom(
    toCsv(
      ['id', 'label', 'kind', 'color', 'value'],
      data.nodes.map((node) => [node.id, node.label, node.kind, node.color ?? '', node.value === undefined ? '' : formatAmount(node.value, currency)]),
    ),
  )}`;
  const linksSection = `# links\n${stripBom(
    toCsv(
      ['source', 'target', 'value'],
      data.links.map((link) => [link.source, link.target, formatAmount(link.value, currency)]),
    ),
  )}`;
  return `\uFEFF${nodesSection}\n${linksSection}`;
}

export async function getSankeyReport(input: ReportServiceInput): Promise<ReportTotalsResult<SankeyData, SankeyTotals>> {
  const { filters, tenant, user } = input;

  const transactions = await DI.em.find(Transaction, buildTransactionWhere(filters, tenant, user), {
    populate: CATEGORY_POPULATE,
  });
  const repayments = await loadLoanRepaymentLinks(DI.em, tenant, transactions);
  const amounts = await loadViewerCurrencyAmounts(DI.em, user, rateScope(tenant), transactions, repayments);
  const spendingFlags = await loadCategorySpendingFlags(DI.em, tenant.tenantKey);

  const categoryKeys = filters.categoryKeys;

  const incomeByCategory = new Map<string, CategoryFlow>();
  const expenseByCategory = new Map<string, CategoryFlow>();
  const expenseByCategoryAccount = new Map<string, ExpenseAccountSpend>();
  const accountTotals = new Map<string, { label: string; value: number }>();

  // One flow per category line: a split transaction feeds each of its lines' categories. A line in a
  // category that is not spending (investments, savings) is no flow, and neither is a line with
  // nothing left (a refund wholly taken off the expense it is linked to, `category-lines.ts`).
  const flows = transactions.flatMap((transaction) => {
    if (categoryKeys !== undefined && reportSpendingLines(transaction, null, spendingFlags, categoryKeys).length === 0) return [];
    // In the viewer's currency; a row no rate converts is left out and counted. A loan repayment
    // flows out by its interest and fees only: its principal pays down a debt.
    const converted = amounts.spendingAmountOf(transaction, repayments.get(transaction.transactionKey) ?? []);
    if (converted === null) return [];
    return reportSpendingLines(transaction, converted, spendingFlags, categoryKeys)
      .filter((line) => line.amount !== 0)
      .map((line) => ({ account: transaction.accountKey, amount: line.amount ?? 0, assignedCategory: line.category }));
  });

  for (const { account, amount, assignedCategory } of flows) {
    const categoryKey = assignedCategory ? String(assignedCategory.categoryKey) : null;
    const accountKey = account ? String(account.accountKey) : null;

    if (amount > 0) {
      const key = categoryKey ?? UNCATEGORIZED_KEY;
      const current = incomeByCategory.get(key);
      if (current) {
        current.value = addMoney(current.value, amount);
      } else {
        incomeByCategory.set(key, {
          color: assignedCategory?.bgColor,
          isSystemCategory: assignedCategory?.isSystemCategory,
          label: assignedCategory?.name ?? 'Uncategorized',
          value: amount,
        });
      }
      continue;
    }

    const expenseAmount = Math.abs(amount);
    const key = categoryKey ?? UNCATEGORIZED_KEY;
    const current = expenseByCategory.get(key);
    if (current) {
      current.value = addMoney(current.value, expenseAmount);
    } else {
      expenseByCategory.set(key, {
        color: assignedCategory?.bgColor,
        isSystemCategory: assignedCategory?.isSystemCategory,
        label: assignedCategory?.name ?? 'Uncategorized',
        value: expenseAmount,
      });
    }

    if (!accountKey) continue;
    const accountLabel = accountNameOrNull(account?.accountName) ?? 'Account';
    const pairKey = `${key}|${accountKey}`;
    const pair = expenseByCategoryAccount.get(pairKey);
    if (pair) {
      pair.value = addMoney(pair.value, expenseAmount);
    } else {
      expenseByCategoryAccount.set(pairKey, {
        accountKey,
        categoryKey: key,
        value: expenseAmount,
      });
    }
    const accountTotal = accountTotals.get(accountKey);
    if (accountTotal) {
      accountTotal.value = addMoney(accountTotal.value, expenseAmount);
    } else {
      accountTotals.set(accountKey, { label: accountLabel, value: expenseAmount });
    }
  }

  const incomeBuckets = bucketCategories([...incomeByCategory.entries()], DEFAULT_INCOME_LIMIT, 'income');
  const expenseBuckets = bucketCategories([...expenseByCategory.entries()], DEFAULT_EXPENSE_LIMIT, 'expense');
  const accountBuckets = bucketAccounts([...accountTotals.entries()], DEFAULT_ACCOUNT_LIMIT);
  const accountFlow = allocateAccountLinks(expenseBuckets, accountBuckets, expenseByCategoryAccount.values(), amounts.currencyCode);

  const nodes: SankeyNode[] = [
    ...incomeBuckets.map((bucket) => ({
      id: bucket.id,
      ...(bucket.isSystemCategory === undefined ? {} : { isSystemCategory: bucket.isSystemCategory }),
      kind: 'income' as const,
      label: bucket.label,
      ...(bucket.color ? { color: bucket.color } : {}),
      value: roundAmount(bucket.value, amounts.currencyCode),
    })),
    ...expenseBuckets.map((bucket) => ({
      id: bucket.id,
      ...(bucket.isSystemCategory === undefined ? {} : { isSystemCategory: bucket.isSystemCategory }),
      kind: 'expense' as const,
      label: bucket.label,
      ...(bucket.color ? { color: bucket.color } : {}),
      value: roundAmount(bucket.value, amounts.currencyCode),
    })),
    ...accountBuckets.map((bucket) => ({
      id: bucket.id,
      kind: 'account' as const,
      label: bucket.label,
      value: accountFlow.totals.get(bucket.id) ?? 0,
    })),
  ];

  const links = [...allocateIncomeLinks(incomeBuckets, expenseBuckets, amounts.currencyCode), ...accountFlow.links];
  const totalOf = (categories: typeof incomeByCategory) => roundAmount(sumMoney([...categories.values()].map(({ value }) => value)), amounts.currencyCode);
  return { completeness: amounts.completeness(), data: { links, nodes }, totals: { expenses: totalOf(expenseByCategory), income: totalOf(incomeByCategory) } };
}

/** Attribute each displayed expense to its income sources without losing any of its smallest amounts. */
function allocateIncomeLinks(incomeBuckets: CategoryBucket[], expenseBuckets: CategoryBucket[], currency: string): SankeyLink[] {
  if (incomeBuckets.length === 0) return [];
  const decimals = currencyDecimals(currency);
  const weights = incomeBuckets.map((bucket) => bucket.value);
  const expenses = expenseBuckets.map(({ id, value }) => ({
    id,
    parts: Money.allocate(Money.of(roundAmount(value, currency), currency), weights, decimals),
  }));
  return incomeBuckets.flatMap((income, index) => expenses.flatMap(({ id, parts }) => {
    const value = Money.toNumber(parts[index]!, decimals);
    return value > 0 ? [{ source: income.id, target: id, value }] : [];
  }));
}

/** Allocate the account-linked portion of each expense and total what each account receives. */
function allocateAccountLinks(expenseBuckets: CategoryBucket[], accountBuckets: CategoryBucket[], pairs: Iterable<ExpenseAccountSpend>, currency: string) {
  const expenseIds = new Map(expenseBuckets.flatMap(({ id, includes }) => [...includes].map((key) => [key, id])));
  const accountIds = new Map(accountBuckets.flatMap(({ id, includes }) => [...includes].map((key) => [key, id])));
  const byExpense = new Map<string, Map<string, number>>();
  for (const pair of pairs) {
    // Both sets of buckets retain every key, including those grouped under Other.
    const source = expenseIds.get(pair.categoryKey)!;
    const target = accountIds.get(pair.accountKey)!;
    const amounts = byExpense.get(source) ?? new Map<string, number>();
    amounts.set(target, addMoney(amounts.get(target), pair.value));
    byExpense.set(source, amounts);
  }

  const decimals = currencyDecimals(currency);
  const links: SankeyLink[] = [];
  const totals = new Map<string, number>();
  for (const [source, amounts] of byExpense) {
    const weights = accountBuckets.map(({ id }) => amounts.get(id) ?? 0);
    const total = roundAmount(sumMoney(weights), currency);
    const shares = Money.allocate(Money.of(total, currency), weights, decimals);
    for (const [index, account] of accountBuckets.entries()) {
      const value = Money.toNumber(shares[index]!, decimals);
      if (value <= 0) continue;
      links.push({ source, target: account.id, value });
      totals.set(account.id, addMoney(totals.get(account.id), value, decimals));
    }
  }
  return { links, totals };
}

function bucketAccounts(entries: [string, { label: string; value: number }][], limit: number): CategoryBucket[] {
  const sorted = entries.sort((a, b) => b[1].value - a[1].value);
  const buckets: CategoryBucket[] = [];
  let overflowValue = 0;
  const overflowKeys = new Set<string>();
  sorted.forEach(([key, info], index) => {
    if (index < limit) {
      buckets.push({ id: `account-${key}`, includes: new Set([key]), label: info.label, value: info.value });
    } else {
      overflowKeys.add(key);
      overflowValue = addMoney(overflowValue, info.value);
    }
  });
  if (overflowValue > 0) {
    buckets.push({ id: OTHER_ACCOUNT_ID, includes: overflowKeys, label: OTHER_LABEL, value: overflowValue });
  }
  return buckets;
}

function bucketCategories(
  entries: [string, CategoryFlow][],
  limit: number,
  kind: 'expense' | 'income',
): CategoryBucket[] {
  const sorted = entries.sort((a, b) => b[1].value - a[1].value);
  const buckets: CategoryBucket[] = [];
  let overflowValue = 0;
  const overflowKeys = new Set<string>();
  sorted.forEach(([key, info], index) => {
    if (index < limit) {
      buckets.push({ id: `${kind}-${key}`, includes: new Set([key]), isSystemCategory: info.isSystemCategory, label: info.label, ...(info.color ? { color: info.color } : {}), value: info.value });
    } else {
      overflowKeys.add(key);
      overflowValue = addMoney(overflowValue, info.value);
    }
  });
  if (overflowValue > 0) {
    buckets.push({ id: kind === 'income' ? OTHER_INCOME_ID : OTHER_EXPENSE_ID, includes: overflowKeys, label: OTHER_LABEL, value: overflowValue });
  }
  return buckets;
}

function stripBom(section: string): string {
  return section.replace(/^\uFEFF/, '');
}
