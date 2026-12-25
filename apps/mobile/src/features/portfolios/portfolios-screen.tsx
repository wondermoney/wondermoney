import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { pageColumn } from '@/components/ui/content-column'
import { FLOATING_ACTION_SIZE, FloatingActionButton } from '@/components/ui/floating-action-button'
import { IconButton } from '@/components/ui/icon-button'
import { PageHeader } from '@/components/ui/page-header'
import { PreviewLabel } from '@/components/ui/preview-label'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { HouseholdMembersModel, MemberFilter } from '@/features/household/member-attribution'
import { MemberFilterButton } from '@/features/household/member-filter-control'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { PortfolioBenchmarkChart, PortfolioPerformanceChart, type PortfolioPerformanceState } from './portfolio-performance-chart'
import { Metric, PortfolioFailure, PortfolioLoading } from './portfolio-screen-parts'
import { DividendIncomeSection, type DividendIncomeData, hasDividendIncome, PortfolioBreakdownSection, PortfolioLead, PortfolioPositionsSection, PortfolioReturnsSection } from './portfolio-sections'
import { PORTFOLIO_PERFORMANCE_PERIODS, type PortfolioAllocationDto, type PortfolioMetricsDto, type PortfolioPerformancePeriod } from './portfolios-contract'
import type { HoldingViewModel, PortfolioOverviewViewModel } from './portfolios-view-model'
import type { PortfolioResourceState } from './use-portfolio-resource'

export type PortfoliosViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: PortfolioOverviewViewModel; refreshing?: boolean }
  | { status: 'refresh-error'; data: PortfolioOverviewViewModel; refreshing?: boolean }

/** The sections below the summary, each loading on its own (web fetches them in parallel). */
export type PortfolioOverviewSections = Readonly<{
  metrics: PortfolioResourceState<PortfolioMetricsDto>
  performance: PortfolioPerformanceState
  allocation: PortfolioResourceState<PortfolioAllocationDto>
  dividends: PortfolioResourceState<DividendIncomeData>
  holdings: PortfolioResourceState<readonly HoldingViewModel[]>
}>

const idleSections: PortfolioOverviewSections = {
  metrics: { status: 'loading' },
  performance: { status: 'loading' },
  allocation: { status: 'loading' },
  dividends: { status: 'loading' },
  holdings: { status: 'loading' },
}

export type PortfoliosScreenProps = {
  state: PortfoliosViewState
  sections?: PortfolioOverviewSections
  period?: PortfolioPerformancePeriod
  onSelectPeriod?: (period: PortfolioPerformancePeriod) => void
  onCreatePortfolio?: () => void
  /** Opens the add-transaction flow for the chosen portfolio (web's modal asks which one). */
  onAddTransaction?: (portfolioId: number) => void
  onOpenHolding?: (holding: HoldingViewModel) => void
  onRefresh: () => void | Promise<void>
  onLogout: () => void | Promise<void>
  onSelectPortfolio: (id: number) => void
  /**
   * The tab's member filter, beside the period on the title row: every figure and section
   * keeps the portfolios the chosen member owns, a former member's under Shared. Omitted in a
   * household of one.
   */
  memberFilter?: Readonly<{ model: HouseholdMembersModel; value: MemberFilter; onChange: (value: MemberFilter) => void }>
}

const previewHoldings = [
  { symbol: 'AAPL', allocation: 35 },
  { symbol: 'MSFT', allocation: 28 },
  { symbol: 'VWCE', allocation: 22 },
  { symbol: 'GOOGL', allocation: 15 },
] as const

/**
 * Web's Portfolio overview (`app/[locale]/(full-layout)/portfolio/page.tsx`), laid out for a phone:
 * what the investments are worth, what they have made and the value over the period, then
 * Holdings, Portfolios, Dividends (when there are any), the benchmark, and Return and risk. The member filter and
 * the period sit on the title row; the floating "+" holds Add transaction and Create portfolio.
 * Web's calendar and realized gains are not built here.
 */
