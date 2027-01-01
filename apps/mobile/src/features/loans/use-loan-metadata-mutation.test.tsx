import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'
import { inTimeZone } from '@/test/time-zone'

import { loanFixture } from './test-fixtures'
import { classifyHistoryWriteFailure, classifyLoanWriteFailure, useLoanMetadataMutation } from './use-loan-metadata-mutation'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

const netWorthViews = [['net-worth', 8], ['net-worth', 8, 'history', 12], ['net-worth', 8, 'member', 'shared']]

describe('loan metadata write', () => {
  inTimeZone('Pacific/Tongatapu')

  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('refreshes only the edited loan projection and the current household history report', async () => {
    const { client, wrapper } = setup()
    const affected = [['loans', 'projection', 8, 7], ['reports', 8, 'net-worth-history', '2026-01-01']]
    const keys = [...affected, ['loans', 'projection', 8, 6], ['loans', 'projection', 9, 7], ['reports', 9, 'net-worth-history']]
    seedQueries(client, keys)
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return { loan: loanFixture } })
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ loanId: 7, value: { annualInterestRateBps: 350 } }) })
    expect(invalidatedKeys(client, keys)).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it.each([
    { kind: 'adjustment', value: { type: 'BALANCE_CORRECTION', amount: 0, effectiveDate: '2026-03-01' } },
    { kind: 'rate', value: { annualInterestRateBps: 325, effectiveDate: '2026-03-01' } },
  ] as const)('refreshes candidate allocations after a $kind', async (change) => {
    const { client, wrapper } = setup()
    const keys = [['loans', 'repayment-candidates', 8, 7], ['loans', 'repayment-candidates', 8, 2], ['loans', 'repayment-candidates', 9, 7]]
    seedQueries(client, keys)
    mockWrite.mockImplementation(async (_endpoint, options) => options.commit(undefined))
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ loanId: 7, ...change }) })
    expect(invalidatedKeys(client, keys)).toEqual([keys[0]])
    await hook.unmount(); client.clear()
  })

  it('writes the sparse body once and refreshes the current session after commit', async () => {
    const { client, wrapper } = setup()
    seedQueries(client, netWorthViews)
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const response = { loan: { ...loanFixture, providerName: '', notes: 'Retained' } }
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(response); return response })
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ loanId: 7, value: { providerName: '', notes: 'Retained' } }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'PATCH', path: '/v1/loan/7?timezone=Pacific%2FTongatapu' })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ providerName: '', notes: 'Retained' })
    expect(invalidate).toHaveBeenCalledTimes(8)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['loans', 'list', 8] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['loans', 'overview', 8] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['loans', 'detail', 8, 7] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['net-worth', 8] })
    // Not exact: home's history chart and a member's net worth show the same total.
    expect(invalidatedKeys(client, netWorthViews)).toEqual(netWorthViews)
    expect(invalidate).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['loans', 'repayments', 8, 7] }))
    expect(invalidate).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['loans', 'detail', 9, 7] }))
    // The assets' linked debt and equity follow the loan: this epoch's asset list and details only.
    const { predicate } = invalidate.mock.calls.map(([filters]) => filters).find((filters) => filters?.predicate) ?? {}
    expect(predicate?.({ queryKey: ['manual-assets', 'list', 8] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['manual-assets', 'detail', 8, 3] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['manual-assets', 'detail', 9, 3] } as never)).toBe(false)
    expect(predicate?.({ queryKey: ['loans', 'list', 8] } as never)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('reopens a loan', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockResolvedValueOnce({ loan: loanFixture })
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ loanId: 7, value: { status: 'ACTIVE' } }) })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ status: 'ACTIVE' })
    await hook.unmount(); client.clear()
  })

  it('rejects no-op, null, unknown and material bodies before transport', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    for (const value of [{}, { includeInNetWorth: 'false' }, { includeInNetWorth: null }, { notes: null }, { currency: 'EUR' }, { outstandingPrincipal: 1 }, { annualInterestRateBps: 10_001 }, { termMonths: 1.5 }, { status: 'CLOSED' }, { currencyKey: 1 }]) {
      await act(async () => { await expect(hook.result.current.mutateAsync({ loanId: 7, value: value as never })).rejects.toBeDefined() })
    }
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('sends an explicit boolean only and rejects a same-loan double tap', async () => {
    const { client, wrapper } = setup()
    let resolve!: (value: unknown) => void
    mockWrite.mockReturnValue(new Promise((done) => { resolve = done }))
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync({ loanId: 7, value: { includeInNetWorth: false } }) })
    await waitFor(() => expect(hook.result.current.isLoanPending(7)).toBe(true))
    await act(async () => { await expect(hook.result.current.mutateAsync({ loanId: 7, value: { includeInNetWorth: true } })).rejects.toThrow(/already pending/i) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][1].body).toEqual({ includeInNetWorth: false })
    await act(async () => { resolve({ loan: loanFixture }); await first })
    await hook.unmount(); client.clear()
  })

  it.each([
    ['a lost answer', new ApiError('network')],
    ['an answer that could not be read', new ApiError('invalid-response')],
    ['a server error', new ApiError('http', 502)],
  ])('locks the loan behind a refresh after %s, without retry or invalidation', async (_what, error) => {
    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    let reject!: (error: Error) => void
    mockWrite.mockReturnValue(new Promise((_resolve, fail) => { reject = fail }))
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(() => { hook.result.current.mutate({ loanId: 7, value: { name: 'Loan' } }) })
    await waitFor(() => expect(hook.result.current.isPending).toBe(true))
    expect(client.getMutationCache().getAll()[0].options).toMatchObject({ retry: false, networkMode: 'always' })
    await act(async () => { reject(error) })
    await waitFor(() => expect(hook.result.current.isPending).toBe(false))
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(invalidate).not.toHaveBeenCalled()
    expect(hook.result.current.requiresAuthoritativeRefresh(7)).toBe(true)
    await act(async () => { await expect(hook.result.current.mutateAsync({ loanId: 7, value: { includeInNetWorth: false } })).rejects.toMatchObject({ code: 'network' }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await act(() => hook.result.current.markAuthoritativeRefresh(7))
    expect(hook.result.current.requiresAuthoritativeRefresh(7)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('asks for no refresh after a save that was never sent', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValueOnce(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ loanId: 7, value: { name: 'Loan' } })).rejects.toBeInstanceOf(ApiError) })
    expect(hook.result.current.requiresAuthoritativeRefresh(7)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it.each([
    ['rate', 409, 'loan_rate_date_taken', 'rate-exists'],
    ['rate', 409, 'conflict', 'rate-exists'],
    ['rate', 409, undefined, 'rate-exists'],
    ['rate', 409, 'some_new_refusal', 'general'],
    ['rate', 409, 'loan_closed', 'closed'],
    ['rate', 400, 'bad_request', 'general'],
    ['adjustment', 400, 'loan_balance_below_zero', 'below-zero'],
    ['adjustment', 400, 'bad_request', 'below-zero'],
    ['adjustment', 400, undefined, 'below-zero'],
    ['adjustment', 400, 'some_new_refusal', 'general'],
    ['adjustment', 409, 'loan_closed', 'closed'],
    ['adjustment', 409, 'conflict', 'general'],
  ] as const)('reads a refused %s (%s %s) as %s', (kind, status, serverCode, reason) => {
    expect(classifyHistoryWriteFailure(kind, new ApiError('http', status, serverCode ? { serverCode } : undefined))).toBe(reason)
  })

  it('classifies sensitive failures distinctly and transitions guarded access', async () => {
    expect(classifyLoanWriteFailure(new ApiError('demo-forbidden'))).toBe('demo')
    expect(classifyLoanWriteFailure(new ApiError('mfa-required'))).toBe('mfa')
    expect(classifyLoanWriteFailure(new ApiError('auth-session'))).toBe('access')
    expect(classifyLoanWriteFailure(new ApiError('cancelled'))).toBe('cancelled')
    expect(classifyLoanWriteFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyLoanWriteFailure(new ApiError('network'))).toBe('network-ambiguous')
    expect(classifyLoanWriteFailure(new ApiError('invalid-response'))).toBe('invalid-response')
    expect(classifyLoanWriteFailure(new ApiError('http', 502))).toBe('invalid-response')
    expect(classifyLoanWriteFailure(new ApiError('http', 429))).toBe('general')
    expect(classifyLoanWriteFailure(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))).toBe('general')
    expect(classifyLoanWriteFailure(new ApiError('http', 400, { serverCode: 'loan_balance_below_zero' }))).toBe('below-zero')
    expect(classifyLoanWriteFailure(new ApiError('http', 400, { serverCode: 'bad_request' }))).toBe('general')
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValueOnce(new ApiError('mfa-required', 403))
    const hook = await renderHook(() => useLoanMetadataMutation(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ loanId: 7, value: { name: 'Loan' } })).rejects.toBeInstanceOf(ApiError) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })
})
