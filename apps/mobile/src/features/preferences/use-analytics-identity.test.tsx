import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useAnalyticsIdentity } from './use-analytics-identity'

const ACCOUNT_ID = 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a'

const mockRead = jest.fn()
const mockSetIdentity = jest.fn()
let mockProduct: { routeState: { status: string }; runtime: null | { epochId: number; apiClient: { read: jest.Mock } } }
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => mockProduct,
}))
jest.mock('@/lib/telemetry/analytics', () => ({
  setAnalyticsIdentity: (distinctId: string | null) => mockSetIdentity(distinctId),
}))

const signedIn = () => ({ routeState: { status: 'authenticated' }, runtime: { epochId: 3, apiClient: { read: mockRead } } })

const wrap = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  Wrapper.displayName = 'Wrapper'
  return Wrapper
}

const lastIdentity = () => mockSetIdentity.mock.calls.at(-1)?.[0]

describe('useAnalyticsIdentity', () => {
  let client: QueryClient
  beforeEach(() => {
    mockRead.mockReset()
    mockSetIdentity.mockReset()
    client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  })
  afterEach(() => client.clear())

  it("identifies a signed-in person with the account id the server gives, and goes anonymous on sign-out", async () => {
    mockRead.mockResolvedValue({ available: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useAnalyticsIdentity(), { wrapper: wrap(client) })

    await waitFor(() => { expect(lastIdentity()).toBe(ACCOUNT_ID) })
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path: '/v1/user/me/service-analytics' }))

    mockProduct = { routeState: { status: 'signed-out' }, runtime: null }
    await hook.rerender({})
    expect(lastIdentity()).toBeNull()
    await hook.unmount()
  })

  it('keeps a person who objected, and a person the server has not answered for yet, anonymous', async () => {
    mockRead.mockResolvedValue({ available: true, distinctId: null, enabled: false })
    mockProduct = signedIn()
    const hook = await renderHook(() => useAnalyticsIdentity(), { wrapper: wrap(client) })

    await waitFor(() => { expect(mockRead).toHaveBeenCalled() })
    expect(mockSetIdentity.mock.calls.every(([id]) => id === null)).toBe(true)
    await hook.unmount()
  })

  it('goes anonymous when the app comes back after the person objected on another device', async () => {
    mockRead.mockResolvedValue({ available: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useAnalyticsIdentity(), { wrapper: wrap(client) })
    await waitFor(() => { expect(lastIdentity()).toBe(ACCOUNT_ID) })

    mockRead.mockResolvedValue({ available: true, distinctId: null, enabled: false })
    // AppState leaving and coming back to `active` (`app-providers.tsx` wires it to the focus manager).
    await act(async () => { focusManager.setFocused(false) })
    await act(async () => { focusManager.setFocused(true) })

    await waitFor(() => { expect(lastIdentity()).toBeNull() })
    focusManager.setFocused(undefined)
    await hook.unmount()
  })

  it('asks nothing and identifies nobody while signed out', async () => {
    mockProduct = { routeState: { status: 'signed-out' }, runtime: null }
    const hook = await renderHook(() => useAnalyticsIdentity(), { wrapper: wrap(client) })

    expect(mockRead).not.toHaveBeenCalled()
    expect(lastIdentity()).toBeNull()
    await hook.unmount()
  })
})
