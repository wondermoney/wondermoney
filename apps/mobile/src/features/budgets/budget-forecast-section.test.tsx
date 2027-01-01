import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { chartScale } from '@/features/net-worth/home-model'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { budgetForecastResponseSchema, createBudgetForecastEndpoint, type BudgetForecastMonthDto } from './budget-forecast-contract'
import { BudgetForecastSection, type BudgetForecastState } from './budget-forecast-section'

let mockPlotted: { data: Record<string, number>[]; domain: { y: [number, number] } } | null = null
let mockBarWidth: number | undefined = 0
jest.mock('victory-native', () => ({
  BarGroup: Object.assign((props: { barWidth?: number }) => { mockBarWidth = props.barWidth; return null }, { Bar: () => null }),
  CartesianChart: (props: NonNullable<typeof mockPlotted> & { children: (args: unknown) => unknown }) => {
    mockPlotted = props
    return props.children({ points: { income: [], expectedSpend: [] }, chartBounds: {} })
  },
}))

const month = (overrides: Partial<BudgetForecastMonthDto>): BudgetForecastMonthDto => ({
  adjustment: 0, budgeted: 300, carriedIn: 0, complete: true, expectedSpend: 300, goals: 0, income: 2000, kind: 'future', month: 1, net: 1700, projectedSpend: 45, spent: null, year: 2027, ...overrides,
})

/** A response as the API sends it, with the fields the phone leaves out. */
const response = (months: BudgetForecastMonthDto[], overrides: Record<string, unknown> = {}) => budgetForecastResponseSchema.parse({
  asOf: '2026-12-31',
  basis: { plannedIncome: [{ amount: 2000, name: 'Salary' }], recurringItems: [{ amount: 45, cadence: 'monthly', categoryKey: 1, currencyCode: 'EUR', name: 'Veg box', originalAmount: 45, recurringSeriesKey: 1 }] },
  budgetKey: 3,
  completeness: { currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedRecurringItems: 0, unconvertedTransactions: 0 },
  currencyCode: 'EUR',
  months: months.map((item) => ({ ...item, available: item.budgeted + item.carriedIn + item.adjustment, recurring: [] })),
  ...overrides,
})

const december = month({ kind: 'current', year: 2026, month: 12, spent: 120.5, budgeted: 280, carriedIn: -20, expectedSpend: 260, net: 1740 })

async function renderSection(state: BudgetForecastState, { locale = 'en', hidden = false } = {}) {
  const i18n = await initMobileI18n(locale)
  const onSelectMonths = jest.fn()
  const onRetry = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}><BudgetForecastSection locale={locale} months={6} onRetry={onRetry} onSelectMonths={onSelectMonths} state={state} /></I18nextProvider>,
    hidden ? { wrapper: PrivacyModeProvider } : undefined,
  )
  return { view, onRetry, onSelectMonths }
}
const loaded = (...args: Parameters<typeof response>): BudgetForecastState => ({ status: 'loaded', forecast: response(...args) })

