import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount, MISSING } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'

import { MonthPickerField } from './month-picker-field'
import { formatMonthLabel } from './month-comparison-months'
import type { MonthComparisonReportViewModel } from './month-comparison-report-view-model'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import type { ReportCategoryMarks } from './report-filter-options'
import {
  type ReportCardField,
  type ReportCardRow,
  ReportCardRows,
  ReportCategoryMark,
  ReportEmptyState,
  ReportExportButton,
  ReportSection,
  ReportSectionFailure,
  ReportSectionLoading,
  ReportStandalonePage,
  useReportCategoryName,
} from './report-screen-parts'
import type { ReportExportState } from './use-report-export'
import type { OpenTransactions } from './use-report-transactions'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

export type MonthComparisonReportViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: MonthComparisonReportViewModel; refreshing?: boolean; completeness?: AmountsCompleteness }

export type MonthComparisonMonthsState = Readonly<{
  base: string
  compare: string
  setBase: (monthKey: string) => void
  setCompare: (monthKey: string) => void
}>

export type MonthComparisonReportBodyProps = {
  state: MonthComparisonReportViewState
  currencyCode: string | null
  categoryMarks?: ReportCategoryMarks
  months: MonthComparisonMonthsState
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
  /** What a category's amount in one month opens. */
  transactionsOf?: (categoryKey: string, month: string) => OpenTransactions
}

export type MonthComparisonReportScreenProps = MonthComparisonReportBodyProps & {
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
}

/**
 * Web's `MonthComparisonReport` at phone width: two month pickers, the totals for both months,
 * then one row per category, largest change first. Each row is the change, then the two months
 * it is between; a month's amount opens the transactions behind it.
 */
