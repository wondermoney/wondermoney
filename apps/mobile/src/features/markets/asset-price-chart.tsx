import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { CartesianChart, Line } from 'victory-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { SegmentedControl } from '@/components/ui/segmented-control'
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
  onRetry?: () => void
  palette: Palette
}>

export function AssetPriceChart({ state, period, onSelectPeriod, onRetry, palette }: AssetPriceChartProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const day = (time: number) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(time)
  return (
    <View style={styles.block}>
      <SegmentedControl
        accessibilityLabel={t('assetDetail.priceChart.title')}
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
        <Notice
          action={onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : undefined}
          message={t('assetDetail.priceChart.error')}
        />
      ) : state.points.length < 2 ? (
        <Text allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>
          {t('assetDetail.priceChart.empty')}
        </Text>
      ) : (
        // CartesianChart/Line render onto a Skia canvas with no screen-reader-navigable content of
        // its own, so this container gets a static label (the section heading) to stand in for an
        // otherwise silent blank region.
        <View testID="asset-price-chart" accessible accessibilityLabel={t('assetDetail.priceChart.heading')} style={styles.chart}>
          <View style={styles.plot}>
            <CartesianChart data={[...state.points]} xKey="x" yKeys={['value']}>
              {({ points }) => <Line points={points.value} color={palette.chart1} strokeWidth={2} curveType="linear" />}
            </CartesianChart>
          </View>
          <View style={styles.dates}>
            <Text allowFontScaling style={[styles.date, { color: palette.mutedForeground }]}>{day(state.points[0]!.x)}</Text>
            <Text allowFontScaling style={[styles.date, { color: palette.mutedForeground }]}>{day(state.points.at(-1)!.x)}</Text>
          </View>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: themeTokens.spacing[4] },
  helper: { ...textStyles.meta },
  chart: { width: '100%', gap: themeTokens.spacing[2] },
  plot: { height: 200 },
  dates: { flexDirection: 'row', justifyContent: 'space-between' },
  date: { ...textStyles.label },
})
