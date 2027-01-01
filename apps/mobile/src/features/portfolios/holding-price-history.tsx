import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { PriceLine } from '@/features/markets/asset-price-chart'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { HoldingPriceScreen, utcToday } from './holding-price-screen'
import { formatDay } from './portfolio-performance-chart'
import type { HoldingPriceHistoryDto, HoldingPricePointDto } from './portfolios-contract'

/** Provider names are brands, shown as written in every language. */
const PROVIDER_NAMES = { coingecko: 'CoinGecko', eodhd: 'EODHD', stooq: 'Stooq' } as const

/** Cash has no price of its own, and a savings certificate's follows its rates. */
export const hasMarketPrices = ({ symbol, type }: Readonly<{ symbol: string; type: string }>): boolean => (
  !symbol.startsWith('CURRENCY_') && !['cash', 'savings certificate'].includes(type.toLowerCase())
)

/** The providers the market prices came from, the most recent first. */
function marketSources(prices: readonly HoldingPricePointDto[]): string[] {
  const providers = [...prices].reverse().flatMap(({ provider, source }) => (source === 'market' && provider ? [PROVIDER_NAMES[provider]] : []))
  return [...new Set(providers)]
}

/** "EODHD and Stooq", or a plain list where the engine lacks Intl.ListFormat. */
function listNames(names: readonly string[], locale: string): string {
  if (typeof Intl.ListFormat !== 'function') return names.join(', ')
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names)
}

/**
 * A security's daily prices, with the household's manual ones marked and listed, and the form that
 * sets, changes or removes one. Prices are in the security's own currency; the holding's figures
 * are in the viewer's. Web's `HoldingPriceHistory`.
 */
export function HoldingPriceHistory({ financialAssetKey, history, isLoading, isError, onRetry, canWrite }: Readonly<{
  financialAssetKey: number
  /** What was read, also when a later read failed; `undefined` when nothing was. */
  history: HoldingPriceHistoryDto | undefined
  isLoading: boolean
  /** The last read failed: what is shown, if anything, may be out of date. */
  isError: boolean
  onRetry: () => void
  /** False for someone who can only read: they are offered no price to set or change. */
  canWrite: boolean
}>) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const [openDay, setOpenDay] = useState<string | null>(null)
  const currency = history?.currency ?? null
  const prices = history?.prices ?? []
  const manual = prices.filter(({ source }) => source === 'manual')
  const sources = marketSources(prices)
  const time = (date: string) => Date.parse(`${date}T00:00:00Z`)

  return (
    <Section
      action={currency && canWrite ? <Button label={t('holdingPrice.set')} onPress={() => setOpenDay(utcToday())} size="sm" variant="secondary" /> : undefined}
      testID="holding-prices"
      title={t('holdingPrice.title')}
      variant="open"
    >
      {isError ? (
        <Notice action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t('holdingPrice.loadError')} />
      ) : null}
      {isLoading ? (
        <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('assetDetail.priceChart.loading')}</Text>
      ) : !history ? null : (
        <>
          {currency === null ? <Text tone="muted" variant="meta">{t('holdingPrice.noCurrency')}</Text> : null}
          {prices.length < 2 ? <Text tone="muted" variant="meta">{t(prices.length === 0 ? 'holdingPrice.empty' : 'assetDetail.priceChart.empty')}</Text> : (
            <PriceLine
              currency={currency}
              locale={locale}
              marked={manual.length > 0 ? new Set(manual.map(({ date }) => time(date))) : undefined}
              palette={palette}
              points={prices.map(({ date, price }) => ({ x: time(date), value: price }))}
            />
          )}
          {sources.length > 0 ? <Text tone="muted" variant="label">{t('holdingPrice.marketSources', { providers: listNames(sources, locale) })}</Text> : null}
          {manual.length > 0 ? (
            <View>
              {prices.length < 2 ? null : (
                <View style={styles.legend}>
                  <ManualMarker />
                  <Text style={styles.legendText} tone="muted" variant="label">{t('holdingPrice.manualLegend')}</Text>
                </View>
              )}
              {manual.map(({ date, price }, index) => (
                <View key={date} style={[styles.row, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]}>
                  <View style={styles.day}>
                    <ManualMarker />
                    <Text variant="meta">{formatDay(date, locale)}</Text>
                    <Text tone="muted" variant="meta">{t('holdingPrice.manual')}</Text>
                  </View>
                  <View style={styles.price}>
                    <Text variant="amount">{formatMoney(price, { locale, currency, ...unitPriceDigits(price, currency) })}</Text>
                    {currency && canWrite ? (
                      <Button accessibilityLabel={`${t('portfolioActivity.edit')}, ${formatDay(date, locale)}`} label={t('portfolioActivity.edit')} onPress={() => setOpenDay(date)} size="sm" variant="ghost" />
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </>
      )}
      {openDay && currency ? (
        <HoldingPriceScreen
          currency={currency}
          financialAssetKey={financialAssetKey}
          initialDate={openDay}
          locale={locale}
          onClose={() => setOpenDay(null)}
          savedPrices={new Map(manual.map(({ date, price }) => [date, price]))}
        />
      ) : null}
    </Section>
  )
}

/** Web's outlined dot, as on the chart. */
function ManualMarker() {
  const palette = usePalette()
  return <View accessible={false} style={[styles.marker, { borderColor: palette.chart2 }]} />
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  legendText: { flexShrink: 1 },
  row: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[2] },
  day: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[2] },
  price: { flexDirection: 'row', flexGrow: 1, alignItems: 'center', justifyContent: 'flex-end', gap: themeTokens.spacing[2] },
  marker: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
})
