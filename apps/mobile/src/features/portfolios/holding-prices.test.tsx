import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { HoldingPriceHistory } from './holding-price-history'
import { holdingPriceHistoryResponseSchema, type HoldingPriceHistoryDto } from './portfolios-contract'
import { aggregatePortfolioDashboardKey, portfolioHoldingsKey, portfolioMetricsKey, portfolioPerformanceKey } from './query-keys'
import { HISTORY_REBUILD_MS, useHoldingPriceHistory, useHoldingPriceWrites } from './use-holding-prices'

/* The section and its form with their own hooks; only the network is faked. */

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
const mockRuntime = { epochId: 8, apiClient: { read: mockRead, write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: mockBlockAccess }) }))

type Drawn = { value: number; marked?: number | null }
let mockDrawn: readonly Drawn[] = []
jest.mock('victory-native', () => ({
  CartesianChart: ({ data, children }: { data: Drawn[]; children: (args: { points: object }) => React.ReactNode }) => {
    mockDrawn = data
    return children({ points: {} })
  },
  Line: () => null,
  Scatter: () => null,
}))

const market = (date: string, price: number, provider = 'eodhd') => ({ date, price, provider, source: 'market' })
const manual = (date: string, price: number) => ({ date, price, provider: null, source: 'manual' })
let history: unknown
let days: Record<string, unknown>
const PATH = '/v1/portfolio/holding/9/prices'

beforeEach(() => {
  const now = Date.parse('2026-06-10T12:00:00Z')
  jest.spyOn(Date, 'now').mockReturnValue(now)
  history = { currency: 'USD', prices: [market('2026-06-01', 10, 'stooq'), manual('2026-06-02', 12.5), market('2026-06-03', 11)] }
  days = {
    '2026-06-02': { currency: 'USD', date: '2026-06-02', override: { note: 'Broker statement', price: 12.5 }, price: 12.5, provider: null, source: 'manual' },
  }
  mockBlockAccess.mockReset()
  mockRead.mockReset().mockImplementation(async ({ path, schema }: { path: string; schema: { parse: (value: unknown) => unknown } }) => {
    if (path === PATH) return schema.parse(history)
    const date = path.split('/').at(-1)!
    return schema.parse(days[date] ?? { currency: 'USD', date, override: null, price: 11, provider: 'eodhd', source: 'market' })
  })
  mockWrite.mockReset().mockImplementation(async (_endpoint, { commit }: { commit: (value: undefined) => void }) => { commit(undefined) })
})
afterEach(() => { jest.restoreAllMocks() })

function Harness({ canWrite }: { canWrite: boolean }) {
  const prices = useHoldingPriceHistory(9)
  return <HoldingPriceHistory canWrite={canWrite} financialAssetKey={9} history={prices.data} isError={prices.isError && !prices.isFetching} isLoading={prices.isLoading} onRetry={() => void prices.refetch()} />
}

let client: QueryClient
async function show({ canWrite = true, language = 'en' }: { canWrite?: boolean; language?: string } = {}) {
  client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 }, mutations: { gcTime: 0 } } })
  const i18n = await initMobileI18n(language)
  await render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Harness canWrite={canWrite} /></I18nextProvider></QueryClientProvider>)
  return i18n
}
afterEach(() => { client.clear() })

const saveButton = () => screen.getByRole('button', { name: 'Save price' })
const ready = () => waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
async function openForm(name = 'Set price') {
  await fireEvent.press(await screen.findByRole('button', { name }))
  await ready()
}

