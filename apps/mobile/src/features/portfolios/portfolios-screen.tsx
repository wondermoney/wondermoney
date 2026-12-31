import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { IconButton } from '@/components/ui/icon-button'
import { PageHeader } from '@/components/ui/page-header'
import { PreviewCard } from '@/components/ui/preview-card'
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
import { PORTFOLIO_PERFORMANCE_PERIODS, type PortfolioAllocationDto, type PortfolioCalendarDto, type PortfolioMetricsDto, type PortfolioPerformancePeriod } from './portfolios-contract'
import type { HoldingViewModel, PortfolioOverviewViewModel } from './portfolios-view-model'
import { ClosedPositionsSection, RealizedGainsSection } from './realized-gains-sections'
import { UpcomingDividendsSection } from './upcoming-dividends-section'
import type { PortfolioResourceState } from './use-portfolio-resource'
import type { RealizedGainsModel } from './use-realized-gains'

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
  calendar: PortfolioResourceState<PortfolioCalendarDto>
  /** False when the server has no source of dividends, so its empty calendar means nothing. */
  dividendsAvailable: boolean
  onRetryCalendar?: () => void
  gains: RealizedGainsModel
}>

const idleSections: PortfolioOverviewSections = {
  metrics: { status: 'loading' },
  performance: { status: 'loading' },
  allocation: { status: 'loading' },
  dividends: { status: 'loading' },
  holdings: { status: 'loading' },
  calendar: { status: 'loading' },
  dividendsAvailable: true,
  gains: { lifetime: { status: 'loading' }, selected: { status: 'loading' }, years: [], year: null, outdated: false, onSelectYear: () => undefined, onRetry: () => undefined },
}

export type PortfoliosScreenProps = {
  state: PortfoliosViewState
  sections?: PortfolioOverviewSections
  period?: PortfolioPerformancePeriod
  onSelectPeriod?: (period: PortfolioPerformancePeriod) => void
  /** Absent for someone who can only read, as is `onAddTransaction`. */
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
 * Holdings, Portfolios, Dividends (when there are any), Coming up, the benchmark, Return and risk,
 * and what the sales made with the positions they closed (when there are any). The member filter and
 * the Add transaction action sit with the title. The menu holds the period and Create portfolio.
 * Web's exports of the sales (CSV and tax review) are not built here.
 */
export function PortfoliosScreen({ state, sections = idleSections, period = 'YTD', onSelectPeriod = () => undefined, onCreatePortfolio, onAddTransaction, onOpenHolding = () => undefined, onRefresh, onLogout, onSelectPortfolio, memberFilter }: PortfoliosScreenProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [picker, setPicker] = useState<'period' | 'add' | 'more' | null>(null)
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
            <View style={styles.empty}>
              <View style={styles.emptyCopy}>
                <Text variant="subheading">{t('portfolios.emptyTitle')}</Text>
                <Text tone="muted" variant="meta">{t('portfolios.empty')}</Text>
              </View>
              {onCreatePortfolio ? <Button block icon="plus" label={t('portfolios.create')} onPress={onCreatePortfolio} variant="primary" /> : null}
              <PreviewCard title={t('portfolios.previewValue')}>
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
              </PreviewCard>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }

  const periodLabel = t(`portfolios.periods.${period}`)
  const periodOptions = PORTFOLIO_PERFORMANCE_PERIODS.map((value) => ({ value, label: t(`portfolios.periods.${value}`) }))
  // The member filter changes which balances are shown, never where a transaction can go.
  const targets = data.transactionTargets ?? data.portfolios
  const addTransaction = () => {
    if (targets.length === 1) onAddTransaction?.(targets[0]!.id)
    else setPicker('add')
  }
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={refresh}>
        <View style={styles.page}>
          <View style={styles.lead}>
            <PageHeader
              action={<IconButton accessibilityLabel={t('common.moreActions')} icon="more-horizontal" onPress={() => setPicker('more')} testID="portfolio-more" />}
              primaryAction={targets.length > 0
                ? onAddTransaction ? <Button icon="plus" label={t('portfolios.addTransaction')} onPress={addTransaction} testID="portfolio-add" /> : null
                : onCreatePortfolio ? <Button icon="plus" label={t('portfolios.create')} onPress={onCreatePortfolio} /> : null}
              actions={memberFilter ? <MemberFilterButton model={memberFilter.model} onChange={memberFilter.onChange} value={memberFilter.value} /> : null}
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
          <UpcomingDividendsSection onRetry={sections.onRetryCalendar} available={sections.dividendsAvailable} calendar={sections.calendar} holdings={sections.holdings.status === 'loaded' ? sections.holdings.data : undefined} locale={locale} />
          <PortfolioBenchmarkChart palette={palette} state={sections.performance} />
          <PortfolioReturnsSection figures={data} locale={locale} metrics={sections.metrics} periodLabel={periodLabel} />
          <RealizedGainsSection gains={sections.gains} locale={locale} showPortfolio />
          <ClosedPositionsSection gains={sections.gains.lifetime} locale={locale} />
        </View>
      </ScrollView>
      <OptionSheet
        mode={picker === 'period' ? 'choice' : 'menu'}
        onClose={() => setPicker(null)}
        onSelect={(value) => {
          if (value === 'create') onCreatePortfolio?.()
          else if (value === 'period') setPicker('period')
          else onSelectPeriod(value)
        }}
        options={picker === 'period' ? periodOptions : [
          { value: 'period' as const, label: `${t('portfolios.period')}, ${periodLabel}` },
          ...(targets.length > 0 && onCreatePortfolio ? [{ value: 'create' as const, label: t('portfolios.create') }] : []),
        ]}
        title={picker === 'period' ? t('portfolios.period') : t('common.moreActions')}
        value={picker === 'period' ? period : undefined}
        visible={picker === 'period' || picker === 'more'}
      />
      <OptionSheet
        mode="menu"
        onClose={() => setPicker(null)}
        onSelect={(id) => onAddTransaction?.(id)}
        options={targets.map(({ id, name }) => ({ value: id, label: name }))}
        title={t('portfolios.addTransaction')}
        visible={picker === 'add'}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  lead: { gap: themeTokens.layout.blockGap },
  banner: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4] },
  empty: { gap: themeTokens.spacing[6] },
  emptyCopy: { gap: themeTokens.spacing[2] },
  previewMetrics: { flexDirection: 'row', gap: themeTokens.spacing[4] },
  allocationBar: { height: 8, flexDirection: 'row', overflow: 'hidden', borderRadius: themeTokens.radius.sm, gap: 1 },
  allocationSegment: { height: '100%' },
  previewRows: { gap: themeTokens.spacing[2] },
  previewRow: { flexDirection: 'row', justifyContent: 'space-between' },
})
