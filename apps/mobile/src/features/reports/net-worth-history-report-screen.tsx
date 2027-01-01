import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { IncompleteMonthsNote } from '@/features/net-worth/incomplete-months-note'
import { NetWorthChart } from '@/features/net-worth/net-worth-chart'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'

import type { NetWorthHistoryReportViewModel } from './net-worth-history-report-view-model'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import {
  ReportEmptyState,
  ReportExportButton,
  ReportSection,
  ReportSectionFailure,
  ReportSectionLoading,
  ReportStandalonePage,
  ReportTrend,
} from './report-screen-parts'
import type { ReportExportState } from './use-report-export'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

export type NetWorthHistoryReportViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: NetWorthHistoryReportViewModel; refreshing?: boolean }

export type NetWorthHistoryReportBodyProps = {
  state: NetWorthHistoryReportViewState
  currencyCode: string | null
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
}

export type NetWorthHistoryReportScreenProps = NetWorthHistoryReportBodyProps & {
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
}

/**
 * Web's `NetWorthHistoryReport`: the month-over-month trend ("Up +20%") under the heading, the
 * net-worth area, then the latest month's assets and liabilities.
 */
export function NetWorthHistoryReportBody({ state, currencyCode, exportState, onExport, onRefresh }: NetWorthHistoryReportBodyProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const money = (value: number) => formatMoney(value, { locale, currency: currencyCode })
  // The sign is added by hand: Hermes ignores `signDisplay` without throwing.
  const percent = (value: number) =>
    (value > 0 ? '+' : value < 0 ? '-' : '') + formatNumber(Math.abs(value) / 100, locale, { style: 'percent', maximumFractionDigits: 1 })
  const title = t('reports.netWorthHistory.title')

  if (state.status === 'access-transition') return null

  const exportAction = <ReportExportButton onExport={onExport} status={exportState.status} />
  let summary: React.ReactNode
  let content: React.ReactNode

  if (state.status === 'loading') {
    content = <ReportSectionLoading label={t('reports.netWorthHistory.loading')} />
  } else if (state.status === 'error' || state.status === 'invalid-response') {
    content = <ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} />
  } else {
    const { report } = state
    // The screen reader hears the amount behind the arrow, too.
    const { trend } = report
    const trendLabel = !trend ? undefined : (trend.percent === null
      ? t('reports.netWorthHistory.trendNoBasis', { delta: money(trend.delta) })
      : t('reports.netWorthHistory.trend', { delta: money(trend.delta), percent: percent(trend.percent) }))
    summary = trend ? (
      <View accessible accessibilityLabel={trendLabel}>
        <ReportTrend percentage={trend.percent} value={trend.delta} />
      </View>
    ) : null
    content = report.points.length === 0 ? (
      <ReportEmptyState description={t('reports.netWorthHistory.emptyMessage')} icon="trending-up" title={t('reports.netWorthHistory.emptyTitle')} />
    ) : (
      <View style={styles.body}>
        <View style={styles.chart}>
          <NetWorthChart
            accessibilityLabel={title}
            currency={currencyCode ?? ''}
            locale={locale}
            points={report.points.map((point, index) => ({ date: report.dates[index]!, value: point.value }))}
          />
          <IncompleteMonthsNote points={report.months} />
        </View>
        {report.latestBreakdown ? (
          <LeadStats>
            <LeadStat currency={currencyCode} label={t('reports.netWorthHistory.assets')} locale={locale} value={report.latestBreakdown.assets} />
            <LeadStat currency={currencyCode} label={t('reports.netWorthHistory.liabilities')} locale={locale} value={report.latestBreakdown.liabilities} />
          </LeadStats>
        ) : null}
      </View>
    )
  }

  return (
    <ReportSection action={exportAction} summary={summary} testID="net-worth-history-report" title={title}>
      {content}
    </ReportSection>
  )
}

export function NetWorthHistoryReportScreen({ state, preset, currencyCode, filterState, filterOptions, exportState, onSelectPreset, onExport, onRefresh, onBack }: NetWorthHistoryReportScreenProps) {
  if (state.status === 'access-transition') return null
  return (
    <ReportStandalonePage
      controls={<ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} />}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
    >
      <NetWorthHistoryReportBody currencyCode={currencyCode} exportState={exportState} onExport={onExport} onRefresh={onRefresh} state={state} />
    </ReportStandalonePage>
  )
}

const styles = StyleSheet.create({
  body: { gap: themeTokens.spacing[6] },
  chart: { gap: themeTokens.spacing[3] },
})
