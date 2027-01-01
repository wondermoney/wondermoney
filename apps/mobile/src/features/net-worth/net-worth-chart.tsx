import { DashPathEffect } from '@shopify/react-native-skia'
import { StyleSheet, View } from 'react-native'
import { Area, CartesianChart, Line, Scatter } from 'victory-native'

import { FIGURE_FIT, Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { ChartFrame, NO_GRID, plotScale } from './chart-frame'
import { chartScale, formatAxisMonth, type ResolvedHistoryPoint } from './home-model'

/**
 * Web home's net-worth area (`AreaLineChartBase`, one `area` series): the
 * month-closing values as a chart-1 line over a faint fill, compact money
 * ticks on the left from zero, hairline grid, and the first, middle and last
 * months beneath.
 */
export function NetWorthChart({ points, currency, locale, accessibilityLabel, timeAxis, markedDates, projection }: {
  points: readonly ResolvedHistoryPoint[]
  currency: string
  locale: string
  accessibilityLabel: string
  timeAxis?: Readonly<{ curve: 'linear' | 'monotoneX' | 'stepAfter'; formatLabel: (date: string) => string }>
  /** Days to mark on the line with a small ink dot: a deposit is not a gain, so it takes no gain colour. */
  markedDates?: ReadonlySet<string>
  /**
   * What is expected after the last point, on a `timeAxis`: a dashed line with no fill, after a rule
   * on the last point's day named `startLabel` ("Today"). It can start on that same day.
   */
  projection?: Readonly<{ points: readonly ResolvedHistoryPoint[]; startLabel: string }>
}) {
  const palette = usePalette()
  const projected = timeAxis ? projection?.points ?? [] : []
  const scale = chartScale([...points, ...projected].map((point) => point.value))
  const plot = plotScale(scale)
  const projectedOn = new Map(projected.map((point) => [point.date, plot.at(point.value)]))
  const data = [
    ...points.map((point, index) => {
      const value = plot.at(point.value)
      return {
        x: timeAxis ? Date.parse(point.date) : index,
        value: value as number | null,
        ...(markedDates ? { marked: markedDates.has(point.date) ? value : null } : {}),
        ...(projected.length > 0 ? { projected: projectedOn.get(point.date) ?? null } : {}),
      }
    }),
    ...projected.filter((point) => point.date > points.at(-1)!.date).map((point) => ({
      x: Date.parse(point.date), value: null, ...(markedDates ? { marked: null } : {}), projected: plot.at(point.value),
    })),
  ]
  // How much of the width the points take, which is where the projection starts.
  const [start, today, end] = [data[0]?.x ?? 0, data[points.length - 1]?.x ?? 0, data.at(-1)?.x ?? 0]
  const pastShare = projected.length > 0 && end > start ? (today - start) / (end - start) : null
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
      xAxis={pastShare !== null && timeAxis ? (
        <ProjectionLabels end={timeAxis.formatLabel(projected.at(-1)!.date)} pastShare={pastShare} start={timeAxis.formatLabel(points[0]!.date)} today={projection!.startLabel} />
      ) : xLabels.map((index, position) => (
          <Text
            key={index}
            align={position === 0 ? 'left' : position === xLabels.length - 1 ? 'right' : 'center'}
            // A date is never broken inside: one too long for its share of the axis shrinks to it.
            {...FIGURE_FIT}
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
        yKeys={['value', ...(markedDates ? ['marked' as const] : []), ...(pastShare !== null ? ['projected' as const] : [])]}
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
            {pastShare !== null ? (
              <Line color={palette.chart1} curveType={timeAxis?.curve ?? 'monotoneX'} points={plotted.projected} strokeWidth={2}>
                <DashPathEffect intervals={DASH} />
              </Line>
            ) : null}
            {markedDates ? <Scatter color={palette.foreground} points={plotted.marked} radius={3} /> : null}
          </>
        )}
      </CartesianChart>
      {pastShare !== null ? <View style={[styles.today, { left: `${pastShare * 100}%`, backgroundColor: palette.mutedForeground }]} testID="chart-today" /> : null}
    </ChartFrame>
  )
}

/** Below this share the past has no room for its two dates on a narrow phone, and the first one gives way to today's. */
const ROOM_FOR_BOTH = 0.5

/** The first day and today over the past, the last day over the projection: today's name ends (or starts) at its rule. */
function ProjectionLabels({ start, today, end, pastShare }: { start: string; today: string; end: string; pastShare: number }) {
  const day = (text: string, align: 'left' | 'right') => (
    <Text align={align} maxFontSizeMultiplier={1.3} style={styles.day} tone="muted" variant="label">{text}</Text>
  )
  // One word in every language ("Aujourd’hui"): it takes the width it needs, and is never broken in two.
  const now = <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={styles.now} variant="label">{today}</Text>
  const room = pastShare >= ROOM_FOR_BOTH
  return (
    <>
      <View style={[styles.span, { flexGrow: pastShare }]}>
        {room ? <>{day(start, 'left')}{now}</> : null}
      </View>
      <View style={[styles.span, { flexGrow: 1 - pastShare }]}>
        {room ? null : now}
        {day(end, 'right')}
      </View>
    </>
  )
}

/** Dash and gap, as web's dashed series draw them. */
const DASH = [6, 4]

const styles = StyleSheet.create({
  xLabel: { flex: 1 },
  day: { flex: 1 },
  now: { flexShrink: 0 },
  span: { flexBasis: 0, flexDirection: 'row', columnGap: themeTokens.spacing[1] },
  today: { position: 'absolute', top: 0, bottom: 0, width: 1, marginLeft: -0.5 },
})
