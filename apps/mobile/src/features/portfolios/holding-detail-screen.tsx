import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { Stat, StatList, StatValue } from '@/components/ui/stat'
import { Text as UiText } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney, useFormatQuantity } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { translateAssetType } from './asset-type'
import { FeeConversionNotice } from './fee-conversion-notice'
import type { PortfolioActivityRow } from './portfolio-activity-view-model'
import { PortfolioFailure, PortfolioLoading } from './portfolio-screen-parts'
import { points } from './portfolio-sections'
import type { HoldingTotalsDto } from './portfolios-contract'
import type { HoldingViewModel } from './portfolios-view-model'
import { formatTradeDate } from './trade-date'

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
}

export function HoldingDetailScreen({ state, onBack, onRefresh, onRetryActivity, onRetryTotals, onLogout, onLoadMoreActivity }: HoldingDetailScreenProps) {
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
  const percent = (value: number | null) => value === null ? t('holdingDetail.unavailable') : formatPercentagePoints(value, locale, { maximumFractionDigits: 1 })

  const value = (text: string, available: boolean) => <StatValue tone={available ? 'default' : 'muted'}>{text}</StatValue>
  const gainText = holding.gain === null ? t('holdingDetail.unavailable') : `${holding.gain > 0 ? '+' : ''}${money(holding.gain)} · ${percent(holding.gainPercent)}`
  const realizedGain = holding.realizedGain ?? null
  const realizedCell = realizedGain === null
    ? []
    : [{ key: 'realized', label: t('holdingDetail.realizedGain'), text: `${realizedGain > 0 ? '+' : ''}${money(realizedGain)}`, available: true }]
  const cells: { key: string; label: string; text: string; available: boolean; helper?: string }[] = [
    { key: 'gain', label: t('holdingDetail.gainLoss'), text: gainText, available: holding.gain !== null },
    // Lifetime, so shown even at 0; hidden only when the server has no figure for it.
    ...realizedCell,
    { key: 'weight', label: t('holdingDetail.portfolioWeight'), text: holding.allocation === null ? t('holdingDetail.unavailable') : points(holding.allocation, locale), available: holding.allocation !== null },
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
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <BackControl fallback="/portfolio" onPress={onBack} label={t('holdingDetail.back')} />
            <ObjectHeader
              descriptor={`${holding.name} · ${translateAssetType(holding.type, t)}`}
              leading={<EntityMark {...assetMark(holding.symbol, holding.logoUrl)} />}
              title={holding.symbol}
              figure={(
                <View style={styles.figure}>
                  <HeadlineFigure
                    accessibilityLabel={`${t('holdingDetail.currentValue')}, ${money(holding.currentValue)}`}
                    currency={holding.currency}
                    label={t('holdingDetail.currentValue')}
                    labelTone="muted"
                    locale={locale}
                    size="md"
                    value={holding.currentValue}
                  />
                </View>
              )}
            />
          </View>

          {holding.isInvalid ? (
            <View style={[styles.notice, { borderColor: palette.destructiveText }]}>
              <UiText variant="meta">{t('holdingDetail.invalidHolding')}</UiText>
            </View>
          ) : null}

          <View>
            <StatList>
              {cells.map((cell) => (
                <View accessible accessibilityLabel={[cell.label, cell.text, cell.helper].filter(Boolean).join(', ')} key={cell.key}>
                  <Stat helper={cell.helper} label={cell.label} locale={locale} valueNode={value(cell.text, cell.available)} />
                </View>
              ))}
            </StatList>
            {holding.feeConversionIncomplete ? <FeeConversionNotice scope="holding" palette={palette} /> : null}
            {/* One note: the open position's, else its sales' (the same trades would be counted twice). */}
            <UnconvertedAmountsNote completeness={holding.gainsCompleteness ?? (holding.costCompleteness?.isComplete === false ? holding.costCompleteness : holding.realizedCompleteness)} testID="holding-cost-unconverted" />
          </View>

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
              <List divided>
                {activity.map((row) => <ActivityRow key={row.id} row={row} locale={locale} />)}
              </List>
            )}
            {state.activityLoadMoreError ? <UiText accessibilityRole="alert" tone="destructive" variant="meta">{t('portfolioActivity.loadMoreError')}</UiText> : null}
            {!state.activityUnavailable && state.activityHasMore && onLoadMoreActivity ? (
              <Button disabled={state.activityLoadingMore} label={state.activityLoadingMore ? t('portfolioActivity.loadingMore') : t('portfolioActivity.loadMore')} onPress={() => { void onLoadMoreActivity() }} size="sm" testID="holding-activity-load-more" variant="secondary" />
            ) : null}
          </Section>
        </View>
      </ScrollView>
    </SafeAreaView>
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
      <StatList>
        {cells.map((cell) => (
          <View accessible accessibilityLabel={`${cell.label}, ${cell.text}`} key={cell.key}>
            <Stat label={cell.label} locale={locale} valueNode={<StatValue tone={cell.value === 0 ? 'muted' : 'default'}>{cell.text}</StatValue>} />
          </View>
        ))}
      </StatList>
      <UnconvertedAmountsNote completeness={totals.completeness} testID="holding-totals-unconverted" />
    </View>
  )
}

function ActivityRow({ row, locale }: { row: PortfolioActivityRow; locale: string }) {
  const formatMoney = useFormatMoney()
  const formatQuantity = useFormatQuantity()
  const { t } = useTranslation()
  const date = row.timestamp ? formatTradeDate(row.timestamp, locale) : t('holdingDetail.unavailable')
  const amount = row.amount === null ? null : formatMoney(row.amount, row.currency
    ? { locale, currency: row.currency }
    : { locale, currency: null, minimumFractionDigits: 0, maximumFractionDigits: 8 })
  const label = row.itemType === 'STOCK_SPLIT'
    ? t('holdingDetail.stockSplit')
    : row.type
      ? t(`portfolioActivity.types.${row.type}`, { defaultValue: row.typeLabel ?? row.type })
      : t('holdingDetail.unavailable')
  const quantity = row.quantity === null ? null : t('portfolioActivity.quantityValue', { value: formatQuantity(row.quantity, { locale }) })
  return (
    <ListRow
      accessibilityLabel={`${label}, ${date}${amount ? `, ${amount}` : ''}`}
      density="comfortable"
      title={label}
      meta={[date]}
      figure={amount ? <UiText align="right" variant="amount">{amount}</UiText> : undefined}
      figureMeta={quantity ? <UiText align="right" tone="muted" variant="amountSmall">{quantity}</UiText> : undefined}
    />
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  // Space, not rules, between the figure, the position and the activity.
  page: { ...pageColumn, gap: themeTokens.spacing[10] },
  header: { gap: themeTokens.spacing[4] },
  figure: { marginTop: themeTokens.spacing[4] },
  notice: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4] },
})
