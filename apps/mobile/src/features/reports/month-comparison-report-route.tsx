import { type Href, useRouter } from 'expo-router'

import { ApiError } from '@/lib/api/errors'

import { mapMonthComparisonReport } from './month-comparison-report-view-model'
import { MonthComparisonReportScreen, type MonthComparisonReportViewState } from './month-comparison-report-screen'
import { reportCurrencyCode } from './report-currency'
import { useMonthComparisonMonths, useMonthComparisonReport } from './use-month-comparison-report'
import { useReportExport } from './use-report-export'
import { useReportFilterOptions } from './use-report-filter-options'
import { useReportFilters } from './use-report-filters'
import { useReportTransactions } from './use-report-transactions'

export function MonthComparisonReportRoute() {
  const router = useRouter()
  const filterOptions = useReportFilterOptions()
  const filterState = useReportFilters(filterOptions)
  const transactions = useReportTransactions(filterState.filters)
  const months = useMonthComparisonMonths()
  const query = useMonthComparisonReport(filterState.filters, months)
  const currencyCode = reportCurrencyCode(query.data)
  const { state: exportState, exportCsv } = useReportExport(
    'month-comparison',
    { ...filterState.filters, base: months.base, compare: months.compare },
  )

  let state: MonthComparisonReportViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    state = { status: 'loaded', report: mapMonthComparisonReport(query.data), completeness: query.data.completeness, refreshing: query.isFetching }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  return (
    <MonthComparisonReportScreen
      state={state}
      preset={filterState.preset}
      currencyCode={currencyCode}
      months={months}
      filterState={filterState}
      filterOptions={filterOptions}
      exportState={exportState}
      onSelectPreset={filterState.selectPreset}
      onExport={exportCsv}
      onRefresh={async () => { if (!filterState.refreshDate?.()) await query.refetch() }}
      transactionsOf={transactions.monthComparison}
      onBack={() => router.replace('/reports' as unknown as Href)}
    />
  )
}
