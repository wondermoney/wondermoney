import { endOfMonth, startOfMonth, subMonths } from 'date-fns';
import { z } from 'zod';

import { DI } from '@app/app';
import { Account } from '@entity/Account';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { Category } from '@entity/Category';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { type BudgetMonth, budgetMonthOf, type BudgetPeriodSettings, shiftBudgetMonth } from '@service/budget/budget-period';
import { getMonthRollover, monthlyPlan, rolloverRowsOf } from '@service/budget/budget-rollover.service';
import { budgetVisibilityOf, HOUSEHOLD_BUDGETS_FIRST } from '@service/budget/budget-visibility';
import { measureBudgetRows } from '@service/budget/spending';
import { MikroOrmTenantAggregationRepository } from '@service/budget/tenant-aggregation.repository';
import { rateScope } from '@service/currency/exchange-rate';
import { GoalService } from '@service/goal/goal.service';
import { InsightsService } from '@service/insights/insights.service';
import netWorthService from '@service/net-worth/net-worth.service';
import portfolioDashboardService from '@service/portfolio/portfolio-dashboard.service';
import portfolioHoldingsService from '@service/portfolio/portfolio-holdings.service';
import { loadRecurringSchedule } from '@service/recurring/recurring-schedule.service';
import { loadViewerCurrencyAmounts } from '@service/reports/report-currency';
import { loadViewerSpendingLines } from '@service/reports/spending-lines';
import { CATEGORY_LINE_POPULATE } from '@service/transaction/category-lines';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { dashboardScope, transactionScopeSql } from '@service/transaction/transaction-scope';
import { excludeExpired } from '@service/transaction/transaction-status';
import { getTransactionTotals } from '@service/transaction/transaction-totals';
import { accountNameOrNull } from '@utils/account-name';
import { getRef } from '@utils/em-helpers';
import { addMoney, subtractMoney, sumMoney } from '@utils/money';

import { AiToolPeriodService } from './ai-tool-period.service';
import type { AiToolContext, AiToolDataUsed, AiToolDefinition, AiToolResult } from './ai-tool-types';
import { type AiToolViewer, loadAiToolViewer } from './ai-tool-viewer';

const periodSchema = z.enum(['current_month', 'previous_month', 'last_90_days', 'year_to_date', 'last_12_months']);
const monthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, { message: 'Month must be YYYY-MM' });
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date must be YYYY-MM-DD' });

type PeriodInput = z.infer<typeof periodSchema>;
type TransactionLike = Pick<Transaction, 'transactionTypeKey'>;

/** The name a line with no category is reported under, as the spending-by-category report names it. */
const UNCATEGORIZED = 'Uncategorized';

/** How many rows `search_transactions` and the large-transaction summary read before filtering. */
const SEARCH_SCAN_LIMIT = 500;

function baseCurrency(viewer: AiToolViewer, context: AiToolContext): string {
  return viewer.appuser.currencyKey.code || context.currency;
}

function defineTool<S extends z.ZodObject<z.ZodRawShape>, TData>(
  name: AiToolDefinition['name'],
  description: string,
  inputSchema: S,
  execute: (input: z.infer<S>, context: AiToolContext) => Promise<AiToolResult<TData>>,
): AiToolDefinition<z.infer<S>, TData> {
  return { description, execute, inputSchema, name };
}

function emptyResult<TData>(data: TData, granularity: string, period = 'current'): AiToolResult<TData> {
  return result(data, { granularity, period, recordCount: 0 });
}

function result<TData>(data: TData, dataUsed: Omit<AiToolDataUsed, 'source'>): AiToolResult<TData> {
  return { data, dataUsed: { ...dataUsed, source: 'database' } };
}

async function withViewer<TData>(
  context: AiToolContext,
  run: (viewer: AiToolViewer) => Promise<AiToolResult<TData>>,
  empty: () => AiToolResult<TData>,
): Promise<AiToolResult<TData>> {
  const viewer = await loadAiToolViewer(context);
  if (!viewer) return empty();
  return run(viewer);
}

