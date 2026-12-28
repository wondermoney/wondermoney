import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { labelValue } from '@/lib/formatters/label-value'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'

import type { HouseholdMembersModel, MemberFilter } from '@/features/household/member-attribution'
import { MemberFilterButton } from '@/features/household/member-filter-control'

import type { PortfolioPerformanceReportViewModel, PortfolioPerformanceTotals } from './portfolio-performance-report-view-model'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import {
  type ReportCardRow,
  ReportCardRows,
  ReportEmptyState,
  ReportExportButton,
  ReportSection,
  ReportSectionFailure,
  ReportSectionLoading,
  ReportStandalonePage,
  ReportTrend,
} from './report-screen-parts'
import type { ReportExportState } from './use-report-export'

export type PortfolioPerformanceReportViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; report: PortfolioPerformanceReportViewModel; refreshing?: boolean }

export type PortfolioPerformanceReportBodyProps = {
  state: PortfolioPerformanceReportViewState
  currencyCode: string | null
  exportState: ReportExportState
  onExport: () => void | Promise<void>
  onRefresh: () => void | Promise<void>
}

/**
 * The report covers every household portfolio over the period, so the standalone screen offers the
 * period and the member filter only: the account and transaction filters of the other reports
 * don't apply to it.
 */
export type PortfolioPerformanceReportScreenProps = PortfolioPerformanceReportBodyProps & {
  preset: ReportDatePreset
  onSelectPreset: (preset: ReportDatePreset) => void
  onBack: () => void
  /** Whose portfolios: everyone, one member or Shared. Omitted (a household of one), not shown. */
  memberFilter?: Readonly<{ model: HouseholdMembersModel; value: MemberFilter; onChange: (value: MemberFilter) => void }>
}

type Figures = Readonly<{
  name: string
  startValue: number | null
  netContributions: number | null
  change: number | null
  changePercent: number | null
  dividends: number | null
  endValue: number | null
  timeWeightedReturn?: number | null
  moneyWeightedReturn?: number | null
  moneyWeightedReturnAnnualized?: boolean
  missingSnapshotDates?: readonly string[]
  isComplete?: boolean
}>

/**
 * Web's `PortfolioPerformanceReport` at phone width: each portfolio's change and end value, then
 * the figures behind them, biggest movers first, with a Total when there is more than one
 * portfolio. A value the API has no snapshot for is an em dash. The time-weighted and
 * money-weighted returns show when the API sends them, explained under the rows; the Total leaves
 * them out, since neither return adds up across portfolios.
 */
