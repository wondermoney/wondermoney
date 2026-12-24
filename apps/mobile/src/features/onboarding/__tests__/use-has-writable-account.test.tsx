import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useHasWritableAccount } from '../use-has-writable-account'

const mockRead = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead } } }),
}))

it.each([
  { closed: true, expected: false },
  { closed: false, expected: true },
])('uses an editable account for import only when it is open (closed=$closed)', async ({ closed, expected }) => {
  const client = new QueryClient()
  mockRead.mockResolvedValueOnce({ accounts: [{ accountKey: 1, myAccess: 'write', closed }] })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useHasWritableAccount(), { wrapper })
  await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe('success'))
  await waitFor(() => expect(hook.result.current).toBe(expected))
  await hook.unmount()
  client.clear()
})
