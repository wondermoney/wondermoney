import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addCategory, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { getAccountsCashflow } from '@controller/account/cashflow';
import { getCategorySpending } from '@controller/account/transactions';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import type { Category } from '@entity/Category';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import { AssistantToolsService } from '@service/assistant/assistant-tools.service';
import { classifyTransactions, createDiagnostics } from '@service/budget/aggregation-classifier';
import { getBudgetSpending } from '@service/budget/spending';
import { MikroOrmTenantAggregationRepository } from '@service/budget/tenant-aggregation.repository';
import { LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { getBudgetVsActualReport } from '@service/reports/budgetVsActual.service';
import { getCashflowReport } from '@service/reports/cashflow.service';
import { getMonthComparisonReport } from '@service/reports/monthComparison.service';
import { listFiltersForReport } from '@service/reports/report-filters';
import { getSankeyReport } from '@service/reports/sankey.service';
import { getSpendingByCategoryReport } from '@service/reports/spendingByCategory.service';
import { getTransactionTotal } from '@service/transaction/transaction-total.service';
import { reportFiltersSchema } from '@validators/reports';

/*
 * A bank payment linked to a loan spends only its interest and fees: its principal pays the loan
 * down, which is a transfer to a debt, not spending. Every screen that shows spending or money out
 * reads it the same way. The household earns 1000, spends 100 on groceries and pays a 500 mortgage
 * instalment of 470 principal, 25 interest and a 5 fee, last month.
 *
 * - linked: the instalment is linked to the loan, so it spends 30 and the month 130;
 * - unlinked: the same payment with no loan link spends all 500, and the month 600;
 * - suspended: the bank later settled the linked payment at 400, below its 500 allocation, so the
 *   allocation is suspended for review (it no longer applies) and the 400 counts as ordinary
 *   spending, the month 500;
 * - in review: the payment covers its allocation, but the bank brought it back when the loan had no
 *   room left for it. It counts as ordinary spending until corrected, the month 600;
 * - another household's: a repayment link of another household names this payment. It is not this
 *   household's link, so the payment spends all 500, as with no link.
 */
describe('a linked loan repayment counts the same on every screen', () => {
  const db = useTestDatabase();
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const monthKey = monthStart.toISOString().slice(0, 7);
  const previousMonthKey = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const day = (dayOfMonth: number) => new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), dayOfMonth, 12));
  const RANGE = { fromDate: monthStart.toISOString(), timezone: 'UTC', toDate: new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1) - 1).toISOString() };

  type Variant = 'another household\'s' | 'in review' | 'linked' | 'suspended' | 'unlinked';

  interface Scenario {
    groceries: Category;
    household: Household;
    mortgage: Category;
    templateKeys: number[];
  }

  async function scenario(variant: Variant): Promise<Scenario> {
    const em = db.em();
    const household = await seedHousehold(em);
    const home = await addCategory(em, household, 'Home', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', home, household.appuser);
    const mortgage = await addCategory(em, household, 'Mortgage', home, household.appuser);
    await addTransaction(em, household, { amount: 1000, date: day(1), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: day(3), status: 'BOOKED' });
    const payment = await addTransaction(em, household, { amount: -500, category: mortgage, date: day(5), status: 'BOOKED' });
    if (variant !== 'unlinked') {
      const owner = variant === 'another household\'s' ? await seedHousehold(em) : household;
      const loan = em.create(Loan, { currencyKey: owner.currency, name: 'Mortgage', openingBalanceDate: new Date('2020-01-01'), openingPrincipalBalance: 200_000, ownerAppuserKey: owner.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: owner.tenant, type: LoanType.MORTGAGE }, { partial: true });
      em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 5, interestAmount: 25, linkedByAppuserKey: owner.appuser, loanKey: loan, needsReview: variant === 'in review', paymentDate: day(5), principalAmount: 470, tenantKey: owner.tenant, totalPaymentAmount: 500, transactionKey: payment }, { partial: true });
      await em.flush();
    }
    if (variant === 'suspended') {
      payment.settlementAmount = payment.originalAmount = payment.appuserSettlementAmount = -400;
      await em.flush();
    }
    const budget = em.create(Budget, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Home', numAdults: 1, numDependents: 0, tenantKey: household.tenant }, { partial: true });
    const templates = [groceries, mortgage].map((category) => em.create(BudgetTemplateCategory, { amountBudgeted: 1000, budgetKey: budget, categoryKey: category, month: monthStart.getUTCMonth() + 1, year: monthStart.getUTCFullYear() }, { partial: true }));
    for (const template of templates) template.accounts.add(household.account);
    await em.flush();
    return { groceries, household, mortgage, templateKeys: templates.map((template) => template.budgetTemplateCategoryKey) };
  }

  const reportInput = ({ household }: Scenario, extra: Record<string, unknown> = {}) => ({ filters: reportFiltersSchema.parse({ ...RANGE, ...extra }), tenant: household.tenant, user: household.appuser });
  const viewer = ({ household }: Scenario) => ({ currency: { code: 'EUR', currencyKey: household.currency.currencyKey }, householdRole: HouseholdRole.OWNER, tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

  async function callHandler(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>, { household }: Scenario, query: Record<string, string>): Promise<Record<string, unknown>> {
    let body: Record<string, unknown> = {};
    const res = { json: (payload: Record<string, unknown>) => { body = payload; return res; }, status: () => res } as unknown as Response;
    await handler({ body: {}, headers: {}, params: {}, query, tenant: household.tenant, user: household.appuser } as unknown as Request, res, () => undefined);
    return body;
  }

  type AssistantTools = Record<string, { execute: (input: unknown, options: unknown) => Promise<{ data: Record<string, unknown> }> }>;
  async function askAssistant({ household }: Scenario, name: string, input: unknown): Promise<Record<string, unknown>> {
    const tools = AssistantToolsService.createTools({ appuserKey: household.appuser.appuserKey, consentVersion: 1, conversationId: 'c-1', currency: 'EUR', tenantKey: household.tenant.tenantKey }) as unknown as AssistantTools;
    const tool = tools[name];
    if (!tool) throw new Error(`No assistant tool ${name}`);
    return (await tool.execute(input, {})).data;
  }

  /** What a screen shows: the mortgage's spending, and the month's money out where it shows one. */
  interface Reading { expenses?: number; mortgage?: number }

  const SURFACES: [string, (scenario: Scenario) => Promise<Reading>][] = [
    ['home cash flow', async (s) => {
      const body = await callHandler(getAccountsCashflow, s, { fromDate: RANGE.fromDate, toDate: RANGE.toDate });
      const [month] = body['cashflow'] as { expenses: number }[];
      return { expenses: month?.expenses };
    }],
    ['cash flow report', async (s) => ({ expenses: (await getCashflowReport(reportInput(s))).data[0]?.expenses })],
    ['cash flow report for the mortgage category', async (s) => ({ mortgage: (await getCashflowReport(reportInput(s, { categoryKeys: [String(s.mortgage.categoryKey)] }))).data[0]?.expenses })],
    ['sankey', async (s) => {
      const { nodes } = (await getSankeyReport(reportInput(s))).data;
      const expenses = nodes.filter((node) => node.kind === 'expense');
      return { expenses: expenses.reduce((sum, node) => sum + (node.value ?? 0), 0), mortgage: expenses.find((node) => node.label === 'Mortgage')?.value };
    }],
    ['month comparison', async (s) => {
      const { data } = await getMonthComparisonReport(reportInput(s), { base: monthKey, compare: previousMonthKey });
      expect(data.base.expenses).toBe(data.categories.reduce((sum, row) => sum + row.base, 0));
      return { expenses: data.base.expenses, mortgage: data.categories.find((row) => row.name === 'Mortgage')?.base };
    }],
    ['spending by category', async (s) => {
      const rows = (await getSpendingByCategoryReport(reportInput(s))).data;
      return { expenses: rows.reduce((sum, row) => sum + row.totalAmount, 0), mortgage: rows.find((row) => row.name === 'Mortgage')?.totalAmount };
    }],
    ['home category spending', async (s) => {
      const body = await callHandler(getCategorySpending, s, { fromDate: RANGE.fromDate, toDate: RANGE.toDate });
      const rows = body['categorySpending'] as { amount: number; childCategories: { amount: number; name: string }[]; name: string }[];
      return { expenses: rows.reduce((sum, row) => sum + row.amount, 0), mortgage: rows.flatMap((row) => row.childCategories).find((row) => row.name === 'Mortgage')?.amount };
    }],
    ['budget vs actual', async (s) => ({ mortgage: (await getBudgetVsActualReport(reportInput(s))).data.find((row) => row.name === 'Mortgage')?.actual })],
    ['budget spending', async (s) => {
      const { categories } = await getBudgetSpending({ accountKeys: [s.household.account.accountKey], currency: { code: 'EUR', currencyKey: s.household.currency.currencyKey }, period: 'monthly', periodStartDay: 1, templateKeys: s.templateKeys, tenantKey: s.household.tenant.tenantKey, viewerAppuserKey: s.household.appuser.appuserKey });
      return { mortgage: Number(categories.find((row) => row.child_category_name === 'Mortgage')?.category_amount) };
    }],
    ['transaction list total behind a report', async (s) => ({ expenses: (await getTransactionTotal(listFiltersForReport(reportInput(s).filters), viewer(s))).moneyOut })],
    ['transaction list total behind a report on the mortgage', async (s) => ({ mortgage: (await getTransactionTotal(listFiltersForReport(reportInput(s, { categoryKeys: [String(s.mortgage.categoryKey)] }).filters), viewer(s))).moneyOut })],
    ['monthly email and insights aggregation', async (s) => {
      const { appuser, tenant } = s.household;
      const rows = await new MikroOrmTenantAggregationRepository(db.em()).loadTransactions(appuser.appuserKey, tenant.tenantKey, { end: new Date(RANGE.toDate), start: monthStart }, RANGE.timezone);
      const lines = classifyTransactions(rows, tenant.tenantKey, createDiagnostics());
      return { mortgage: lines.filter((line) => line.categoryName === 'Mortgage').reduce((sum, line) => sum + line.amount.toNumber(), 0) };
    }],
    ['assistant spending by category', async (s) => {
      const data = await askAssistant(s, 'get_spending_by_category', { period: 'previous_month' });
      const rows = data['categories'] as { amount: number; category: string }[];
      return { expenses: rows.reduce((sum, row) => sum + row.amount, 0), mortgage: rows.find((row) => row.category === 'Mortgage')?.amount };
    }],
    ['assistant cash flow summary', async (s) => ({ expenses: (await askAssistant(s, 'get_cashflow_summary', { period: 'previous_month' }))['outflow'] as number })],
    ['assistant spending trend', async (s) => {
      const trend = (await askAssistant(s, 'get_spending_trend', {}))['trend'] as { amount: number; month: string }[];
      return { expenses: trend.find((row) => row.month === monthKey)?.amount };
    }],
  ];

  const EXPECTED: Record<Variant, Required<Reading>> = {
    'another household\'s': { expenses: 600, mortgage: 500 },
    'in review': { expenses: 600, mortgage: 500 },
    linked: { expenses: 130, mortgage: 30 },
    suspended: { expenses: 500, mortgage: 400 },
    unlinked: { expenses: 600, mortgage: 500 },
  };

  describe.each(['linked', 'unlinked', 'suspended', 'in review', 'another household\'s'] as const)('%s', (variant) => {
    it.each(SURFACES)('in the %s', async (_name, measure) => {
      const reading = await measure(await scenario(variant));
      const expected = Object.fromEntries(Object.keys(reading).map((key) => [key, EXPECTED[variant][key as keyof Reading]]));
      expect(reading).toEqual(expected);
    });
  });

  it('tells the assistant how many repayments it left out for want of a rate', async () => {
    const s = await scenario('unlinked');
    const em = db.em();
    const payment = await em.findOneOrFail(Transaction, { appuserSettlementAmount: -500, tenantKey: s.household.tenant }, { filters: false });
    const loan = em.create(Loan, { currencyKey: await currencyFor(em, 'USD'), name: 'Dollar mortgage', openingBalanceDate: new Date('2020-01-01'), openingPrincipalBalance: 200_000, ownerAppuserKey: s.household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: s.household.tenant, type: LoanType.MORTGAGE }, { partial: true });
    em.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 5, interestAmount: 25, linkedByAppuserKey: s.household.appuser, loanKey: loan, paymentDate: day(5), principalAmount: 470, tenantKey: s.household.tenant, totalPaymentAmount: 500, transactionKey: payment }, { partial: true });
    await em.flush();

    // No dollar rate: only the groceries count, and the repayment is named as left out.
    const period = { period: 'previous_month' };
    expect(await askAssistant(s, 'get_cashflow_summary', period)).toMatchObject({ outflow: 100, unconvertedTransactions: 1 });
    expect(await askAssistant(s, 'get_spending_by_category', period)).toMatchObject({ categories: [{ amount: 100, category: 'Groceries' }], unconvertedTransactions: 1 });
    expect(await askAssistant(s, 'get_spending_trend', {})).toMatchObject({ trend: [{ amount: 100, month: monthKey }], unconvertedTransactions: 1 });
    expect(await askAssistant(s, 'get_budget_status', period)).toMatchObject({ spent: 100, unconvertedTransactions: 1 });
  });
});
