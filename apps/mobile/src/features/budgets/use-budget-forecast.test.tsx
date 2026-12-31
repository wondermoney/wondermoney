import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import type { BudgetForecastMonths } from './budget-forecast-contract'
import { useBudgetForecast } from './use-budget-forecast'

const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 6, apiClient: { read: mockRead } }, blockAccess: mockBlockAccess }) }))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}
type Props = { budgetId: number | null; months: BudgetForecastMonths }

describe('useBudgetForecast', () => {
  beforeEach(() => { mockRead.mockReset(); mockBlockAccess.mockReset() })

  it('keeps the last months in place while others load, and never those of another budget', async () => {
    const { client, wrapper } = setup()
    mockRead.mockResolvedValueOnce({ currencyCode: 'EUR' })
    const hook = await renderHook(({ budgetId, months }: Props) => useBudgetForecast(budgetId, months), { initialProps: { budgetId: 7, months: 6 }, wrapper })
    await waitFor(() => expect(hook.result.current.data?.currencyCode).toBe('EUR'))
    expect(mockRead.mock.calls[0][0]).toMatchObject({ method: 'GET', path: '/v1/budget/7/forecast?months=6' })
    expect(hook.result.current.isPlaceholderData).toBe(false)

    mockRead.mockReturnValue(new Promise(() => undefined))
    await hook.rerender({ budgetId: 7, months: 12 })
    expect(hook.result.current).toMatchObject({ data: { currencyCode: 'EUR' }, isPlaceholderData: true })
    await hook.rerender({ budgetId: 8, months: 12 })
    expect(hook.result.current.data).toBeUndefined()
    await hook.unmount(); client.clear()
  })

  it('drops the last months when the others fail, instead of passing them off as the answer', async () => {
    const { client, wrapper } = setup()
    mockRead.mockResolvedValueOnce({ currencyCode: 'EUR' })
    const hook = await renderHook(({ budgetId, months }: Props) => useBudgetForecast(budgetId, months), { initialProps: { budgetId: 7, months: 6 }, wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    mockRead.mockRejectedValueOnce(new ApiError('http', 500))
    await hook.rerender({ budgetId: 7, months: 12 })
    await waitFor(() => expect(hook.result.current.isInitialFailure).toBe(true))
    expect(hook.result.current.data).toBeUndefined()
    await hook.unmount(); client.clear()
  })

  it('asks nothing without a valid budget', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useBudgetForecast(null, 6), { wrapper })
    expect(hook.result.current.isInvalidRoute).toBe(true)
    expect(mockRead).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })
})
