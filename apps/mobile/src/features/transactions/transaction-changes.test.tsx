import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Text } from 'react-native'

import { useAccountInsights } from '@/features/account-insights/use-account-insights'
import { useAccountBalanceSeries } from '@/features/account-insights/use-balance-series'
import { useAccount } from '@/features/accounts/use-account'
import { useAccountDeleteMutation } from '@/features/accounts/use-account-delete-mutation'
import { useAccountForecast } from '@/features/accounts/use-account-forecast'
import { useAccountMetadataMutation } from '@/features/accounts/use-account-metadata-mutation'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useCreditCardStatementDetail } from '@/features/accounts/use-credit-card-statement-detail'
import { useCreditCardSummaries } from '@/features/accounts/use-credit-card-summaries'
import { useDecideProposal } from '@/features/assistant-proposals/use-assistant-proposals'
import { useAddBudgetCategory } from '@/features/budgets/use-add-budget-category'
import { useBudgetAccountsMutation } from '@/features/budgets/use-budget-accounts-mutation'
import { useBudgetCategoryDeleteMutation } from '@/features/budgets/use-budget-category-delete-mutation'
import { useBudgetCategoryMutation } from '@/features/budgets/use-budget-category-mutation'
import { useBudgetDeleteMutation } from '@/features/budgets/use-budget-delete-mutation'
import { useBudgetForecast } from '@/features/budgets/use-budget-forecast'
import { useBudgetInventory } from '@/features/budgets/use-budget-inventory'
import { useBudgetMonth } from '@/features/budgets/use-budget-month'
import { useBudgetMetadataMutation } from '@/features/budgets/use-budget-metadata-mutation'
import { useBudgetYear } from '@/features/budgets/use-budget-year'
import { useBudgets } from '@/features/budgets/use-budgets'
import { useCreateExpenseGroup, useExpenseGroups, useRecordSettlement, useSettlementSuggestions, useShareExpense } from '@/features/expense-groups/use-expense-groups'
import { useGoals } from '@/features/goals/use-goals'
import { useInsights } from '@/features/insights/use-insights'
import { useCreateInstallmentPlan, useDeleteInstallmentPlan, useLinkInstallment, useUnlinkInstallment } from '@/features/installments/use-installment-plan-mutations'
import { useInstallmentPlans } from '@/features/installments/use-installment-plans'
import { useLoanRepaymentCandidates } from '@/features/loans/use-loan-repayment-candidates'
import { useLoanRepaymentMutation } from '@/features/loans/use-loan-repayment-mutation'
import { useLoans } from '@/features/loans/use-loans'
import { useManualAssets } from '@/features/manual-assets/use-manual-assets'
import { useNetWorth } from '@/features/net-worth/use-net-worth'
import { useRecurringSummary } from '@/features/recurring/use-recurring-summary'
import { SpendingByCategoryReportRoute } from '@/features/reports/spending-by-category-report-route'
import { useBudgetVsActualReport } from '@/features/reports/use-budget-vs-actual'
import { useHomeDailyCashflow } from '@/features/net-worth/use-home-data'
import { useCashflowReport } from '@/features/reports/use-cashflow-report'
import { useNetWorthHistoryReport } from '@/features/reports/use-net-worth-history-report'
import { usePortfolioPerformanceReport } from '@/features/reports/use-portfolio-performance-report'
import { useSpendingVsNormal } from '@/features/reports/use-spending-vs-normal'
import { useSetTransactionTags } from '@/features/tags/use-tags'
import { initMobileI18n } from '@/lib/i18n'
import { createQueryClient } from '@/lib/query/query-client'

import { useAnswerBankWait } from './use-answer-bank-wait'
import { useCreateManualTransaction } from './use-create-manual-transaction'
import { useDeleteTransactions } from './use-delete-transactions'
import { useEditTransactionAmount } from './use-edit-transaction-amount'
import { useEditTransactionAttribution } from './use-edit-transaction-attribution'
import { useEditTransactionTransfer } from './use-edit-transaction-transfer'
import { useMarkTransactionReviewed, useTransactionBulkActions } from './use-mark-reviewed'
import { useLinkReimbursement, useUnlinkReimbursement } from './use-transaction-reimbursements'
import { useTransactionReviewSummary } from './use-transaction-review-summary'
import { useRemoveTransactionSplits, useSetTransactionSplits } from './use-transaction-splits'

/**
 * A server whose every figure reads 100, and 60 once a write went through. A screen that still
 * says 100 afterwards was not read again.
 */
