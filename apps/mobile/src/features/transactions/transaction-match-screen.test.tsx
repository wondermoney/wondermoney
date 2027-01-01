import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { transactionFixture } from './test-fixtures'
import type { MatchTransactionDto } from './transaction-match-contract'
import { TransactionMatchScreen } from './transaction-match-screen'
import type { TransactionDto } from './transactions-contract'
import { mapTransactions } from './transactions-view-model'

const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const bank = (overrides: Partial<MatchTransactionDto> = {}): MatchTransactionDto => ({
  transactionKey: 8,
  description: 'CARD 1234 SHOP',
  merchantName: 'Shop',
  pending: false,
  settlementAmount: -20,
  settlementCurrencyKey: { code: 'EUR' },
  transactionDate: '2026-10-04T00:00:00.000Z',
  ...overrides,
})

const entry = (matchSuggestion: MatchTransactionDto | null, overrides: Partial<TransactionDto> = {}) => mapTransactions({ transactions: [{
  ...transactionFixture,
  bankMatchable: true,
  description: 'Dinner supplies',
  matchSuggestion,
  settlementAmount: -21,
  transactionKey: 7,
  transactionMerchantKey: null,
  ...overrides,
}] })[0]!

async function open(matchSuggestion: MatchTransactionDto | null, hidden = false, overrides: Partial<TransactionDto> = {}) {
  const i18n = await initMobileI18n('en')
  const onClose = jest.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } } })
  const view = await render(
    <QueryClientProvider client={client}>
      <PrivacyModeProvider hidden={hidden}>
        <I18nextProvider i18n={i18n}>
          <TransactionMatchScreen locale="en" onClose={onClose} transaction={entry(matchSuggestion, overrides)} />
        </I18nextProvider>
      </PrivacyModeProvider>
    </QueryClientProvider>,
  )
  return { client, onClose, view }
}

const sent = () => mockWrite.mock.calls.map(([endpoint, options]) => [endpoint.path, options.body])

beforeEach(() => {
  mockRead.mockReset().mockResolvedValue({ candidates: [] })
  mockWrite.mockReset().mockResolvedValue({ transactionKey: 7 })
})

it('names an entered transfer that has no text', async () => {
  const { view } = await open(bank(), false, { description: null, transactionTypeKey: { name: 'TRANSFER_OUT' } })
  expect(view.getByTestId('match-entered')).toHaveTextContent(/Outgoing transfer/)
})

it('shows both transactions and which date and amount stay, then matches them', async () => {
  const { onClose, view } = await open(bank())
  const text = renderedText(view.toJSON())
  for (const shown of ['Dinner supplies', '21.00', 'Shop', 'CARD 1234 SHOP', '20.00']) expect(text).toContain(shown)
  expect(view.getByText(/You keep your entry, dated .*Oct 4.*, with the bank’s amount \(.*20\.00.*\)/)).toBeTruthy()

  await fireEvent.press(view.getByRole('button', { name: 'Same payment' }))

  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(sent()).toEqual([['/v1/account/transaction/7/match', { bankTransactionId: 8 }]])
})

describe('the date that stays', () => {
  const typed = { bankTransactionDate: null, dateEditable: true, ownDateEditable: false, transactionDate: '2026-10-01T00:00:00.000Z' }

  it.each<[string, Partial<TransactionDto>, Partial<MatchTransactionDto>, RegExp]>([
    ['the typed one near the bank’s', typed, {}, /dated Oct 1.*, with/],
    ['the bank’s when the typed one is too far from it', { ...typed, transactionDate: '2026-09-02T00:00:00.000Z' }, {}, /dated Oct 4.*, with/],
    // 32 days from the date chosen for the bank's row, 30 from the bank's own.
    ['the typed one, measured from the bank’s own date', { ...typed, transactionDate: '2026-09-02T00:00:00.000Z' }, { bankTransactionDate: '2026-10-02T00:00:00.000Z' }, /dated Sep 2.*, with/],
    ['the one the bank’s row shows when the typed one is refused', { ...typed, transactionDate: '2026-08-01T00:00:00.000Z' }, { bankTransactionDate: '2026-10-02T00:00:00.000Z' }, /dated Oct 4.*, with/],
    ['the bank’s for an imported entry', { ...typed, dateEditable: false }, {}, /dated Oct 4.*, with/],
    ['the bank’s with a server that knows of no own date', { dateEditable: true, transactionDate: typed.transactionDate }, {}, /dated Oct 4.*, with/],
  ])('is %s', async (_name, entered, sentByBank, words) => {
    const { view } = await open(bank(sentByBank), false, entered)
    expect(view.getByText(words)).toBeTruthy()
  })
})

it('keeps both without matching', async () => {
  const { onClose, view } = await open(bank())
  await fireEvent.press(view.getByRole('button', { name: 'Keep both' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(sent()).toEqual([['/v1/account/transaction/7/match/dismiss', { bankTransactionId: 8 }]])
})

it('shows no amount in privacy mode', async () => {
  const { view } = await open(bank(), true)
  await waitFor(() => expect(renderedText(view.toJSON())).not.toMatch(/20\.00|21\.00/))
  const text = renderedText(view.toJSON())
  expect(text).toContain('Dinner supplies')
  expect(text).not.toContain('20.00')
  expect(text).not.toContain('21.00')
})

it('says what to unlink when the bank’s transaction is linked, and stays open', async () => {
  mockWrite.mockRejectedValue(new ApiError('http', 409, { matchLinks: ['loan_repayment', 'goal'], serverCode: 'transaction_match_linked' }))
  const { onClose, view } = await open(bank())
  await fireEvent.press(view.getByRole('button', { name: 'Same payment' }))
  expect(await view.findByText(/a loan repayment, a goal/)).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
})

it('matches with a bank transaction chosen by hand, after comparing the two', async () => {
  mockRead.mockResolvedValue({ candidates: [bank({ merchantName: 'Other shop', settlementAmount: -24, transactionKey: 9 })] })
  const { view } = await open(null)
  await fireEvent.press(await view.findByRole('button', { name: /Other shop/ }))
  expect(mockWrite).not.toHaveBeenCalled()
  expect(view.getByTestId('match-bank')).toBeTruthy()
  expect(view.queryByRole('button', { name: 'Keep both' })).toBeNull()
  await fireEvent.press(view.getByRole('button', { name: 'Same payment' }))
  await waitFor(() => expect(sent()).toEqual([['/v1/account/transaction/7/match', { bankTransactionId: 9 }]]))
})

it('keeps the transactions to choose from when the server cannot be reached, and says so', async () => {
  mockRead.mockResolvedValueOnce({ candidates: [bank({ merchantName: 'Other shop', transactionKey: 9 })] })
  const { client, view } = await open(null)
  await view.findByRole('button', { name: /Other shop/ })
  mockRead.mockRejectedValueOnce(new ApiError('network'))
  await client.invalidateQueries({ predicate: () => true })
  expect(await view.findByText("The bank transactions could not be loaded.")).toBeTruthy()
  expect(view.getByRole('button', { name: /Other shop/ })).toBeTruthy()
  mockRead.mockRejectedValueOnce(new ApiError('http', 404))
  await client.invalidateQueries({ predicate: () => true })
  await waitFor(() => expect(view.queryByRole('button', { name: /Other shop/ })).toBeNull())
  expect(view.getAllByText("The bank transactions could not be loaded.")).toHaveLength(1)
})