export function PortfolioPerformanceReportBody({ state, currencyCode, exportState, onExport, onRefresh }: PortfolioPerformanceReportBodyProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const money = (value: number) => formatMoney(value, { locale, currency: currencyCode })
  const signedMoney = (value: number) => `${value > 0 ? '+' : ''}${money(value)}`
  const unknown = t('reports.portfolioPerformance.unknownValue')
  // Contributions and dividends are unknown only when a trade or payout has no exchange rate.
  const noRate = t('reports.portfolioPerformance.noExchangeRate')
  const optionalMoneyLabel = (value: number | null, unknownLabel = unknown) => value === null ? unknownLabel : money(value)
  const changeLabel = (change: number | null, percent: number | null) => change === null
    ? unknown
    : percent === null ? signedMoney(change) : `${signedMoney(change)} (${formatPercentagePoints(percent, locale, { maximumFractionDigits: 2 })})`

  const percent = (value: number) => formatPercentagePoints(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const notCombined = t('reports.portfolioPerformance.notCombined')
  const returnLabel = (value: number | null | undefined, unknownLabel: string, perYear = false) => value === null || value === undefined
    ? unknownLabel
    : perYear ? `${percent(value)} ${t('portfolioSections.perYear')}` : percent(value)

  if (state.status === 'access-transition') return null

  const returnCell = (value: number | null | undefined, unknownLabel: string, perYear = false) => value === null || value === undefined
    ? <Text accessibilityLabel={unknownLabel} tone="muted" variant="amount">—</Text>
    : (
      <View style={styles.change}>
        <Text variant="amount">{percent(value)}</Text>
        <ReportTrend value={value} />
        {perYear ? <Text tone="muted" variant="label">{t('portfolioSections.perYear')}</Text> : null}
      </View>
    )

  const amount = (value: number | null, unknownLabel = unknown) => value === null
    ? <Text accessibilityLabel={unknownLabel} tone="muted" variant="amount">—</Text>
    : <Amount currency={currencyCode} locale={locale} value={value} />

  const toRow = (key: string, figures: Figures, withReturns: boolean, total = false): ReportCardRow => {
    // A holding with no current price is left out of the live end value, so the API measures no
    // change or return against it, and the total has no end value.
    const unpriced = figures.isComplete === false
    const noPrice = t('reports.portfolioPerformance.noCurrentPrice')
    const changeUnknown = unpriced ? noPrice : unknown
    const returnsUnknown = total ? notCombined : changeUnknown
    const missingDays = new Set(figures.missingSnapshotDates ?? []).size
    return {
      key,
      accessibilityLabel: [
        figures.name,
        `${t('reports.portfolioPerformance.startValue')}, ${optionalMoneyLabel(figures.startValue)}`,
        `${t('reports.portfolioPerformance.netContributions')}, ${optionalMoneyLabel(figures.netContributions, noRate)}`,
        `${t('reports.portfolioPerformance.change')}, ${figures.change === null ? changeUnknown : changeLabel(figures.change, figures.changePercent)}`,
        ...(withReturns ? [
          `${t('portfolioSections.timeWeighted')}, ${returnLabel(figures.timeWeightedReturn, returnsUnknown)}`,
          `${t('portfolioSections.moneyWeighted')}, ${returnLabel(figures.moneyWeightedReturn, returnsUnknown, figures.moneyWeightedReturnAnnualized)}`,
        ] : []),
        `${t('reports.portfolioPerformance.dividends')}, ${optionalMoneyLabel(figures.dividends, noRate)}`,
        `${t('reports.portfolioPerformance.endValue')}, ${optionalMoneyLabel(figures.endValue, changeUnknown)}`,
        ...(missingDays > 0 ? [t('portfolioSections.missingSnapshots', { count: missingDays })] : []),
        ...(unpriced && !total ? [noPrice] : []),
      ].join(', '),
      title: figures.name,
      caveats: [
        ...(unpriced && !total ? [noPrice] : []),
        ...(missingDays > 0 ? [t('reports.portfolioPerformance.daysWithoutSnapshot', { count: missingDays })] : []),
      ],
      fields: [
        {
          key: 'change',
          label: t('reports.portfolioPerformance.change'),
          value: figures.change === null ? amount(null, changeUnknown) : (
            <View style={styles.change}>
              <Text variant="amount">{signedMoney(figures.change)}</Text>
              <ReportTrend percentage={figures.changePercent} value={figures.change} />
            </View>
          ),
        },
        {
          key: 'endValue',
          label: t('reports.portfolioPerformance.endValue'),
          value: figures.endValue === null ? amount(null, changeUnknown) : <Amount currency={currencyCode} locale={locale} size="amountLarge" value={figures.endValue} />,
        },
        { key: 'startValue', label: t('reports.portfolioPerformance.startValue'), value: amount(figures.startValue) },
        { key: 'netContributions', label: t('reports.portfolioPerformance.netContributions'), value: amount(figures.netContributions, noRate) },
        { key: 'dividends', label: t('reports.portfolioPerformance.dividends'), value: amount(figures.dividends, noRate) },
        ...(withReturns && !total ? [
          { key: 'timeWeighted', label: t('portfolioSections.timeWeighted'), value: returnCell(figures.timeWeightedReturn, returnsUnknown) },
          { key: 'moneyWeighted', label: t('portfolioSections.moneyWeighted'), value: returnCell(figures.moneyWeightedReturn, returnsUnknown, figures.moneyWeightedReturnAnnualized) },
        ] : []),
      ],
    }
  }

  let content: React.ReactNode
  if (state.status === 'loading') {
    content = <ReportSectionLoading label={t('reports.portfolioPerformance.loading')} />
  } else if (state.status === 'error' || state.status === 'invalid-response') {
    content = <ReportSectionFailure invalid={state.status === 'invalid-response'} onRetry={onRefresh} />
  } else if (state.report.rows.length === 0) {
    content = <ReportEmptyState description={t('reports.portfolioPerformance.emptyMessage')} icon="trending-up" title={t('reports.portfolioPerformance.emptyTitle')} />
  } else {
    const { rows, totals, hasPeriodReturns } = state.report
    const totalFigures: Figures & PortfolioPerformanceTotals = { name: t('reports.portfolioPerformance.total'), ...totals, timeWeightedReturn: null, moneyWeightedReturn: null }
    content = (
      <View style={styles.stack}>
        <ReportCardRows
          rows={[
            ...rows.map((row) => toRow(row.portfolioKey, row, hasPeriodReturns)),
            ...(rows.length > 1 ? [toRow('__total__', totalFigures, hasPeriodReturns, true)] : []),
          ]}
        />
        {hasPeriodReturns ? (
          <View style={styles.notes} testID="portfolio-performance-returns-notes">
            <Text tone="muted" variant="label">{labelValue(t('portfolioSections.timeWeighted'), t('portfolioSections.timeWeightedHelp'), locale)}</Text>
            <Text tone="muted" variant="label">{labelValue(t('portfolioSections.moneyWeighted'), t('portfolioSections.moneyWeightedHelp'), locale)}</Text>
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <ReportSection
      action={state.status === 'loading' || state.status === 'error' || state.status === 'invalid-response' ? undefined : <ReportExportButton onExport={onExport} status={exportState.status} />}
      description={t('reports.portfolioPerformance.subtitle')}
      testID="portfolio-performance-report"
      title={t('reports.portfolioPerformance.title')}
    >
      {content}
    </ReportSection>
  )
}

export function PortfolioPerformanceReportScreen({ state, preset, currencyCode, exportState, onSelectPreset, onExport, onRefresh, onBack, memberFilter }: PortfolioPerformanceReportScreenProps) {
  if (state.status === 'access-transition') return null
  const controls = (
    <View style={styles.controls}>
      <ReportFiltersBar onSelectPreset={onSelectPreset} preset={preset} />
      {memberFilter ? (
        <View style={styles.memberFilter}>
          <MemberFilterButton model={memberFilter.model} onChange={memberFilter.onChange} value={memberFilter.value} />
        </View>
      ) : null}
    </View>
  )
  return (
    <ReportStandalonePage
      controls={controls}
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={Boolean(state.status === 'loaded' && state.refreshing)}
    >
      <PortfolioPerformanceReportBody currencyCode={currencyCode} exportState={exportState} onExport={onExport} onRefresh={onRefresh} state={state} />
    </ReportStandalonePage>
  )
}

const styles = StyleSheet.create({
  controls: { gap: themeTokens.spacing[2] },
  // The member filter sits under the period, at the start of the row, sized to its label.
  memberFilter: { flexDirection: 'row' },
  change: { alignItems: 'flex-start', gap: themeTokens.spacing[1] },
  stack: { gap: themeTokens.spacing[3] },
  notes: { gap: themeTokens.spacing[1] },
})
