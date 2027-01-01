import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { CartesianChart, Line, Scatter } from 'victory-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { FIGURE_FIT, Text as UiText } from '@/components/ui/text'
import { ChartFrame, NO_GRID, plotScale } from '@/features/net-worth/chart-frame'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { type Palette } from './markets-screen-parts'
import type { AssetPriceChartPoint } from './markets-view-model'
import { HISTORICAL_PRICE_PERIODS, type HistoricalPricePeriod } from './markets-contract'
import { priceScale, tickDigits } from './price-scale'

export type AssetPriceChartState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; points: readonly AssetPriceChartPoint[] }

export type AssetPriceChartProps = Readonly<{
  state: AssetPriceChartState
  period: HistoricalPricePeriod
  onSelectPeriod: (period: HistoricalPricePeriod) => void
  onRetry?: () => void
  /** What the prices are in; `null` when it isn't known. */
  currency: string | null
  palette: Palette
}>

export function AssetPriceChart({ state, period, onSelectPeriod, onRetry, currency, palette }: AssetPriceChartProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  return (
    <View style={styles.block}>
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
        <Notice
          action={onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : undefined}
          message={t('assetDetail.priceChart.error')}
        />
      ) : state.points.length < 2 ? (
        <Text allowFontScaling style={[styles.helper, { color: palette.mutedForeground }]}>
          {t('assetDetail.priceChart.empty')}
        </Text>
      ) : (
        <PriceLine currency={currency} locale={locale} palette={palette} points={state.points} />
      )}
    </View>
  )
}

/** The closing prices in the frame every money chart has: prices on the left, a line at each, the first and last day beneath. */
export function PriceLine({ points, currency, locale, palette, marked }: {
  points: readonly AssetPriceChartPoint[]
  currency: string | null
  locale: string
  palette: Palette
  /** The times of the days to mark with web's outlined dot: a holding's manual prices. */
  marked?: ReadonlySet<number>
}) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const values = points.map((point) => point.value)
  const scale = priceScale(values)
  const plot = plotScale(scale)
  const digits = tickDigits(scale.ticks, currency)
  const day = (time: number) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(time)
  const price = (value: number) => moneyLabel(value, { locale, currency, ...unitPriceDigits(value, currency) })
  const from = day(points[0]!.x)
  const to = day(points.at(-1)!.x)
  return (
    <ChartFrame
      accessibilityLabel={t('assetDetail.priceChart.chartLabel', { from, to, low: price(Math.min(...values)), high: price(Math.max(...values)) })}
      currency={currency}
      locale={locale}
      scale={scale}
      testID="asset-price-chart"
      tickLabels={scale.ticks.map((tick) => formatMoney(tick, { locale, currency, ...digits }))}
      xAxis={[from, to].map((label, index) => (
        <UiText key={index} align={index === 0 ? 'left' : 'right'} {...FIGURE_FIT} maxFontSizeMultiplier={2} style={styles.date} tone="muted" variant="label">{label}</UiText>
      ))}
    >
      <CartesianChart
        data={points.map(({ x, value }) => ({ x, value: plot.at(value), ...(marked ? { marked: marked.has(x) ? plot.at(value) : null } : {}) }))}
        domain={{ y: plot.domain }}
        domainPadding={0}
        padding={0}
        xKey="x"
        yAxis={NO_GRID}
        yKeys={['value', ...(marked ? ['marked' as const] : [])]}
      >
        {({ points: plotted }) => (
          <>
            <Line color={palette.chart1} curveType="linear" points={plotted.value} strokeWidth={2} />
            {marked ? (
              <>
                <Scatter color={palette.background} points={plotted.marked} radius={4} />
                <Scatter color={palette.chart2} points={plotted.marked} radius={4} strokeWidth={2} style="stroke" />
              </>
            ) : null}
          </>
        )}
      </CartesianChart>
    </ChartFrame>
  )
}

const styles = StyleSheet.create({
  block: { gap: themeTokens.spacing[4] },
  helper: { ...textStyles.meta },
  date: { flex: 1 },
})
