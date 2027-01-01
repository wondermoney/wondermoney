import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { inTimeZone } from '@/test/time-zone'

import { loanFixture, repaymentCandidateFixture, repaymentFixture } from './test-fixtures'
import { useLoanRepaymentCandidates } from './use-loan-repayment-candidates'
import { useLoan } from './use-loan'
import { useLoanOverview } from './use-loan-overview'
import { useLoanProjection } from './use-loan-projection'
import { useLoanRepayments } from './use-loan-repayments'
import { useLoans } from './use-loans'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
let mockEpoch = 6
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: mockEpoch, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

async function verifyReadHook(hookFactory: () => { data: unknown }, value: unknown, path: string, key: readonly unknown[]) {
  mockRead.mockResolvedValue(value)
  const { client, wrapper } = setup()
  const hook = await renderHook(() => hookFactory(), { wrapper })
  await waitFor(() => expect(hook.result.current.data).toEqual(value))
  expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path }))
  // Another zone's answer is another entry.
  const zoned = [...key, { timeZone: 'Pacific/Tongatapu' }]
  expect(client.getQueryData(zoned)).toEqual(value)
  expect(client.getQueryCache().find({ queryKey: zoned })?.options).toMatchObject({ retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false })
  expect(mockWrite).not.toHaveBeenCalled()
  await hook.unmount(); client.clear()
}

describe('loan query hooks', () => {
  // The debt and its repayments' days are read on the phone's calendar.
  inTimeZone('Pacific/Tongatapu')

  beforeEach(() => { mockEpoch = 6; mockRead.mockReset(); mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it.each([
    ['list', () => useLoans(), { loans: [loanFixture] }, '/v1/loan?timezone=Pacific%2FTongatapu', ['loans', 'list', 6]],
    ['detail', () => useLoan(7), { loan: loanFixture }, '/v1/loan/7?timezone=Pacific%2FTongatapu', ['loans', 'detail', 6, 7]],
    ['overview', () => useLoanOverview(), { overview: {} }, '/v1/loan/overview?timezone=Pacific%2FTongatapu', ['loans', 'overview', 6]],
    ['projection', () => useLoanProjection(7), { projection: {} }, '/v1/loan/7/projection?timezone=Pacific%2FTongatapu', ['loans', 'projection', 6, 7, 0]],
    ['projection with extra payment', () => useLoanProjection(7, 50), { projection: {} }, '/v1/loan/7/projection?extra=50&timezone=Pacific%2FTongatapu', ['loans', 'projection', 6, 7, 50]],
    ['repayments', () => useLoanRepayments(7), { repayments: [repaymentFixture] }, '/v1/loan/7/repayments?timezone=Pacific%2FTongatapu', ['loans', 'repayments', 6, 7]],
    ['repayment candidates', () => useLoanRepaymentCandidates(7), { candidates: [repaymentCandidateFixture] }, '/v1/loan/7/repayment-candidates?includeUnpriced=true&timezone=Pacific%2FTongatapu', ['loans', 'repayment-candidates', 6, 7]],
  ] as const)('loads %s with an exact GET endpoint and epoch key', async (_label, hookFactory, value, path, key) => {
    await verifyReadHook(hookFactory, value, path, key)
  })

  it('makes no detail or repayment request for an invalid route id', async () => {
    const first = setup()
    const detail = await renderHook(() => useLoan(null), { wrapper: first.wrapper })
    const history = await renderHook(() => useLoanRepayments(null), { wrapper: first.wrapper })
    const candidates = await renderHook(() => useLoanRepaymentCandidates(null), { wrapper: first.wrapper })
    expect(detail.result.current.isInvalidId).toBe(true)
    expect(history.result.current.isInvalidId).toBe(true)
    expect(candidates.result.current.isInvalidId).toBe(true)
    expect(mockRead).not.toHaveBeenCalled()
    await detail.unmount(); await history.unmount(); await candidates.unmount(); first.client.clear()
  })

  it('classifies 404 and retains valid same-epoch data for an ordinary refresh failure', async () => {
    mockRead.mockRejectedValueOnce(new ApiError('http', 404))
    const first = setup()
    const missing = await renderHook(() => useLoan(7), { wrapper: first.wrapper })
    await waitFor(() => expect(missing.result.current.isNotFound).toBe(true))
    await missing.unmount(); first.client.clear()

    const value = { loans: [loanFixture] }
    mockRead.mockResolvedValueOnce(value).mockRejectedValueOnce(new ApiError('network'))
    const second = setup()
    const stale = await renderHook(() => useLoans(), { wrapper: second.wrapper })
    await waitFor(() => expect(stale.result.current.data).toEqual(value))
    await act(async () => { await stale.result.current.refetch() })
    await waitFor(() => expect(stale.result.current.isRefreshFailure).toBe(true))
    expect(stale.result.current.data).toEqual(value)
    await stale.unmount(); second.client.clear()
  })

  it.each(['invalid-response', 'mfa-required'] as const)('suppresses cached loan data for %s and blocks access when required', async (code) => {
    const value = { loan: loanFixture }
    mockRead.mockResolvedValueOnce(value).mockRejectedValueOnce(new ApiError(code))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useLoan(7), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toEqual(value))
    await act(async () => { await hook.result.current.refetch() })
    await waitFor(() => expect(hook.result.current.data).toBeUndefined())
    expect(mockBlockAccess).toHaveBeenCalledTimes(code === 'invalid-response' ? 0 : 1)
    await hook.unmount(); client.clear()
  })
})