describe("a holding's price history", () => {
  it('draws every day, marks and lists the manual prices, and names where the others came from', async () => {
    await show()
    expect(await screen.findByText('Market prices from EODHD and Stooq.')).toBeOnTheScreen()
    expect(mockDrawn.map(({ marked }) => marked === null)).toEqual([true, false, true])
    expect(screen.getByText('Manual prices are marked with an outlined dot.')).toBeOnTheScreen()
    expect(screen.getByText('Jun 2, 2026')).toBeOnTheScreen()
    expect(screen.getByText('$12.50')).toBeOnTheScreen()
  })

  it('offers someone who can only read no price to set or change', async () => {
    await show({ canWrite: false })
    expect(await screen.findByText('$12.50')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Set price' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull()
  })

  it('sets no price for a security without a currency, and says why', async () => {
    history = { currency: null, prices: [] }
    await show()
    expect(await screen.findByText('This security has no currency, so a price cannot be set for it.')).toBeOnTheScreen()
    expect(screen.getByText('There is no price history for this holding yet.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Set price' })).toBeNull()
  })

  it.each([
    [[market('2026-06-01', 10)], 'Market prices from EODHD.'],
    [[manual('2026-06-01', 10)], '$10.00'],
  ])('has no chart for one day alone', async (prices, shown) => {
    history = { currency: 'USD', prices }
    await show()
    expect(await screen.findByText(shown)).toBeOnTheScreen()
    expect(screen.getByText('Not enough price history to chart')).toBeOnTheScreen()
    expect(screen.queryByTestId('asset-price-chart')).toBeNull()
    expect(screen.queryByText('Manual prices are marked with an outlined dot.')).toBeNull()
  })

  it('reads again after a failed load', async () => {
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await show()
    expect(await screen.findByText('Price history could not be loaded.')).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('$12.50')).toBeOnTheScreen()
  })

  it('leaves out a provider this version does not know', () => {
    const read = holdingPriceHistoryResponseSchema.parse({ currency: 'USD', prices: [market('2026-06-01', 10, 'newcomer')] }) satisfies HoldingPriceHistoryDto
    expect(read.prices[0]?.provider).toBeNull()
  })
})

describe("the form for a day's price", () => {
  it('opens on today and saves the price in the security currency, then reads the history again', async () => {
    await show({ language: 'pt-PT' })
    await openForm('Definir preço')
    expect(screen.getByLabelText('Data').props.value).toBe('2026-06-10')
    await fireEvent.changeText(screen.getByLabelText('Preço (USD)'), '13,75')
    await fireEvent.changeText(screen.getByLabelText('Nota (opcional)'), ' Extrato ')
    const before = mockRead.mock.calls.filter(([{ path }]) => path === PATH).length
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar preço' }))
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'PUT', path: `${PATH}/2026-06-10` })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ currency: 'USD', note: 'Extrato', price: 13.75 })
    await waitFor(() => expect(screen.queryByTestId('holding-price-form')).toBeNull())
    await waitFor(() => expect(mockRead.mock.calls.filter(([{ path }]) => path === PATH).length).toBe(before + 1))
  })

  it('shows what a manual day holds, and saves nothing until the day was read', async () => {
    let answer = (_value: unknown) => {}
    await show()
    const button = await screen.findByRole('button', { name: 'Edit, Jun 2, 2026' })
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    await fireEvent.press(button)
    expect(screen.getByText('Edit manual price')).toBeOnTheScreen()
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('12.5')
    expect(saveButton()).toBeDisabled()
    await act(async () => { answer(days['2026-06-02']); await new Promise((resolve) => setTimeout(resolve, 5)) })
    expect(screen.getByLabelText('Note (optional)').props.value).toBe('Broker statement')
    expect(saveButton()).toBeEnabled()
  })

  it('keeps what was typed for another day, and says when its price comes from an earlier manual one', async () => {
    days['2026-06-05'] = { currency: 'USD', date: '2026-06-05', override: null, price: 12.5, provider: null, source: 'manual' }
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '40')
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-06-05')
    expect(await screen.findByText('The price on this date comes from an earlier manual price.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('40')
    expect(screen.queryByRole('button', { name: 'Remove manual price' })).toBeNull()
  })

  it('shows what each chosen day holds while nothing was typed', async () => {
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-06-02')
    await waitFor(() => expect(screen.getByLabelText('Note (optional)').props.value).toBe('Broker statement'))
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-06-03')
    await ready()
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('')
  })

  it.each(['0', '-3', 'abc', '1000000000001'])('refuses %s as a price', async (typed) => {
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), typed)
    expect(screen.getByText('Enter a valid unit price.')).toBeOnTheScreen()
    expect(saveButton()).toBeDisabled()
  })

  it.each([['2026-06-11', true], ['2026-06-12', false], ['1900-01-01', true], ['1899-12-31', false], ['2026-02-30', false]])('takes %s as a day: %s', async (date, allowed) => {
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Date'), date)
    await ready()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '5')
    if (allowed) expect(saveButton()).toBeEnabled()
    else expect(saveButton()).toBeDisabled()
    expect(mockRead.mock.calls.some(([{ path }]) => path === `${PATH}/${date}`)).toBe(allowed)
  })

  it('removes a manual price once confirmed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.())
    await show()
    await openForm('Edit, Jun 2, 2026')
    await fireEvent.press(screen.getByRole('button', { name: 'Remove manual price' }))
    expect(alert).toHaveBeenCalledWith('Remove the manual price for Jun 2, 2026?', expect.stringContaining('The market price applies again'), expect.anything(), expect.anything())
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'DELETE', path: `${PATH}/2026-06-02` })
    await waitFor(() => expect(screen.queryByTestId('holding-price-form')).toBeNull())
  })

  it('keeps what was typed after a refused save, and stops in the demo', async () => {
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '5')
    mockWrite.mockRejectedValueOnce(new ApiError('http', 400))
    await fireEvent.press(saveButton())
    expect(await screen.findByText('Could not save the price. Try again.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('5')
    mockWrite.mockRejectedValueOnce(new ApiError('demo-forbidden', 403))
    await fireEvent.press(saveButton())
    expect(await screen.findByText('This demo account is read-only. Manual prices cannot be changed.')).toBeOnTheScreen()
    expect(saveButton()).toBeDisabled()
  })

  it.each([['is gone already', new ApiError('http', 404)], ['was removed but got no answer, tried again', new ApiError('network')]])('closes once a price %s', async (_what, refusal) => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.())
    await show()
    await openForm('Edit, Jun 2, 2026')
    mockWrite.mockRejectedValueOnce(refusal).mockRejectedValue(new ApiError('http', 404))
    await fireEvent.press(screen.getByRole('button', { name: 'Remove manual price' }))
    if (refusal.code === 'network') {
      expect(await screen.findByText('Could not remove the manual price. Try again.')).toBeOnTheScreen()
      await ready()
      await fireEvent.press(screen.getByRole('button', { name: 'Remove manual price' }))
    }
    await waitFor(() => expect(screen.queryByTestId('holding-price-form')).toBeNull())
  })

  it('reads the day again after a save without an answer, and drops the message when the price is there', async () => {
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '5')
    mockWrite.mockImplementationOnce(async () => {
      days['2026-06-10'] = { currency: 'USD', date: '2026-06-10', override: { note: null, price: 5 }, price: 5, provider: null, source: 'manual' }
      throw new ApiError('network')
    })
    await fireEvent.press(saveButton())
    expect(await screen.findByRole('button', { name: 'Remove manual price' })).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByText('Could not save the price. Try again.')).toBeNull())
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('5')
  })

  it('asks before it throws away a typed price', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '5')
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('holding-price-form')).toBeOnTheScreen()
  })
})