/**
 * The read-only finance tools, shared by the in-app assistant and the MCP server.
 *
 * Every tool takes the caller's `appuserKey` and `tenantKey` and reads through the request
 * EntityManager, so the global tenant filter and its per-account privacy carve-out apply to
 * every query. The spending, cash flow and budget figures are the app's own: they read the rows the
 * screens read (`transaction-scope.ts`, with the same explicit tenant and privacy rule), so a
 * member is told the household's figure, whoever's sync or hand created the rows, and never one
 * from an account hidden from them. Aggregates are converted into the caller's base currency; a
 * per-record figure names its own currency.
 */
export const AI_TOOL_DEFINITIONS: readonly AiToolDefinition<never>[] = [
  defineTool('compare_budget_periods', 'Compare budgets between two months: budgeted, spent and remaining for a period (default this month) beside last month. Use for "am I spending more than last month?". Parameter: period.', z.object({ period: periodSchema.optional() }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const current = await budgetStatusFor(viewer, input.period ?? 'current_month');
      const previous = await budgetStatusFor(viewer, 'previous_month');
      return result(
        {
          comparison: [
            { ...current, period: 'current_month' },
            { ...previous, period: 'previous_month' },
          ],
          currency: current.currency,
        },
        { granularity: 'budget_status', period: 'current_month', recordCount: current.recordCount + previous.recordCount },
      );
    }, () => emptyResult({ comparison: [], currency: context.currency }, 'budget_status'))),

  defineTool('get_account_balance_summary', 'Balance of each bank account the person can see and their total, in their base currency. Use for "how much money do I have?". No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const summary = await netWorthService.getNetWorth(viewer.appuser);
      const accounts = summary.rows
        .filter((row) => row.type === 'accounts')
        .map((row) => ({ balance: row.balance, currency: summary.currencyCode, name: row.name }));
      return result(
        { accounts, currency: summary.currencyCode, total: summary.assets.accounts },
        { granularity: 'account_balances', period: 'current', recordCount: accounts.length },
      );
    }, () => emptyResult({ accounts: [], currency: context.currency, total: 0 }, 'account_balances'))),

  defineTool('get_budget_status', 'Budget totals for one period, as the budget page shows them, in the budget currency: budgeted (each row\'s monthly share of its plan), rolledOver (what rollover carried into the period\'s first month), spent, and remaining (budgeted plus rolledOver less spent). Use for "how is my budget doing?". Parameter: period (default current_month).', z.object({ period: periodSchema.default('current_month') }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const status = await budgetStatusFor(viewer, input.period);
      return result(
        { budgeted: status.budgeted, currency: status.currency, remaining: status.remaining, rolledOver: status.rolledOver, spent: status.spent, status: status.status, unconvertedTransactions: status.unconvertedTransactions },
        { granularity: 'budget_status', period: status.period, recordCount: status.recordCount },
      );
    }, () => emptyResult({ budgeted: 0, currency: context.currency, remaining: 0, rolledOver: 0, spent: 0, status: 'no_tenant_access', unconvertedTransactions: 0 }, 'budget_status', input.period))),

  defineTool('get_cashflow_summary', 'Money in, money out and the net for one period, as the home cash flow shows them, in the base currency: transfers between own accounts and money moved to categories that are not spending (investments and savings) are left out, and a loan repayment counts only its interest and fees. Use for "did I save money this month?". Parameter: period (default current_month).', z.object({ period: periodSchema.default('current_month') }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const resolved = AiToolPeriodService.resolve(input.period);
      // The home cash flow's own query (`controller/account/cashflow.ts`), over the same rows.
      const { completeness, count, months } = await getTransactionTotals(DI.em, {
        currency: { code: viewer.appuser.currencyKey.code, currencyKey: viewer.appuser.currencyKey.currencyKey },
        lines: { spendingOnly: true },
        rows: transactionScopeSql('t', viewerScope(viewer, resolved)),
        tenantKey: viewer.tenant.tenantKey,
      });
      const total = months.get('') ?? { amount: 0, moneyIn: 0, moneyOut: 0 };
      return result(
        // A row no rate converts adds nothing and is counted in `unconvertedTransactions`.
        { currency: baseCurrency(viewer, context), inflow: total.moneyIn, net: total.amount, outflow: total.moneyOut, unconvertedTransactions: completeness.unconvertedTransactions },
        { granularity: resolved.granularity, period: resolved.key, recordCount: count },
      );
    }, () => emptyResult({ currency: context.currency, inflow: 0, net: 0, outflow: 0, unconvertedTransactions: 0 }, 'month', input.period))),

  defineTool('get_goal_progress_summary', 'Each savings or debt-payoff goal: target, amount available, progress percent and status. Use for questions about goals. No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const goals = await new GoalService(DI.em).listGoals({ appuserKey: viewer.appuser.appuserKey, tenantKey: viewer.tenant.tenantKey });
      const rows = goals.map((goal) => ({
        availableAmount: goal.summary.availableAmount,
        currency: goal.currencyCode ?? baseCurrency(viewer, context),
        name: goal.name,
        progress: goal.summary.progressPercentage,
        status: goal.summary.status,
        targetAmount: goal.targetAmount,
      }));
      return result(
        { currency: baseCurrency(viewer, context), goals: rows },
        { granularity: 'goal_progress', period: 'current', recordCount: rows.length },
      );
    }, () => emptyResult({ currency: context.currency, goals: [] }, 'goal_progress'))),

  defineTool('get_insights', 'Notable changes for one month: spending against usual, categories over pace, budgets at risk; the same insights the app shows. Use for "anything unusual?". Parameter: month (YYYY-MM, default this month).', z.object({ month: monthSchema.optional() }), async (input, context) =>
    withViewer(context, async (viewer) => {
      // The same service the home cards read, so an answer in chat matches what the person sees.
      const insights = await new InsightsService(new MikroOrmTenantAggregationRepository(DI.em)).getInsights({
        appuserKey: viewer.appuser.appuserKey,
        currency: baseCurrency(viewer, context),
        month: input.month,
        tenantKey: viewer.tenant.tenantKey,
      });
      return result(
        { currency: baseCurrency(viewer, context), insights: insights.insights },
        { granularity: 'insights', period: input.month ?? 'current_month', recordCount: insights.insights.length },
      );
    }, () => emptyResult({ currency: context.currency, insights: [] }, 'insights', input.month ?? 'current_month'))),

  defineTool('get_large_transactions_summary', 'The ten largest transactions in one period: date, amount and category, without descriptions, in the base currency. Use for "what were my biggest expenses?". Parameter: period (default current_month).', z.object({ period: periodSchema.default('current_month') }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const resolved = AiToolPeriodService.resolve(input.period);
      const transactions = (await findScopedTransactions(viewer, resolved, { withCategories: true })).filter((transaction) => !isTransfer(transaction));
      const amounts = await loadViewerCurrencyAmounts(DI.em, viewer.appuser, rateScope(viewer.tenant), transactions);
      const rows = transactions
        .flatMap((transaction) => {
          const amount = amounts.amountOf(transaction);
          if (amount === null) return [];
          return [{ amount, category: categoryNameOf(transaction), currency: baseCurrency(viewer, context), date: transaction.transactionDate?.toISOString() ?? null }];
        })
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
        .slice(0, 10);
      return result(
        { currency: baseCurrency(viewer, context), transactions: rows },
        { granularity: 'large_transactions', period: resolved.key, recordCount: rows.length },
      );
    }, () => emptyResult({ currency: context.currency, transactions: [] }, 'large_transactions', input.period))),

  defineTool('get_net_worth_summary', 'Current net worth: assets (accounts, manual assets, portfolios), liabilities (loans) and the total, in the base currency. Use for "what am I worth?". No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const summary = await netWorthService.getNetWorth(viewer.appuser);
      return result(
        {
          assets: summary.assets,
          currency: summary.currencyCode,
          isComplete: summary.isComplete,
          liabilities: summary.liabilities,
          netWorth: summary.totalNetWorth,
        },
        { granularity: 'net_worth', period: 'current', recordCount: summary.rows.length },
      );
    }, () => emptyResult({ assets: { accounts: 0, manualAssets: 0, portfolios: 0 }, currency: context.currency, isComplete: true, liabilities: { loans: 0 }, netWorth: 0 }, 'net_worth'))),

  defineTool('get_portfolio_income_summary', 'Dividends received, all time, in total and per holding (by ticker), in the base currency. Use for questions about investment income. No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const income = await portfolioHoldingsService.getDividendIncome(viewer.appuser, undefined, viewer.tenant.tenantKey);
      return result(
        {
          byAsset: income.byAsset.map((asset) => ({ amount: asset.totalDividends, symbol: asset.symbol })),
          currency: income.completeness.currencyCode,
          total: income.totalDividends,
        },
        { granularity: 'portfolio_income', period: 'all_time', recordCount: income.byAsset.length },
      );
    }, () => emptyResult({ byAsset: [], currency: context.currency, total: 0 }, 'portfolio_income'))),

  defineTool('get_portfolio_summary', 'Investment portfolios: total value, gain or loss this year, and each portfolio\'s value and share, in the base currency. A portfolio marked excluded is left out of the totals. Use for "how are my investments doing?". No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const dashboard = await portfolioDashboardService.getAggregateDashboard(viewer.appuser, 'YTD', viewer.tenant.tenantKey);
      return result(
        {
          currency: dashboard.summary.currency,
          portfolios: dashboard.portfolios.map((portfolio) => ({ excluded: portfolio.excluded, name: portfolio.name, value: portfolio.value, weight: portfolio.weight })),
          portfolioValue: dashboard.summary.totalValue,
          totalGainLoss: dashboard.summary.totalGainLoss,
          totalGainLossPercent: dashboard.summary.totalGainLossPercent,
        },
        { granularity: 'portfolio_summary', period: 'YTD', recordCount: dashboard.portfolios.length },
      );
    }, () => emptyResult({ currency: context.currency, portfolios: [], portfolioValue: 0, totalGainLoss: 0, totalGainLossPercent: 0 }, 'portfolio_summary'))),

  defineTool('get_recurring_payments_summary', 'Recurring payments expected in the next 30 days: name, date, expected amount and currency. Use for "what bills are coming up?". No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const now = new Date();
      const entries = await loadRecurringSchedule({ from: now, tenantKey: viewer.tenant.tenantKey, to: new Date(now.getTime() + 30 * 86_400_000) });
      const recurringPayments = entries.map((entry) => ({
        amount: entry.expectedAmount,
        currency: entry.currency ?? baseCurrency(viewer, context),
        date: entry.date.toISOString(),
        name: entry.name,
        status: entry.status,
      }));
      return result(
        { currency: baseCurrency(viewer, context), recurringPayments },
        { granularity: 'recurring_payments', period: 'next_30_days', recordCount: recurringPayments.length },
      );
    }, () => emptyResult({ currency: context.currency, recurringPayments: [] }, 'recurring_payments', 'next_30_days'))),

  defineTool('get_spending_by_category', 'Spending per category for one period, largest first, uncategorized spending included (categoryId null), in the base currency, each with its category id and parent category; the household\'s spending the person can see, whoever recorded it. Use for "where does my money go?". Parameter: period (default current_month).', z.object({ period: periodSchema.default('current_month') }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const resolved = AiToolPeriodService.resolve(input.period);
      const { completeness, lines } = await loadViewerSpendingLines(DI.em, { scope: viewerScope(viewer, resolved), tenant: viewer.tenant, viewer: viewer.appuser });
      // By category, not by name: two subcategories called "Other", or a category someone named
      // "Uncategorized", stay apart. `categoryId` is what search_transactions takes.
      const totalsByCategory = new Map<null | number, { amount: number; category: string; categoryId: null | number; parent: null | string }>();
      for (const line of lines) {
        const categoryId = line.category?.categoryKey ?? null;
        const entry = totalsByCategory.get(categoryId) ?? { amount: 0, category: line.category?.name ?? UNCATEGORIZED, categoryId, parent: line.category?.parentCategory?.name ?? null };
        entry.amount = addMoney(entry.amount, line.amount);
        totalsByCategory.set(categoryId, entry);
      }
      const categories = [...totalsByCategory.values()].sort((a, b) => b.amount - a.amount);
      return result(
        { categories, currency: baseCurrency(viewer, context), unconvertedTransactions: completeness.unconvertedTransactions },
        { granularity: 'category_totals', period: resolved.key, recordCount: lines.length },
      );
    }, () => emptyResult({ categories: [], currency: context.currency, unconvertedTransactions: 0 }, 'category_totals', input.period))),

  defineTool('get_spending_trend', 'Total spending per month for the last six months, uncategorized spending included, in the base currency. Use for trends over time. No parameters are needed.', z.object({ period: periodSchema.optional() }), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const now = new Date();
      const resolved = { end: endOfMonth(now), start: startOfMonth(subMonths(now, 5)) };
      const { completeness, lines } = await loadViewerSpendingLines(DI.em, { scope: viewerScope(viewer, resolved), tenant: viewer.tenant, viewer: viewer.appuser });
      const totals = new Map<string, number>();
      for (const line of lines) {
        if (!line.transaction.transactionDate) continue;
        // The month of the row's calendar day, as the home cash flow groups it without a time zone.
        const month = transactionCalendarDay(line.transaction.transactionDate, 'UTC').slice(0, 7);
        totals.set(month, addMoney(totals.get(month) ?? 0, line.amount));
      }
      const trend = [...totals.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, amount]) => ({ amount, month }));
      return result(
        { currency: baseCurrency(viewer, context), trend, unconvertedTransactions: completeness.unconvertedTransactions },
        { granularity: 'month', period: 'last_6_months', recordCount: trend.length },
      );
    }, () => emptyResult({ currency: context.currency, trend: [], unconvertedTransactions: 0 }, 'month', 'last_6_months'))),

  defineTool('list_accounts', 'Every account the person can see: id, name, type, currency, balance and whether it is closed. Use to find an account id for search_transactions. No parameters.', z.object({}), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const accounts = await DI.em.find(
        Account,
        { deletedAt: undefined, tenantKey: tenantRef(viewer) },
        { orderBy: { accountName: 'ASC' }, populate: ['accountTypeKey', 'currencyKey'] },
      );
      const rows = accounts.map((account) => ({
        balance: toNumber(account.balance),
        closed: account.closed,
        currency: account.currencyKey.code || baseCurrency(viewer, context),
        id: account.accountKey,
        name: accountNameOrNull(account.accountName) ?? 'Account',
        type: account.accountTypeKey?.description ?? null,
      }));
      return result(
        { accounts: rows, currency: baseCurrency(viewer, context) },
        { granularity: 'accounts', period: 'current', recordCount: rows.length },
      );
    }, () => emptyResult({ accounts: [], currency: context.currency }, 'accounts'))),

  defineTool('list_budgets', 'The budgets the person can see, shared and their own personal ones: id, name, currency, household size and visibility. For how a budget is doing, use get_budget_status. No parameters.', z.object({}), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const budgets = await DI.em.find(Budget, { deletedAt: undefined }, { orderBy: HOUSEHOLD_BUDGETS_FIRST, populate: ['currencyKey'] });
      const rows = budgets.map((budget) => ({
        currency: budget.currencyKey.code || baseCurrency(viewer, context),
        id: budget.budgetKey,
        name: budget.name,
        numAdults: budget.numAdults,
        numDependents: budget.numDependents,
        periodStartDay: budget.periodStartDay,
        rolloverCarriesOverspend: budget.rolloverCarriesOverspend,
        visibility: budgetVisibilityOf(budget),
      }));
      return result(
        { budgets: rows, currency: baseCurrency(viewer, context) },
        { granularity: 'budgets', period: 'current', recordCount: rows.length },
      );
    }, () => emptyResult({ budgets: [], currency: context.currency }, 'budgets'))),

  defineTool('list_categories', 'Every spending and income category: id, name and parent. Use to find a category id for search_transactions. No parameters.', z.object({}), async (_input, context) =>
    withViewer(context, async (viewer) => {
      const categories = await DI.em.find(Category, { deletedAt: undefined }, { orderBy: { name: 'ASC' }, populate: ['parentCategory'] });
      const rows = categories.map((category) => ({
        countsAsSpending: category.countsAsSpending,
        id: category.categoryKey,
        name: category.name,
        parent: category.parentCategory?.name ?? null,
      }));
      return result(
        { categories: rows, currency: baseCurrency(viewer, context) },
        { granularity: 'categories', period: 'current', recordCount: rows.length },
      );
    }, () => emptyResult({ categories: [], currency: context.currency }, 'categories'))),

  defineTool('search_transactions', 'Find individual transactions, newest first, at most 100: date, amount, description, account and category, in the base currency. Use for "what did I pay at X?" or a list of payments. Parameters: from and to (YYYY-MM-DD, default the last 30 days), accountId, categoryId, amountMin and amountMax, limit.', z.object({
    accountId: z.number().int().positive().optional().describe('Only transactions on this account.'),
    amountMax: z.number().optional().describe('Largest absolute amount, in the caller\'s base currency.'),
    amountMin: z.number().optional().describe('Smallest absolute amount, in the caller\'s base currency.'),
    categoryId: z.number().int().positive().optional().describe('Only transactions with a line in this category.'),
    from: dateSchema.optional().describe('First day, YYYY-MM-DD. Defaults to 30 days before `to`.'),
    limit: z.number().int().min(1).max(100).default(50).describe('Maximum rows to return.'),
    to: dateSchema.optional().describe('Last day, YYYY-MM-DD. Defaults to today.'),
  }), async (input, context) =>
    withViewer(context, async (viewer) => {
      const to = input.to ? endOfDay(input.to) : new Date();
      const from = input.from ? startOfDay(input.from) : new Date(to.getTime() - 30 * 86_400_000);
      const where: Record<string, unknown> = excludeExpired({
        accountKey: { closed: false, deletedAt: undefined },
        deletedAt: undefined,
        tenantKey: tenantRef(viewer),
        transactionDate: { $gte: from, $lte: to },
      });
      if (input.accountId !== undefined) {
        where['accountKey'] = { accountKey: input.accountId, closed: false, deletedAt: undefined };
      }

      const transactions = await DI.em.find(Transaction, where, {
        limit: SEARCH_SCAN_LIMIT,
        orderBy: { transactionDate: 'desc' },
        populate: [...CATEGORY_LINE_POPULATE, 'accountKey', 'transactionTypeKey'],
      });
      const amounts = await loadViewerCurrencyAmounts(DI.em, viewer.appuser, rateScope(viewer.tenant), transactions);
      const rows = transactions
        .flatMap((transaction) => {
          if (isTransfer(transaction)) return [];
          const amount = amounts.amountOf(transaction);
          if (amount === null) return [];
          if (input.categoryId !== undefined && !hasCategory(transaction, input.categoryId)) return [];
          if (input.amountMin !== undefined && Math.abs(amount) < input.amountMin) return [];
          if (input.amountMax !== undefined && Math.abs(amount) > input.amountMax) return [];
          return [{
            account: transaction.accountKey?.accountName ?? null,
            amount,
            category: categoryNameOf(transaction),
            currency: baseCurrency(viewer, context),
            date: transaction.transactionDate?.toISOString() ?? null,
            description: transaction.description ?? null,
            id: transaction.transactionKey,
          }];
        })
        .slice(0, input.limit);
      return result(
        { currency: baseCurrency(viewer, context), transactions: rows },
        { granularity: 'transactions', period: 'custom', recordCount: rows.length },
      );
    }, () => emptyResult({ currency: context.currency, transactions: [] }, 'transactions', 'custom'))),
];

