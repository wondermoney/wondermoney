import { StyleSheet, View } from 'react-native'
import { BarGroup, CartesianChart } from 'victory-native'

import { Text } from '@/components/ui/text'
import { ChartFrame, NO_GRID, plotScale } from '@/features/net-worth/chart-frame'
import { chartScale, formatAxisMonth, formatMonthName } from '@/features/net-worth/home-model'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { BudgetForecastMonthDto } from './budget-forecast-contract'

const LABEL_WIDTH = 64
/** Above this many months their names would run into each other: the first, a middle one and the last stay. */
const NAMES_UP_TO = 6
const ROUNDED = { topLeft: 3, topRight: 3 }

/** Spending is the lighter of the two everywhere, as in the reports: 45% of the income's ink. */
export const expectedSpendInk = (chart1: string) => `${chart1}73`

/** Web's forecast chart: planned income beside expected spending, two bars a month from zero. */
export function BudgetForecastChart({ months, currency, locale, accessibilityLabel }: {
  months: readonly Pick<BudgetForecastMonthDto, 'expectedSpend' | 'income' | 'month' | 'year'>[]
  currency: string
  locale: string
  accessibilityLabel: string
}) {
  const palette = usePalette()
  const count = months.length
  const scale = chartScale(months.flatMap((month) => [month.income, month.expectedSpend]))
  const plot = plotScale(scale)
  const data = months.map((month, x) => ({ x, income: plot.at(month.income), expectedSpend: plot.at(month.expectedSpend) }))
  const last = count - 1
  const labelled = count <= NAMES_UP_TO ? months.map((_, index) => index) : [0, Math.round(last / 2), last]
  const nameOf = (index: number) => {
    const date = new Date(Date.UTC(months[index]!.year, months[index]!.month - 1, 1))
    return count <= NAMES_UP_TO ? formatMonthName(date, locale, { short: true, utc: true }) : formatAxisMonth(date.toISOString(), locale)
  }
  return (
    <ChartFrame
      accessibilityLabel={accessibilityLabel}
      currency={currency}
      locale={locale}
      scale={scale}
      testID="budget-forecast-chart"
      xAxis={(
        <View style={styles.labels}>
          {labelled.map((index) => (
            <View key={index} style={[styles.label, { left: `${((index + 0.5) / count) * 100}%` }]}>
              <Text align="center" maxFontSizeMultiplier={1.3} numberOfLines={1} tone="muted" variant="label">{nameOf(index)}</Text>
            </View>
          ))}
        </View>
      )}
    >
      {/* Half a month of room at each end, so every month has a slot of its own. */}
      <CartesianChart data={data} domain={{ x: [-0.5, last + 0.5], y: plot.domain }} padding={0} xKey="x" yAxis={NO_GRID} yKeys={['income', 'expectedSpend']}>
        {({ points, chartBounds }) => (
          <BarGroup barWidth={count <= NAMES_UP_TO ? 16 : 7} betweenGroupPadding={0.45} chartBounds={chartBounds} roundedCorners={ROUNDED} withinGroupPadding={0.15}>
            <BarGroup.Bar color={palette.chart1} points={points.income} />
            <BarGroup.Bar color={expectedSpendInk(palette.chart1)} points={points.expectedSpend} />
          </BarGroup>
        )}
      </CartesianChart>
    </ChartFrame>
  )
}

const styles = StyleSheet.create({
  labels: { flex: 1, height: themeTokens.spacing[5] },
  label: { position: 'absolute', width: LABEL_WIDTH, marginLeft: -LABEL_WIDTH / 2 },
})
