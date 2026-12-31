import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { BackBar } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark, portfolioMark } from '@/components/ui/entity-mark'
import { Icon } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { List, ListRow } from '@/components/ui/list-row'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { PortfolioDividendIncomeViewModel } from './portfolio-activity-view-model'
import { PortfolioBenchmarkChart, PortfolioPerformanceChart, type PortfolioPerformanceState } from './portfolio-performance-chart'
import { PortfolioFailure, PortfolioLoading } from './portfolio-screen-parts'
import { DividendIncomeSection, hasDividendIncome, PortfolioLead, PortfolioPositionsSection, PortfolioReturnsSection } from './portfolio-sections'
import { PORTFOLIO_PERFORMANCE_PERIODS, type PortfolioAllocationDto, type PortfolioPerformancePeriod } from './portfolios-contract'
import type { PortfolioDetailViewModel } from './portfolios-view-model'
import { ClosedPositionsSection, RealizedGainsSection } from './realized-gains-sections'
import { TargetAllocationSection } from './target-allocation-section'
import type { PortfolioResourceState } from './use-portfolio-resource'
import type { RealizedGainsModel } from './use-realized-gains'

export type PortfolioDividendIncomeSectionState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'loaded'; data: PortfolioDividendIncomeViewModel }

export type PortfolioDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not-found' }
  | { status: 'invalid-id' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: PortfolioDetailViewModel; refreshing?: boolean }
  | { status: 'refresh-error'; data: PortfolioDetailViewModel; refreshing?: boolean }

export type PortfolioDetailScreenProps = {
  state: PortfolioDetailViewState
  /** The value over the period, and the period every figure of the page covers. */
  performance: Readonly<{ state: PortfolioPerformanceState; period: PortfolioPerformancePeriod; onSelectPeriod: (period: PortfolioPerformancePeriod) => void }>
  dividendIncome?: PortfolioDividendIncomeSectionState
  allocation?: PortfolioResourceState<PortfolioAllocationDto>
  /** What its sales made or lost, shown after everything is sold too. */
  gains?: RealizedGainsModel
  onBack: () => void
  onOpenActivity: () => void
  /** Settings, import and add change the portfolio: each absent for someone who can only read. */
  onOpenSettings?: () => void
  onOpenImport?: () => void
  onOpenAddTransaction?: () => void
  onOpenHolding?: (assetId: number) => void
  onRefresh: () => void | Promise<void>
  onLogout: () => void | Promise<void>
}

/**
 * Web's portfolio page (`[portfolioId]/portfolio-client.tsx`), laid out for a phone: the
 * portfolio's mark and name with the period and a ⋮ (Portfolio settings, Import transactions),
 * then the same lead, Holdings, benchmark, Return, Dividends, sales and closed positions as the
 * overview, for this portfolio alone, with its target allocation (edited in its settings), and its
 * activity as a row at the end. Adding a transaction is a title action.
 */
