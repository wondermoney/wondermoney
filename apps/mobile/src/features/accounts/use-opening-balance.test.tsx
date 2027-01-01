import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'

import { useOpeningBalance } from './use-opening-balance'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 9, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

async function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = jest.spyOn(client, 'invalidateQueries')
  const { result } = await renderHook(() => useOpeningBalance({ maxPollAttempts: 2, wait: async () => undefined }), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  return { invalidate, save: result.current }
}

describe('useOpeningBalance', () => {
  beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset(); mockBlockAccess.mockReset(); resetFailures() })

  it('saves, waits for the balances to be rebuilt and only then refreshes', async () => {
    const { invalidate, save } = await setup()
    mockWrite.mockResolvedValueOnce({ operationId: 'account.recalculate:1' })
    mockRead.mockResolvedValueOnce({ status: 'running' }).mockImplementationOnce(async () => {
      expect(invalidate).not.toHaveBeenCalled()
      return { status: 'succeeded' }
    })
    await expect(save(7, -250.5)).resolves.toBe('success')
    expect(mockWrite.mock.calls[0]).toMatchObject([{ method: 'PATCH', path: '/v1/account/7' }, { body: { openingBalance: -250.5 } }])
    expect(invalidate).toHaveBeenCalled()
  })

  it.each([
    ['failed', async () => ({ status: 'failed' }), 'rebuild-failed'],
    ['is still going', async () => ({ status: 'running' }), 'success'],
    ['can no longer be followed', async () => { throw new ApiError('http', 404) }, 'success'],
  ])('tells a rebuild that %s from a change that was not saved', async (_, read, expected) => {
    const { invalidate, save } = await setup()
    mockWrite.mockResolvedValueOnce({ operationId: 'account.recalculate:1' })
    mockRead.mockImplementation(read)
    await expect(save(7, 10)).resolves.toBe(expected)
    expect(invalidate).toHaveBeenCalled()
    expect(hasAnythingFailed()).toBe(expected === 'rebuild-failed')
  })

  it.each([new ApiError('network'), new ApiError('http', 502)])('reads the list again when the save got no answer, as it may have been saved', async (error) => {
    const { invalidate, save } = await setup()
    mockWrite.mockRejectedValueOnce(error)
    await expect(save(7, 10)).resolves.toBe('network-ambiguous')
    expect(invalidate).toHaveBeenCalled()
    expect(mockRead).not.toHaveBeenCalled()
  })

  it('says why a change was refused, and refreshes nothing', async () => {
    const { invalidate, save } = await setup()
    mockWrite.mockRejectedValueOnce(new ApiError('account-read-only'))
    await expect(save(7, 10)).resolves.toBe('account-read-only')
    expect(hasAnythingFailed()).toBe(true)
    mockWrite.mockRejectedValueOnce(new ApiError('mfa-required'))
    await expect(save(7, 10)).resolves.toBe('access')
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    expect(invalidate).not.toHaveBeenCalled()
  })
})
