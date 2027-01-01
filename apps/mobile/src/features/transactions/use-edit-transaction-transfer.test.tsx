import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { freezeTransferEdit, transferPreviewEndpoint } from './transactions-contract'
import { useEditTransactionTransfer } from './use-edit-transaction-transfer'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

describe('freezeTransferEdit', () => {
  it('types money out as an outgoing transfer, with its destination', () => {
    expect(freezeTransferEdit({ transactionId: 4, direction: 'debit', transfer: true, destination: { type: 'portfolio', key: 9 } }).payload)
      .toEqual({ transactionType: 'TRANSFER_OUT', transferDestination: { type: 'portfolio', key: 9 } })
  })

  it('sends an explicit received amount only to an account', () => {
    const draft = { transactionId: 4, direction: 'debit', transfer: true, destination: { type: 'account', key: 9 }, incoming: { amount: 20.25 } } as const
    expect(freezeTransferEdit(draft).payload).toMatchObject({ transferIncoming: { amount: 20.25 } })
    expect(() => freezeTransferEdit({ ...draft, destination: { type: 'goal', key: 9 } })).toThrow()
    expect(() => freezeTransferEdit({ ...draft, incoming: { amount: 0 } })).toThrow()
  })

  it('types money in as an incoming transfer, which has no destination', () => {
    expect(freezeTransferEdit({ transactionId: 4, direction: 'credit', transfer: true }).payload).toEqual({ transactionType: 'TRANSFER_IN' })
    expect(() => freezeTransferEdit({ transactionId: 4, direction: 'credit', transfer: true, destination: { type: 'goal', key: 1 } })).toThrow()
  })

  it('undoes a transfer back to the type of its direction', () => {
    expect(freezeTransferEdit({ transactionId: 4, direction: 'debit', transfer: false }).payload).toEqual({ transactionType: 'PAYMENT' })
    expect(freezeTransferEdit({ transactionId: 4, direction: 'credit', transfer: false }).payload).toEqual({ transactionType: 'DEPOSIT' })
  })

  it('sends an explicit null to clear a destination', () => {
    expect(freezeTransferEdit({ transactionId: 4, direction: 'debit', transfer: true, destination: null }).payload)
      .toEqual({ transactionType: 'TRANSFER_OUT', transferDestination: null })
  })
})

describe('transferPreviewEndpoint', () => {
  it.each(['bank', 'review', 'unavailable'])('reads the answer that nothing is offered (%s)', (kind) => {
    expect(transferPreviewEndpoint(41, 8).schema.parse({ kind })).toEqual({ kind })
  })
})

describe('useEditTransactionTransfer', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('patches the transaction and refreshes lists, balances, budgets and reports of this session only', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    const keys = [
      ['transactions', 12, 'aggregate'], ['account-insights', 12, 'cashflow'], ['budgets', 'list', 12],
      ['reports', 12, 'spending-by-category'], ['reports', 11, 'cashflow'], ['goals', 12],
    ]
    const invalidated: unknown[][] = []
    jest.spyOn(client, 'invalidateQueries').mockImplementation(async (filters) => {
      keys.forEach((key) => { if (filters?.predicate?.({ queryKey: key } as never)) invalidated.push(key) })
    })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useEditTransactionTransfer(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ transactionId: 42, direction: 'debit', transfer: true, destination: { type: 'account', key: 3 } }) })
    expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'PATCH', path: '/v1/account/transaction/42' }),
      expect.objectContaining({ body: { transactionType: 'TRANSFER_OUT', transferDestination: { type: 'account', key: 3 } } }),
    )
    expect(invalidated).toEqual(keys.slice(0, 4))
    await hook.unmount()
    client.clear()
  })

  it('moves the added side to another account once the person has said what to do with the first', async () => {
    const i18n = await initMobileI18n('en')
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    mockWrite.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transfer_decision_required' }))
    mockWrite.mockImplementationOnce(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const refreshed = jest.spyOn(client, 'invalidateQueries')
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find((button) => button.style === 'destructive')?.onPress?.() })
    const wrapper = ({ children }: { children: ReactNode }) => <I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{children}</QueryClientProvider></I18nextProvider>
    const hook = await renderHook(() => useEditTransactionTransfer((ids) => `payment ${ids.join()}`), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ transactionId: 42, direction: 'debit', transfer: true, destination: { type: 'account', key: 9 }, incoming: {} }) })
    const body = { transactionType: 'TRANSFER_OUT', transferDestination: { type: 'account', key: 9 }, transferIncoming: {} }
    expect(mockWrite.mock.calls.map(([, options]) => options.body)).toEqual([body, { ...body, pairedEntry: 'delete' }])
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert.mock.calls[0]?.[1]).toContain('this transfer of payment 42.')
    expect(refreshed).toHaveBeenCalled()
    alert.mockRestore()
    await hook.unmount()
    client.clear()
  })
})
