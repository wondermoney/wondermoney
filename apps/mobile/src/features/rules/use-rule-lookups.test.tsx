import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider } from '@/test/privacy-mode'

import { useRefetchRuleNames, useRuleLookups } from './use-rule-lookups'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead } }, blockAccess: jest.fn() }),
}))

describe('useRuleLookups', () => {
  it('calls a name gone only while its list is loaded, not when a refresh of it failed', async () => {
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path.startsWith('/v1/tag')) return { tags: [{ tagKey: 7, name: 'Holiday', color: '#94a3b8' }] }
      throw new ApiError('network')
    })
    const i18n = await initMobileI18n('en')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><PrivacyModeProvider><I18nextProvider i18n={i18n}>{children}</I18nextProvider></PrivacyModeProvider></QueryClientProvider>
    )
    const { result } = await renderHook(() => ({ names: useRuleLookups(), refetch: useRefetchRuleNames() }), { wrapper })
    await waitFor(() => expect(result.current.names.tag(7)).toBe('Holiday'))
    expect(result.current.names.tag(8)).toBeUndefined()
    expect(result.current.names.category(9)).toBe('…')

    mockRead.mockImplementation(async () => { throw new ApiError('network') })
    await act(async () => { await result.current.refetch() })
    await waitFor(() => expect(result.current.names.tag(8)).toBe('…'))
    expect(result.current.names.tag(7)).toBe('Holiday')
    client.clear()
  })
})
