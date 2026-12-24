import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Notice } from '@/components/ui/notice'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { formatMonthName } from '@/features/net-worth/home-model'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { CashflowChart, expensesInk } from './cashflow-chart'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import {
  ReportEmptyState,
  ReportExportButton,
  ReportSectionFailure,
  ReportSectionLoading,
  ReportStandalonePage,
} from './report-screen-parts'
import type { ReportExportState } from './use-report-export'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'
import type { CashflowReportViewModel } from './cashflow-report-view-model'

export type CashflowReportViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: CashflowReportViewModel; stale?: boolean; refreshing?: boolean; completeness?: AmountsCompleteness }

export type CashflowReportBodyProps = {
  state: CashflowReportViewState
  currencyCode: string | null
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
}

export type CashflowReportScreenProps = CashflowReportBodyProps & {
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
}

/**
 * How the reports open, web's `CashflowReport`: what the period left, in less out, with the months
 * behind it. Every other report explains part of this figure. It has no visible title: the page's
 * own stands right above it.
 */
export function CashflowReportBody({ state, currencyCode, exportState, onExport, onRefresh }: CashflowReportBodyProps) {
  const moneyLabel = useMoneyLabel()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <View testID="cashflow-report"><ReportSectionLoading label={t('reports.cashflow.loading')} /></View>
  if (state.status !== 'loaded') return <View testID="cashflow-report"><ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} /></View>

  const { report } = state
  const note = <UnconvertedAmountsNote completeness={state.completeness} testID="cashflow-report-unconverted" />
  const stale = state.stale ? (
    <Notice
      action={<Button label={t('common.retry')} loading={state.refreshing} onPress={onRefresh} size="sm" variant="outline" />}
      message={t('reports.cashflow.stale')}
    />
  ) : null
  if (report.points.length === 0) return (
    <View style={styles.lead} testID="cashflow-report">
      {stale}
      <ReportEmptyState description={t('reports.cashflow.emptyMessage')} icon="arrow-left-right" title={t('reports.cashflow.emptyTitle')} />
      {note}
    </View>
  )

  const money = { currency: currencyCode, locale }
  return (
    <View style={styles.lead} testID="cashflow-report">
      {stale}
      <View style={styles.figure}>
        <HeadlineFigure
          accessibilityLabel={`${t('reports.cashflow.title')}, ${moneyLabel(report.totals.net, money)}`}
          currency={currencyCode}
          locale={locale}
          value={report.totals.net}
        />
        <Text tone="muted" variant="meta">{t('reports.cashflow.lead')}</Text>
        {note}
      </View>
      <LeadStats>
        <LeadStat label={t('reports.cashflow.income')} value={report.totals.income} {...money} />
        <LeadStat label={t('reports.cashflow.expenses')} value={report.totals.expenses} {...money} />
        <LeadStat label={t('reports.cashflow.trailingNetAverage')} value={report.trailingNetAverage} {...money} />
      </LeadStats>
      <View style={styles.chart}>
        <CashflowChart
          accessibilityLabel={t('reports.cashflow.title')}
          currency={currencyCode ?? ''}
          locale={locale}
          months={report.months}
          points={report.points}
        />
        <View style={styles.legend}>
          <LegendItem color={palette.chart1} label={t('reports.cashflow.income')} />
          <LegendItem color={expensesInk(palette.chart1)} label={t('reports.cashflow.expenses')} />
          <LegendItem color={palette.foreground} label={t('reports.cashflow.net')} />
          <View style={styles.export}><ReportExportButton onExport={onExport} status={exportState.status} /></View>
        </View>
        {report.partialMonths.map(({ month, current }) => (
          <Text key={month} tone="muted" variant="label">
            {t(current ? 'reports.cashflow.partialCurrent' : 'reports.cashflow.partialRange', { month: formatMonthName(new Date(month), locale, { utc: true }) })}
          </Text>
        ))}
      </View>
    </View>
  )
}

export function CashflowReportScreen({ state, preset, currencyCode, filterState, filterOptions, exportState, onSelectPreset, onExport, onRefresh, onBack }: CashflowReportScreenProps) {
  const { t } = useTranslation()
  if (state.status === 'access-transition') return null
  return (
    <ReportStandalonePage
      controls={<ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} />}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
      title={t('reports.cashflow.title')}
    >
      <CashflowReportBody currencyCode={currencyCode} exportState={exportState} onExport={onExport} onRefresh={onRefresh} state={state} />
    </ReportStandalonePage>
  )
}

function LegendItem({ label, color }: { label: string; color: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text tone="muted" variant="label">{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  lead: { gap: themeTokens.spacing[5] },
  figure: { gap: themeTokens.spacing[1] },
  chart: { gap: themeTokens.spacing[2] },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[4] },
  export: { marginLeft: 'auto', flexDirection: 'row', flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
})
