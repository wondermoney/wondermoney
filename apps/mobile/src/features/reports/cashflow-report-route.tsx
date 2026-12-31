import { type Href, useRouter } from 'expo-router'

import { ApiError } from '@/lib/api/errors'

import { mapCashflowReport } from './cashflow-report-view-model'
import { CashflowReportScreen, type CashflowReportViewState } from './cashflow-report-screen'
import { reportCurrencyCode } from './report-currency'
import { useCashflowReport } from './use-cashflow-report'
import { useReportExport } from './use-report-export'
import { useReportFilterOptions } from './use-report-filter-options'
import { useReportFilters } from './use-report-filters'

export function CashflowReportRoute() {
  const router = useRouter()
  const filterOptions = useReportFilterOptions()
  const filterState = useReportFilters(filterOptions)
  const query = useCashflowReport(filterState.filters)
  const currencyCode = reportCurrencyCode(query.data)
  const { state: exportState, exportCsv } = useReportExport('cashflow', filterState.filters)

  let state: CashflowReportViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    state = { status: 'loaded', report: mapCashflowReport(query.data, filterState.filters), completeness: query.data.completeness, stale: Boolean(query.error), refreshing: query.isFetching }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  return (
    <CashflowReportScreen
      state={state}
      preset={filterState.preset}
      currencyCode={currencyCode}
      filterState={filterState}
      filterOptions={filterOptions}
      exportState={exportState}
      onSelectPreset={filterState.selectPreset}
      onExport={exportCsv}
      onRefresh={async () => { if (!filterState.refreshDate?.()) await query.refetch() }}
      onBack={() => router.replace('/reports' as unknown as Href)}
    />
  )
}