export function PortfolioDetailScreen({ state, performance, dividendIncome = { status: 'idle' }, allocation, gains, onBack, onOpenActivity, onOpenSettings, onOpenImport, onOpenAddTransaction, onOpenHolding = () => undefined, onRefresh, onLogout }: PortfolioDetailScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [menuOpen, setMenuOpen] = useState(false)
  const [periodOpen, setPeriodOpen] = useState(false)
  const periodLabel = t(`portfolios.periods.${performance.period}`)
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <PortfolioLoading label={t('portfolioDetail.loading')} palette={palette} onBack={onBack} backLabel={t('portfolioDetail.back')} />
  if (state.status === 'error' || state.status === 'not-found' || state.status === 'invalid-id' || state.status === 'invalid-response') {
    const key = state.status === 'not-found' ? 'notFound' : state.status === 'invalid-id' ? 'invalidId' : state.status === 'invalid-response' ? 'invalidResponse' : 'error'
    return <PortfolioFailure title={t(`portfolioDetail.${key}.title`)} message={t(`portfolioDetail.${key}.message`)} retryLabel={t('common.retry')} signOutLabel={t('common.signOut')} backLabel={t('portfolioDetail.back')} onRetry={onRefresh} onSignOut={onLogout} onBack={onBack} canRetry={state.status === 'error' || state.status === 'invalid-response'} palette={palette} />
  }

  const { data } = state
  const noHoldings = data.holdings.length === 0
  const runMenu = (value: 'settings' | 'import') => (value === 'settings' ? onOpenSettings?.() : onOpenImport?.())
  const menu = [
    ...(onOpenSettings ? [{ value: 'settings' as const, label: t('portfolioDetail.settings') }] : []),
    ...(onOpenImport ? [{ value: 'import' as const, label: t('portfolioDetail.import') }] : []),
  ]
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <BackBar fallback="/portfolio" onPress={onBack} label={t('portfolioDetail.back')} />
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <ObjectHeader
              primaryAction={onOpenAddTransaction ? <Button icon="plus" label={t('portfolioDetail.addTransaction')} onPress={onOpenAddTransaction} testID="portfolio-detail-add" /> : null}
              title={data.name}
              descriptor={data.description ?? undefined}
              leading={<EntityMark {...portfolioMark()} />}
              action={(
                <View style={styles.headerActions}>
                  {noHoldings ? null : <IconButton accessibilityLabel={`${t('portfolios.period')}, ${periodLabel}`} icon="calendar" onPress={() => setPeriodOpen(true)} testID="portfolio-period" />}
                  {menu.length > 0 ? <IconButton accessibilityLabel={t('portfolioSections.more')} icon="more-horizontal" onPress={() => setMenuOpen(true)} testID="portfolio-detail-more" /> : null}
                </View>
              )}
            />
            {noHoldings ? null : <PortfolioLead chart={<PortfolioPerformanceChart currency={data.currency} palette={palette} state={performance.state} />} figures={data} locale={locale} />}
          </View>
          {state.status === 'refresh-error' ? (
            <View style={[styles.banner, { borderColor: palette.border, backgroundColor: palette.muted }]}>
              <Text accessibilityRole="alert" variant="meta">{t('portfolioDetail.stale')}</Text>
              <Button label={t('common.retry')} onPress={onRefresh} size="sm" variant="secondary" />
            </View>
          ) : null}

          {noHoldings ? (
            // Web's dashed empty block: what to do next, and the one action that does it.
            <View style={[styles.empty, { borderColor: palette.border, backgroundColor: palette.card }]}>
              <Text variant="bodyStrong">{t('portfolioSections.emptyTitle')}</Text>
              {onOpenAddTransaction ? (
                <>
                  <Text style={styles.centeredText} tone="muted" variant="meta">{t('portfolioSections.emptyDescription')}</Text>
                  <Button icon="plus" label={t('portfolioDetail.addTransaction')} onPress={onOpenAddTransaction} variant="primary" />
                </>
              ) : null}
            </View>
          ) : (
            <>
              <PortfolioPositionsSection allocation={allocation} holdings={{ status: 'loaded', data: data.holdings }} locale={locale} onOpen={(holding) => onOpenHolding(holding.id)} />
              <PortfolioBenchmarkChart state={performance.state} palette={palette} />
              <PortfolioReturnsSection figures={data} locale={locale} periodLabel={periodLabel} />
              {allocation ? <TargetAllocationSection allocation={allocation} hasTarget={Boolean(data.targetAllocation)} locale={locale} onEdit={onOpenSettings} /> : null}
              {dividendIncome.status === 'loaded' && hasDividendIncome(dividendIncome.data) ? <DividendIncomeSection data={dividendIncome.data} holdings={data.holdings} locale={locale} /> : null}
            </>
          )}

          {gains ? <RealizedGainsSection gains={gains} locale={locale} showPortfolio={false} /> : null}
          {gains ? <ClosedPositionsSection gains={gains.lifetime} locale={locale} /> : null}

          {/* The portfolio's own ledger, one row at the end; web reaches it from its transactions route. */}
          <List divided testID="portfolio-secondary-actions">
            <ListRow density="comfortable" title={t('portfolioDetail.activity')} onPress={onOpenActivity} figure={<Icon color={palette.mutedForeground} name="chevron-right" size={16} />} />
          </List>
        </View>
      </ScrollView>
      <OptionSheet
        onClose={() => setPeriodOpen(false)}
        onSelect={performance.onSelectPeriod}
        options={PORTFOLIO_PERFORMANCE_PERIODS.map((value) => ({ value, label: t(`portfolios.periods.${value}`) }))}
        title={t('portfolios.period')}
        value={performance.period}
        visible={periodOpen}
      />
      {/* Settings and import sit behind the title row's overflow; add is labelled beside the menu. */}
      <OptionSheet
        mode="menu"
        onClose={() => setMenuOpen(false)}
        onSelect={runMenu}
        options={menu}
        title={t('portfolioSections.more')}
        visible={menuOpen}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  header: { gap: themeTokens.layout.blockGap },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  banner: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3], alignItems: 'flex-start' },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: themeTokens.radius.lg, paddingVertical: themeTokens.spacing[12], paddingHorizontal: themeTokens.spacing[6], alignItems: 'center', gap: themeTokens.spacing[4] },
  centeredText: { textAlign: 'center' },
})
