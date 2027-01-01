import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { classifyBudgetIncomeFailure, useBudgetIncomeMutation, type BudgetIncomeChange } from './use-budget-income-mutation'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const income = { name: 'Salary', amount: 1800, isRecurrent: true, recurrency: 'MONTHLY' } as const

const setup = async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } })
  const hook = await renderHook(() => useBudgetIncomeMutation(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  return { client, hook }
}

describe('useBudgetIncomeMutation', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it.each<[string, BudgetIncomeChange, object, unknown]>([
    ['adds', { budgetId: 7, incomeId: null, income }, { method: 'POST', path: '/v1/budget/7/incomes' }, { incomes: [income] }],
    ['changes', { budgetId: 7, incomeId: 4, income, changes: { name: 'Salary' } }, { method: 'PATCH', path: '/v1/budget/7/incomes/4' }, { name: 'Salary' }],
    ['deletes', { budgetId: 7, incomeId: 4, income: null }, { method: 'DELETE', path: '/v1/budget/7/incomes/4' }, undefined],
  ])('%s an income and refreshes the budget', async (_label, change, endpoint, body) => {
    const { client, hook } = await setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit({ incomes: [] }); return { incomes: [] } })
    await act(async () => { await hook.result.current.mutateAsync(change) })
    expect(mockWrite.mock.calls[0][0]).toMatchObject(endpoint)
    expect(mockWrite.mock.calls[0][1].body).toEqual(body)
    expect(invalidate.mock.calls[0][0]?.predicate?.({ queryKey: ['budgets', 'month', 8, 7, 2026, 4] } as never)).toBe(true)
    await hook.unmount(); client.clear()
  })

  it('never sends a zero amount', async () => {
    const { client, hook } = await setup()
    await act(async () => { await expect(hook.result.current.mutateAsync({ budgetId: 7, incomeId: 4, income: { ...income, amount: 0 }, changes: { amount: 0 } })).rejects.toThrow() })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('sends the whole income to an older server, which refuses a part of one', async () => {
    const { client, hook } = await setup()
    mockWrite.mockRejectedValueOnce(new ApiError('http', 400)).mockResolvedValue({ incomes: [] })
    await act(async () => { await hook.result.current.mutateAsync({ budgetId: 7, incomeId: 4, income, changes: { name: 'Salary' } }) })
    expect(mockWrite.mock.calls.map(([, { body }]) => body)).toEqual([{ name: 'Salary' }, income])
    await hook.unmount(); client.clear()
  })

  it('sends a change once when it may have been made', async () => {
    const { client, hook } = await setup()
    mockWrite.mockRejectedValue(new ApiError('network'))
    await act(async () => { await expect(hook.result.current.mutateAsync({ budgetId: 7, incomeId: 4, income, changes: { name: 'Salary' } })).rejects.toThrow() })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('classifies failures', () => {
    expect(classifyBudgetIncomeFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyBudgetIncomeFailure(new ApiError('invalid-response'))).toBe('unknown')
  })
})
