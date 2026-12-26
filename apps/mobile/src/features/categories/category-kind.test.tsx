import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react-native'
import type { TFunction } from 'i18next'
import type { ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'

import { CategorySpendingList } from '@/features/account-insights/category-spending-list'
import { mapCategorySpending } from '@/features/account-insights/insights-view-model'
import { proposalSchema } from '@/features/assistant-proposals/proposals-contract'
import { mapProposal } from '@/features/assistant-proposals/proposals-view-model'
import { mapBudget } from '@/features/budgets/budgets-view-model'
import { budgetFixture, childRow, parentRow } from '@/features/budgets/test-fixtures'
import { insightSchema } from '@/features/insights/insights-contract'
import { insightCategoryName } from '@/features/net-worth/home-model'
import { InsightsSection } from '@/features/net-worth/home-sections'
import { mapRecurringItems } from '@/features/recurring/recurring-view-model'
import { recurringItemFixture } from '@/features/recurring/test-fixtures'
import { BudgetVsActualBody } from '@/features/reports/budget-vs-actual-screen'
import { mapCategoryMarks } from '@/features/reports/report-filter-options'
import { sankeyDataSchema } from '@/features/reports/reports-contract'
import { SankeyReportBody } from '@/features/reports/sankey-report-screen'
import { mapSankeyReport } from '@/features/reports/sankey-report-view-model'
import { SpendingByCategoryReportBody } from '@/features/reports/spending-by-category-report-screen'
import { mapSpendingByCategoryReport } from '@/features/reports/spending-by-category-report-view-model'
import { RuleSuggestionPrompt } from '@/features/rules/rule-suggestion-prompt'
import { ruleSuggestionSchema } from '@/features/rules/rules-contract'
import { LatestTransactionRow } from '@/features/transactions/latest-transaction-row'
import { transactionFixture } from '@/features/transactions/test-fixtures'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { initMobileI18n } from '@/lib/i18n'

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: jest.fn(), write: jest.fn() } }, blockAccess: jest.fn() }),
}))

/**
 * A person's own category can be called like a built-in one ("FOOD"). Where the answer says which
 * of the two it is, theirs keeps its name; an older server says nothing and shows what it always did.
 */
const own = { flag: { isSystemCategory: false }, shown: 'FOOD' }
const builtIn = { flag: { isSystemCategory: true }, shown: 'Alimentação' }
const older = { flag: {}, shown: 'Alimentação' }

async function show(ui: ReactElement) {
  const i18n = await initMobileI18n('pt-PT')
  return render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}>{ui}</I18nextProvider></QueryClientProvider>)
}

describe.each([['own', own], ['built-in', builtIn], ['of an older server', older]] as const)('a category called FOOD, %s', (_kind, { flag, shown }) => {
  let t: TFunction
  beforeAll(async () => { t = (await initMobileI18n('pt-PT')).t })

  it('in an insight, with its main category', () => {
    const base = { id: 'x', period: '2026-11', severity: 'info' }
    const spending = insightSchema.parse({ ...base, type: 'spending_vs_normal', facts: {
      baselineAmount: '1', categoryKey: 1, categoryKeys: [1], categoryName: 'FOOD', currency: 'EUR', currentAmount: '2', daysElapsed: 3,
      deviationPercent: '100', direction: 'above', fromDate: '2026-11-01', toDate: '2026-11-03', ...flag,
    } })
    const pace = insightSchema.parse({ ...base, type: 'budget_pace', facts: {
      amountBudgeted: '1', amountSpent: '1', budgetKey: 1, budgetName: 'Plan', budgetTemplateCategoryKey: 1, categoryKey: 1, categoryName: 'FOOD',
      currencyCode: 'EUR', daysElapsed: 3, daysInMonth: 30, elapsedPercent: '10', overBy: '1', parentCategoryName: 'FOOD', projectedAmount: '2',
      ...flag, ...('isSystemCategory' in flag ? { parentIsSystemCategory: flag.isSystemCategory } : {}),
    } })
    expect(insightCategoryName(spending.facts, t)).toBe(shown)
    expect(insightCategoryName(pace.facts, t)).toBe(`${shown} / ${shown}`)
  })

  it('in the title and both sides of a proposal', () => {
    const sides = 'isSystemCategory' in flag ? { afterIsSystemCategory: flag.isSystemCategory, beforeIsSystemCategory: flag.isSystemCategory } : {}
    const proposal = proposalSchema.parse({
      id: 3, kind: 'categorize_transactions', source: 'mcp', status: 'pending', summary: '', createdAt: '2026-11-08T10:00:00.000Z',
      expiresAt: '2026-11-15T10:00:00.000Z', decidedAt: null, failureReason: null, unavailableCount: 0,
      changes: [{ transactionId: 1, description: 'Corner shop', transactionDate: '2026-11-08', field: 'category', before: 'FOOD', after: 'FOOD', ...sides }],
    })
    const item = mapProposal(proposal, t, 'pt-PT')
    expect(item.title).toBe(t('pendingChanges.title.categorize', { category: shown, count: 1 }))
    expect(item.rows[0]).toMatchObject({ before: shown, after: shown })
  })

  it('in the rule suggestion', async () => {
    const suggestion = ruleSuggestionSchema.parse({
      category: { categoryKey: 9, name: 'FOOD', ...flag }, fingerprint: 'd'.repeat(64), matchCount: 3, windowDays: 90,
      rule: { name: 'Shop', match: 'all', conditions: [{ field: 'merchant', operator: 'equals', value: 'Shop' }], actions: [{ type: 'set_category', categoryId: 9 }] },
    })
    const view = await show(<RuleSuggestionPrompt categoryName={undefined} onClose={jest.fn()} onCreate={jest.fn()} suggestion={suggestion} />)
    expect(view.getByText(t('rules.suggestion.title', { category: shown }))).toBeOnTheScreen()
  })

  it('in the money flow report', async () => {
    const report = mapSankeyReport({ data: sankeyDataSchema.parse({
      nodes: [{ id: 'income-1', label: 'FOOD', kind: 'income', ...flag }, { id: 'expense-1', label: 'FOOD', kind: 'expense', ...flag }],
      links: [{ source: 'income-1', target: 'expense-1', value: 10 }],
    }) })
    const view = await show(<SankeyReportBody currencyCode="EUR" exportState={{ status: 'idle' }} onExport={jest.fn()} onRefresh={jest.fn()} state={{ status: 'loaded', report }} />)
    expect(view.getByLabelText(new RegExp(`^${shown} → ${shown}, `))).toBeTruthy()
  })
})

