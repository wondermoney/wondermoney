import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { RefreshControl, StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Notice } from '@/components/ui/notice'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { Text as UiText } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney, useFormatQuantity } from '@/lib/formatters/money-display'
import { roundHalfUp } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { translateAssetType } from './asset-type'
import { FeeConversionNotice } from './fee-conversion-notice'
import { ActivityRow, dayOf, type PortfolioTradeRef } from './portfolio-activity-screen'
import type { PortfolioActivityRow } from './portfolio-activity-view-model'
import { PortfolioFailure, PortfolioLoading } from './portfolio-screen-parts'
import { points } from './portfolio-sections'
import type { HoldingTotalsDto, PortfolioTransactionEditDraft } from './portfolios-contract'
import type { HoldingViewModel } from './portfolios-view-model'

export type HoldingDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not-found' }
  | { status: 'access-transition' }
  | { status: 'loaded'; holding: HoldingViewModel; activity: readonly PortfolioActivityRow[]; refreshing: boolean; activityLoading?: boolean; activityUnavailable?: boolean; activityHasMore?: boolean; activityLoadingMore?: boolean; activityLoadMoreError?: boolean; totals?: HoldingTotalsDto | null; totalsUnavailable?: boolean; totalsStale?: boolean }

export type HoldingDetailScreenProps = {
  state: HoldingDetailViewState
  onBack: () => void
  onRefresh: () => void | Promise<void>
  onRetryActivity?: () => void | Promise<unknown>
  onRetryTotals?: () => void | Promise<unknown>
  onLogout: () => void | Promise<void>
  /** Reads the asset's next page of activity while `activityHasMore`. */
  onLoadMoreActivity?: () => void | Promise<unknown>
  /** The holding's own portfolio, which a trade is edited and deleted in. */
  portfolioId?: number | null
  /** Absent for someone who can only read. */
  onDeleteTransaction?: (trade: PortfolioTradeRef) => Promise<void>
  onEditTransaction?: (trade: PortfolioTradeRef, draft: PortfolioTransactionEditDraft) => Promise<void>
  /** The security's price history (`HoldingPriceHistory`), for a holding that has market prices. */
  priceHistory?: React.ReactNode
}

