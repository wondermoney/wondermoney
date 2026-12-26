import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'
import { inTimeZone } from '@/test/time-zone'

import { classifyRepaymentWriteFailure, useLoanRepaymentMutation } from './use-loan-repayment-mutation'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const allocation = { principalAmount: 645, interestAmount: 300, feeAmount: 5, totalPaymentAmount: 950 }
const link = { type: 'link' as const, loanId: 7, transactionKey: 82, allocation }

const setup = async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useLoanRepaymentMutation(), { wrapper })
  return { client, hook }
}

describe('useLoanRepaymentMutation', () => {
  inTimeZone('Pacific/Tongatapu')

  it('a principal payment updates the collateral equity, payoff projection and spending reports', async () => {
    const { client, hook } = await setup()
    const affected = [
      ['loans', 'projection', 8, 7], ['manual-assets', 'list', 8], ['manual-assets', 'detail', 8, 3],
      ['reports', 8, 'cashflow'], ['reports', 8, 'budget-vs-actual'], ['reports', 8, 'net-worth-history'],
    ]
    const keys = [...affected, ['manual-assets', 'list', 7], ['reports', 7, 'cashflow'], ['reports', 8, 'portfolio-performance']]
    seedQueries(client, keys)
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    await act(async () => { await hook.result.current.mutateAsync(link) })
    expect(invalidatedKeys(client, keys)).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('serializes link/edit/unlink and invalidates only current loan families after confirmed success', async () => {
    const { client, hook } = await setup()
    const affected = [
      ['loans', 'list', 8], ['loans', 'overview', 8], ['loans', 'detail', 8, 7], ['loans', 'repayments', 8, 7], ['loans', 'repayment-candidates', 8, 7],
      ['transactions', 8, 'aggregate', {}], ['account-insights', 8, 'cashflow', 'from', 'to'], ['account-insights', 8, 'category-spending', 'from', 'to', 10],
      ['budgets', 'list', 8], ['budgets', 'month', 8, 3, 2026, 7], ['net-worth', 8], ['net-worth', 8, 'history', 12], ['net-worth', 8, 'member', 'shared'],
    ]
    // Neither a balance nor the money in and out of an account moves, and nothing of another session.
    const unaffected = [
      ['accounts', 8], ['account-insights', 8, 'metrics', 'from', 'to'], ['goals', 8], ['recurring', 8, 'items'], ['budgets', 'inventory', 8], ['categories', 8],
      ['loans', 'list', 7], ['transactions', 7, 'aggregate', {}], ['net-worth', 7],
    ]
    seedQueries(client, [...affected, ...unaffected])
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    await act(async () => { await hook.result.current.mutateAsync(link) })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'edit', loanId: 7, repaymentLinkId: 21, allocation }) })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'unlink', loanId: 7, repaymentLinkId: 21 }) })
    expect(mockWrite.mock.calls[0]).toEqual([expect.objectContaining({ method: 'POST', path: '/v1/loan/7/repayments/link?transactionKey=82&timezone=Pacific%2FTongatapu' }), expect.objectContaining({ body: allocation })])
    expect(mockWrite.mock.calls[1]).toEqual([expect.objectContaining({ method: 'PATCH', path: '/v1/loan/7/repayments/21?timezone=Pacific%2FTongatapu' }), expect.objectContaining({ body: allocation })])
    expect(mockWrite.mock.calls[2][0]).toMatchObject({ method: 'DELETE', path: '/v1/loan/7/repayments/21?timezone=Pacific%2FTongatapu' })
    expect(mockWrite.mock.calls[2][1]).not.toHaveProperty('body')
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it('uses one per-loan lock across all repayment action types', async () => {
    const { client, hook } = await setup()
    let resolve!: () => void
    mockWrite.mockImplementation(() => new Promise<void>((done) => { resolve = done }))
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync(link) })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await act(async () => { await expect(hook.result.current.mutateAsync({ type: 'unlink', loanId: 7, repaymentLinkId: 21 })).rejects.toThrow(/already pending/) })
    await act(async () => { resolve(); await first })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('gates all writes after an unknown result until authoritative refresh is marked', async () => {
    const { client, hook } = await setup()
    mockWrite.mockRejectedValueOnce(new ApiError('cancelled', undefined, { writeDispatchState: 'post-dispatch' }))
    await act(async () => { await expect(hook.result.current.mutateAsync(link)).rejects.toMatchObject({ code: 'cancelled' }) })
    expect(hook.result.current.requiresAuthoritativeRefresh(7)).toBe(true)
    await act(async () => { await expect(hook.result.current.mutateAsync({ type: 'unlink', loanId: 7, repaymentLinkId: 21 })).rejects.toThrow(/Refresh repayment/) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await act(() => hook.result.current.markAuthoritativeRefresh(7))
    mockWrite.mockImplementationOnce(async (_endpoint, options) => { options.commit(undefined); return undefined })
    await act(async () => { await expect(hook.result.current.mutateAsync(link)).resolves.toBeUndefined() })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })

  it('keeps pre-dispatch cancellation definitive and classifies stale, duplicate, demo, access, and server uncertainty distinctly', () => {
    expect(classifyRepaymentWriteFailure(new ApiError('cancelled', undefined, { writeDispatchState: 'pre-dispatch' }))).toBe('cancelled')
    expect(classifyRepaymentWriteFailure(new ApiError('cancelled', undefined, { writeDispatchState: 'post-dispatch' }))).toBe('unknown')
    expect(classifyRepaymentWriteFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyRepaymentWriteFailure(new ApiError('http', 409))).toBe('conflict')
    expect(classifyRepaymentWriteFailure(new ApiError('http', 409, { serverCode: 'loan_closed' }))).toBe('closed')
    expect(classifyRepaymentWriteFailure(new ApiError('demo-forbidden', 403))).toBe('demo')
    expect(classifyRepaymentWriteFailure(new ApiError('mfa-required', 401))).toBe('mfa')
    expect(classifyRepaymentWriteFailure(new ApiError('http', 500))).toBe('unknown')
    expect(classifyRepaymentWriteFailure(new ApiError('invalid-response'))).toBe('unknown')
  })
})
