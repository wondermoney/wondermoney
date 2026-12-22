import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { inTimeZone } from '@/test/time-zone'

import type { InstallmentPlanDetailDto } from './installments-contract'
import { planDetailFixture } from './test-fixtures'
import { useInstallmentLinking } from './use-installment-linking'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

const charge = (transactionKey: number, day: string, settlementAmount: number) => ({
  transactionKey,
  transactionDate: `${day}T00:00:00.000Z`,
  settlementAmount,
  description: `Row ${transactionKey}`,
  hidden: false,
  installment: null,
})

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

describe('useInstallmentLinking', () => {
  inTimeZone('America/New_York')

  beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset(); mockBlockAccess.mockClear() })

  it('starts verification and drops cached choices when a candidate refresh requires MFA', async () => {
    mockRead.mockResolvedValueOnce({ transactions: [charge(904, '2026-11-06', -25)] }).mockRejectedValueOnce(new ApiError('mfa-required', 401))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { hook.result.current.open(3) })
    await waitFor(() => expect(hook.result.current.candidates.status).toBe('loaded'))
    await act(async () => { hook.result.current.retryCandidates() })
    await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    expect(hook.result.current.candidates.status).toBe('error')
    await hook.unmount()
    client.clear()
  })

  it('does not carry an open installment selection into a different plan', async () => {
    mockRead.mockResolvedValue({ transactions: [charge(904, '2026-11-06', -25)] })
    const { client, wrapper } = setup()
    const hook = await renderHook(({ plan }: { plan: InstallmentPlanDetailDto }) => useInstallmentLinking(plan), { wrapper, initialProps: { plan: planDetailFixture } })
    await act(async () => { hook.result.current.open(3) })
    await waitFor(() => expect(hook.result.current.candidates.status).toBe('loaded'))
    await hook.rerender({ plan: { ...planDetailFixture, installmentPlanKey: 22 } })
    expect(hook.result.current.target).toBeNull()
    await act(async () => { await hook.result.current.link(904) })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })

  it('refetches the same candidates after a failed search', async () => {
    mockRead.mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce({ transactions: [charge(904, '2026-11-06', -25)] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { hook.result.current.open(3) })
    await waitFor(() => expect(hook.result.current.candidates.status).toBe('error'))
    await act(async () => { hook.result.current.retryCandidates() })
    await waitFor(() => expect(hook.result.current.candidates).toMatchObject({ status: 'loaded', rows: [{ transactionKey: 904 }] }))
    expect(mockRead.mock.calls[0][0].path).toBe(mockRead.mock.calls[1][0].path)
    await hook.unmount()
    client.clear()
  })

  it('searches and links positive statement payments only after opting in', async () => {
    mockRead.mockResolvedValue({ transactions: [charge(904, '2026-11-06', 25), charge(905, '2026-11-07', 80)] })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit({ installmentPlan: planDetailFixture }); return { installmentPlan: planDetailFixture } })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { hook.result.current.open(3) })
    await waitFor(() => expect(hook.result.current.candidates.status).toBe('loaded'))
    const rows = () => hook.result.current.candidates.status === 'loaded' ? hook.result.current.candidates.rows : []
    expect(rows()).toEqual([])
    await act(async () => { hook.result.current.toggleIncludePositivePayments() })
    await waitFor(() => expect(rows().map((row) => row.transactionKey)).toEqual([904]))
    expect(mockRead.mock.calls.at(-1)[0].path).not.toContain('direction=out')
    expect(mockRead.mock.calls.at(-1)[0].path).toContain('statuses=BOOKED')
    await act(async () => { hook.result.current.toggleShowAllAmounts() })
    expect(rows().map((row) => row.transactionKey)).toEqual([904, 905])
    await act(async () => { await hook.result.current.link(905) })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ transactionKey: 905 })
    expect(hook.result.current.target).toBeNull()
    await act(async () => { hook.result.current.open(4) })
    expect(hook.result.current.includePositivePayments).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('searches the card for the open installment and offers its close charges', async () => {
    mockRead.mockResolvedValue({ transactions: [charge(904, '2026-11-06', -25), charge(905, '2026-11-07', -80)] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    expect(mockRead).not.toHaveBeenCalled()

    await act(async () => { hook.result.current.open(3) })
    await waitFor(() => expect(hook.result.current.candidates.status).toBe('loaded'))
    const path: string = mockRead.mock.calls[0][0].path
    expect(path).toMatch(/^\/v1\/account\/7\/transaction\?/)
    expect(path).toContain('direction=out')
    expect(path).toContain('statuses=BOOKED')
    expect(path).toContain('limit=500')
    expect(path).toContain(`fromDate=${Date.parse('2026-10-05T04:00:00.000Z')}`)
    expect(path).toContain(`toDate=${Date.parse('2026-12-07T04:59:59.999Z')}`)
    expect(path).toContain('timezone=America%2FNew_York')
    expect(hook.result.current.target).toBe(3)
    const rows = () => (hook.result.current.candidates.status === 'loaded' ? hook.result.current.candidates.rows : [])
    expect(rows().map((row) => row.transactionKey)).toEqual([904])

    await act(async () => { hook.result.current.toggleShowAllAmounts() })
    expect(rows().map((row) => row.transactionKey)).toEqual([904, 905])
    await hook.unmount(); client.clear()
  })

  it('links the chosen transaction and closes the picker', async () => {
    mockRead.mockResolvedValue({ transactions: [charge(904, '2026-11-06', -25)] })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit({ installmentPlan: planDetailFixture }); return { installmentPlan: planDetailFixture } })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { hook.result.current.open(3) })
    await act(async () => { await hook.result.current.link(904) })
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'POST', path: '/v1/installment-plans/11/installments/3/link' })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ transactionKey: 904 })
    expect(hook.result.current.target).toBeNull()
    expect(hook.result.current.failure).toBeNull()
    await hook.unmount(); client.clear()
  })

  it('keeps the picker open and says why a link was refused', async () => {
    mockRead.mockResolvedValue({ transactions: [charge(904, '2026-11-06', -25)] })
    mockWrite.mockRejectedValue(new ApiError('http', 400))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { hook.result.current.open(3) })
    await act(async () => { await hook.result.current.link(904) })
    expect(hook.result.current.target).toBe(3)
    expect(hook.result.current.failure).toBe('installments.link.failures.wrongCard')
    await hook.unmount(); client.clear()
  })

  it('unlinks, and names a failed unlink', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useInstallmentLinking(planDetailFixture), { wrapper })
    await act(async () => { await hook.result.current.unlink(1) })
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'DELETE', path: '/v1/installment-plans/11/installments/1/link' })
    expect(hook.result.current.failure).toBe('installments.failures.network')
    await hook.unmount(); client.clear()
  })
})
