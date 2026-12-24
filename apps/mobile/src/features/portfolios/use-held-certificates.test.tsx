import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { useHeldCertificates } from './use-held-certificates'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead } }, blockAccess: jest.fn() }) }))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  return renderHook(() => useHeldCertificates(7), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
}

describe('useHeldCertificates', () => {
  it('lists the certificates with principal left, and no other holding', async () => {
    const holding = (financialAssetSymbol: string, quantity: number) => ({ financialAssetName: `Name of ${financialAssetSymbol}`, financialAssetSymbol, quantity })
    mockRead.mockResolvedValue({ holdings: [holding('AAPL', 3), holding('CA-SERIE-F', 10_000), holding('CA-SERIE-E', 0)] })
    const hook = await setup()
    await waitFor(() => expect(hook.result.current).toEqual({ certificates: [{ name: 'Name of CA-SERIE-F', principal: 10_000, symbol: 'CA-SERIE-F' }], isUnavailable: false }))
  })

  it('says so when the holdings fail to load', async () => {
    mockRead.mockRejectedValue(new ApiError('http', 500))
    const hook = await setup()
    await waitFor(() => expect(hook.result.current).toEqual({ certificates: [], isUnavailable: true }))
  })
})
