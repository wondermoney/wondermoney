import { answerReport } from '@wondermoney/shared/first-answer'
import { type ComponentRef, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { EntityMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { ProgressBar } from '@/components/ui/progress-bar'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { ReportAnswer } from './report-answer'
import { LinkedFigure, ReportFigureLink } from './report-figure-link'
import type { ReportFilters } from './reports-contract'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import type { ReportCategoryMarks } from './report-filter-options'
import {
  ReportCategoryMark,
  ReportEmptyState,
  ReportExportButton,
  ReportSection,
  ReportSectionFailure,
  ReportSectionLoading,
  ReportStandalonePage,
  ReportTrend,
  useReportCategoryName,
} from './report-screen-parts'
import type { ReportExportState } from './use-report-export'
import type { OpenTransactions } from './use-report-transactions'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'
import type { SpendingByCategoryReportViewModel } from './spending-by-category-report-view-model'

export type SpendingByCategoryReportViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: SpendingByCategoryReportViewModel; refreshing?: boolean; completeness?: AmountsCompleteness }

export type SpendingByCategoryReportBodyProps = {
  filters?: ReportFilters
  state: SpendingByCategoryReportViewState
  currencyCode: string | null
  categoryMarks?: ReportCategoryMarks
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
  /** What the total opens. */
  onOpenTransactions?: OpenTransactions
}

export type SpendingByCategoryReportScreenProps = SpendingByCategoryReportBodyProps & {
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
}

/**
 * Web's `SpendingByCategoryReport`: "Total spent" and its trend vs. the prior period (spending
 * less is the good direction; the total opens the transactions behind it), then the top 12 categories with their icons, each bar drawn to the
 * largest one's scale, the rest folded into "Other".
 */
export function SpendingByCategoryReportBody({ filters, state, currencyCode, categoryMarks, exportState, onExport, onRefresh, onOpenTransactions }: SpendingByCategoryReportBodyProps) {
  const list = useRef<ComponentRef<typeof View>>(null)
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const categoryName = useReportCategoryName()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const money = (value: number) => formatMoney(value, { locale, currency: currencyCode })

  if (state.status === 'access-transition') return null

  const exportAction = <ReportExportButton onExport={onExport} status={exportState.status} />
  let summary: React.ReactNode
  let content: React.ReactNode

  if (state.status === 'loading') {
    content = <ReportSectionLoading label={t('reports.spendingByCategory.loading')} />
  } else if (state.status === 'error' || state.status === 'invalid-response') {
    content = <ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} />
  } else {
    const { report } = state
    const answer = filters && !state.refreshing && answerReport(filters, report.total, currencyCode, state.completeness?.isComplete)
    const totalLabel = `${t('reports.spendingByCategory.total')}, ${money(report.total)}`
    summary = (
      <>
        {onOpenTransactions ? (
          <ReportFigureLink label={totalLabel} onPress={onOpenTransactions} style={styles.figure} testID="spending-by-category-total">
            <Text tone="muted" variant="label">{t('reports.spendingByCategory.total')}</Text>
            <LinkedFigure><Amount currency={currencyCode} locale={locale} value={report.total} /></LinkedFigure>
          </ReportFigureLink>
        ) : (
          <View accessible accessibilityLabel={totalLabel} style={styles.figure}>
            <Text tone="muted" variant="label">{t('reports.spendingByCategory.total')}</Text>
            <Amount currency={currencyCode} locale={locale} value={report.total} />
          </View>
        )}
        {report.trend ? (
          <ReportTrend
            direction="positive-is-down"
            label={t('reports.trend.vsPriorPeriod')}
            percentage={report.trend.percent === null ? undefined : Math.abs(report.trend.percent)}
            value={report.trend.delta}
          />
        ) : null}
      </>
    )
    content = report.bars.length === 0 ? (
      <ReportEmptyState description={t('reports.spendingByCategory.emptyMessage')} icon="pie-chart" title={t('reports.spendingByCategory.emptyTitle')} />
    ) : (
      <View style={styles.list} ref={list} collapsable={!answer}>
        {answer && <ReportAnswer list={list} report={answer} />}
        {report.bars.map((bar) => {
          const name = categoryName(bar.name, categoryMarks?.get(bar.key)?.isSystemCategory)
          return (
            <View key={bar.key} accessible accessibilityLabel={`${name}, ${money(bar.amount)}`} style={styles.barRow}>
              {bar.key === '__other__' ? <EntityMark icon={{ name: 'folder' }} /> : <ReportCategoryMark categoryKey={bar.key} marks={categoryMarks} />}
              <View style={styles.barBody}>
                <BarHeading amount={bar.amount} currencyCode={currencyCode} locale={locale} name={name} />
                <ProgressBar color={palette.chart1} testID={`spending-bar-${bar.key}`} value={bar.widthPercent} />
              </View>
            </View>
          )
        })}
      </View>
    )
  }

  return (
    <ReportSection action={exportAction} summary={summary} testID="spending-by-category-report" title={t('reports.spendingByCategory.title')}>
      {content}
      {state.status === 'loaded' ? <UnconvertedAmountsNote completeness={state.completeness} testID="spending-by-category-report-unconverted" /> : null}
    </ReportSection>
  )
}

function BarHeading({ name, amount, currencyCode, locale }: { name: string; amount: number; currencyCode: string | null; locale: string }) {
  const line = useFigureRow(name, 'metaStrong')
  return (
    <View style={[styles.barHeading, line.row]}>
      <Text numberOfLines={2} style={line.name} variant="metaStrong">{name}</Text>
      <View style={line.figure}><Amount currency={currencyCode} locale={locale} value={amount} /></View>
    </View>
  )
}

export function SpendingByCategoryReportScreen({ state, preset, currencyCode, filterState, filterOptions, exportState, onSelectPreset, onExport, onRefresh, onBack, onOpenTransactions }: SpendingByCategoryReportScreenProps) {
  if (state.status === 'access-transition') return null
  return (
    <ReportStandalonePage
      controls={<ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} />}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
    >
      <SpendingByCategoryReportBody filters={filterState.filters} categoryMarks={filterOptions.categoryMarks} currencyCode={currencyCode} exportState={exportState} onExport={onExport} onOpenTransactions={onOpenTransactions} onRefresh={onRefresh} state={state} />
    </ReportStandalonePage>
  )
}

const styles = StyleSheet.create({
  // With large text the total goes under its label instead of off the screen.
  figure: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', alignItems: 'center', justifyContent: 'flex-start', columnGap: themeTokens.spacing[2], maxWidth: '100%' },
  list: { gap: themeTokens.spacing[4] },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  barBody: { flex: 1, gap: themeTokens.spacing[2] },
  barHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
})
