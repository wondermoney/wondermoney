import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { useDeleteTransactions } from './use-delete-transactions'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 6, apiClient: { write: mockWrite } } }) }))

// Everything creating a transaction refreshes (the account header, its forecast, net worth with its
// history and member filter, budgets, recurring), plus the reports and home insights a deleted row
// leaves, the goals reading balances, and a deleted repayment's loan and the asset it secures.
const affected = [
  ['transactions', 6, 'aggregate', {}], ['transactions', 6, 'account', 3, {}], ['transactions', 6, 'review-summary'],
  ['accounts', 6], ['account', 6, 3], ['account', 6, 3, 'forecast', 30],
  ['account-insights', 6, 'cashflow'], ['budgets', 'list', 6], ['budgets', 'month', 6, 1, 2026, 12],
  ['recurring', 6, 'items'], ['recurring', 6, 'occurrences', '2026-12-01', '2026-12-31'],
  ['net-worth', 6], ['net-worth', 6, 'history', 12], ['net-worth', 6, 'member', 'shared'],
  ['installment-plans', 6, 'detail', 3], ['installment-plans', 6, 'suggestions', 7],
  ['reports', 6, 'cashflow'], ['insights', 6, 'current'],
  ['goals', 6], ['goals', 'archived', 6], ['goal', 6, 4], ['goal-activity', 6, 4],
  ['loans', 'list', 6], ['loans', 'overview', 6], ['loans', 'detail', 6, 2], ['loans', 'repayments', 6, 2], ['loans', 'projection', 6, 2],
  ['manual-assets', 'list', 6], ['manual-assets', 'detail', 6, 5],
]
const unaffected = [['transactions', 5, 'aggregate', {}], ['loans', 'list', 5], ['manual-assets', 'list', 5], ['insights', 5, 'current'], ['categories', 6], ['rules', 'read', 6]]

async function setup() {
  const client = new QueryClient()
  seedQueries(client, [...affected, ...unaffected])
  mockWrite.mockImplementation(async (_endpoint, options) => {
    expect(invalidatedKeys(client, affected)).toEqual([])
    options.commit({ deleted: 1, skipped: [] })
    return { deleted: 1, skipped: [] }
  })
  const i18n = await initMobileI18n('en')
  const wrapper = ({ children }: { children: ReactNode }) => <I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{children}</QueryClientProvider></I18nextProvider>
  const hook = await renderHook(() => useDeleteTransactions((ids) => `payment ${ids.join()}`), { wrapper })
  return { client, hook }
}

describe('useDeleteTransactions', () => {
  beforeEach(() => mockWrite.mockReset())

  it('refreshes everything a deleted row showed in, once one delete commits', async () => {
    const { client, hook } = await setup()
    await act(async () => { await hook.result.current.single.mutateAsync(42) })
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }), expect.anything())
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    await hook.unmount()
    client.clear()
  })

  it('refreshes the same screens after a bulk delete', async () => {
    const { client, hook } = await setup()
    await act(async () => { await hook.result.current.bulk.mutateAsync({ transactionIds: [1, 2] }) })
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    await hook.unmount()
    client.clear()
  })

  it.each(['single', 'bulk'] as const)('asks what to do with entries added with a transfer before a %s delete, then sends the answer', async (kind) => {
    const { client, hook } = await setup()
    mockWrite.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transfer_decision_required' }))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find((button) => button.style === undefined)?.onPress?.() })
    await act(async () => { await (kind === 'single' ? hook.result.current.single.mutateAsync(42) : hook.result.current.bulk.mutateAsync({ transactionIds: [42] })) })
    expect(alert.mock.calls[0]?.[1]).toContain('payment 42')
    expect(mockWrite).toHaveBeenCalledTimes(2)
    const [endpoint, options] = mockWrite.mock.calls[1]
    if (kind === 'single') expect(endpoint.path).toBe('/v1/account/transaction/42?pairedEntry=keep')
    else expect(options.body).toEqual({ transactionIds: [42], pairedEntry: 'keep' })
    alert.mockRestore()
    await hook.unmount()
    client.clear()
  })
})
