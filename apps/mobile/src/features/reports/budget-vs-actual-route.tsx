import { type Href, useRouter } from 'expo-router'

import { ApiError } from '@/lib/api/errors'

import { mapBudgetVsActualReport } from './budget-vs-actual-view-model'
import { BudgetVsActualScreen, type BudgetVsActualViewState } from './budget-vs-actual-screen'
import { reportCurrencyCode } from './report-currency'
import { useBudgetVsActualReport } from './use-budget-vs-actual'
import { useReportExport } from './use-report-export'
import { useReportFilterOptions } from './use-report-filter-options'
import { useReportFilters } from './use-report-filters'

export function BudgetVsActualRoute() {
  const router = useRouter()
  const filterOptions = useReportFilterOptions()
  const filterState = useReportFilters(filterOptions)
  const query = useBudgetVsActualReport(filterState.filters)
  const { state: exportState, exportCsv } = useReportExport('budget-vs-actual', filterState.filters)

  // The budgeted amounts are in the budget's currency, and so is the actual spending the API sends.
  const currencyCode = reportCurrencyCode(query.data)

  let state: BudgetVsActualViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    state = { status: 'loaded', report: mapBudgetVsActualReport(query.data), completeness: query.data.completeness, refreshing: query.isFetching }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  return (
    <BudgetVsActualScreen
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
