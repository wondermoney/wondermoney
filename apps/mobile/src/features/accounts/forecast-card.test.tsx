import { fireEvent, render } from '@testing-library/react-native'
import { firstShortfall } from '@wondermoney/shared/account-shortfall'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'
import { touchHeight } from '@/test/touch-target'

import { drawnForecast, ForecastLine, ForecastUpcoming } from './forecast-card'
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

const bills = (count: number, date = (index: number) => `2026-03-${String(index + 1).padStart(2, '0')}`) =>
  Array.from({ length: count }, (_, index) => ({ accountKey: 7, amount: 10, currency: 'EUR', date: date(index), name: `Bill ${index + 1}`, seriesKey: index + 1 }))

describe('the payments still to come', () => {
  it('keeps to the next three and opens the rest in place', async () => {
    const view = await renderCard({ ...series, projected: bills(5) })
    expect(view.getAllByText(/^Bill /).map((row) => row.props.children)).toEqual(['Bill 1', 'Bill 2', 'Bill 3'])
    const more = view.getByRole('button', { name: 'Show all (5)' })
    expect(touchHeight(more)).toBeGreaterThanOrEqual(44)
    await fireEvent.press(more)
    expect(view.getAllByText(/^Bill /)).toHaveLength(5)
    await fireEvent.press(view.getByRole('button', { name: 'Show fewer' }))
    expect(view.getAllByText(/^Bill /)).toHaveLength(3)
  })

  it('offers no more when all of them are there', async () => {
    const view = await renderCard({ ...series, projected: bills(3) })
    expect(view.getAllByText(/^Bill /)).toHaveLength(3)
    expect(view.queryByRole('button')).toBeNull()
  })

  it('opens the installments and the payments apart', async () => {
    const installments = bills(5).map((item, index) => ({ ...item, installmentCount: 12, installmentNumber: index + 1, installmentPlanKey: 11, name: `Laptop ${index + 1}` }))
    const view = await renderCard({ ...series, projected: bills(4), projectedInstallments: installments })
    await fireEvent.press(view.getByRole('button', { name: 'Show all (5)' }))
    expect(view.getAllByText(/^Laptop /)).toHaveLength(5)
    expect(view.getAllByText(/^Bill /)).toHaveLength(3)
  })

  it('names every payment of the day the balance falls below zero, whose order is not known', async () => {
    const i18n = await initMobileI18n('en')
    const projected = bills(8, (index) => (index < 4 ? `2026-03-0${index + 1}` : index < 7 ? '2026-03-15' : '2026-03-20'))
    const shortfall = { expiresAt: Date.now() + 1000, point: { balance: -5, date: '2026-03-15' }, revision: '1' }
    const page = <I18nextProvider i18n={i18n}><ForecastUpcoming locale="en" state={{ status: 'loaded', series: { ...series, projected }, shortfall }} /></I18nextProvider>
    const view = await render(page)
    expect(view.getAllByText(/^Bill /).map((row) => row.props.children)).toEqual(['Bill 1', 'Bill 2', 'Bill 3', 'Bill 5', 'Bill 6', 'Bill 7'])
    await view.unmount()
    // No warning while amounts are hidden, so nothing in the list hints at one.
    const hidden = await render(page, { wrapper: PrivacyModeProvider })
    await hidden.findAllByLabelText('Hidden amount')
    expect(hidden.getAllByText(/^Bill /).map((row) => row.props.children)).toEqual(['Bill 1', 'Bill 2', 'Bill 3'])
  })
})

describe('one forecast behind the chart, the low point and the warning', () => {
  it('has nothing to draw without a figure, or after a failed refresh', async () => {
    expect(drawnForecast({ status: 'loaded', series })).toBe(series)
    for (const state of [undefined, { status: 'error' as const }, { status: 'loading' as const }, { status: 'unavailable' as const }, { status: 'loaded' as const, series: { ...series, lowPoint: null, openingBalance: null, points: [] } }, { status: 'loaded' as const, series, stale: true }]) {
      expect(drawnForecast(state)).toBeNull()
    }
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><ForecastLine days={30} locale="en" state={{ status: 'loaded', series, stale: true }} /></I18nextProvider>)
    expect(view.getByTestId('account-forecast')).toHaveTextContent('Could not load this section. Pull down to try again.')
  })
})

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
    // The next three, and the fourth because it takes the balance below zero.
    for (const name of ['Water', 'Power', 'Phone', 'Transit']) expect(view.getByText(name)).toBeOnTheScreen()
    expect(view.queryByText('Later bill')).toBeNull()
    const review = view.getByRole('button', { name: 'Review payments' })
    expect(touchHeight(review)).toBeGreaterThanOrEqual(44)
    expect(mockCapture).not.toHaveBeenCalled()
    await fireEvent.press(review)
    const expected = (action: string) => ['in_app_nudge_interacted', { nudge: 'forecast_shortfall', action }]
    expect(mockCapture.mock.calls).toEqual(['shown', 'clicked'].map(expected))
    expect(view.getByText(/Payments through/)).toBeOnTheScreen()
    // Once on the page, once in the review.
    expect(view.getAllByText('Transit')).toHaveLength(2)
    expect(view.queryByText('Later bill')).toBeNull()
    let sheet = view.getAllByText('Transit')[0]!.parent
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