export function PortfoliosScreen({ state, sections = idleSections, period = 'YTD', onSelectPeriod = () => undefined, onCreatePortfolio = () => undefined, onAddTransaction = () => undefined, onOpenHolding = () => undefined, onRefresh, onLogout, onSelectPortfolio, memberFilter }: PortfoliosScreenProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [picker, setPicker] = useState<'period' | 'add' | null>(null)
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <PortfolioLoading label={t('portfolios.loading')} palette={palette} />
  if (state.status === 'error' || state.status === 'invalid-response') {
    const invalid = state.status === 'invalid-response'
    return <PortfolioFailure title={t(invalid ? 'portfolios.invalidTitle' : 'portfolios.errorTitle')} message={t(invalid ? 'portfolios.invalidMessage' : 'portfolios.errorMessage')} retryLabel={t('common.retry')} signOutLabel={t('common.signOut')} onRetry={onRefresh} onSignOut={onLogout} palette={palette} />
  }

  const { data } = state
  const refresh = <RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />

  // The first-portfolio prompt is for a household with none; a member with none sees empty figures.
  if (!(data.householdHasPortfolios ?? data.portfolioCount > 0)) {
    const money = (value: number) => formatMoney(value, { locale, currency: data.currency })
    const percent = (value: number) => formatPercentagePoints(value, locale, { maximumFractionDigits: 1 })
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
        <ScrollView contentContainerStyle={styles.content} refreshControl={refresh}>
          <View style={styles.page}>
            <PageHeader title={t('navigation.portfolio')} />
            <Card density="standalone" style={styles.empty}>
              <View style={styles.emptyHeader}>
                <View style={styles.emptyCopy}>
                  <Text variant="subheading">{t('portfolios.emptyTitle')}</Text>
                  <Text tone="muted" variant="meta">{t('portfolios.empty')}</Text>
                </View>
                <PreviewLabel />
              </View>
              {/* Background-step, not a second border — the card already has one (No-Nesting rule). */}
              <View style={[styles.preview, { backgroundColor: palette.muted }]}>
                <Text tone="muted" variant="meta">{t('portfolios.previewValue')}</Text>
                <Text variant="figure">{money(24680.5)}</Text>
                <View style={styles.previewMetrics}>
                  <Metric label={t('portfolios.gainLoss')} value={money(1840)} palette={palette} tone="positive" />
                  <Metric label={t('portfolios.ytdReturn')} value={percent(12.4)} palette={palette} tone="positive" />
                </View>
                <Text tone="muted" variant="meta">{t('portfolios.previewAllocation')}</Text>
                <View accessibilityLabel={t('portfolios.previewAllocation')} style={styles.allocationBar}>
                  {previewHoldings.map((holding) => <View key={holding.symbol} style={[styles.allocationSegment, { flex: holding.allocation, backgroundColor: palette.primary }]} />)}
                </View>
                <View style={styles.previewRows}>{previewHoldings.slice(0, 3).map((holding) => <View key={holding.symbol} style={styles.previewRow}><Text variant="metaStrong">{holding.symbol}</Text><Text tone="muted" variant="amount">{percent(holding.allocation)}</Text></View>)}</View>
              </View>
              <Button block icon="plus" label={t('portfolios.create')} onPress={onCreatePortfolio} variant="primary" />
            </Card>
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }

  const periodLabel = t(`portfolios.periods.${period}`)
  const periodOptions = PORTFOLIO_PERFORMANCE_PERIODS.map((value) => ({ value, label: t(`portfolios.periods.${value}`) }))
  // The one "+" lists both add actions. With several portfolios, "Add transaction" heads a
  // run of portfolio names, so the choice takes one sheet (a second sheet would open over
  // the first while it is still closing).
  // Every household portfolio takes a transaction, whoever the member filter names.
  const targets = data.transactionTargets ?? data.portfolios
  const addGroups = [
    targets.length === 1
      ? { options: [{ value: `transaction:${targets[0]!.id}`, label: t('portfolios.addTransaction') }] }
      : { label: t('portfolios.addTransaction'), options: targets.map((portfolio) => ({ value: `transaction:${portfolio.id}`, label: portfolio.name })) },
    { options: [{ value: 'create', label: t('portfolios.create') }] },
  ]
  const chooseAdd = (value: string) => {
    if (value === 'create') onCreatePortfolio()
    else onAddTransaction(Number(value.slice('transaction:'.length)))
  }

  return (
    <View style={styles.safeArea}>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={[styles.content, styles.contentUnderButton]} refreshControl={refresh}>
        <View style={styles.page}>
          <View style={styles.lead}>
            <PageHeader
              action={(
                <View style={styles.headerActions}>
                  {memberFilter ? <MemberFilterButton model={memberFilter.model} onChange={memberFilter.onChange} value={memberFilter.value} /> : null}
                  {/* What the chart and the returns cover. */}
                  <IconButton accessibilityLabel={`${t('portfolios.period')}, ${periodLabel}`} icon="calendar" onPress={() => setPicker('period')} testID="portfolio-period" />
                </View>
              )}
              title={t('navigation.portfolio')}
            />
            {state.status === 'refresh-error' ? <Text accessibilityRole="alert" style={[styles.banner, { borderColor: palette.border, backgroundColor: palette.muted }]} variant="meta">{t('portfolios.stale')}</Text> : null}
            <PortfolioLead
              chart={<PortfolioPerformanceChart currency={data.currency} palette={palette} state={sections.performance} />}
              count={data.portfolioCount}
              figures={data}
              locale={locale}
            />
          </View>

          <PortfolioPositionsSection allocation={sections.allocation} holdings={sections.holdings} locale={locale} onOpen={onOpenHolding} />
          <PortfolioBreakdownSection locale={locale} onSelect={onSelectPortfolio} portfolios={data.portfolios} />
          {sections.dividends.status === 'loaded' && hasDividendIncome(sections.dividends.data) ? (
            <DividendIncomeSection data={sections.dividends.data} holdings={sections.holdings.status === 'loaded' ? sections.holdings.data : undefined} locale={locale} />
          ) : null}
          <PortfolioBenchmarkChart palette={palette} state={sections.performance} />
          <PortfolioReturnsSection figures={data} locale={locale} metrics={sections.metrics} periodLabel={periodLabel} />
        </View>
      </ScrollView>
      <OptionSheet onClose={() => setPicker(null)} onSelect={onSelectPeriod} options={periodOptions} title={t('portfolios.period')} value={period} visible={picker === 'period'} />
      <OptionSheet groups={addGroups} mode="menu" onClose={() => setPicker(null)} onSelect={chooseAdd} title={t('portfolios.add')} visible={picker === 'add'} />
    </SafeAreaView>
    {/* The one "+" lists both add actions (Add transaction, Create portfolio). */}
    <FloatingActionButton aboveTabBar accessibilityLabel={t('portfolios.add')} onPress={() => setPicker('add')} testID="portfolio-add" />
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  contentUnderButton: { paddingBottom: FLOATING_ACTION_SIZE + themeTokens.spacing[8] },
  // Space, not rules, between the page's sections: 40pt and a 20/600 heading.
  page: { ...pageColumn, gap: themeTokens.spacing[10] },
  lead: { gap: themeTokens.spacing[6] },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1], marginRight: -11 },
  banner: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4] },
  empty: { gap: themeTokens.spacing[4] },
  emptyHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  emptyCopy: { flex: 1, gap: themeTokens.spacing[2] },
  preview: { borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3] },
  previewMetrics: { flexDirection: 'row', gap: themeTokens.spacing[4] },
  allocationBar: { height: 8, flexDirection: 'row', overflow: 'hidden', borderRadius: themeTokens.radius.sm, gap: 1 },
  allocationSegment: { height: '100%' },
  previewRows: { gap: themeTokens.spacing[2] },
  previewRow: { flexDirection: 'row', justifyContent: 'space-between' },
})