let mockTotal = 100
let mockWriteFails = false
const mockRead = jest.fn(async (endpoint: { path: string }): Promise<unknown> => (
  endpoint.path.startsWith('/v1/reports/spending-by-category')
    ? {
        data: [{ categoryKey: 'a', parentKey: null, name: 'Groceries', color: '#111111', totalAmount: mockTotal, transactionCount: 1, percentOfTotal: 100 }],
        completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 },
        generatedAt: '2026-12-11T00:00:00.000Z',
        filters: {},
      }
    : endpoint.path.startsWith('/v1/reports/spending-vs-normal')
      ? { total: mockTotal, data: { month: new URL(endpoint.path, 'https://api.example.test').searchParams.get('month'), rows: [] } }
      : { total: mockTotal }
))
const mockWrite = jest.fn(async (_endpoint: unknown, options: { commit: (value: unknown) => void }): Promise<unknown> => {
  if (mockWriteFails) throw new Error('refused')
  mockTotal = 60
  const value = mockAnswer
  options.commit(value)
  return value
})
let mockAnswer: unknown
const mockRuntime = { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }))
jest.mock('@/features/reports/use-report-filter-options', () => ({ useReportFilterOptions: () => ({ accounts: [], categories: [], merchants: [], currencies: [] }) }))
jest.mock('@/features/reports/use-report-export', () => ({ useReportExport: () => ({ state: { status: 'idle' }, exportCsv: jest.fn() }) }))

/** One Date for every render, as `useToday` gives Home. */
const TODAY = new Date(2026, 11, 24)
const month = { fromDate: '2026-12-01T00:00:00.000Z', toDate: '2026-12-31T00:00:00.000Z' }

/** Every figure of the app a transaction can move, and some it never can, each as its own hook reads it. */
function useFigures() {
  const home = useAccountInsights(month)
  return {
    toReview: useTransactionReviewSummary(),
    homeCashflow: home.cashflow,
    homeDailyCashflow: useHomeDailyCashflow(TODAY, 7),
    homeCategories: home.categories,
    homeInsights: useInsights(),
    budgets: useBudgets(),
    budgetMonth: useBudgetMonth(1, 2026, 12),
    budgetYear: useBudgetYear(1, 2026),
    budgetForecast: useBudgetForecast(1, 6),
    cashflowReport: useCashflowReport(month),
    budgetReport: useBudgetVsActualReport(month),
    normalReport: useSpendingVsNormal(month),
    taggedReport: useCashflowReport({ ...month, tagKeys: ['5'] }),
    taggedBudgetReport: useBudgetVsActualReport({ ...month, tagKeys: ['5'] }),
    taggedNormalReport: useSpendingVsNormal({ ...month, tagKeys: ['5'] }),
    moneyInOut: home.metrics,
    cards: useCreditCardSummaries(undefined, true),
    statement: useCreditCardStatementDetail(3, '2026-12-25'),
    netWorthReport: useNetWorthHistoryReport(month),
    recurring: useRecurringSummary(),
    forecast: useAccountForecast(3),
    accounts: useAccounts(),
    account: useAccount(3),
    balanceChart: useAccountBalanceSeries(3),
    netWorth: useNetWorth(),
    goals: useGoals(),
    installments: useInstallmentPlans(3),
    loans: useLoans(),
    loanCandidates: useLoanRepaymentCandidates(2),
    settlementChoices: useSettlementSuggestions(1, { fromMemberId: 1, toMemberId: 2, currencyCode: 'EUR', search: '' }, true),
    assets: useManualAssets(),
    groups: useExpenseGroups(),
    // Moved only by a budget's own edit.
    budgetNames: useBudgetInventory(),
    // Never moved by any of these.
    portfolioReport: usePortfolioPerformanceReport(month),
  }
}
type Figure = keyof ReturnType<typeof useFigures>

function Figures() {
  const figures = useFigures()
  return Object.entries(figures).map(([name, query]) => (
    <Text key={name} testID={name}>{String((query.data as { total?: number } | undefined)?.total ?? 'loading')}</Text>
  ))
}