describe('BudgetForecastSection', () => {
  it('shows the figures the API sends, with spending only in the current month', async () => {
    const { view } = await renderSection(loaded([december, month({})]))
    expect(view.getByLabelText('December 2026, Actual so far, then projected, Left over: €1,740.00, Planned: €280.00, Carried in: -€20.00, Spent so far: €120.50, Recurring (projected): €45.00, Expected spending: €260.00, Planned income: €2,000.00')).toBeOnTheScreen()
    // A later month has no spending and nothing carried: dashes, never zeros.
    expect(view.getByLabelText('January 2027, Projected, Left over: €1,700.00, Planned: €300.00, Carried in: Not available, Spent so far: Not available, Recurring (projected): €45.00, Expected spending: €300.00, Planned income: €2,000.00')).toBeOnTheScreen()
    expect(within(view.getByTestId('budget-forecast-2027-1')).getAllByText('—')).toHaveLength(2)
  })

  it('says what adjustments add to a month that has one, and nothing in the others', async () => {
    const { view } = await renderSection(loaded([{ ...december, adjustment: 400 }, month({})]))
    expect(view.getByLabelText(/^December 2026.*Adjustments: €400\.00/)).toBeOnTheScreen()
    expect(within(view.getByTestId('budget-forecast-2027-1')).queryByText('Adjustments')).toBeNull()
  })

  it('shows what goals take off what is left over only for the budget that counts them', async () => {
    const counting = loaded([{ ...december, expectedSpend: 1750, goals: 100, income: 1800, net: -50 }, month({})])
    const { view } = await renderSection(counting)
    expect(view.getByLabelText(/^December 2026.*Left over: -€50\.00.*Expected spending: €1,750\.00, Goals: €100\.00, Planned income: €1,800\.00$/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^January 2027.*Goals: €0\.00/)).toBeOnTheScreen()
    await view.unmount()

    const german = await renderSection(counting, { locale: 'de' })
    expect(within(german.view.getByTestId('budget-forecast-2026-12')).getByText('Übrig')).toBeOnTheScreen()
    await german.view.unmount()

    const hidden = await renderSection(counting, { hidden: true })
    expect((await hidden.view.findAllByLabelText(/Goals: Hidden amount/)).length).toBe(2)
    await hidden.view.unmount()

    expect((await renderSection(loaded([december, month({})]))).view.queryByText('Goals')).toBeNull()
  })

  it('spaces the colon as French does', async () => {
    const { view } = await renderSection(loaded([december]), { locale: 'fr' })
    expect(view.getByTestId('budget-forecast-2026-12').props.accessibilityLabel).not.toMatch(/\w: /)
  })

  it('draws planned income and expected spending from zero, on the scale of its labels', async () => {
    await renderSection(loaded([december, month({ expectedSpend: 2300, net: -300 })]))
    const step = chartScale([2000, 260, 2300]).ticks[1]!
    expect(mockPlotted!.data).toEqual([{ x: 0, income: 2000 / step, expectedSpend: 260 / step }, { x: 1, income: 2000 / step, expectedSpend: 2300 / step }])
    expect(mockPlotted!.domain.y[0]).toBe(0)
    // Two bars of a fixed width overlap on a narrow phone, so the chart library fits them to the month.
    expect(mockBarWidth).toBeUndefined()
  })

  it('says what the forecast stands on, and lists its recurring items when asked', async () => {
    const { view } = await renderSection(loaded([december]))
    expect(view.getByText(/actual up to Dec 31, 2026;.* and 1 recurring item, not money spent/)).toBeOnTheScreen()
    expect(view.queryByText('Veg box')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: '1 recurring item in this forecast' }))
    expect(view.getByText('Veg box')).toBeOnTheScreen()
    expect(view.getByText('monthly')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide recurring items' }))
    expect(view.queryByText('Veg box')).toBeNull()
  })

  it('has no list to open without recurring items, and reads a cadence it does not know', async () => {
    const { view } = await renderSection(loaded([december], { basis: { recurringItems: [] } }))
    expect(view.getByText(/and no recurring items, not money spent/)).toBeOnTheScreen()
    expect(view.queryByRole('button')).toBeNull()
    expect(response([december], { basis: { recurringItems: [{ amount: 1, cadence: 'daily', name: 'Tram', recurringSeriesKey: 2 }] } }).basis.recurringItems[0]!.cadence).toBeNull()
  })

  it('marks the months that leave out what could not be converted', async () => {
    const { view } = await renderSection(loaded([{ ...december, complete: false }, month({})], { completeness: { currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['GBP', 'USD'] } }))
    expect(view.getByText(/^Some amounts in GBP and USD couldn't be converted/)).toBeOnTheScreen()
    expect(within(view.getByTestId('budget-forecast-2026-12')).getByText(/incomplete$/)).toBeOnTheScreen()
    expect(within(view.getByTestId('budget-forecast-2027-1')).queryByText(/incomplete/)).toBeNull()
  })

  it.each([
    ['JPY', '¥1,740', '-¥5'],
    ['KWD', 'KWD\u00a01,740.125', '-KWD\u00a00.375'],
  ])('writes %s with its own decimals, below zero too', async (currencyCode, over, under) => {
    const decimals = currencyCode === 'KWD' ? [1740.125, -0.375] : [1740, -5]
    const { view } = await renderSection(loaded([{ ...december, net: decimals[0]! }, month({ net: decimals[1]! })], { currencyCode }))
    expect(within(view.getByTestId('budget-forecast-2026-12')).getByText(over)).toBeOnTheScreen()
    const net = within(view.getByTestId('budget-forecast-2027-1')).getByText(under)
    // Red with its minus sign: more is expected to go out than to come in.
    expect(StyleSheet.flatten(net.props.style).color).not.toBe(StyleSheet.flatten(within(view.getByTestId('budget-forecast-2026-12')).getByText(over).props.style).color)
  })

  it('keeps every amount hidden in privacy mode, spoken ones too', async () => {
    const { view } = await renderSection(loaded([december, month({})]), { hidden: true })
    await view.findAllByLabelText(/Left over: Hidden amount/)
    await fireEvent.press(view.getByRole('button', { name: /recurring item/ }))
    expect(renderedText(view.toJSON())).not.toMatch(/€\d|1,7|280|120\.5/)
  })

  it('offers web’s 3, 6 and 12 months', async () => {
    const { view, onSelectMonths } = await renderSection(loaded([december]))
    expect(view.getAllByRole('tab').map((tab) => [tab.props.accessibilityLabel, tab.props.accessibilityState.selected])).toEqual([['3 mo', false], ['6 mo', true], ['12 mo', false]])
    await fireEvent.press(view.getByRole('tab', { name: '6 mo' }))
    expect(onSelectMonths).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('tab', { name: '12 mo' }))
    expect(onSelectMonths).toHaveBeenCalledWith(12)
  })

  it('shows no figure while it loads or when it fails, and can be tried again', async () => {
    const loading = await renderSection({ status: 'loading' })
    expect(loading.view.getByRole('progressbar')).toHaveTextContent('Loading forecast')
    await loading.view.unmount()
    const { view, onRetry } = await renderSection({ status: 'error' })
    expect(view.queryByTestId('budget-forecast-chart')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it.each(['es', 'fr', 'it', 'de', 'pt-PT'])('has its words in %s', async (locale) => {
    const { view } = await renderSection(loaded([{ ...december, complete: false }, month({})]), { locale })
    expect(renderedText(view.toJSON())).not.toMatch(/budgetForecast\.|\{\{/)
  })
})

it('asks for one budget and one of the three spans', () => {
  expect(createBudgetForecastEndpoint(7, 12)).toMatchObject({ method: 'GET', path: '/v1/budget/7/forecast?months=12' })
  expect(() => createBudgetForecastEndpoint(0, 3)).toThrow()
})
