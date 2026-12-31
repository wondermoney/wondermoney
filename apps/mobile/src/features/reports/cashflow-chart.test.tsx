import { fireEvent, render } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { CashflowChart } from './cashflow-chart'

type Rect = { x: number; width: number }

// The chart library is the real one, so the bars are where it puts them; only the canvas it draws on is replaced.
const mockBars = new Map<string, Rect[]>()
jest.mock('@shopify/react-native-skia', () => {
  const { View: Box } = jest.requireActual('react-native')
  const pathBuilder = () => {
    const rects: Rect[] = []
    const builder: Record<string, unknown> = { addRRect: ({ rect }: { rect: Rect }) => { rects.push(rect); return builder }, build: () => ({ rects }) }
    return new Proxy(builder, { get: (target, name: string) => target[name] ?? (() => undefined) })
  }
  const known: Record<string, unknown> = {
    __esModule: true,
    Canvas: Box,
    Group: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Path: ({ color, path }: { color: string; path: { rects?: Rect[] } }) => { if (path?.rects?.length) mockBars.set(color, path.rects); return null },
    Skia: { Path: { Make: pathBuilder, MakeFromSVGString: () => ({}) }, PathBuilder: { Make: pathBuilder }, Color: (value: string) => value },
    useCanvasRef: () => ({ current: null }),
    useFont: () => null,
  }
  return new Proxy(known, { get: (target, name: string) => name in target ? target[name] : () => null })
})

const WIDTH = 330

/** The chart for `count` months, laid out `WIDTH` points wide. */
async function draw(count: number) {
  const months = Array.from({ length: count }, (_, index) => new Date(Date.UTC(2026, index, 1)).toISOString())
  const view = await render(
    <CashflowChart
      accessibilityLabel="Cash flow"
      currency="EUR"
      locale="en"
      months={months}
      points={months.map((_, x) => ({ x, income: 2000, expenses: 1500, net: 500 }))}
    />,
  )
  for (const box of view.container.queryAll((node) => typeof node.props.onLayout === 'function')) {
    await fireEvent(box, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: WIDTH, height: 176 } } })
  }
  return view
}

/** Where a month's label is centred, in points. */
function labelCentre(view: Awaited<ReturnType<typeof draw>>, name: string): number {
  const label = view.getByText(name).parent
  const { left, marginLeft, width } = StyleSheet.flatten(label?.props.style)
  return (parseFloat(left) / 100) * WIDTH + marginLeft + width / 2
}

describe('CashflowChart', () => {
  beforeEach(() => mockBars.clear())

  it.each([1, 2, 6])('stands the two bars of each of %s months side by side at its label', async (count) => {
    const view = await draw(count)
    const [income, expenses] = [...mockBars.values()]

    expect([income?.length, expenses?.length]).toEqual([count, count])
    for (let index = 0; index < count; index += 1) {
      const centre = labelCentre(view, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'][index]!)
      const [left, right] = [income![index]!, expenses![index]!]
      // The label is in the middle of the pair, and each bar begins within a few points of it.
      expect((left.x + right.x + right.width) / 2).toBeCloseTo(centre)
      expect(left.x + left.width).toBeLessThan(centre)
      expect(right.x).toBeGreaterThan(centre)
      expect(right.x - centre).toBeLessThan(5)
      // As wide as with six months: a month alone does not spread over the chart.
      expect(right.width).toBeCloseTo((WIDTH * 0.55 * 0.85) / 6 / 2)
    }
  })
})
