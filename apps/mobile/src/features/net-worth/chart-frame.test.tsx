import { render, screen } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { StyleSheet } from 'react-native'

import { CashflowChart } from '@/features/reports/cashflow-chart'

import { chartScale } from './home-model'
import { NetWorthChart } from './net-worth-chart'

const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}))

/** The canvas inside the frame: its height less the inset above and below. */
const PLOT_HEIGHT = 160

type Datum = Record<string, number | null>
type ChartProps = {
  data: Datum[]
  xKey: string
  yKeys: string[]
  domain: { x?: [number, number]; y: [number, number] }
  yAxis: { lineWidth: number }[]
  children: (args: unknown) => ReactElement<{ children: unknown }>
}

/** What the chart drew, by series: the canvas height of each point, and where fills and bars start. */
let drawn: { series: Record<string, (number | null)[]>; areaBase: number | null; zero: number }

// The Skia canvas can't draw here, so the chart's stand-in works out its positions with the
// library's own scale code and keeps them.
jest.mock('victory-native', () => {
  const Area = () => null
  const Bars = Object.assign(() => null, { Bar: () => null })
  const { transformInputData } = jest.requireActual('../../../../../node_modules/victory-native/src/cartesian/utils/transformInputData')
  return {
    Area,
    BarGroup: Bars,
    Line: () => null,
    Scatter: () => null,
    CartesianChart: ({ data, xKey, yKeys, domain, yAxis, children }: ChartProps) => {
      const result = transformInputData({
        data, xKey, yKeys, domain,
        outputWindow: { xMin: 0, xMax: 300, yMin: 0, yMax: 160 },
        xAxis: { axisSide: 'bottom', labelPosition: 'outset', labelOffset: 2, tickCount: 5 },
        yAxes: yAxis.map((axis) => ({ axisSide: 'left', labelPosition: 'outset', labelOffset: 4, tickCount: 5, yKeys, ...axis })),
      })
      const yScale = result.yAxes[0].yScale
      const series = Object.fromEntries(yKeys.map((key) => [key, result.y[key].o]))
      const tree = children({ points: series, yScale, chartBounds: { left: 0, right: 300, top: 0, bottom: 160 } })
      const area = [tree.props.children].flat().find((child) => (child as ReactElement | null)?.type === Area) as ReactElement<{ y0: number }> | undefined
      drawn = { series, areaBase: area?.props.y0 ?? null, zero: yScale(0) }
      return null
    },
  }
})

/** The frame's gridlines, as heights on the canvas, in the order of the scale's ticks. */
function gridlines(chart: ReturnType<typeof screen.getByTestId>): number[] {
  return chart.queryAll((node) => StyleSheet.flatten(node.props.style)?.height === 1)
    .map((node) => StyleSheet.flatten(node.props.style).top - 8)
}

/** Where the labels say a value belongs: between its two neighbouring gridlines. */
function labelledHeight(value: number, ticks: readonly number[], lines: readonly number[]): number {
  const upper = Math.max(1, ticks.findIndex((tick) => tick >= value))
  const share = (value - ticks[upper - 1]!) / (ticks[upper]! - ticks[upper - 1]!)
  return lines[upper - 1]! + share * (lines[upper]! - lines[upper - 1]!)
}

const frame = { currency: 'EUR', locale: 'en', accessibilityLabel: 'Chart' }

describe('money charts plot on the scale their labels name', () => {
  it.each([
    ['a scale that is not round to the library (0 to 104K)', [92_000, 93_250, 103_070]],
    ['small values', [3, 11]],
    ['values below zero', [-13_400, 2_000, 21_300]],
    ['only values below zero', [-61_000, -57_300]],
    ['nothing but zero', [0, 0]],
    ['millions', [1_000_001, 1_234_567]],
  ])('net worth: %s', async (_name, values) => {
    await render(<NetWorthChart {...frame} points={values.map((value, index) => ({ date: `2026-0${index + 1}-28`, value }))} />)
    const { ticks } = chartScale(values)
    const lines = gridlines(screen.getByTestId('net-worth-chart'))
    expect(lines).toHaveLength(ticks.length)
    expect(lines[0]).toBeCloseTo(PLOT_HEIGHT)
    expect(lines.at(-1)).toBeCloseTo(0)
    values.forEach((value, index) => expect(drawn.series.value![index]).toBeCloseTo(labelledHeight(value, ticks, lines)))
    // The fill ends on the €0 line, under values above it and over values below it.
    expect(drawn.areaBase).toBeCloseTo(lines[ticks.indexOf(0)]!)
  })

  it('marks a day on the line itself', async () => {
    await render(<NetWorthChart {...frame} markedDates={new Set(['2026-02-28'])} points={[{ date: '2026-01-28', value: 92_000 }, { date: '2026-02-28', value: 103_070 }]} />)
    expect(drawn.series.marked).toEqual([null, drawn.series.value![1]])
  })

  it.each([
    ['months in the black', [{ income: 2_640, expenses: 1_880, net: 760 }, { income: 2_510, expenses: 1_100, net: 1_410 }]],
    ['a month in the red', [{ income: 1_200, expenses: 2_930, net: -1_730 }, { income: 2_510, expenses: 1_100, net: 1_410 }]],
  ])('cash flow: %s', async (_name, months) => {
    await render(<CashflowChart {...frame} months={['2026-06-01', '2026-07-01']} points={months.map((month, x) => ({ x, ...month }))} />)
    const { ticks } = chartScale(months.flatMap((month) => Object.values(month)))
    const lines = gridlines(screen.getByTestId('cashflow-chart'))
    // Bars start at the library's zero, which has to be the €0 line.
    expect(drawn.zero).toBeCloseTo(lines[ticks.indexOf(0)]!)
    for (const key of ['income', 'expenses', 'net'] as const) {
      months.forEach((month, index) => expect(drawn.series[key]![index]).toBeCloseTo(labelledHeight(month[key], ticks, lines)))
    }
  })

  it('leaves a month with nothing recorded out', async () => {
    await render(<CashflowChart {...frame} months={['2026-06-01', '2026-07-01']} points={[{ x: 0, income: null, expenses: null, net: null }, { x: 1, income: 900, expenses: 200, net: 700 }]} />)
    expect(drawn.series.net![0]).toBeNull()
  })
})

describe('money labels beside the plot', () => {
  afterEach(() => { mockWindow.fontScale = 1 })

  it.each([1, 1.3, 2])('are never cut short at font size %d', async (fontScale) => {
    mockWindow.fontScale = fontScale
    await render(<NetWorthChart {...frame} points={[{ date: '2026-01-28', value: 92_000 }, { date: '2026-02-28', value: 103_070 }]} />)
    const label = screen.getByText('€104K')
    // The column grows with the text, and what still doesn't fit shrinks instead of ending in "…".
    expect(StyleSheet.flatten(label.parent!.props.style).width).toBeGreaterThanOrEqual(56 * Math.min(fontScale, 1.5))
    expect(label.props).toMatchObject({ adjustsFontSizeToFit: true, numberOfLines: 1 })
  })
})