const spending: Figure[] = ['homeCashflow', 'homeDailyCashflow', 'homeCategories', 'homeInsights', 'budgets', 'budgetMonth', 'budgetYear', 'budgetForecast', 'cashflowReport', 'budgetReport', 'normalReport', 'taggedReport', 'taggedBudgetReport', 'taggedNormalReport']
/** The rows, and the reports counted with a tag. */
const tagged: Figure[] = ['toReview', 'taggedReport', 'taggedBudgetReport', 'taggedNormalReport']
const retyped: Figure[] = ['toReview', ...spending, 'recurring', 'forecast', 'loanCandidates', 'settlementChoices', 'groups']
const everything: Figure[] = [
  'toReview', ...spending, 'moneyInOut', 'cards', 'statement', 'netWorthReport', 'recurring', 'forecast', 'accounts', 'account', 'balanceChart', 'netWorth', 'goals',
  'installments', 'loans', 'loanCandidates', 'settlementChoices', 'assets', 'groups',
]

const useChanges = () => ({
  reviewed: useMarkTransactionReviewed(),
  bulk: useTransactionBulkActions(),
  tags: useSetTransactionTags(),
  transfer: useEditTransactionTransfer(),
  attribution: useEditTransactionAttribution(),
  answer: useAnswerBankWait(),
  amount: useEditTransactionAmount(jest.fn()),
  setSplits: useSetTransactionSplits(),
  removeSplits: useRemoveTransactionSplits(),
  link: useLinkReimbursement(),
  unlink: useUnlinkReimbursement(),
  remove: useDeleteTransactions(),
  add: useCreateManualTransaction(),
  proposal: useDecideProposal(),
  share: useShareExpense(),
  settle: useRecordSettlement(),
  createGroup: useCreateExpenseGroup(),
  repayment: useLoanRepaymentMutation(),
  account: useAccountMetadataMutation(),
  removeAccount: useAccountDeleteMutation(),
  budgetAmount: useBudgetCategoryMutation(),
  addBudgetCategory: useAddBudgetCategory(),
  budgetAccounts: useBudgetAccountsMutation(),
  budgetName: useBudgetMetadataMutation(),
  removeBudgetCategory: useBudgetCategoryDeleteMutation(),
  removeBudget: useBudgetDeleteMutation(),
  addPlan: useCreateInstallmentPlan(),
  removePlan: useDeleteInstallmentPlan(),
  linkInstallment: useLinkInstallment(),
  unlinkInstallment: useUnlinkInstallment(),
})
type Changes = ReturnType<typeof useChanges>

const lines = [{ amount: '-6', categoryId: 1, notes: null }, { amount: '-4', categoryId: 2, notes: null }]
const allocation = { principalAmount: 645, interestAmount: 300, feeAmount: 5, totalPaymentAmount: 950 }
/** What a budget's own edit moves: the budget screens, its report and the pace Home warns about. */
const budgeted: Figure[] = ['budgets', 'budgetMonth', 'budgetYear', 'budgetForecast', 'budgetNames', 'budgetReport', 'taggedBudgetReport', 'homeInsights']
/** A plan decides the month a budget counts an installment in, and what the card still owes. */
const planned: Figure[] = ['toReview', ...budgeted, 'installments', 'cards', 'forecast']
const amount = { amount: 120, recurrency: 'MONTHLY' as const, applyToFollowingMonths: false }
const applied = (kind: string) => ({ proposal: { id: 1, kind, status: 'applied' } })

