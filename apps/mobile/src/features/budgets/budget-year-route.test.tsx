import { act, render } from '@testing-library/react-native'

import { BudgetYearRoute } from './budget-year-route'

let mockParams: { budgetId?: string | string[]; year?: string | string[] } = { budgetId: '7', year: '2026' }
const mockReplace = jest.fn()
const mockUseBudgetYear = jest.fn()
const mockUseBudgetYearToDate = jest.fn()
const mockUseBudgetDetail = jest.fn()
const mockUseBudgetForecast = jest.fn()
let mockForecast: { months: number; onRetry: () => void; onSelectMonths: (months: number) => void; state: { status: string; forecast?: unknown; updating?: boolean } } | undefined
let mockOnViewMonth: (() => void) | undefined

let mockReadOnly = false
let mockAccountsReadOnly: boolean | undefined
jest.mock('@/features/household/use-write-access', () => ({
  useHouseholdWriteAccess: () => ({ access: mockReadOnly ? 'refused' : 'allowed', refetch: jest.fn() }),
}))
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ replace: mockReplace }) }))
jest.mock('./use-budget-year', () => ({
  useBudgetYear: (...args: unknown[]) => mockUseBudgetYear(...args),
  useBudgetYearToDate: (...args: unknown[]) => mockUseBudgetYearToDate(...args),
}))
jest.mock('./use-budget-detail', () => ({
  useBudgetDetail: (...args: unknown[]) => mockUseBudgetDetail(...args),
}))
jest.mock('./use-budget-forecast', () => ({
  useBudgetForecast: (...args: unknown[]) => mockUseBudgetForecast(...args),
}))
jest.mock('./budget-year-screen', () => ({
  BudgetYearScreen: ({ state, onViewMonth, accountsReadOnly, forecast }: { forecast?: typeof mockForecast; accountsReadOnly?: boolean; state: { status: string; year?: { year: number }; toDate?: { totals: { planned: number } }; toDateStatus?: string }; onViewMonth?: () => void }) => {
    mockAccountsReadOnly = accountsReadOnly
    mockForecast = forecast
    mockOnViewMonth = onViewMonth
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    if (state.toDateStatus) return <Native.Text>{`${state.status}:${state.year?.year}:${state.toDateStatus}`}</Native.Text>
    return <Native.Text>{`${state.status}:${state.year?.year ?? '-'}:${state.toDate?.totals.planned ?? '-'}`}</Native.Text>
  },
}))

