import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { AssetPriceChart, type AssetPriceChartState } from './asset-price-chart'

const palette = themeTokens.colors.light

// Real CartesianChart/Line render onto a Skia canvas, which needs a native (or WASM CanvasKit)
// backend unavailable in this project's jest environment (same reasoning as
// portfolio-performance-chart.test.tsx). This suite only asserts on this component's own
// state-to-UI logic.
let drawn: { data: { x: number; value: number }[]; domain: { y: [number, number] } }
jest.mock('victory-native', () => ({
  CartesianChart: (props: typeof drawn & { children: (args: { points: { value: unknown } }) => React.ReactNode }) => {
    drawn = props
    return props.children({ points: { value: [] } })
  },
  Line: () => null,
}))

let mockHidden = false
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
afterEach(() => { mockHidden = false })

async function renderChart(state: AssetPriceChartState, { currency = 'USD' as string | null, language = 'en' as const, onSelectPeriod = jest.fn() } = {}) {
  const i18n = await initMobileI18n(language)
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <AssetPriceChart currency={currency} state={state} period="1Y" onSelectPeriod={onSelectPeriod} palette={palette} />
    </I18nextProvider>,
  )
  return { view, onSelectPeriod }
}

describe('AssetPriceChart', () => {
  it('shows a loading indicator while the history loads', async () => {
    const { view } = await renderChart({ status: 'loading' })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows an alert when the history failed to load', async () => {
    const { view } = await renderChart({ status: 'error' })
    expect(view.getByRole('alert')).toHaveTextContent(/could not load price history/i)
  })

  it('shows an empty-history message rather than a blank chart', async () => {
    const { view } = await renderChart({ status: 'loaded', points: [] })
    expect(view.getByText(/not enough price history/i)).toBeOnTheScreen()
    expect(view.queryByTestId('asset-price-chart')).not.toBeOnTheScreen()
  })

  const days = (...values: number[]) => values.map((value, index) => ({ x: Date.UTC(2026, 5, 1 + index), value }))

  it('names the prices and the first and last day around the line', async () => {
    const { view } = await renderChart({ status: 'loaded', points: days(262.4, 301.15, 338.9) })
    for (const label of ['$250', '$275', '$300', '$325', '$350', 'Jun 1, 2026', 'Jun 3, 2026']) expect(view.getByText(label)).toBeOnTheScreen()
    expect(view.queryByText('$0')).toBeNull()
  })

  it('draws the line on the scale its labels name', async () => {
    await renderChart({ status: 'loaded', points: days(262.4, 338.9) })
    // In steps of 25, from 250 to 350.
    expect(drawn.domain.y).toEqual([10, 14])
    expect(drawn.data.map(({ value }) => value)).toEqual([expect.closeTo(10.496), expect.closeTo(13.556)])
  })

  it('reads the period and the range out', async () => {
    const { view } = await renderChart({ status: 'loaded', points: days(262.4, 338.9, 301.15) })
    expect(view.getByRole('image', { name: 'Price from Jun 1, 2026 to Jun 3, 2026, between $262.40 and $338.90' })).toBeOnTheScreen()
  })

  it('shows plain numbers while the currency is unknown', async () => {
    const { view } = await renderChart({ status: 'loaded', points: days(262.4, 338.9) }, { currency: null })
    expect(view.getByText('275')).toBeOnTheScreen()
  })

  it('hides the prices with the other amounts', async () => {
    mockHidden = true
    const { view } = await renderChart({ status: 'loaded', points: days(262.4, 338.9) })
    expect(view.getAllByText('$•••••').length).toBeGreaterThan(1)
    expect(view.queryByText(/^\$\d/)).toBeNull()
    expect(view.getByRole('image', { name: /between Hidden amount and Hidden amount/ })).toBeOnTheScreen()
  })

  it('lets the user switch periods', async () => {
    const { view, onSelectPeriod } = await renderChart({ status: 'loading' })
    await fireEvent.press(view.getByRole('tab', { name: '1M' }))
    expect(onSelectPeriod).toHaveBeenCalledWith('1M')
    await fireEvent.press(view.getByRole('tab', { name: 'All' }))
    expect(onSelectPeriod).toHaveBeenCalledWith('ALL')
  })
})
