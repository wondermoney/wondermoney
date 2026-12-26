import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { inTimeZone } from '@/test/time-zone'

import { useManualAsset, useManualAssets } from './use-manual-assets'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead } }, blockAccess: jest.fn() }),
}))

describe('manual asset reads', () => {
  inTimeZone('Pacific/Tongatapu')

  it('ask for the debt secured against an asset on the phone\'s calendar, as the loan does', async () => {
    mockRead.mockResolvedValue({})
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const list = await renderHook(() => useManualAssets(), { wrapper })
    const one = await renderHook(() => useManualAsset(21), { wrapper })
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))

    expect(mockRead.mock.calls.map(([endpoint]) => endpoint.path)).toEqual([
      '/v1/manual-assets?timezone=Pacific%2FTongatapu',
      '/v1/manual-assets/21?timezone=Pacific%2FTongatapu',
    ])
    await list.unmount(); await one.unmount(); client.clear()
  })
})
