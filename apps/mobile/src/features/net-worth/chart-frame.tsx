import { StyleSheet, useWindowDimensions, View } from 'react-native'

import { FIGURE_FIT, Text } from '@/components/ui/text'
import { useHideMoneyText } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { formatCompactMoney, type ChartScale } from './home-model'

/** Web's `h-44`. */
const HEIGHT = 176
/** Room above and below the plot so the top and bottom tick labels aren't clipped. */
const INSET = themeTokens.spacing[2]
const Y_AXIS_WIDTH = 56
/** How far the labels' column follows the system font size before it takes too much of the plot. */
const Y_AXIS_MAX_GROWTH = 1.5
/** The frame draws the grid at its labels; the chart library would add its own between them. */
export const NO_GRID = [{ lineWidth: 0 }]

/**
 * The chart library rounds any value domain out to round numbers of its own (0 to 104K becomes 0
 * to 110K), which put every line and bar below the frame's labels. It leaves a domain of a few
 * whole numbers alone, so charts in a frame plot in steps of the scale: hand it `domain`, and
 * each value through `at`. Zero stays zero, which is where bars start.
 */
export function plotScale({ min, max, ticks }: ChartScale) {
  const step = ticks[1]! - ticks[0]!
  const domain: [number, number] = [Math.round(min / step), Math.round(max / step)]
  return { domain, at: (value: number) => value / step }
}

/**
 * What every money chart has around its Skia canvas: compact money ticks on the left, a hairline
 * at each, and the row of dates beneath. The labels are React Native text beside the canvas, so
 * they use the app's type scale without loading a Skia font.
 */
export function ChartFrame({ scale, currency, locale, accessibilityLabel, xAxis, testID, children }: {
  scale: ChartScale
  currency: string
  locale: string
  accessibilityLabel: string
  /** The dates under the plot, laid out over its width. */
  xAxis: React.ReactNode
  testID?: string
  children: React.ReactNode
}) {
  const palette = usePalette()
  // Privacy mode keeps the chart's shape and masks every tick value.
  const hideMoney = useHideMoneyText()
  const { fontScale } = useWindowDimensions()
  const yAxisWidth = Y_AXIS_WIDTH * Math.min(Math.max(fontScale, 1), Y_AXIS_MAX_GROWTH)
  const span = scale.max - scale.min || 1
  const topFor = (value: number) => INSET + (1 - (value - scale.min) / span) * (HEIGHT - INSET * 2)
  return (
    <View accessible accessibilityLabel={accessibilityLabel} accessibilityRole="image" testID={testID}>
      <View style={[styles.row, { height: HEIGHT }]}>
        <View style={{ width: yAxisWidth }}>
          {scale.ticks.map((tick) => (
            <Text
              key={tick}
              align="right"
              {...FIGURE_FIT}
              style={[styles.tick, { top: topFor(tick) - (themeTokens.typography.scale.label.lineHeight * fontScale) / 2 }]}
              tone="muted"
              variant="label"
            >
              {hideMoney(formatCompactMoney(tick, currency, locale), locale, currency)}
            </Text>
          ))}
        </View>
        <View style={styles.plot}>
          {scale.ticks.map((tick) => (
            <View key={tick} style={[styles.grid, { top: topFor(tick), backgroundColor: palette.border }]} />
          ))}
          <View style={styles.canvas}>{children}</View>
        </View>
      </View>
      <View style={[styles.xAxis, { marginLeft: yAxisWidth }]}>{xAxis}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  tick: { position: 'absolute', left: 0, right: themeTokens.spacing[2] },
  plot: { flex: 1, position: 'relative' },
  grid: { position: 'absolute', left: 0, right: 0, height: 1 },
  canvas: { position: 'absolute', left: 0, right: 0, top: INSET, bottom: INSET },
  xAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: themeTokens.spacing[1] },
})
