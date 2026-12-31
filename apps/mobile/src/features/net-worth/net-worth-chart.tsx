import { StyleSheet } from 'react-native'
import { Area, CartesianChart, Line, Scatter } from 'victory-native'

import { Text } from '@/components/ui/text'
import { usePalette } from '@/theme/use-palette'

import { ChartFrame, NO_GRID, plotScale } from './chart-frame'
import { chartScale, formatAxisMonth, type ResolvedHistoryPoint } from './home-model'

/**
 * Web home's net-worth area (`AreaLineChartBase`, one `area` series): the
 * month-closing values as a chart-1 line over a faint fill, compact money
 * ticks on the left from zero, hairline grid, and the first, middle and last
 * months beneath.
 */
export function NetWorthChart({ points, currency, locale, accessibilityLabel, timeAxis, markedDates }: {
  points: readonly ResolvedHistoryPoint[]
  currency: string
  locale: string
  accessibilityLabel: string
  timeAxis?: Readonly<{ curve: 'linear' | 'monotoneX' | 'stepAfter'; formatLabel: (date: string) => string }>
  /** Days to mark on the line with a small ink dot: a deposit is not a gain, so it takes no gain colour. */
  markedDates?: ReadonlySet<string>
}) {
  const palette = usePalette()
  const scale = chartScale(points.map((point) => point.value))
  const plot = plotScale(scale)
  const data = points.map((point, index) => {
    const value = plot.at(point.value)
    return { x: timeAxis ? Date.parse(point.date) : index, value, ...(markedDates ? { marked: markedDates.has(point.date) ? value : null } : {}) }
  })
  const lastIndex = points.length - 1
  const middleIndex = Math.round(lastIndex / 2)
  const xLabels = !timeAxis && lastIndex >= 2 ? [0, middleIndex, lastIndex] : [0, lastIndex]

  return (
    <ChartFrame
      accessibilityLabel={accessibilityLabel}
      currency={currency}
      locale={locale}
      scale={scale}
      testID="net-worth-chart"
      xAxis={xLabels.map((index, position) => (
          <Text
            key={index}
            align={position === 0 ? 'left' : position === xLabels.length - 1 ? 'right' : 'center'}
            // Past twice the size, "04/26" no longer fits its third of a 360 pt screen and breaks inside the year.
            maxFontSizeMultiplier={2}
            style={styles.xLabel}
            tone="muted"
            variant="label"
          >
            {timeAxis?.formatLabel(points[index].date) ?? formatAxisMonth(points[index].date, locale)}
          </Text>
        ))}
    >
      <CartesianChart
        data={data}
        domain={{ y: plot.domain }}
        domainPadding={0}
        padding={0}
        xKey="x"
        yKeys={markedDates ? ['value', 'marked'] : ['value']}
        yAxis={NO_GRID}
      >
        {({ points: plotted, yScale }) => (
          <>
            <Area
              color={palette.chart1}
              curveType={timeAxis?.curve ?? 'monotoneX'}
              opacity={0.14}
              points={plotted.value}
              y0={yScale(0)}
            />
            <Line color={palette.chart1} curveType={timeAxis?.curve ?? 'monotoneX'} points={plotted.value} strokeWidth={2} />
            {markedDates ? <Scatter color={palette.foreground} points={plotted.marked} radius={3} /> : null}
          </>
        )}
      </CartesianChart>
    </ChartFrame>
  )
}

const styles = StyleSheet.create({
  xLabel: { flex: 1 },
})