export const AI_TOOL_NAMES = AI_TOOL_DEFINITIONS.map((definition) => definition.name);

interface BudgetStatus {
  budgeted: number;
  currency: string;
  period: string;
  recordCount: number;
  remaining: number;
  /** What rollover carried into the period's first month, as the budget page adds it there. */
  rolledOver: number;
  spent: number;
  status: 'active' | 'empty' | 'no_budget' | 'no_tenant_access';
  /** Transactions left out of `spent` because no rate converts them into the budget's currency. */
  unconvertedTransactions: number;
}

/**
 * The household's budget (the viewer's personal one when there is none) over the budget months of
 * `period`, as the budget page shows each month: budgeted is the months' plans, spent what the
 * budget page counts for them (`measureBudgetRows`): each row's category, on the accounts its
 * month links, in the budget's own month and currency, of the rows the viewer may see, whoever
 * created them. Budgeted is each row's monthly share of its plan, and remaining adds what rollover
 * carried into the period's first month, as that month on the budget page does. Over several months
 * the carry within the period is already in budgeted less spent.
 */
async function budgetStatusFor(viewer: AiToolViewer, period: PeriodInput): Promise<BudgetStatus> {
  const now = new Date();
  const resolved = AiToolPeriodService.resolve(period, now);
  const currency = viewer.appuser.currencyKey.code || 'EUR';
  const budget = await DI.em.findOne(Budget, { deletedAt: undefined }, { orderBy: HOUSEHOLD_BUDGETS_FIRST, populate: ['currencyKey'] });
  if (!budget) {
    return { budgeted: 0, currency, period: resolved.key, recordCount: 0, remaining: 0, rolledOver: 0, spent: 0, status: 'no_budget', unconvertedTransactions: 0 };
  }
  const months = budgetMonths(budget, resolved, now);
  const budgetRows = await DI.em.find(BudgetTemplateCategory, {
    $or: months,
    budgetKey: budget,
    categoryKey: { deletedAt: undefined },
  }, { populate: ['accounts'] });
  // Each row's monthly share: a yearly 1200 is 100 a month, as the budget page shows it.
  const budgeted = sumMoney(budgetRows.map((row) => monthlyPlan(toNumber(row.amountBudgeted), row.recurrency)));
  const { spent, unconvertedTransactions } = await budgetMonthsSpending(viewer, budget, budgetRows);
  const [firstMonth] = months;
  const rolledOver = firstMonth ? await rolledOverInto(viewer, budget, firstMonth, budgetRows) : 0;
  return {
    budgeted,
    currency: budget.currencyKey.code || currency,
    period: resolved.key,
    recordCount: budgetRows.length,
    remaining: subtractMoney(addMoney(budgeted, rolledOver), spent),
    rolledOver,
    spent,
    status: budgetRows.length ? 'active' : 'empty',
    unconvertedTransactions,
  };
}