describe.each([['own', own], ['built-in', builtIn]] as const)('a category called FOOD, %s, where the answer always said which', (_kind, { flag, shown }) => {
  const kind = flag.isSystemCategory
  const category = { categoryKey: 7, name: 'FOOD', isSystemCategory: kind, icon: null, bgColor: '#ffffff', textColor: '#000000' }
  let t: TFunction
  beforeAll(async () => { t = (await initMobileI18n('pt-PT')).t })

  it('in a budget, as a main category and under one', () => {
    const parent = { ...parentRow, category_key: 7, category_is_system_category: kind, parent_category_name: 'FOOD' }
    const child = { ...childRow, category_key: 8, category_is_system_category: kind, parent_category_key: 7, parent_category_name: 'FOOD', child_category_name: 'FOOD' }
    const [group] = mapBudget({ ...budgetFixture, categories: [parent, child] }, t).categories
    expect([group?.name, group?.children[0]?.name]).toEqual([shown, shown])
  })

  it('on a transaction, among the latest ones and on a recurring payment', async () => {
    const [transaction] = mapTransactions({ transactions: [{ ...transactionFixture, appuserTransactionCategories: [category] }] })
    expect(translateCategoryName(transaction!.category!, t, transaction!.categoryIsSystem)).toBe(shown)
    const latest = await show(<LatestTransactionRow locale="pt-PT" row={transaction!} />)
    expect(latest.getByText(shown)).toBeOnTheScreen()
    const [recurring] = mapRecurringItems({ items: [{ ...recurringItemFixture, category }] })
    expect(translateCategoryName(recurring!.categoryName!, t, recurring!.categoryIsSystem)).toBe(shown)
  })

  it('in the spending list and as Home\'s top category', async () => {
    const [row] = mapCategorySpending([{ ...category, amount: 12, currency: 'EUR', numTransactions: 1, childCategory: [] }] as never, 1)
    const list = await show(<CategorySpendingList currency="EUR" locale="pt-PT" rows={[row!]} />)
    expect(list.getByText(shown)).toBeOnTheScreen()
    const home = await show(<InsightsSection fallbackCurrency="EUR" locale="pt-PT" onNavigate={jest.fn()} state={{ status: 'loaded', data: { fallback: row!, insights: [] } }} />)
    expect(home.getByText(new RegExp(shown))).toBeOnTheScreen()
  })

  it('in the reports by category', async () => {
    const marks = mapCategoryMarks({ categories: [{ ...category, childCategory: [] }] })
    const spending = mapSpendingByCategoryReport({ data: [{ categoryKey: '7', parentKey: null, name: 'FOOD', color: '#111111', totalAmount: 5, transactionCount: 1, percentOfTotal: 100 }] }, undefined, 'Outros')
    const props = { categoryMarks: marks, currencyCode: 'EUR', exportState: { status: 'idle' as const }, onExport: jest.fn(), onRefresh: jest.fn() }
    const bars = await show(<SpendingByCategoryReportBody {...props} state={{ status: 'loaded', report: spending }} />)
    expect(bars.getByText(shown)).toBeOnTheScreen()
    const budget = await show(<BudgetVsActualBody {...props} state={{ status: 'loaded', report: { rows: [{ categoryKey: '7', name: 'FOOD', budgeted: 5, actual: 4, variance: 1, percentUsed: 80 }], totalBudgeted: 5, totalActual: 4, totalVariance: 1 } } as never} />)
    expect(budget.getByText(shown)).toBeOnTheScreen()
  })
})