// Only the clock is faked: the screen's own timers and promises run as usual.
const fakeDateOnly = () => jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] })
const thisYear = 2026
const loadedQuery = <T,>(data: T) => ({ data, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
const detailWithStartDay = (periodStartDay?: number) => loadedQuery({ budget: { budgetKey: 7, name: 'Plan', visibility: 'household', ...(periodStartDay === undefined ? {} : { periodStartDay }) } })
const yearBudget = { budget: { budgetKey: 7, name: 'Plan', year: 2026, categories: [], accounts: [], incomes: [], currencyCode: 'EUR', description: null } }
const toDateBudget = { budget: { budgetKey: 7, name: 'Plan', year: 2026, categories: [], accounts: [], incomes: [], currencyCode: 'EUR', description: null } }

describe('BudgetYearRoute', () => {
  beforeEach(() => {
    fakeDateOnly()
    jest.setSystemTime(new Date('2026-11-10T12:00:00Z'))
    mockParams = { budgetId: '7', year: String(thisYear) }
    mockUseBudgetDetail.mockReset().mockReturnValue(detailWithStartDay(1))
    mockUseBudgetForecast.mockReset().mockReturnValue({ ...loadedQuery({ currencyCode: 'EUR' }), isPlaceholderData: false })
    mockReplace.mockReset()
    mockReadOnly = false
    mockOnViewMonth = undefined
    mockUseBudgetYear.mockReset().mockReturnValue({ data: yearBudget, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
    mockUseBudgetYearToDate.mockReset().mockReturnValue({ data: toDateBudget, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const monthRoute = (year: number, month: number) => ({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: '7', year: String(year), month: String(month) } })

  it('keeps linked accounts readable even when the displayed year had no accounts', async () => {
    const view = await render(<BudgetYearRoute />)
    expect(mockAccountsReadOnly).toBe(false)
    mockReadOnly = true
    await view.rerender(<BudgetYearRoute />)
    expect(mockAccountsReadOnly).toBe(true)
  })

  it("opens the current budget month from \"View month\", which the budget's start day decides", async () => {
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(25))
    jest.setSystemTime(new Date('2026-11-24T12:00:00Z'))
    const before = await render(<BudgetYearRoute />)
    mockOnViewMonth?.()
    expect(mockReplace).toHaveBeenLastCalledWith(monthRoute(thisYear, 11))
    await before.unmount()

    // From 25 November a budget whose months start on the 25th is in December.
    jest.setSystemTime(new Date('2026-11-25T12:00:00Z'))
    await render(<BudgetYearRoute />)
    mockOnViewMonth?.()
    expect(mockReplace).toHaveBeenLastCalledWith(monthRoute(thisYear, 12))
  })

  it('opens the same calendar month of a past year from "View month", as before', async () => {
    mockParams = { budgetId: '7', year: String(thisYear - 1) }
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(25))
    jest.setSystemTime(new Date('2026-11-25T12:00:00Z'))
    await render(<BudgetYearRoute />)
    mockOnViewMonth?.()
    expect(mockReplace).toHaveBeenCalledWith(monthRoute(thisYear - 1, 11))
  })

  it('maps both the full year and year-to-date data by the validated route year', async () => {
    const view = await render(<BudgetYearRoute />)
    expect(mockUseBudgetYear).toHaveBeenCalledWith(7, thisYear)
    expect(mockUseBudgetDetail).toHaveBeenCalledWith(7)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear, 11)
    expect(view.getByText(`loaded:${thisYear}:0`)).toBeOnTheScreen()
  })

  it("compares this year through the current budget month, which the budget's start day decides", async () => {
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(25))
    jest.setSystemTime(new Date('2026-11-24T23:00:00Z'))
    const before = await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenLastCalledWith(7, thisYear, 11)
    await before.unmount()

    // From 25 November a budget whose months start on the 25th is in December, as on web.
    jest.setSystemTime(new Date('2026-11-25T00:00:00Z'))
    await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenLastCalledWith(7, thisYear, 12)
  })

  it('reads a server without month start days as the calendar month', async () => {
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(undefined))
    jest.setSystemTime(new Date('2026-11-25T00:00:00Z'))
    await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear, 11)
  })

  it("starts the next year's year to date once its first budget month has begun", async () => {
    mockParams = { budgetId: '7', year: String(thisYear + 1) }
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(25))
    jest.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear + 1, 1)
  })

  it("waits for the budget's settings before asking for the year to date", async () => {
    mockUseBudgetDetail.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: false, isLoading: true, isNotFound: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear, null)
    expect(view.getByText(/^loading:/)).toBeOnTheScreen()
  })

  it("maps not-found when the budget's settings 404", async () => {
    mockUseBudgetDetail.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: true, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText('not-found:-:-')).toBeOnTheScreen()
  })

  it("maps an error when the budget's settings fail to load", async () => {
    mockUseBudgetDetail.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText('error:-:-')).toBeOnTheScreen()
  })

  it('compares a past year through December', async () => {
    mockParams = { budgetId: '7', year: String(thisYear - 1) }
    await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear - 1, 12)
  })

  it('shows a year that has not started without a year-to-date comparison', async () => {
    mockParams = { budgetId: '7', year: String(thisYear + 1) }
    mockUseBudgetDetail.mockReturnValue(detailWithStartDay(25))
    mockUseBudgetYearToDate.mockReturnValue({ data: undefined, isInvalidRoute: true, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(mockUseBudgetYearToDate).toHaveBeenCalledWith(7, thisYear + 1, null)
    expect(view.getByText(`loaded:${thisYear + 1}:-`)).toBeOnTheScreen()
  })

  it('rejects a malformed budget id or year without a valid request', async () => {
    mockParams = { budgetId: ['7'], year: String(thisYear) }
    mockUseBudgetYear.mockReturnValue({ data: undefined, isInvalidRoute: true, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(mockUseBudgetYear).toHaveBeenCalledWith(null, thisYear)
    expect(view.getByText('invalid-route:-:-')).toBeOnTheScreen()
  })

  it('keeps the annual plan visible while year-to-date loads', async () => {
    mockUseBudgetYearToDate.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: false, isLoading: true, isNotFound: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText(`loaded:${thisYear}:loading`)).toBeOnTheScreen()
  })

  it('keeps the annual plan visible when only year-to-date is unavailable', async () => {
    mockUseBudgetYearToDate.mockReturnValue({ ...loadedQuery(undefined), isNotFound: true })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText(`loaded:${thisYear}:error`)).toBeOnTheScreen()
  })

  it('asks for six months of forecast at first, then for as many as chosen', async () => {
    await render(<BudgetYearRoute />)
    expect(mockUseBudgetForecast).toHaveBeenLastCalledWith(7, 6)
    expect(mockForecast).toMatchObject({ months: 6, state: { status: 'loaded', forecast: { currencyCode: 'EUR' }, updating: false } })
    mockUseBudgetForecast.mockReturnValue({ ...loadedQuery({ currencyCode: 'EUR' }), isPlaceholderData: true })
    await act(async () => { mockForecast!.onSelectMonths(12) })
    expect(mockUseBudgetForecast).toHaveBeenLastCalledWith(7, 12)
    expect(mockForecast).toMatchObject({ months: 12, state: { updating: true } })
  })

  it('keeps the year when only the forecast fails', async () => {
    mockUseBudgetForecast.mockReturnValue(loadedQuery(undefined))
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText(`loaded:${thisYear}:0`)).toBeOnTheScreen()
    expect(mockForecast!.state).toEqual({ status: 'error' })
  })

  it('drops the forecast, not the year, when only the forecast’s refresh fails', async () => {
    mockUseBudgetForecast.mockReturnValue({ ...loadedQuery({ currencyCode: 'EUR' }), isPlaceholderData: false, isRefreshFailure: true })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText(`loaded:${thisYear}:0`)).toBeOnTheScreen()
    expect(mockForecast!.state).toEqual({ status: 'error' })
  })

  it('maps not-found when the full year 404s', async () => {
    mockUseBudgetYear.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: true, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText('not-found:-:-')).toBeOnTheScreen()
  })

  it('maps refresh-error when either query is a stale-data failure', async () => {
    mockUseBudgetYear.mockReturnValue({ data: yearBudget, isInvalidRoute: false, isAccessTransition: false, isLoading: false, isNotFound: false, isRefreshFailure: true, isRefreshing: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText(`refresh-error:${thisYear}:0`)).toBeOnTheScreen()
  })

  it('never requests without an authenticated access transition being mapped', async () => {
    mockUseBudgetYear.mockReturnValue({ data: undefined, isInvalidRoute: false, isAccessTransition: true, isLoading: false, isNotFound: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetYearRoute />)
    expect(view.getByText('access-transition:-:-')).toBeOnTheScreen()
  })
})