/**
 * What rollover carried into `month`, added over its rows with rollover on: the carry the budget
 * page adds to each of those rows (`getMonthRollover`), walked back over the budget's earlier
 * months. Nothing when no row of the month has rollover on.
 */
async function rolledOverInto(viewer: AiToolViewer, budget: Budget, month: BudgetMonth, rows: BudgetTemplateCategory[]): Promise<number> {
  const carrying = rows.filter((row) => row.rolloverEnabled && row.year === month.year && row.month === month.month);
  if (carrying.length === 0) return 0;
  const allRows = await DI.em.find(BudgetTemplateCategory, { budgetKey: budget }, { populate: ['accounts'] });
  const rollover = await getMonthRollover({
    carryOverspend: budget.rolloverCarriesOverspend,
    currency: { code: budget.currencyKey.code, currencyKey: budget.currencyKey.currencyKey },
    month: month.month,
    periodStartDay: budget.periodStartDay,
    rows: rolloverRowsOf(allRows),
    tenantKey: viewer.tenant.tenantKey,
    viewerAppuserKey: viewer.appuser.appuserKey,
    year: month.year,
  });
  return sumMoney(carrying.map((row) => rollover.get(row.categoryKey.categoryKey)?.rolledOver ?? 0));
}

/**
 * What the budget page shows as spent in each month of `rows`, added up, and the transactions it
 * left out for want of a rate. A budget month counts the accounts linked to any of its rows, so the
 * rows are measured month by month, each as its budget month shows it (`measureBudgetRows`).
 */
