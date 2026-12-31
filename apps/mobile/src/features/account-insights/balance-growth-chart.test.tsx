import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { toBalancePoints } from './balance-growth'
import { BalanceGrowthChart } from './balance-growth-chart'

jest.mock('victory-native', () => ({ Area: () => null, CartesianChart: () => null, Line: () => null, Scatter: () => null }))

const points = toBalancePoints([{ date: '2026-12-30', balance: 40, dailyAmount: 0 }, { date: '2026-12-31', balance: 35, dailyAmount: 5 }])
const projection = toBalancePoints([{ date: '2026-12-31', balance: 25, dailyAmount: 0 }, { date: '2027-01-29', balance: -15.5, dailyAmount: 0 }])

async function renderChart(props: Partial<React.ComponentProps<typeof BalanceGrowthChart>> = {}, locale = 'en', hidden = false) {
  const i18n = await initMobileI18n(locale)
  return render(
    <I18nextProvider i18n={i18n}><BalanceGrowthChart currency="EUR" locale={locale} points={points} projection={projection} {...props} /></I18nextProvider>,
    hidden ? { wrapper: PrivacyModeProvider } : undefined,
  )
}

describe('BalanceGrowthChart', () => {
  it('names the projection in its key, on its axis and for a screen reader', async () => {
    const view = await renderChart()
    expect(view.getByRole('image', { name: 'Balance growth, Today: €35.00, Projected balance, Jan 29, 2027: -€15.50' })).toBeOnTheScreen()
    expect(view.getByText('Projected balance', { includeHiddenElements: true })).toBeOnTheScreen()
    expect(view.getByText('Today')).toBeOnTheScreen()
    expect(view.getByText('Jan 29')).toBeOnTheScreen()
  })

  it.each([
    ['JPY', -5, '-¥5'],
    ['KWD', -0.375, '-KWD 0.375'],
  ])('reads %s with the decimals it has', async (currency, balance, text) => {
    const view = await renderChart({ currency, projection: [projection[0]!, { ...projection[1]!, balance }] })
    expect(view.getByRole('image', { name: new RegExp(`${text.replace(' ', '\\s')}$`) })).toBeOnTheScreen()
  })

  it('spaces the colon as French does', async () => {
    const view = await renderChart({}, 'fr')
    expect(view.getByRole('image').props.accessibilityLabel).toMatch(/Aujourd’hui\u202f: 35,00.*Solde prévu, 29 janv\. 2027\u202f: -15,50/)
  })

  it('is the plain chart without a projection', async () => {
    const view = await renderChart({ projection: [] })
    expect(view.getByRole('image', { name: 'Balance growth' })).toBeOnTheScreen()
    expect(view.queryByText('Today')).toBeNull()
    expect(view.queryByTestId('projection-key', { includeHiddenElements: true })).toBeNull()
  })

  it('keeps hidden amounts out of its labels and its name', async () => {
    const view = await renderChart({}, 'en', true)
    expect(await view.findByRole('image', { name: 'Balance growth, Today: Hidden amount, Projected balance, Jan 29, 2027: Hidden amount' })).toBeOnTheScreen()
    expect(renderedText(view.toJSON())).not.toMatch(/€\d|15\.5|35/)
  })
})
