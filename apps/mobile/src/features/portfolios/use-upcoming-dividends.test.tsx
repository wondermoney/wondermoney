import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useUpcomingDividends } from './use-upcoming-dividends'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead } }, blockAccess: jest.fn() }),
}))
/** The screen's focus effect: it runs on mount, and again each time the tab is opened. */
let mockOpenTab: () => void
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => {
    mockOpenTab = effect
    jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect])
  },
}))

const answer = (dividendsStatus?: string) => ({ dividends: [], dividendsStatus, earnings: [] })

async function show(enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const open = () => renderHook(() => useUpcomingDividends(undefined, enabled), { wrapper })
  return { client, hook: await open(), open }
}

describe('useUpcomingDividends', () => {
  beforeEach(() => mockRead.mockReset())

  it.each(['failed', 'partial'])('reads a %s answer again when the tab is opened, once, and not while it stays open', async (status) => {
    mockRead.mockResolvedValue(answer(status))
    const { client, hook } = await show()
    await waitFor(() => expect(hook.result.current.state).toEqual({ status: 'loaded', data: answer(status) }))
    await hook.rerender({})
    expect(mockRead).toHaveBeenCalledTimes(1)

    mockRead.mockResolvedValue(answer('complete'))
    await act(async () => mockOpenTab())
    await waitFor(() => expect(hook.result.current.state).toEqual({ status: 'loaded', data: answer('complete') }))
    expect(mockRead).toHaveBeenCalledTimes(2)
    // Now it is known, so it is kept.
    await act(async () => mockOpenTab())
    expect(mockRead).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })

  it('reads it again when the screen is mounted anew', async () => {
    mockRead.mockResolvedValue(answer('failed'))
    const { client, hook, open } = await show()
    await waitFor(() => expect(hook.result.current.state.status).toBe('loaded'))
    await hook.unmount()
    const again = await open()
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    await again.unmount(); client.clear()
  })

  it.each(['complete', undefined])('keeps an answer whose status is %s', async (status) => {
    mockRead.mockResolvedValue(answer(status))
    const { client, hook } = await show()
    await waitFor(() => expect(hook.result.current.state.status).toBe('loaded'))
    await act(async () => mockOpenTab())
    expect(mockRead).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('reads nothing on a server without dividends', async () => {
    const { client, hook } = await show(false)
    await act(async () => mockOpenTab())
    expect(mockRead).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })
})