async function budgetMonthsSpending(viewer: AiToolViewer, budget: Budget, rows: BudgetTemplateCategory[]): Promise<{ spent: number; unconvertedTransactions: number }> {
  const byMonth = Map.groupBy(rows, (row) => `${row.year}-${row.month}`);
  const months = await Promise.all([...byMonth.values()].map((monthRows) => measureBudgetRows({
    accountKeys: [...new Set(monthRows.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
    currency: { code: budget.currencyKey.code, currencyKey: budget.currencyKey.currencyKey },
    periodStartDay: budget.periodStartDay,
    templateKeys: monthRows.map((row) => row.budgetTemplateCategoryKey),
    tenantKey: viewer.tenant.tenantKey,
    viewerAppuserKey: viewer.appuser.appuserKey,
  })));
  return {
    spent: sumMoney(months.flatMap(({ spent }) => [...spent.values()])),
    unconvertedTransactions: months.reduce((sum, { unconverted }) => sum + unconverted.reduce((count, row) => count + Number(row.transactions), 0), 0),
  };
}

function categoryNameOf(transaction: Transaction): null | string {
  const category = transaction.appuserTransactionCategories.getItems()[0]?.categoryKey;
  return category?.name ?? null;
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59.999Z`);
}

async function findScopedTransactions(viewer: AiToolViewer, period: { end: Date; start: Date }, options: { withCategories?: boolean } = {}) {
  // EXPIRED rows never moved money; PENDING still counts, as it always has here.
  return DI.em.find(Transaction, excludeExpired({
    accountKey: { closed: false, deletedAt: undefined },
    deletedAt: undefined,
    tenantKey: tenantRef(viewer),
    transactionDate: { $gte: period.start, $lte: period.end },
  }), { populate: options.withCategories ? [...CATEGORY_LINE_POPULATE, 'transactionTypeKey'] : ['reimbursedAmount', 'transactionTypeKey'] });
}

/**
 * The home screen's rows for the period (`dashboardScope`): every row the viewer may see, whoever
 * created it (a shared account, their own private ones and those shared with them), pending ones
 * too, never an expired or hidden row or a transfer between own accounts, and never a row wholly in
 * categories that are not spending.
 */
function viewerScope(viewer: AiToolViewer, period: { end: Date; start: Date }) {
  return dashboardScope({ dateRange: { from: period.start, to: period.end }, tenantKey: viewer.tenant.tenantKey, viewerAppuserKey: viewer.appuser.appuserKey });
}

/**
 * The budget months a period reads, in the budget's own months (`budget-period.ts`): "this month" is
 * the budget month today is in, which a start day after the 1st can move; a run of months ends with
 * it. A period of days reads the budget months it touches. Each month counts whole, as the budget
 * page shows it.
 */
function budgetMonths(budget: BudgetPeriodSettings, period: ReturnType<typeof AiToolPeriodService.resolve>, now: Date): BudgetMonth[] {
  const current = budgetMonthOf(budget, now);
  const span = (first: BudgetMonth, last: BudgetMonth) => {
    const months: BudgetMonth[] = [];
    for (let month = first; month.year * 12 + month.month <= last.year * 12 + last.month; month = shiftBudgetMonth(month, 1)) months.push(month);
    return months;
  };
  if (period.granularity === 'day') return span(budgetMonthOf(budget, period.start), budgetMonthOf(budget, period.end));
  return period.key === 'previous_month' ? [shiftBudgetMonth(current, -1)]
    : period.key === 'last_12_months' ? span(shiftBudgetMonth(current, -11), current)
      : period.key === 'year_to_date' ? span({ month: 1, year: current.year }, current)
        : [current];
}

function hasCategory(transaction: Transaction, categoryKey: number): boolean {
  return transaction.appuserTransactionCategories.getItems().some((link) => link.categoryKey.categoryKey === categoryKey);
}

function isTransfer(transaction: TransactionLike): boolean {
  const transactionType = transaction.transactionTypeKey;
  if (!transactionType) return false;
  const typeName = transactionType.name.toLowerCase();
  return typeName === 'transfer_in' || typeName === 'transfer_out' || typeName === 'transfer';
}

function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function tenantRef(viewer: AiToolViewer) {
  return getRef(DI.em, Tenant, viewer.tenant.tenantKey);
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  return 0;
}