const cases: { name: string; change: (changes: Changes) => Promise<unknown>; moves: Figure[]; answer?: unknown }[] = [
  { name: 'marking as reviewed', change: ({ reviewed }) => reviewed.mutateAsync(9), moves: ['toReview'] },
  { name: 'tagging many', change: ({ bulk }) => bulk.mutateAsync({ type: 'addTag', tagId: 5, transactionIds: [9] }), moves: tagged },
  { name: 'untagging many', change: ({ bulk }) => bulk.mutateAsync({ type: 'removeTag', tagId: 5, transactionIds: [9] }), moves: tagged },
  { name: 'tagging one', change: ({ tags }) => tags.mutateAsync({ transactionId: 9, tagIds: [5] }), moves: tagged },
  { name: 'recategorising', change: ({ bulk }) => bulk.mutateAsync({ type: 'category', categoryId: 4, transactionIds: [9] }), moves: retyped },
  { name: 'recategorising every matching row', change: ({ bulk }) => bulk.mutateAsync({ type: 'category', categoryId: 4, filter: { needsReview: true } }), moves: retyped },
  { name: 'hiding', change: ({ bulk }) => bulk.mutateAsync({ type: 'hidden', transactionIds: [9] }), moves: ['toReview', ...spending, 'moneyInOut', 'cards', 'statement', 'accounts', 'account', 'netWorthReport', 'installments', 'loanCandidates', 'settlementChoices'] },
  { name: 'unhiding', change: ({ bulk }) => bulk.mutateAsync({ type: 'unhidden', transactionIds: [9] }), moves: ['toReview', ...spending, 'moneyInOut', 'cards', 'statement', 'accounts', 'account', 'netWorthReport', 'installments', 'loanCandidates', 'settlementChoices'] },
  { name: 'marking as a transfer', change: ({ transfer }) => transfer.mutateAsync({ transactionId: 9, direction: 'debit', transfer: true }), moves: retyped },
  { name: 'setting who spent it', change: ({ attribution }) => attribution.mutateAsync({ transactionId: 9, attributedAppuserKey: 'shared' }), moves: ['toReview', ...spending.filter((figure) => figure !== 'homeInsights')] },
  { name: 'splitting', change: ({ setSplits }) => setSplits.mutateAsync({ transactionId: 9, lines }), moves: ['toReview', ...spending, 'recurring', 'forecast', 'loanCandidates', 'settlementChoices'] },
  { name: 'removing a split', change: ({ removeSplits }) => removeSplits.mutateAsync(9), moves: ['toReview', ...spending, 'recurring', 'forecast', 'loanCandidates', 'settlementChoices'] },
  { name: 'linking a refund', change: ({ link }) => link.mutateAsync({ transactionId: 9, counterpartTransactionId: 10, amount: '4' } as never), moves: ['toReview', ...spending, 'loanCandidates', 'settlementChoices'] },
  { name: 'unlinking a refund', change: ({ unlink }) => unlink.mutateAsync({ transactionId: 9, transactionReimbursementKey: 3 }), moves: ['toReview', ...spending, 'loanCandidates', 'settlementChoices'] },
  { name: 'sharing in a group', change: ({ share }) => share.mutateAsync({ groupId: 1, share: {} } as never), moves: ['toReview', ...spending, 'loanCandidates', 'settlementChoices', 'groups'] },
  { name: 'settling up in a group', change: ({ settle }) => settle.mutateAsync({ groupId: 1, settlement: {} } as never), moves: ['toReview', ...spending, 'loanCandidates', 'settlementChoices', 'groups'] },
  { name: 'creating a group', change: ({ createGroup }) => createGroup.mutateAsync({} as never), moves: ['groups', 'settlementChoices'] },
  { name: 'linking a loan repayment', change: ({ repayment }) => repayment.mutateAsync({ type: 'link', loanId: 2, transactionKey: 9, allocation }), moves: ['toReview', ...spending, 'netWorthReport', 'netWorth', 'loans', 'loanCandidates', 'settlementChoices', 'assets'] },
  { name: 'changing the amount', change: ({ amount }) => amount.mutateAsync({ transactionId: 9, updatedAmount: '-5' }), moves: everything },
  { name: 'changing the date', change: ({ amount }) => amount.mutateAsync({ transactionId: 9, transactionDate: '2026-11-30' }), moves: everything },
  { name: 'changing only the description', change: ({ amount }) => amount.mutateAsync({ transactionId: 9, description: 'Lunch' }), moves: ['toReview', 'account', 'recurring', 'forecast', 'budgetForecast', 'statement', 'installments', 'loans', 'loanCandidates', 'settlementChoices', 'groups'] },
  { name: 'saying the bank\u2019s balance has it', change: ({ answer }) => answer.mutateAsync({ transactionId: 9, included: true }), moves: ['toReview', 'account', 'balanceChart', 'netWorthReport'] },
  { name: 'deleting one', change: ({ remove }) => remove.single.mutateAsync(9), moves: everything },
  { name: 'deleting many', change: ({ remove }) => remove.bulk.mutateAsync({ transactionIds: [9] }), moves: everything },
  { name: 'adding one', change: ({ add }) => add.mutateAsync({ accountId: 3, payload: {} } as never), moves: everything.filter((figure) => !['loans', 'assets', 'groups'].includes(figure)) },
  { name: 'making its account joint', change: ({ account }) => account.mutateAsync({ accountId: 3, value: { isJoint: true } }), moves: ['toReview', ...spending.filter((figure) => figure !== 'homeInsights'), 'moneyInOut', 'cards', 'statement', 'forecast', 'accounts', 'account', 'balanceChart', 'netWorth', 'netWorthReport'] },
  { name: 'deleting another account', change: ({ removeAccount }) => removeAccount.mutateAsync(4), moves: everything },
  { name: 'applying a categorisation proposal', answer: applied('categorize_transactions'), change: ({ proposal }) => proposal.mutateAsync({ proposalId: 1, decision: 'apply' }), moves: retyped },
  { name: 'applying a review proposal', answer: applied('mark_transactions_reviewed'), change: ({ proposal }) => proposal.mutateAsync({ proposalId: 1, decision: 'apply' }), moves: ['toReview'] },
  { name: 'applying a note proposal', answer: applied('update_transaction_note'), change: ({ proposal }) => proposal.mutateAsync({ proposalId: 1, decision: 'apply' }), moves: ['toReview'] },
  { name: 'changing a budget amount', change: ({ budgetAmount }) => budgetAmount.mutateAsync({ budgetId: 1, year: 2026, month: 12, categoryId: 4, value: amount }), moves: budgeted },
  { name: 'adding a category to a budget', change: ({ addBudgetCategory }) => addBudgetCategory.mutateAsync({ budgetId: 1, value: { amountBudgeted: 50, categoryKey: 4, recurrency: 'MONTHLY' } }), moves: budgeted.filter((figure) => figure !== 'budgetNames') },
  { name: 'removing a category from a budget', change: ({ removeBudgetCategory }) => removeBudgetCategory.mutateAsync({ budgetId: 1, categoryId: 4, scope: 'month', year: 2026, month: 12 }), moves: budgeted },
  { name: 'changing the accounts of a budget', change: ({ budgetAccounts }) => budgetAccounts.mutateAsync({ budgetId: 1, value: { accountKeys: [3] } }), moves: budgeted },
  { name: 'changing the start day of a budget', change: ({ budgetName }) => budgetName.mutateAsync({ budgetId: 1, value: { periodStartDay: 5 } }), moves: budgeted },
  { name: 'deleting a budget', change: ({ removeBudget }) => removeBudget.mutateAsync(1), moves: budgeted },
  { name: 'adding an installment plan', change: ({ addPlan }) => addPlan.mutateAsync({ accountKey: 3, description: 'Laptop', purchaseDate: '2026-12-01', totalAmount: 300, installmentCount: 3 }), moves: planned },
  { name: 'deleting an installment plan', change: ({ removePlan }) => removePlan.mutateAsync({ planId: 2, accountId: 3 }), moves: planned },
  { name: 'linking a payment to an installment', answer: {}, change: ({ linkInstallment }) => linkInstallment.mutateAsync({ planId: 2, installmentNumber: 1, accountId: 3, transactionKey: 9 }), moves: planned },
  { name: 'unlinking a payment from an installment', answer: {}, change: ({ unlinkInstallment }) => unlinkInstallment.mutateAsync({ planId: 2, installmentNumber: 1, accountId: 3 }), moves: planned },
]