describe('what is read from the stored history, which the worker rebuilds after the answer', () => {
  it.each(['save', 'remove'] as const)('is read again later after a %s, and once more on the next visit', async (write) => {
    client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const read = jest.fn().mockResolvedValue({})
    const chart = portfolioPerformanceKey(8, 3, 'YTD')
    const away = [aggregatePortfolioDashboardKey(8), portfolioMetricsKey(8, 'YTD'), ['net-worth', 8, 'history', 12], ['reports', 8, 'net-worth-history', 'x'], ['reports', 8, 'portfolio-performance', 'x']]
    const elsewhere = [portfolioPerformanceKey(9, 3, 'YTD'), ['transactions', 8]]
    for (const key of [chart, portfolioHoldingsKey(8, 3), ...away, ...elsewhere]) client.setQueryData(key, {})
    const stop = new QueryObserver(client, { queryKey: chart, queryFn: read, staleTime: Infinity }).subscribe(() => {})
    const hook = await renderHook(() => useHoldingPriceWrites(9), { wrapper })
    jest.useFakeTimers()
    try {
      await act(async () => {
        if (write === 'save') await hook.result.current.save.mutateAsync({ date: '2026-06-10', value: { currency: 'USD', price: 5 } })
        else await hook.result.current.remove.mutateAsync('2026-06-10')
      })
      expect(read).toHaveBeenCalledTimes(1)
      // Someone opens these before the worker is done: that answer is not the last word.
      for (const key of [portfolioHoldingsKey(8, 3), ...away]) client.setQueryData(key, {})
      await act(async () => { await jest.advanceTimersByTimeAsync(HISTORY_REBUILD_MS) })
      expect(read).toHaveBeenCalledTimes(2)
      const outOfDate = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated
      expect([chart, ...away].map(outOfDate)).toEqual([chart, ...away].map(() => true))
      // The holdings are valued when they are read, so the first answer was already right.
      expect([portfolioHoldingsKey(8, 3), ...elsewhere].map(outOfDate)).toEqual([false, false, false])
    } finally {
      jest.useRealTimers()
      stop()
      await hook.unmount()
    }
  })
})
