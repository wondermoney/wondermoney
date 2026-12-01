import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { CartesianChart, Line } from 'victory-native'

import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Section } from '@/components/ui/section'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { type Palette } from './markets-screen-parts'
import type { AssetPriceChartPoint } from './markets-view-model'
import { HISTORICAL_PRICE_PERIODS, type HistoricalPricePeriod } from './markets-contract'

export type AssetPriceChartState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; points: readonly AssetPriceChartPoint[] }

export type AssetPriceChartProps = Readonly<{
  state: AssetPriceChartState
  period: HistoricalPricePeriod
  onSelectPeriod: (period: HistoricalPricePeriod) => void
  palette: Palette
  onRetry?: () => void
  currency?: string | null
}>

export function AssetPriceChart({ state, period, onSelectPeriod, palette, currency = null, onRetry }: AssetPriceChartProps) {
  const { t, i18n } = useTranslation()
  const formatMoney = useFormatMoney()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const points = state.status === 'loaded' ? state.points : []
  const values = points.map((point) => point.value)
  const low = values.length ? Math.min(...values) : 0
  const high = values.length ? Math.max(...values) : 0
  // A flat series still needs a non-zero scale. Native labels share this exact domain.
  const spread = high === low ? Math.max(Math.abs(low) * 0.01, 0.01) : 0
  const minimum = low - spread
  const maximum = high + spread
  const priceTicks = [maximum, (maximum + minimum) / 2, minimum]
  const date = (timestamp: number) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: '2-digit', timeZone: 'UTC' }).format(new Date(timestamp))
  const price = (value: number) => formatMoney(value, { locale, currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return (
    <Section title={t('assetDetail.priceChart.heading')} variant="open">
      <SegmentedControl
        accessibilityLabel={t('assetDetail.priceChart.heading')}
        onChange={onSelectPeriod}
        options={HISTORICAL_PRICE_PERIODS.map((value) => ({
          value,
          label: t(`assetDetail.priceChart.periods.${value}`),
        }))}
        value={period}
      />

      {state.status === 'loading' ? (
        <Text accessibilityRole="progressbar" accessibilityLabel={t('assetDetail.priceChart.loading')} allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>
          {t('assetDetail.priceChart.loading')}
        </Text>
      ) : state.status === 'error' ? (
        <View style={styles.failure}>
        <Text accessibilityRole="alert" allowFontScaling style={[styles.helper, { color: palette.destructiveText }]}>
          {t('assetDetail.priceChart.error')}
        </Text>
        {onRetry ? <Button label={t('common.retry')} onPress={onRetry} variant="outline" /> : null}
        </View>
      ) : state.points.length < 2 ? (
        <Text allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>
          {t('assetDetail.priceChart.empty')}
        </Text>
      ) : (
        <View testID="asset-price-chart">
          {currency ? <Text allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>{currency}</Text> : null}
          <View style={styles.plotRow}>
            <View style={styles.priceAxis}>
              {priceTicks.map((value, index) => <Text key={index} allowFontScaling style={[styles.tick, { color: palette.mutedForeground }]}>{price(value)}</Text>)}
            </View>
            <View style={styles.plotColumn}>
              <View style={[styles.chart, { borderLeftColor: palette.border, borderBottomColor: palette.border }]} accessible accessibilityLabel={`${t('assetDetail.priceChart.heading')}, ${date(points[0].x)} – ${date(points[points.length - 1].x)}, ${price(minimum)} – ${price(maximum)}`}>
                <View pointerEvents="none" style={styles.grid}>
                  {priceTicks.map((_, index) => <View key={index} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }} />)}
                </View>
                <CartesianChart data={[...points]} xKey="x" yKeys={['value']} padding={0} domainPadding={0} domain={{ y: [minimum, maximum] }}>
                  {({ points: chartPoints }) => <Line points={chartPoints.value} color={palette.chart1} strokeWidth={2} curveType="linear" />}
                </CartesianChart>
              </View>
              <View style={styles.dateAxis}>
                <Text allowFontScaling style={[styles.tick, { color: palette.mutedForeground }]}>{date(points[0].x)}</Text>
                <Text allowFontScaling style={[styles.tick, { color: palette.mutedForeground }]}>{date(points[points.length - 1].x)}</Text>
              </View>
            </View>
          </View>
        </View>
      )}
    </Section>
  )
}

const styles = StyleSheet.create({
  failure: { gap: themeTokens.spacing[3] },
  helper: { ...textStyles.meta },
  plotRow: { flexDirection: 'row', gap: themeTokens.spacing[2] },
  priceAxis: { height: 200, justifyContent: 'space-between', alignItems: 'flex-end' },
  plotColumn: { flex: 1, minWidth: 0 },
  chart: { width: '100%', height: 200, borderLeftWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  grid: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'space-between' },
  dateAxis: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: themeTokens.spacing[2], paddingTop: themeTokens.spacing[2] },
  tick: { ...textStyles.amountSmall },
})
