import { StyleSheet, View } from 'react-native'
import { BarGroup, CartesianChart, Line, Scatter } from 'victory-native'

import { Text } from '@/components/ui/text'
import { ChartFrame, NO_GRID, plotScale } from '@/features/net-worth/chart-frame'
import { chartScale, formatAxisMonth, formatMonthName } from '@/features/net-worth/home-model'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { CashflowSeriesPoint } from './cashflow-report-view-model'

const LABEL_WIDTH = 64
/** Above this many months their names would run into each other: the first, middle and last stay. */
const NAMES_UP_TO = 6
/** Of the months' width, what is left between them. Fewer than six leave more, so their bars are as wide as six months'. */
const paddingFor = (months: number) => 1 - (0.55 * Math.min(months, NAMES_UP_TO)) / NAMES_UP_TO
const ROUNDED = { topLeft: 3, topRight: 3 }

/** Expenses are the same ink as income, lighter: spending is not an error. */
export const expensesInk = (chart1: string) => `${chart1}73`

/**
 * Web's cash flow chart: income and expenses as two bars a month, what was left as a line over
 * them. A month with nothing recorded is a gap in the line, not a zero.
 */
export function CashflowChart({ points, months, currency, locale, accessibilityLabel }: {
  points: readonly CashflowSeriesPoint[]
  months: readonly string[]
  currency: string
  locale: string
  accessibilityLabel: string
}) {
  const palette = usePalette()
  const count = points.length
  const scale = chartScale(points.flatMap((point) => [point.income, point.expenses, point.net]).filter((value): value is number => value !== null))
  const plot = plotScale(scale)
  const plotted = (value: number | null) => (value === null ? null : plot.at(value))
  const data = points.map((point) => ({ x: point.x, income: plotted(point.income), expenses: plotted(point.expenses), net: plotted(point.net) }))
  const last = count - 1
  const labelled = count <= NAMES_UP_TO ? months.map((_, index) => index) : [0, Math.round(last / 2), last]
  const nameOf = (month: string) => count <= 12 ? formatMonthName(new Date(month), locale, { short: true, utc: true }) : formatAxisMonth(month, locale)
  return (
    <ChartFrame
      accessibilityLabel={accessibilityLabel}
      currency={currency}
      locale={locale}
      scale={scale}
      testID="cashflow-chart"
      xAxis={(
        <View style={styles.labels}>
          {labelled.map((index) => (
            <View key={index} style={[styles.label, { left: `${((index + 0.5) / count) * 100}%` }]}>
              <Text align="center" maxFontSizeMultiplier={1.3} numberOfLines={1} tone="muted" variant="label">{nameOf(months[index]!)}</Text>
            </View>
          ))}
        </View>
      )}
    >
      {/* Half a month of room at each end, so every month has a slot of its own. */}
      <CartesianChart
        data={data}
        domain={{ x: [-0.5, last + 0.5], y: plot.domain }}
        padding={0}
        xKey="x"
        yAxis={NO_GRID}
        yKeys={['income', 'expenses', 'net']}
      >
        {({ points: series, chartBounds }) => (
          <>
            <BarGroup betweenGroupPadding={paddingFor(count)} chartBounds={chartBounds} roundedCorners={ROUNDED} withinGroupPadding={0.15}>
              <BarGroup.Bar color={palette.chart1} points={series.income} />
              <BarGroup.Bar color={expensesInk(palette.chart1)} points={series.expenses} />
            </BarGroup>
            <Line color={palette.foreground} curveType="monotoneX" points={series.net} strokeWidth={2} />
            {count <= 13 ? <Scatter color={palette.foreground} points={series.net} radius={3} /> : null}
          </>
        )}
      </CartesianChart>
    </ChartFrame>
  )
}

const styles = StyleSheet.create({
  labels: { flex: 1, height: themeTokens.spacing[5] },
  label: { position: 'absolute', width: LABEL_WIDTH, marginLeft: -LABEL_WIDTH / 2 },
})
