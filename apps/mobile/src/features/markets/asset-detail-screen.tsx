import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Notice } from '@/components/ui/notice'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { AssetPriceChart, type AssetPriceChartProps } from './asset-price-chart'
import { CompanyProfileSection } from './company-profile-section'
import type { CompanyInformationDto } from './markets-contract'
import { formatAsOfTimestamp, formatCloseDate, signPrefix, type LastClose, type QuoteViewModel } from './markets-view-model'
import { MarketsFailure, MarketsLoading, marketsStyles } from './markets-screen-parts'
import { TickerEarningsPanel, type TickerEarningsState } from './ticker-earnings-panel'
import { TickerFinancialsPanel, type TickerFinancialsState } from './ticker-financials-panel'
import { TickerFundamentalsPanel, type TickerFundamentalsState } from './ticker-fundamentals-panel'

export type AssetDetailViewState =
  | { status: 'invalid-id' }
  | { status: 'access-transition' }
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'invalid-response' }
  | { status: 'error' }
  | { status: 'loaded'; data: QuoteViewModel }
  | { status: 'refresh-error'; data: QuoteViewModel }

/**
 * Orthogonal to `AssetDetailViewState` on purpose: the
 * watchlist membership `GET` and the quote `GET` are independent requests,
 * so a still-loading or errored watchlist query must never force the whole
 * screen into a loading/error state. 'unknown' hides the toggle rather than
 * guessing a label for it.
 */
export type WatchlistToggleState =
  | { status: 'unknown' }
  | { status: 'known'; isWatchlisted: boolean }

export type AssetDetailScreenProps = {
  state: AssetDetailViewState
  onBack: () => void
  onRetry: () => void | Promise<void>
  watchlistToggle: WatchlistToggleState
  onToggleWatchlist: () => void
  isTogglingWatchlist: boolean
  priceChart: Omit<AssetPriceChartProps, 'currency' | 'palette'>
  fundamentals: TickerFundamentalsState
  financials: TickerFinancialsState
  earnings: TickerEarningsState
  /** The facts about the company, once known. */
  company?: CompanyInformationDto | null
  /** Stands in for the price when the market-data source has no live quote. */
  lastClose?: LastClose | null
}

export function AssetDetailScreen({ state, onBack, onRetry, watchlistToggle, onToggleWatchlist, isTogglingWatchlist, priceChart, fundamentals, financials, earnings, company = null, lastClose = null }: AssetDetailScreenProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') {
    return <MarketsLoading label={t('assetDetail.loading')} palette={palette} backLabel={t('assetDetail.back')} onBack={onBack} />
  }

  if (state.status === 'not-found' || state.status === 'invalid-id' || state.status === 'error' || state.status === 'invalid-response') {
    const key = state.status === 'not-found' ? 'notFound' : state.status === 'invalid-id' ? 'invalidId' : state.status === 'invalid-response' ? 'invalidResponse' : 'error'
    return (
      <MarketsFailure
        title={t(`assetDetail.${key}.title`)}
        message={t(`assetDetail.${key}.message`)}
        backLabel={t('assetDetail.back')}
        retryLabel={t('common.retry')}
        onBack={onBack}
        onRetry={onRetry}
        palette={palette}
        retryable={state.status === 'error' || state.status === 'invalid-response'}
      />
    )
  }

  const unavailable = t('assetDetail.unavailable')
  const quote = state.data
  const closing = quote.price === null ? lastClose : null
  const data = closing ? { ...quote, price: closing.close, change: null, changePercent: closing.changePercent } : quote
  // The change takes the price's decimals, so the two read alike.
  const digits = unitPriceDigits(data.price ?? data.change, data.currency)
  const amount = (value: number) => formatMoney(value, { locale, currency: data.currency ?? null, ...digits })
  const priceText = data.price === null ? unavailable : amount(data.price)
  const changePercentText = data.changePercent === null ? null : formatPercentagePoints(data.changePercent, locale, { maximumFractionDigits: 2 })
  const changeText = data.change === null
    ? changePercentText ?? unavailable
    : `${signPrefix(data.change)}${amount(data.change)}${changePercentText === null ? '' : ` (${changePercentText})`}`
  const volumeText = data.volume === null ? null : formatNumber(data.volume, locale)
  const marketStateText = closing || data.marketState === null || data.marketState === 'unknown' ? null : t(`assetDetail.marketStates.${data.marketState}`)
  const asOfText = data.source.asOf === null || closing ? null : t('assetDetail.asOf', { date: formatAsOfTimestamp(data.source.asOf, locale, unavailable) })
  const priceLabel = closing ? t('watchlist.lastCloseOn', { date: formatCloseDate(closing.date, locale) }) : t('assetDetail.price')

  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={[marketsStyles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={marketsStyles.content}>
        <View style={marketsStyles.page}>
          <BackControl destination={t('navigation.explorer')} fallback="/markets" label={t('assetDetail.back')} onPress={onBack} />

          {state.status === 'refresh-error' ? (
            <Notice
              action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />}
              message={t('assetDetail.error.message')}
            />
          ) : null}

          {/* The ticker opens as every other detail page does: its name, the price with the label and
              the quote's time under it, the supporting figures, then the price history. */}
          <View style={styles.lead}>
            <ObjectHeader
              action={watchlistToggle.status === 'known' ? (
                <Button
                  icon={watchlistToggle.isWatchlisted ? 'star-filled' : 'star'}
                  label={isTogglingWatchlist
                    ? t('watchlist.toggle.pending')
                    : t(watchlistToggle.isWatchlisted ? 'watchlist.toggle.remove' : 'watchlist.toggle.add')}
                  loading={isTogglingWatchlist}
                  onPress={onToggleWatchlist}
                  size="icon"
                  variant="ghost"
                />
              ) : undefined}
              descriptor={data.name ?? undefined}
              leading={<EntityMark {...assetMark(data.symbol, null)} />}
              title={data.symbol}
            />
            <HeadlineFigure
              accessibilityLabel={`${priceLabel}, ${priceText}, ${t('assetDetail.change')}, ${changeText}`}
              currency={data.currency}
              deltas={data.change === null ? undefined : [{ value: data.change, label: changePercentText ?? '' }]}
              footer={data.change === null && changePercentText !== null ? (
                <Text accessibilityElementsHidden importantForAccessibility="no" tone={data.changePercent! > 0 ? 'success' : data.changePercent! < 0 ? 'destructive' : 'muted'} variant="amount">{changePercentText}</Text>
              ) : undefined}
              label={priceLabel}
              labelBelow
              locale={locale}
              maximumFractionDigits={digits.maximumFractionDigits}
              status={asOfText ? { label: asOfText, tone: data.marketState === 'open' ? 'success' : 'muted' } : undefined}
              value={data.price}
            />
            {marketStateText || volumeText ? (
              <LeadStats>
                {marketStateText ? <LeadStat label={t('assetDetail.marketState')} text={marketStateText} /> : null}
                {volumeText ? <LeadStat label={t('assetDetail.volume')} text={volumeText} /> : null}
              </LeadStats>
            ) : null}
            <AssetPriceChart {...priceChart} currency={data.currency} palette={palette} />
          </View>

          <TickerFundamentalsPanel state={fundamentals} currency={data.currency} palette={palette} />

          <TickerFinancialsPanel state={financials} palette={palette} />

          <TickerEarningsPanel state={earnings} palette={palette} />

          <CompanyProfileSection company={company} palette={palette} />
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  lead: { gap: themeTokens.spacing[6] },
})
