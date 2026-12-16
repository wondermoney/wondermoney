import { previousReportRange } from '@wondermoney/shared/report-range'

import type { ReportFilters } from './reports-contract'

export function reportPriorPeriodFilters(filters: ReportFilters): ReportFilters {
  const { from, to } = previousReportRange(new Date(filters.fromDate), new Date(filters.toDate))
  return {
    ...filters,
    fromDate: from.toISOString(),
    toDate: to.toISOString(),
  }
}
