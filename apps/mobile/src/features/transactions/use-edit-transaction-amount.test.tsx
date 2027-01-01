import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'

import { PairedEntryUndecided } from './paired-entry-choice'
import type { EditTransactionAmountDraft } from './transactions-contract'
import { useEditTransactionAmount } from './use-edit-transaction-amount'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
const mockAsk = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

describe('useEditTransactionAmount', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset(); mockAsk.mockReset() })

  it('writes the frozen payload to the single-transaction endpoint and invalidates every current-epoch affected family', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    const keys = [
      ['transactions', 12, 'aggregate'], ['transactions', 12, 'account', 7], ['accounts', 12], ['account', 12, 7],
      ['account-insights', 12, 'metrics'], ['budgets', 'list', 12], ['budgets', 'month', 12, 1],
      ['recurring', 12, 'items'], ['net-worth', 12], ['accounts', 11],
    ]
    keys.forEach((key) => client.setQueryData(key, {}))
    const invalidated: unknown[][] = []
    jest.spyOn(client, 'invalidateQueries').mockImplementation(async (filters) => {
      keys.forEach((key) => { if (filters?.predicate?.({ queryKey: key } as never)) invalidated.push(key) })
    })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: ' -5.00 ' }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ method: 'PATCH', path: '/v1/account/transaction/42' }), expect.objectContaining({ body: { asksAboutEntry: true, updatedAmount: '-5.00' }, commit: expect.any(Function) }))
    expect(invalidated).toEqual(keys.slice(0, -1))
    await hook.unmount()
    client.clear()
  })

  it('includes a supplied description alongside the amount in the write payload', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: '-5.00', description: ' New description ' }) })
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ method: 'PATCH', path: '/v1/account/transaction/42' }), expect.objectContaining({ body: { asksAboutEntry: true, updatedAmount: '-5.00', description: 'New description' } }))
    await hook.unmount()
    client.clear()
  })

  it('rejects a concurrent edit while one is already in flight', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    let resolveWrite!: () => void
    mockWrite.mockImplementation(() => new Promise((resolve) => { resolveWrite = () => resolve(undefined) }))
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: '5' }) })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await act(async () => { await expect(hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: '6' })).rejects.toThrow('already pending') })
    await act(async () => { resolveWrite(); await first })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount()
    client.clear()
  })

  it('blocks access on an MFA rejection without swallowing the error', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    mockWrite.mockRejectedValue(new ApiError('mfa-required'))
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: '5' })).rejects.toMatchObject({ code: 'mfa-required' }) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount()
    client.clear()
  })

  it('rejects an invalid draft before ever calling write', async () => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ transactionId: 42, updatedAmount: 'not-a-number' })).rejects.toThrow() })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })

  describe('when the server asks about the entry added with a transfer', () => {
    const question = (id: string) => new ApiError('http', 409, { serverCode: 'transfer_decision_required', pairedEntryQuestion: { answers: ['update', 'keep'], entryAmount: 100, entryCurrency: 'EUR', paymentAmount: 60, paymentCurrency: 'EUR', question: id, reason: 'amount_differs' } })
    const edit = async (draft: EditTransactionAmountDraft) => {
      const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
      const hook = await renderHook(() => useEditTransactionAmount(mockAsk), { wrapper })
      let result: unknown
      await act(async () => { result = await hook.result.current.mutateAsync(draft).catch((error: unknown) => error) })
      await hook.unmount()
      client.clear()
      return { result, bodies: mockWrite.mock.calls.map(([, options]) => options.body) }
    }

    it.each([[{ description: 'Trip' }, { description: 'Trip' }], [{ transactionDate: null }, { asksAboutEntry: true, transactionDate: null }]])('can be asked only about an amount or a date (%j)', async (draft, body) => {
      mockWrite.mockResolvedValue(undefined)
      expect((await edit({ transactionId: 42, ...draft })).bodies).toEqual([body])
    })

    it('sends the whole edit again with the answer, and again when something changed meanwhile', async () => {
      mockWrite.mockRejectedValueOnce(question('q1')).mockRejectedValueOnce(question('q2')).mockResolvedValue('saved')
      mockAsk.mockImplementation(async ({ question: pairedEntryQuestion }) => ({ pairedEntry: pairedEntryQuestion === 'q1' ? 'update' : 'keep', pairedEntryQuestion }))
      const { bodies, result } = await edit({ transactionId: 42, updatedAmount: '-60', description: 'Trip' })
      const body = { asksAboutEntry: true, updatedAmount: '-60', description: 'Trip' }
      expect(bodies).toEqual([body, { ...body, pairedEntry: 'update', pairedEntryQuestion: 'q1' }, { ...body, pairedEntry: 'keep', pairedEntryQuestion: 'q2' }])
      expect(result).toBe('saved')
    })

    it('sends nothing more when it is cancelled', async () => {
      mockWrite.mockRejectedValue(question('q1'))
      mockAsk.mockRejectedValue(new PairedEntryUndecided())
      const { bodies, result } = await edit({ transactionId: 42, updatedAmount: '-60' })
      expect(bodies).toHaveLength(1)
      expect(result).toBeInstanceOf(PairedEntryUndecided)
    })

    it('asks only whether to keep the entry when the server says nothing else', async () => {
      mockWrite.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transfer_decision_required' })).mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[2]?.onPress?.())
      const { bodies } = await edit({ transactionId: 42, updatedAmount: '0' })
      expect(mockAsk).not.toHaveBeenCalled()
      expect(bodies.at(-1)).toEqual({ asksAboutEntry: true, updatedAmount: '0', pairedEntry: 'delete' })
      jest.restoreAllMocks()
    })
  })
})
