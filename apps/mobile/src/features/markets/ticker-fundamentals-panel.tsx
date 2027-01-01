import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'

import { useFormatMoney, useHideMoneyText } from '@/lib/formatters/money-display'
import { Section } from '@/components/ui/section'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { formatNumber } from '@/lib/formatters/number-format'
import { textStyles } from '@/theme/typography'

import { type Palette, ReadOnlyField, type TickerSectionGap, TickerSectionNotice } from './markets-screen-parts'
import { formatDateOnly, formatScreenerMarketCap, type FundamentalsViewModel, type PriceStatistics } from './markets-view-model'

export type TickerFundamentalsState =
  | TickerSectionGap
  /** No key figures, as web: what the price history says instead. */
  | { status: 'prices'; data: PriceStatistics }
  | { status: 'loaded'; data: FundamentalsViewModel }

export type TickerFundamentalsPanelProps = Readonly<{
  state: TickerFundamentalsState
  /** From the merged quote/company-info view model — fundamentals carries no currency of its own. */
  currency: string | null
  palette: Palette
}>

function decimalText(value: number, locale: string): string {
  return formatNumber(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * Dividend yield is never negative, so this deliberately skips `formatPercent`'s "+"-for-positive
 * signing (meant for changes/deltas, not a plain ratio metric).
 */
function unsignedPercentText(value: number, locale: string): string {
  return formatNumber(value, locale, { style: 'percent', maximumFractionDigits: 2 })
}

function FundamentalsMetrics({ data, currency, palette }: { data: FundamentalsViewModel; currency: string | null; palette: Palette }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const unavailable = t('assetDetail.unavailable')
  const formatMoney = useFormatMoney()
  const hideMoney = useHideMoneyText()
  const amount = (value: number) => formatMoney(value, { locale, currency, ...unitPriceDigits(value, currency) })
  const weekRangeText = data.fiftyTwoWeekLow !== null && data.fiftyTwoWeekHigh !== null
    ? `${amount(data.fiftyTwoWeekLow)} – ${amount(data.fiftyTwoWeekHigh)}`
    : unavailable

  return (
    <View>
      <ReadOnlyField
        label={t('assetDetail.fundamentals.marketCap')}
        value={data.marketCap === null ? unavailable : hideMoney(formatScreenerMarketCap(data.marketCap, locale, unavailable), locale)}
        palette={palette}
      />
      <ReadOnlyField label={t('assetDetail.fundamentals.weekRange')} value={weekRangeText} palette={palette} separated />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.avgVolume')}
        value={data.avgVolume === null ? unavailable : formatNumber(data.avgVolume, locale)}
        palette={palette}
        separated
      />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.peRatio')}
        value={data.peRatio === null ? unavailable : decimalText(data.peRatio, locale)}
        palette={palette}
        separated
      />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.eps')}
        value={data.earningsPerShare === null ? unavailable : amount(data.earningsPerShare)}
        palette={palette}
        separated
      />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.dividendYield')}
        value={data.dividendYield === null ? unavailable : unsignedPercentText(data.dividendYield, locale)}
        palette={palette}
        separated
      />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.beta')}
        value={data.beta === null ? unavailable : decimalText(data.beta, locale)}
        palette={palette}
        separated
      />
      <ReadOnlyField
        label={t('assetDetail.fundamentals.nextEarnings')}
        value={formatDateOnly(data.nextEarningsDate, locale, unavailable)}
        palette={palette}
        separated
      />
    </View>
  )
}

function PriceStatisticsMetrics({ data, currency, palette }: { data: PriceStatistics; currency: string | null; palette: Palette }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const unavailable = t('assetDetail.unavailable')
  const formatMoney = useFormatMoney()
  const amount = (value: number) => formatMoney(value, { locale, currency, ...unitPriceDigits(value, currency) })
  const change = data.yearChangePercent
  return (
    <View>
      <ReadOnlyField label={t('assetDetail.keyStatistics.lastClose')} value={amount(data.lastClose)} palette={palette} />
      <ReadOnlyField label={t('assetDetail.fundamentals.weekRange')} value={`${amount(data.yearLow)} – ${amount(data.yearHigh)}`} palette={palette} separated />
      <ReadOnlyField label={t('assetDetail.fundamentals.avgVolume')} value={data.averageVolume === null ? unavailable : formatNumber(data.averageVolume, locale)} palette={palette} separated />
      <ReadOnlyField
        label={t('assetDetail.keyStatistics.yearChange')}
        value={change === null ? unavailable : formatPercentagePoints(change, locale, { maximumFractionDigits: 2 })}
        palette={palette}
        separated
        tone={change === null || change === 0 ? 'default' : change > 0 ? 'positive' : 'negative'}
      />
      <Text allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>{t('assetDetail.keyStatistics.basis', { count: data.sessions })}</Text>
    </View>
  )
}

export function TickerFundamentalsPanel({ state, currency, palette }: TickerFundamentalsPanelProps) {
  const { t } = useTranslation()
  const withoutFigures = state.status === 'prices' || state.status === 'not-covered'

  return (
    <Section title={t(withoutFigures ? 'assetDetail.keyStatistics.heading' : 'assetDetail.fundamentals.heading')} variant="open">

      {state.status === 'loaded' ? (
        <FundamentalsMetrics data={state.data} currency={currency} palette={palette} />
      ) : state.status === 'prices' ? (
        <PriceStatisticsMetrics data={state.data} currency={currency} palette={palette} />
      ) : (
        <TickerSectionNotice error={t('assetDetail.fundamentals.error')} loading={t('assetDetail.fundamentals.loading')} palette={palette} state={state} />
      )}
    </Section>
  )
}

const styles = StyleSheet.create({
  helper: { ...textStyles.meta },
})