jest.mock('@/features/expense-groups/expense-groups-contract', () => ({
  ...jest.requireActual<object>('@/features/expense-groups/expense-groups-contract'),
  // The drafts' own rules are tested with the contract.
  freezeCreateGroup: (draft: unknown) => draft,
  freezeShareExpense: (draft: unknown) => draft,
  freezeRecordSettlement: (draft: unknown) => draft,
}))
jest.mock('./reimbursements-contract', () => ({
  ...jest.requireActual<object>('./reimbursements-contract'),
  freezeLinkReimbursement: (draft: { transactionId: number }) => ({ transactionId: draft.transactionId, payload: {} }),
}))

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const shown = () => Object.fromEntries(screen.getAllByText(/./).map((node) => [node.props.testID as Figure, node.props.children as string]))
const movedFigures = () => Object.entries(shown()).filter(([, total]) => total === '60').map(([name]) => name).sort()
const staleOrLoading = () => Object.values(shown()).filter((total) => total !== '60' && total !== '100')

describe('what a person sees after a transaction, a budget or an installment plan changed', () => {
  beforeEach(() => {
    mockTotal = 100
    mockWriteFails = false
    mockAnswer = undefined
    mockRead.mockClear()
    client = createQueryClient()
  })
  afterEach(() => { client.clear() })

  it.each(cases)('$name moves exactly the figures it can change, on the screens in view', async ({ change, moves, answer }) => {
    mockAnswer = answer
    const changes = await renderHook(useChanges, { wrapper })
    const view = await render(<Figures />, { wrapper })
    await waitFor(() => expect(movedFigures()).toEqual([]))
    await waitFor(() => expect(staleOrLoading()).toEqual([]))

    await act(async () => { await change(changes.result.current) })
    await settle()

    expect(movedFigures()).toEqual([...moves].sort())
    await view.unmount()
    await changes.unmount()
  })

  it.each(cases)('a refused write leaves every figure as the server has it: $name', async ({ change }) => {
    mockWriteFails = true
    const changes = await renderHook(useChanges, { wrapper })
    const view = await render(<Figures />, { wrapper })
    await waitFor(() => expect(staleOrLoading()).toEqual([]))
    const reads = mockRead.mock.calls.length

    await act(async () => { await expect(change(changes.result.current)).rejects.toThrow('refused') })
    await settle()

    expect(new Set(Object.values(shown()))).toEqual(new Set(['100']))
    expect(mockRead).toHaveBeenCalledTimes(reads)
    await view.unmount()
    await changes.unmount()
  })

  const reportMoves = cases.filter(({ moves }) => moves.includes('cashflowReport'))
  it.each(reportMoves)('the spending report opened again after $name shows the new total', async ({ change, answer }) => {
    mockAnswer = answer
    const i18n = await initMobileI18n('en')
    const report = <I18nextProvider i18n={i18n}><SpendingByCategoryReportRoute /></I18nextProvider>
    const changes = await renderHook(useChanges, { wrapper })
    const first = await render(report, { wrapper })
    expect(await first.findByLabelText('Groceries, €100.00')).toBeOnTheScreen()
    await first.unmount()

    await act(async () => { await change(changes.result.current) })

    const again = await render(report, { wrapper })
    expect(await again.findByLabelText('Groceries, €60.00')).toBeOnTheScreen()
    await again.unmount()
    await changes.unmount()
  })

  it('a report opened again with nothing changed is not read again', async () => {
    const first = await renderHook(() => useCashflowReport(month), { wrapper })
    await waitFor(() => expect(first.result.current.data).toEqual({ total: 100 }))
    await first.unmount()
    const reads = mockRead.mock.calls.length
    const again = await renderHook(() => useCashflowReport(month), { wrapper })
    await settle()
    expect(again.result.current.data).toEqual({ total: 100 })
    expect(mockRead).toHaveBeenCalledTimes(reads)
    await again.unmount()
  })

  it('the recurring summary opened again after a transaction was recategorised is current', async () => {
    const changes = await renderHook(useChanges, { wrapper })
    const first = await renderHook(() => useRecurringSummary(), { wrapper })
    await waitFor(() => expect(first.result.current.data).toEqual({ total: 100 }))
    await first.unmount()
    await act(async () => { await changes.result.current.bulk.mutateAsync({ type: 'category', categoryId: 4, transactionIds: [9] }) })
    const again = await renderHook(() => useRecurringSummary(), { wrapper })
    await waitFor(() => expect(again.result.current.data).toEqual({ total: 60 }))
    await again.unmount()
    await changes.unmount()
  })

  it.each(['still open', 'left and opened again'])('a report first loading during a write shows the new total: %s', async (screenIs) => {
    const changes = await renderHook(useChanges, { wrapper })
    let answerOld!: (value: unknown) => void
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))
    let report = await renderHook(() => useCashflowReport(month), { wrapper })
    if (screenIs !== 'still open') await report.unmount()

    await act(async () => { await changes.result.current.bulk.mutateAsync({ type: 'category', categoryId: 4, transactionIds: [9] }) })
    // The answer read before the write arrives after it.
    await act(async () => { answerOld({ total: 100 }) })
    await settle()

    if (screenIs !== 'still open') report = await renderHook(() => useCashflowReport(month), { wrapper })
    await waitFor(() => expect(report.result.current.data).toEqual({ total: 60 }))
    await report.unmount()
    await changes.unmount()
  })

  it.each(['adding one', 'linking a loan repayment'])('%s finishes without waiting for the screens behind it', async (name) => {
    const { change } = cases.find((entry) => entry.name === name)!
    const changes = await renderHook(useChanges, { wrapper })
    const behind = await renderHook(() => useBudgets(), { wrapper })
    await waitFor(() => expect(behind.result.current.data).toEqual({ total: 100 }))
    let answer!: (value: unknown) => void
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))

    let finished = false
    await act(async () => { void change(changes.result.current).then(() => { finished = true }) })
    await settle()
    expect(finished).toBe(true)

    await act(async () => { answer({ total: 60 }) })
    await waitFor(() => expect(behind.result.current.data).toEqual({ total: 60 }))
    await behind.unmount()
    await changes.unmount()
  })
})
