import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { HoldingPriceHistory } from './holding-price-history'
import { holdingPriceHistoryResponseSchema, type HoldingPriceHistoryDto } from './portfolios-contract'
import { useHoldingPriceHistory } from './use-holding-prices'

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

  it('starts over for another day, and says when its price comes from an earlier manual one', async () => {
    days['2026-06-05'] = { currency: 'USD', date: '2026-06-05', override: null, price: 12.5, provider: null, source: 'manual' }
    await show()
    await openForm()
    await fireEvent.changeText(screen.getByLabelText('Price (USD)'), '40')
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-06-05')
    expect(await screen.findByText('The price on this date comes from an earlier manual price.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Price (USD)').props.value).toBe('')
    expect(screen.queryByRole('button', { name: 'Remove manual price' })).toBeNull()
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
