import { fireEvent, render } from '@testing-library/react-native'
import { firstShortfall } from '@wondermoney/shared/account-shortfall'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'
import { touchHeight } from '@/test/touch-target'

import { ForecastLine, ForecastUpcoming } from './forecast-card'
import type { AccountForecastDto } from './forecast-contract'

const mockCapture = jest.fn()
const initialAppState = AppState.currentState
jest.mock('@/lib/telemetry/use-inspection-scope', () => ({ useInspectionScope: () => ({ focused: true, scope: 1 }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
beforeEach(() => { AppState.currentState = 'active'; mockCapture.mockClear() })
afterEach(() => { AppState.currentState = initialAppState })

const series: AccountForecastDto = {
  accountKey: 7,
  complete: true,
  currency: 'EUR',
  lowPoint: { balance: 900, date: '2026-03-06' },
  openingBalance: 1000,
  points: [{ balance: 900, date: '2026-03-06' }],
  projected: [],
}

async function renderCard(value: AccountForecastDto) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><ForecastUpcoming locale="en" state={{ status: 'loaded', series: value }} /></I18nextProvider>)
}

describe('ForecastUpcoming', () => {
  it('lists the card installments still to come as projections, with their "n/N"', async () => {
    const view = await renderCard({ ...series, projectedInstallments: [{ accountKey: 7, amount: 25, currency: 'EUR', date: '2026-03-05', installmentCount: 12, installmentNumber: 3, installmentPlanKey: 11, name: 'Laptop' }] })
    expect(view.getByText('Next installments')).toBeOnTheScreen()
    expect(view.getByText('Laptop')).toBeOnTheScreen()
    expect(view.getByTestId('forecast-installment-11-3')).toHaveTextContent('3/12')
    expect(view.getByText('Not counted in reports')).toBeOnTheScreen()
  })

  it('shows nothing extra for a series without them', async () => {
    const view = await renderCard(series)
    expect(view.queryByText('Next installments')).not.toBeOnTheScreen()
    expect(view.queryByText('Not counted in reports')).not.toBeOnTheScreen()
  })
})

function crossing(accountKey = 7) {
  const account = {
    accountKey, accountType: 'CHECKING', source: 'manual', balance: 35, closed: false,
    currencyKey: { code: 'JPY' }, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 0.2,
  }
  const now = new Date()
  const day = (i: number) => new Date(now.getTime() + i * 86400000).toISOString().slice(0, 10)
  const points = Array.from({ length: 30 }, (_, i) => ({ date: day(i), balance: 25 - 10 * Math.min(i, 4) }))
  const value = {
    accountKey, complete: true, currency: 'JPY', openingBalance: 35, points, lowPoint: points[4],
    projected: ['Water', 'Power', 'Phone', 'Transit', 'Later bill'].map((name, i) => ({
      name, accountKey, currency: 'JPY', amount: 10, date: day(i), seriesKey: i + 1,
    })),
  }
  const shortfall = firstShortfall(account, { from: day(0), days: 30 }, value, now)
  return { status: 'loaded' as const, series: value, shortfall }
}

describe('forecast shortfall', () => {
  it('opens all contributors through the first shortfall, then leaves the low point and preview after dismissal', async () => {
    const i18n = await initMobileI18n('en')
    const page = (account = 7) => {
      const state = crossing(account)
      return (
        <I18nextProvider i18n={i18n}>
          <ForecastLine days={30} locale="en" state={state} />
          <ForecastUpcoming locale="en" state={state} />
        </I18nextProvider>
      )
    }
    const view = await render(page())
    expect(view.getByLabelText('-¥5')).toBeOnTheScreen()
    expect(view.queryByText('Transit')).toBeNull()
    const review = view.getByRole('button', { name: 'Review payments' })
    expect(touchHeight(review)).toBeGreaterThanOrEqual(44)
    expect(mockCapture).not.toHaveBeenCalled()
    await fireEvent.press(review)
    const expected = (action: string) => ['in_app_nudge_interacted', { nudge: 'forecast_shortfall', action }]
    expect(mockCapture.mock.calls).toEqual(['shown', 'clicked'].map(expected))
    expect(view.getByText(/Payments through/)).toBeOnTheScreen()
    expect(view.getByText('Transit')).toBeOnTheScreen()
    expect(view.queryByText('Later bill')).toBeNull()
    let sheet = view.getByText('Transit').parent
    while (sheet && !sheet.props.onShow) sheet = sheet.parent
    if (!sheet) throw new Error('Missing inspection sheet')
    await fireEvent(sheet, 'show')
    await fireEvent(sheet, 'show')
    await fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0])
    const dismiss = view.getByRole('button', { name: 'Dismiss' })
    expect(touchHeight(dismiss)).toBeGreaterThanOrEqual(44)
    await fireEvent.press(dismiss)
    expect(mockCapture.mock.calls).toEqual(['shown', 'clicked', 'completed', 'dismissed'].map(expected))
    await view.rerender(page())
    expect(view.queryByText('Review payments')).toBeNull()
    expect(view.getByLabelText('-¥15')).toBeOnTheScreen()
    expect(view.getByText('Phone')).toBeOnTheScreen()
    await view.rerender(page(8))
    expect(view.getByText('Review payments')).toBeOnTheScreen()
  })

  it.each(['en', 'es', 'fr', 'it', 'de', 'pt-PT'])('names the calendar date and opens the localized review in %s', async locale => {
    const i18n = await initMobileI18n(locale)
    const state = crossing()
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(state.series.points[3].date))
    const view = await render(
      <I18nextProvider i18n={i18n}><ForecastLine days={30} locale={locale} state={state} /></I18nextProvider>,
    )
    expect(view.getByText(i18n.t('accountForecast.shortfall', { date }))).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: i18n.t('accountForecast.review') }))
    expect(view.getByRole('header', { name: i18n.t('accountForecast.through', { date }) })).toBeOnTheScreen()
    expect(view.getByText('Transit')).toBeOnTheScreen()
  })

  it('keeps the shortfall out of visible and accessible text while amounts are hidden', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}><ForecastLine days={30} locale="en" state={crossing()} /></I18nextProvider>,
      { wrapper: PrivacyModeProvider },
    )
    expect(await view.findByLabelText('Hidden amount')).toBeOnTheScreen()
    expect(mockCapture).not.toHaveBeenCalled()
    expect(renderedText(view.toJSON())).not.toMatch(/below zero|Review payments|¥5|¥15/)
  })
})
