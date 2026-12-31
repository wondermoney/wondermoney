import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'

import type { BudgetVsActualReportViewModel } from './budget-vs-actual-view-model'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import type { ReportCategoryMarks } from './report-filter-options'
import {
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
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

export type BudgetVsActualViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: BudgetVsActualReportViewModel; refreshing?: boolean; completeness?: AmountsCompleteness }

export type BudgetVsActualBodyProps = {
  state: BudgetVsActualViewState
  currencyCode: string | null
  categoryMarks?: ReportCategoryMarks
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
}

export type BudgetVsActualScreenProps = BudgetVsActualBodyProps & {
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
}

/**
 * Web's `BudgetVsActualReport` at phone width: a row per category with what is left of its budget
 * and the share used, then budgeted and actual, most-used first. "Over budget" stands beside the name:
 * the word carries the state.
 *
 * It counts what the budget counts (pending payments in, transfers out), so its
 * filter sheet has no pending or transfer checkbox.
 */
export function BudgetVsActualBody({ state, currencyCode, categoryMarks, exportState, onExport, onRefresh }: BudgetVsActualBodyProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const categoryName = useReportCategoryName()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const money = (value: number) => formatMoney(value, { locale, currency: currencyCode })
  const percent = (value: number) => formatNumber(value / 100, locale, { style: 'percent' })

  if (state.status === 'access-transition') return null

  let content: React.ReactNode
  if (state.status === 'loading') {
    content = <ReportSectionLoading label={t('reports.budgetVsActual.loading')} />
  } else if (state.status === 'error' || state.status === 'invalid-response') {
    content = <ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} />
  } else if (state.report.rows.length === 0) {
    content = <ReportEmptyState description={t('reports.budgetVsActual.emptyMessage')} icon="piggy-bank" title={t('reports.budgetVsActual.emptyTitle')} />
  } else {
    const amount = (value: number) => <Amount currency={currencyCode} locale={locale} value={value} />
    content = (
      <ReportCardRows
        rows={state.report.rows.map((row) => {
          const name = categoryName(row.name, categoryMarks?.get(row.categoryKey)?.isSystemCategory)
          const used = row.percentUsed === null ? null : percent(row.percentUsed)
          return {
            key: row.categoryKey,
            accessibilityLabel: [
              name,
              `${t('reports.budgetVsActual.budgeted')}, ${money(row.budgeted)}`,
              `${t('reports.budgetVsActual.actual')}, ${money(row.actual)}`,
              `${t('reports.budgetVsActual.variance')}, ${money(row.variance)}`,
              `${t('reports.budgetVsActual.percentUsed')}, ${used ?? t('common.unavailable')}`,
              row.overBudget ? t('reports.budgetVsActual.overBudget') : null,
            ].filter(Boolean).join(', '),
            title: name,
            mark: <ReportCategoryMark categoryKey={row.categoryKey} marks={categoryMarks} size="sm" />,
            note: row.overBudget ? <Text style={styles.over} tone="destructive" variant="label">{t('reports.budgetVsActual.overBudget')}</Text> : null,
            fields: [
              { key: 'variance', label: t('reports.budgetVsActual.variance'), value: amount(row.variance) },
              { key: 'percentUsed', label: t('reports.budgetVsActual.percentUsed'), value: <Text variant="amount">{used ?? '—'}</Text> },
              { key: 'budgeted', label: t('reports.budgetVsActual.budgeted'), value: amount(row.budgeted) },
              { key: 'actual', label: t('reports.budgetVsActual.actual'), value: amount(row.actual) },
            ],
          }
        })}
      />
    )
  }

  return (
    <ReportSection
      action={state.status === 'loading' || state.status === 'error' || state.status === 'invalid-response' ? undefined : <ReportExportButton onExport={onExport} status={exportState.status} />}
      description={t('reports.budgetVsActual.subtitle')}
      testID="budget-vs-actual-report"
      title={t('reports.budgetVsActual.title')}
    >
      {content}
      {state.status === 'loaded' ? <UnconvertedAmountsNote completeness={state.completeness} testID="budget-vs-actual-report-unconverted" /> : null}
    </ReportSection>
  )
}

export function BudgetVsActualScreen({ state, preset, currencyCode, filterState, filterOptions, exportState, onSelectPreset, onExport, onRefresh, onBack }: BudgetVsActualScreenProps) {
  if (state.status === 'access-transition') return null
  return (
    <ReportStandalonePage
      controls={<ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} statusToggles={false} />}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
    >
      <BudgetVsActualBody categoryMarks={filterOptions.categoryMarks} currencyCode={currencyCode} exportState={exportState} onExport={onExport} onRefresh={onRefresh} state={state} />
    </ReportStandalonePage>
  )
}

const styles = StyleSheet.create({
  over: { fontWeight: '500' },
})