export function MonthComparisonReportBody({ state, currencyCode, categoryMarks, months, exportState, onExport, onRefresh, transactionsOf }: MonthComparisonReportBodyProps) {
  const formatMoney = useFormatMoney()
  const { hidden } = usePrivacyMode()
  const { t, i18n } = useTranslation()
  const categoryName = useReportCategoryName()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const money = (value: number) => formatMoney(value, { locale, currency: currencyCode })

  if (state.status === 'access-transition') return null

  const exportAction = <ReportExportButton onExport={onExport} status={exportState.status} />
  const pickers = (
    <View style={styles.pickers}>
      <MonthPickerField label={t('reports.monthComparison.baseMonth')} onChange={months.setBase} value={months.base} />
      <MonthPickerField label={t('reports.monthComparison.compareMonth')} onChange={months.setCompare} value={months.compare} />
    </View>
  )

  let content: React.ReactNode
  if (state.status === 'loading') {
    content = <ReportSectionLoading label={t('reports.monthComparison.loading')} />
  } else if (state.status === 'error' || state.status === 'invalid-response') {
    content = <ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} />
  } else {
    const { report } = state
    const baseLabel = formatMonthLabel(report.base.month, locale)
    const compareLabel = formatMonthLabel(report.compare.month, locale)
    const rate = (value: number | null) => (value === null ? MISSING : formatNumber(value, locale, { style: 'percent' }))
    const fields = (change: React.ReactNode, base: React.ReactNode, compare: React.ReactNode): ReportCardRow['fields'] => [
      { key: 'change', label: t('reports.monthComparison.change'), value: change, wide: true },
      { key: 'base', label: baseLabel, value: base },
      { key: 'compare', label: compareLabel, value: compare },
    ]
    const amount = (value: number, signed = false) => <Amount currency={currencyCode} locale={locale} signed={signed} value={value} />
    const plain = (value: string) => <Text variant="amount">{value}</Text>
    // A sign beside the mask would still say which way the amount went.
    const signedMoney = (value: number) => `${value > 0 && !hidden ? '+' : ''}${money(value)}`
    // A difference between two rates is in percentage points, not a percentage of either.
    const points = (value: number) => t('reports.monthComparison.percentagePoints', {
      value: `${value > 0 ? '+' : value < 0 ? '\u2212' : ''}${formatNumber(Math.abs(value) * 100, locale, { maximumFractionDigits: 1 })}`,
    })
    const totalRow = (key: string, title: string, base: number, compare: number): ReportCardRow => ({
      accessibilityLabel: `${title}, ${baseLabel} ${money(base)}, ${compareLabel} ${money(compare)}, ${t('reports.monthComparison.change')} ${signedMoney(base - compare)}`,
      fields: fields(amount(base - compare, true), amount(base), amount(compare)),
      key,
      title,
    })
    const [baseRate, compareRate] = [report.base.savingsRate, report.compare.savingsRate]
    const rateChange = baseRate === null || compareRate === null ? MISSING : points(baseRate - compareRate)

    const totals: ReportCardRow[] = [
      totalRow('income', t('reports.monthComparison.income'), report.base.income, report.compare.income),
      totalRow('expenses', t('reports.monthComparison.expenses'), report.base.expenses, report.compare.expenses),
      totalRow('net', t('reports.monthComparison.net'), report.base.net, report.compare.net),
      {
        accessibilityLabel: `${t('reports.monthComparison.savingsRate')}, ${baseLabel} ${rate(baseRate)}, ${compareLabel} ${rate(compareRate)}, ${t('reports.monthComparison.change')} ${rateChange}`,
        fields: fields(plain(rateChange), plain(rate(baseRate)), plain(rate(compareRate))),
        key: 'savings-rate',
        title: t('reports.monthComparison.savingsRate'),
      },
    ]

    const categoryRows: ReportCardRow[] = report.rows.map((row) => {
      const title = categoryName(row.name, categoryMarks?.get(row.key)?.isSystemCategory)
      const change = (
        <View style={styles.change}>
          <Text variant="amount">{signedMoney(row.delta)}</Text>
          {row.deltaPct === null ? null : <Text tone="muted" variant="label">{rate(row.deltaPct / 100)}</Text>}
        </View>
      )
      const monthField = (key: string, month: string, label: string, value: number): ReportCardField => ({
        key, label, value: amount(value), linkLabel: `${title}, ${label}, ${money(value)}`, onPress: transactionsOf?.(row.key, month),
      })
      return {
        accessibilityLabel: `${title}, ${baseLabel} ${money(row.base)}, ${compareLabel} ${money(row.compare)}, ${t('reports.monthComparison.change')} ${signedMoney(row.delta)}`,
        fields: [
          { key: 'change', label: t('reports.monthComparison.change'), value: change, wide: true },
          monthField('base', report.base.month, baseLabel, row.base),
          monthField('compare', report.compare.month, compareLabel, row.compare),
        ],
        key: row.key,
        mark: <ReportCategoryMark categoryKey={row.key} marks={categoryMarks} size="sm" />,
        title,
      }
    })

    content = (
      <View style={styles.body}>
        <ReportCardRows rows={totals} testID="month-comparison-totals" />
        {report.rows.length === 0 ? (
          <ReportEmptyState description={t('reports.monthComparison.emptyMessage')} icon="arrow-left-right" title={t('reports.monthComparison.emptyTitle')} />
        ) : <ReportCardRows rows={categoryRows} testID="month-comparison-categories" />}
      </View>
    )
  }

  return (
    <ReportSection action={exportAction} summary={pickers} testID="month-comparison-report" title={t('reports.monthComparison.title')}>
      {content}
      {state.status === 'loaded' ? <UnconvertedAmountsNote completeness={state.completeness} testID="month-comparison-report-unconverted" /> : null}
    </ReportSection>
  )
}

export function MonthComparisonReportScreen({ state, preset, currencyCode, months, filterState, filterOptions, exportState, onSelectPreset, onExport, onRefresh, onBack, transactionsOf }: MonthComparisonReportScreenProps) {
  if (state.status === 'access-transition') return null
  return (
    <ReportStandalonePage
      controls={<ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} />}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
    >
      <MonthComparisonReportBody categoryMarks={filterOptions.categoryMarks} currencyCode={currencyCode} exportState={exportState} months={months} onExport={onExport} onRefresh={onRefresh} state={state} transactionsOf={transactionsOf} />
    </ReportStandalonePage>
  )
}

const styles = StyleSheet.create({
  body: { gap: themeTokens.spacing[6] },
  // Long month names ("septembre 2026") don't fit side by side on a small phone, so the second one wraps.
  pickers: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[3] },
  change: { flexDirection: 'row', alignItems: 'baseline', gap: themeTokens.spacing[2] },
})