export function HoldingDetailScreen({ state, onBack, onRefresh, onRetryActivity, onRetryTotals, onLogout, onLoadMoreActivity, portfolioId = null, onDeleteTransaction, onEditTransaction, priceHistory }: HoldingDetailScreenProps) {
  const formatMoney = useFormatMoney()
  const formatQuantity = useFormatQuantity()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <PortfolioLoading label={t('holdingDetail.loading')} palette={palette} onBack={onBack} backLabel={t('holdingDetail.back')} />
  if (state.status === 'error' || state.status === 'not-found') {
    const key = state.status === 'not-found' ? 'notFound' : 'error'
    return <PortfolioFailure title={t(`holdingDetail.${key}.title`)} message={t(`holdingDetail.${key}.message`)} retryLabel={t('common.retry')} signOutLabel={t('common.signOut')} backLabel={t('holdingDetail.back')} onRetry={onRefresh} onSignOut={onLogout} onBack={onBack} canRetry={state.status === 'error'} palette={palette} />
  }

  const { holding, activity } = state
  const money = (value: number | null) => value === null ? t('holdingDetail.unavailable') : `${formatMoney(value, { locale, currency: holding.currency })}`
  const unitPrice = (value: number | null) => value === null ? t('holdingDetail.unavailable') : formatMoney(value, { locale, currency: holding.currency, ...unitPriceDigits(value, holding.currency) })
  // Rounded before the formatters divide by 100: 4.85 / 100 is a little under 0.0485, and web's holding page formats the points undivided.
  const percent = (value: number) => formatPercentagePoints(roundHalfUp(value, 1), locale, { maximumFractionDigits: 1 })

  // What cost nothing has a gain, but not in percent.
  const gainText = holding.gain === null ? t('holdingDetail.unavailable') : `${holding.gain > 0 ? '+' : ''}${money(holding.gain)}${holding.gainPercent === null ? '' : ` · ${percent(holding.gainPercent)}`}`
  const realizedGain = holding.realizedGain ?? null
  const toneOf = (amount: number | null) => (amount === null ? 'muted' : amount > 0 ? 'success' : amount < 0 ? 'destructive' : 'default') as 'muted' | 'success' | 'destructive' | 'default'
  const leads = [
    { key: 'gain', label: t('holdingDetail.gainLoss'), text: gainText, tone: toneOf(holding.gain) },
    // Lifetime, so shown even at 0; hidden only when the server has no figure for it.
    ...(realizedGain === null ? [] : [{ key: 'realized', label: t('holdingDetail.realizedGain'), text: `${realizedGain > 0 ? '+' : ''}${money(realizedGain)}`, tone: toneOf(realizedGain) }]),
  ]
  const cells: { key: string; label: string; text: string; available: boolean; helper?: string }[] = [
    { key: 'weight', label: t('holdingDetail.portfolioWeight'), text: holding.allocation === null ? t('holdingDetail.unavailable') : points(roundHalfUp(holding.allocation, 1), locale), available: holding.allocation !== null },
    { key: 'quantity', label: t('holdingDetail.quantity'), text: formatQuantity(holding.quantity, { locale, maximumFractionDigits: 6 }), available: true },
    {
      key: 'price', label: t('holdingDetail.currentPrice'), text: unitPrice(holding.currentPrice), available: holding.currentPrice !== null,
      helper: holding.currentPrice === null
        ? (holding.symbolUnrecognised === true ? t('holdingDetail.symbolUnrecognised') : undefined)
        : (holding.priceStale === true ? t('holdingDetail.priceStale') : undefined),
    },
    { key: 'average', label: t('holdingDetail.averageBuyPrice'), text: unitPrice(holding.averageBuyPrice), available: holding.averageBuyPrice !== null },
  ]

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <BackControl fallback="/portfolio" onPress={onBack} label={t('holdingDetail.back')} />
            <ObjectHeader
              descriptor={`${holding.name} · ${translateAssetType(holding.type, t)}`}
              leading={<EntityMark {...assetMark(holding.symbol, holding.logoUrl)} />}
              title={holding.symbol}
            />
          </View>
          <View style={styles.lead}>
            <HeadlineFigure
              accessibilityLabel={`${t('holdingDetail.currentValue')}, ${money(holding.currentValue)}`}
              currency={holding.currency}
              label={t('holdingDetail.currentValue')}
              labelBelow
              locale={locale}
              value={holding.currentValue}
            />
            <LeadStats>
              {leads.map(({ key, label, text, tone }) => <LeadStat key={key} label={label} text={text} tone={tone} />)}
            </LeadStats>
          </View>

          {holding.isInvalid ? (
            <View style={[styles.notice, { borderColor: palette.destructiveText }]}>
              <UiText variant="meta">{t('holdingDetail.invalidHolding')}</UiText>
            </View>
          ) : null}

          <View>
            {cells.map((cell, index) => <FactRow available={cell.available} helper={cell.helper} key={cell.key} label={cell.label} separated={index > 0} text={cell.text} />)}
            {holding.feeConversionIncomplete ? <FeeConversionNotice scope="holding" palette={palette} /> : null}
            {/* One note: the open position's, else its sales' (the same trades would be counted twice). */}
            <UnconvertedAmountsNote completeness={holding.gainsCompleteness ?? (holding.costCompleteness?.isComplete === false ? holding.costCompleteness : holding.realizedCompleteness)} testID="holding-cost-unconverted" />
          </View>

          {priceHistory}

          <Section title={t('holdingDetail.activity')} variant="open">
            {state.totals ? <HoldingTotalsStats totals={state.totals} locale={locale} /> : null}
            {state.totalsUnavailable || state.totalsStale ? (
              <Notice action={onRetryTotals ? <Button label={t('common.retry')} onPress={() => { void onRetryTotals() }} size="sm" variant="outline" /> : null} message={t(state.totalsStale ? 'holdingDetail.totalsStale' : 'holdingDetail.totalsError')} />
            ) : null}
            {state.activityLoading ? (
              <UiText accessibilityRole="progressbar" tone="muted" variant="meta">{t('portfolioActivity.loading')}</UiText>
            ) : state.activityUnavailable ? (
              <View>
                <UiText accessibilityRole="alert" tone="destructive" variant="meta">{t('portfolioActivity.error.title')}</UiText>
                {onRetryActivity ? <Button label={t('common.retry')} onPress={() => { void onRetryActivity() }} size="sm" variant="secondary" /> : null}
              </View>
            ) : activity.length === 0 ? (
              <UiText tone="muted" variant="meta">{t('holdingDetail.emptyActivity')}</UiText>
            ) : (
              <View>
                {activity.map((row, index) => <ActivityRow dayStart={index === 0 || dayOf(activity[index - 1]!) !== dayOf(row)} inHolding key={row.id} locale={locale} onDelete={onDeleteTransaction} onEdit={onEditTransaction} palette={palette} portfolioId={portfolioId} row={row} separated={index > 0} />)}
              </View>
            )}
            {state.activityLoadMoreError ? <UiText accessibilityRole="alert" tone="destructive" variant="meta">{t('portfolioActivity.loadMoreError')}</UiText> : null}
            {!state.activityUnavailable && state.activityHasMore && onLoadMoreActivity ? (
              <Button disabled={state.activityLoadingMore} label={state.activityLoadingMore ? t('portfolioActivity.loadingMore') : t('portfolioActivity.loadMore')} onPress={() => { void onLoadMoreActivity() }} size="sm" testID="holding-activity-load-more" variant="secondary" />
            ) : null}
          </Section>
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/** One figure of the position: its label left, the value right, read as one. */
function FactRow({ label, text, helper, available, separated }: { label: string; text: string; helper?: string; available: boolean; separated: boolean }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={[label, text, helper].filter(Boolean).join(', ')} style={[styles.fact, separated && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      <UiText style={styles.factLabel} tone="muted" variant="meta">{label}</UiText>
      <View style={styles.factValue}>
        <UiText align="right" tone={available ? 'default' : 'muted'} variant="amount">{text}</UiText>
        {helper ? <UiText align="right" tone="muted" variant="label">{helper}</UiText> : null}
      </View>
    </View>
  )
}

/** What the holding's trades add up to, summed by the API in the viewer's currency. */
function HoldingTotalsStats({ totals, locale }: { totals: HoldingTotalsDto; locale: string }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const cells = [
    { key: 'bought', label: t('holdingDetail.totalBought'), value: totals.totalBought },
    { key: 'sold', label: t('holdingDetail.totalSold'), value: totals.totalSold },
    { key: 'net', label: t('holdingDetail.netInvested'), value: totals.netInvested },
    { key: 'dividends', label: t('holdingDetail.dividendsReceived'), value: totals.dividendsReceived },
  ].map((cell) => ({ ...cell, text: formatMoney(cell.value, { locale, currency: totals.currencyCode }) }))
  return (
    <View>
      {cells.map((cell, index) => <FactRow available={cell.value !== 0} key={cell.key} label={cell.label} separated={index > 0} text={cell.text} />)}
      <UnconvertedAmountsNote completeness={totals.completeness} testID="holding-totals-unconverted" />
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  // Space, not rules, between the figure, the position and the activity.
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  header: { gap: themeTokens.spacing[4] },
  lead: { gap: themeTokens.spacing[6], marginTop: -themeTokens.spacing[4] },
  fact: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: themeTokens.spacing[4], rowGap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[3] },
  factLabel: { flexShrink: 1 },
  factValue: { flexShrink: 1, alignItems: 'flex-end', gap: 2 },
  notice: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4] },
})
