import { monthReview } from '@wondermoney/shared/month-review'
import { useTranslation } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'

import { mapBudgetVsActualReport } from './budget-vs-actual-view-model'
import type { BudgetVsActualViewState } from './budget-vs-actual-screen'
import { mapCashflowReport } from './cashflow-report-view-model'
import type { CashflowReportViewState } from './cashflow-report-screen'
import { mapMonthComparisonReport } from './month-comparison-report-view-model'
import type { MonthComparisonReportViewState } from './month-comparison-report-screen'
import { mapNetWorthHistoryReport } from './net-worth-history-report-view-model'
import type { NetWorthHistoryReportViewState } from './net-worth-history-report-screen'
import { mapPortfolioPerformanceReport } from './portfolio-performance-report-view-model'
import type { PortfolioPerformanceReportViewState } from './portfolio-performance-report-screen'
import { reportCurrencyCode } from './report-currency'
import { ReportsHubScreen } from './reports-hub-screen'
import { mapSankeyReport } from './sankey-report-view-model'
import type { SankeyReportViewState } from './sankey-report-screen'
import { mapSpendingByCategoryReport } from './spending-by-category-report-view-model'
import type { SpendingByCategoryReportViewState } from './spending-by-category-report-screen'
import { useBudgetVsActualReport } from './use-budget-vs-actual'
import { useCashflowReport } from './use-cashflow-report'
import { useMonthComparisonMonths, useMonthComparisonReport } from './use-month-comparison-report'
import { useNetWorthHistoryReport } from './use-net-worth-history-report'
import { usePortfolioPerformanceReport } from './use-portfolio-performance-report'
import { useReportExport } from './use-report-export'
import { useReportFilterOptions } from './use-report-filter-options'
import { useReportFilters } from './use-report-filters'
import { useReportTransactions } from './use-report-transactions'
import { useSankeyReport } from './use-sankey-report'
import { useSpendingVsNormal } from './use-spending-vs-normal'
import { useSpendingByCategoryReport } from './use-spending-by-category-report'

/** All eight reports composed on one page (RAD audit — mobile linked each one
 * out to its own screen while web always showed them inline, the biggest
 * cross-platform IA gap found). One shared filter/date-range state drives
 * every section's query, matching web's single ReportFiltersBar; each
 * section keeps its own query, export, and refresh so one failing report
 * doesn't block the rest of the page. */
