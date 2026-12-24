import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { installmentPlanDetailKey, installmentPlansKey } from '@/features/installments/query-keys'
import { recurringOccurrencesKey } from '@/features/recurring/query-keys'

import { accountsKey, creditCardSummariesRootKey } from './query-keys'
import { useCreditCardMutation } from './use-credit-card-mutation'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: jest.fn() }) }))

describe('useCreditCardMutation', () => {
  it.each([true, false])('marks what the card’s settings date as out of date once saved (cycle changed: %s)', async (cycleChanged) => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 }, queries: { gcTime: Infinity } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const settings = [accountsKey(8), creditCardSummariesRootKey(8)]
    const dated = [
      installmentPlansKey(8, 12),
      installmentPlanDetailKey(8, 3),
      ['account', 8, 12, 'forecast', 30],
      recurringOccurrencesKey(8, '2026-12-01', '2026-12-31'),
    ]
    const otherAccount = ['account', 8, 13, 'forecast', 30]
    for (const key of [...settings, ...dated, otherAccount]) client.setQueryData(key, {})
    const hook = await renderHook(() => useCreditCardMutation(), { wrapper })

    await act(async () => { await hook.result.current.mutateAsync({ accountId: 12, value: { paymentDueDay: 10, statementCloseDay: 20 }, cycleChanged }) })

    const outdated = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated
    expect(settings.map(outdated)).toEqual([true, true])
    expect(dated.map(outdated)).toEqual(dated.map(() => cycleChanged))
    expect(client.getQueryState(otherAccount)?.isInvalidated).toBe(false)
    await hook.unmount(); client.clear()
  })
})
