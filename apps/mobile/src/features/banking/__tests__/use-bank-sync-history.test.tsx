import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { useBankSyncHistory } from '../use-bank-sync-history'

const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead } }, blockAccess: mockBlockAccess }),
}))

it.each([
  new ApiError('http', 404),
  new ApiError('invalid-response'),
  new ApiError('mfa-required'),
])('hides cached sync history after a definitive read failure', async (failure) => {
  mockRead.mockReset().mockResolvedValueOnce({ syncs: [] }).mockRejectedValueOnce(failure)
  mockBlockAccess.mockClear()
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useBankSyncHistory(7), { wrapper })
  await waitFor(() => expect(hook.result.current.data).toEqual({ syncs: [] }))
  await act(async () => { await hook.result.current.refetch() })
  await waitFor(() => expect(hook.result.current.error).toBe(failure))

  expect(hook.result.current.data).toBeUndefined()
  if (failure.code === 'mfa-required') expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
  await hook.unmount()
  client.clear()
})