export function ReportsHubRoute() {
  const { t } = useTranslation()
  const filterOptions = useReportFilterOptions()
  const filterState = useReportFilters(filterOptions)
  const { filters } = filterState
  const transactions = useReportTransactions(filters)

  const sankeyQuery = useSankeyReport(filters)
  const sankeyExport = useReportExport('sankey', filters)
  const cashflowQuery = useCashflowReport(filters)
  const cashflowExport = useReportExport('cashflow', filters)
  const normal = useSpendingVsNormal(filters)
  const spendingQuery = useSpendingByCategoryReport(filters)
  const spendingExport = useReportExport('spending-by-category', filters)
  const comparisonMonths = useMonthComparisonMonths()
  const comparisonQuery = useMonthComparisonReport(filters, comparisonMonths)
  const comparisonExport = useReportExport('month-comparison', { ...filters, base: comparisonMonths.base, compare: comparisonMonths.compare })
  const netWorthQuery = useNetWorthHistoryReport(filters)
  const netWorthExport = useReportExport('net-worth-history', filters)
  const budgetQuery = useBudgetVsActualReport(filters)
  const budgetExport = useReportExport('budget-vs-actual', filters)
  const portfolioQuery = usePortfolioPerformanceReport(filters)
  const portfolioExport = useReportExport('portfolio-performance', filters)

  let sankeyState: SankeyReportViewState
  if (sankeyQuery.isAccessTransition) sankeyState = { status: 'access-transition' }
  else if (sankeyQuery.isLoading) sankeyState = { status: 'loading' }
  else if (sankeyQuery.data) sankeyState = { status: 'loaded', report: mapSankeyReport(sankeyQuery.data), completeness: sankeyQuery.data.completeness, refreshing: sankeyQuery.isFetching }
  else if (sankeyQuery.error instanceof ApiError && sankeyQuery.error.code === 'invalid-response') sankeyState = { status: 'invalid-response' }
  else sankeyState = { status: 'error' }

  let cashflowState: CashflowReportViewState
  if (cashflowQuery.isAccessTransition) cashflowState = { status: 'access-transition' }
  else if (cashflowQuery.isLoading) cashflowState = { status: 'loading' }
  else if (cashflowQuery.data) cashflowState = { status: 'loaded', report: mapCashflowReport(cashflowQuery.data, filters), completeness: cashflowQuery.data.completeness, stale: Boolean(cashflowQuery.error), refreshing: cashflowQuery.isFetching }
  else if (cashflowQuery.error instanceof ApiError && cashflowQuery.error.code === 'invalid-response') cashflowState = { status: 'invalid-response' }
  else cashflowState = { status: 'error' }

  let spendingState: SpendingByCategoryReportViewState
  if (spendingQuery.isAccessTransition) spendingState = { status: 'access-transition' }
  else if (spendingQuery.isLoading) spendingState = { status: 'loading' }
  else if (spendingQuery.data) {
    spendingState = {
      status: 'loaded',
      report: mapSpendingByCategoryReport(spendingQuery.data, spendingQuery.priorData, t('reports.other')),
      completeness: spendingQuery.data.completeness,
      refreshing: spendingQuery.isFetching,
    }
  } else if (spendingQuery.error instanceof ApiError && spendingQuery.error.code === 'invalid-response') spendingState = { status: 'invalid-response' }
  else spendingState = { status: 'error' }

  let comparisonState: MonthComparisonReportViewState
  if (comparisonQuery.isAccessTransition) comparisonState = { status: 'access-transition' }
  else if (comparisonQuery.isLoading) comparisonState = { status: 'loading' }
  else if (comparisonQuery.data) {
    comparisonState = { status: 'loaded', report: mapMonthComparisonReport(comparisonQuery.data), completeness: comparisonQuery.data.completeness, refreshing: comparisonQuery.isFetching }
  } else if (comparisonQuery.error instanceof ApiError && comparisonQuery.error.code === 'invalid-response') comparisonState = { status: 'invalid-response' }
  else comparisonState = { status: 'error' }

  let netWorthState: NetWorthHistoryReportViewState
  if (netWorthQuery.isAccessTransition) netWorthState = { status: 'access-transition' }
  else if (netWorthQuery.isLoading) netWorthState = { status: 'loading' }
  else if (netWorthQuery.data) netWorthState = { status: 'loaded', report: mapNetWorthHistoryReport(netWorthQuery.data), refreshing: netWorthQuery.isFetching }
  else if (netWorthQuery.error instanceof ApiError && netWorthQuery.error.code === 'invalid-response') netWorthState = { status: 'invalid-response' }
  else netWorthState = { status: 'error' }

  let budgetState: BudgetVsActualViewState
  if (budgetQuery.isAccessTransition) budgetState = { status: 'access-transition' }
  else if (budgetQuery.isLoading) budgetState = { status: 'loading' }
  else if (budgetQuery.data) budgetState = { status: 'loaded', report: mapBudgetVsActualReport(budgetQuery.data), completeness: budgetQuery.data.completeness, refreshing: budgetQuery.isFetching }
  else if (budgetQuery.error instanceof ApiError && budgetQuery.error.code === 'invalid-response') budgetState = { status: 'invalid-response' }
  else budgetState = { status: 'error' }

  let portfolioState: PortfolioPerformanceReportViewState
  if (portfolioQuery.isAccessTransition) portfolioState = { status: 'access-transition' }
  else if (portfolioQuery.isLoading) portfolioState = { status: 'loading' }
  else if (portfolioQuery.data) portfolioState = { status: 'loaded', report: mapPortfolioPerformanceReport(portfolioQuery.data), refreshing: portfolioQuery.isFetching }
  else if (portfolioQuery.error instanceof ApiError && portfolioQuery.error.code === 'invalid-response') portfolioState = { status: 'invalid-response' }
  else portfolioState = { status: 'error' }

  const refreshing = [sankeyQuery, cashflowQuery, spendingQuery, normal, comparisonQuery, netWorthQuery, budgetQuery, portfolioQuery].some((query) => query.isFetching)
  const refreshAll = async () => {
    if (filterState.refreshDate?.()) return
    await Promise.all([
      sankeyQuery.refetch(), cashflowQuery.refetch(), spendingQuery.refetch(), normal.refetch(), comparisonQuery.refetch(),
      netWorthQuery.refetch(), budgetQuery.refetch(), portfolioQuery.refetch(),
    ])
  }

  return (
    <ReportsHubScreen
      reviewResult={cashflowQuery.error || cashflowQuery.isAccessTransition ? null
        : cashflowQuery.isLoading || cashflowQuery.isFetching ? 'waiting'
          : cashflowState.status === 'loaded' && cashflowState.report.points.length ? cashflowQuery.data ?? null : null}
      review={cashflowState.status === 'loaded' && !cashflowState.stale && !cashflowState.refreshing && cashflowQuery.data
        ? monthReview(cashflowQuery.data, filters) : null}
      preset={filterState.preset}
      filterState={filterState}
      filterOptions={filterOptions}
      onSelectPreset={filterState.selectPreset}
      refreshing={refreshing}
      onRefreshAll={refreshAll}
      sankey={{ state: sankeyState, currencyCode: reportCurrencyCode(sankeyQuery.data), exportState: sankeyExport.state, onExport: sankeyExport.exportCsv, onRefresh: async () => { await sankeyQuery.refetch() } }}
      cashflow={{ state: cashflowState, currencyCode: reportCurrencyCode(cashflowQuery.data), exportState: cashflowExport.state, onExport: cashflowExport.exportCsv, onRefresh: async () => { await cashflowQuery.refetch() } }}
      normal={{ query: normal, transactionsOf: normal.data ? transactions.spendingVsNormal(normal.data, filterOptions.categoryTree) : undefined }}
      spendingByCategory={{ state: spendingState, currencyCode: reportCurrencyCode(spendingQuery.data), exportState: spendingExport.state, onExport: spendingExport.exportCsv, onOpenTransactions: transactions.spendingByCategory(), onRefresh: async () => { await spendingQuery.refetch() } }}
      monthComparison={{ state: comparisonState, currencyCode: reportCurrencyCode(comparisonQuery.data), months: comparisonMonths, exportState: comparisonExport.state, onExport: comparisonExport.exportCsv, transactionsOf: transactions.monthComparison, onRefresh: async () => { await comparisonQuery.refetch() } }}
      netWorthHistory={{ state: netWorthState, currencyCode: reportCurrencyCode(netWorthQuery.data), exportState: netWorthExport.state, onExport: netWorthExport.exportCsv, onRefresh: async () => { await netWorthQuery.refetch() } }}
      budgetVsActual={{ state: budgetState, currencyCode: reportCurrencyCode(budgetQuery.data), exportState: budgetExport.state, onExport: budgetExport.exportCsv, onRefresh: async () => { await budgetQuery.refetch() } }}
      portfolioPerformance={{ state: portfolioState, currencyCode: reportCurrencyCode(portfolioQuery.data) ?? portfolioQuery.data?.data[0]?.currency ?? null, exportState: portfolioExport.state, onExport: portfolioExport.exportCsv, onRefresh: async () => { await portfolioQuery.refetch() } }}
    />
  )
}
