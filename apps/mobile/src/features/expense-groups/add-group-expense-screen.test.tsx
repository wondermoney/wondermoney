import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { transactionFixture } from '@/features/transactions/test-fixtures'
import type { TransactionDto } from '@/features/transactions/transactions-contract'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { AddGroupExpenseScreen } from './add-group-expense-screen'
import { groupFixture } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('react-native', () => jest.requireActual<typeof import('@/test/native-window')>('@/test/native-window').reactNativeWithWindow())

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const expense = (key: number, merchant: string, overrides: Partial<TransactionDto> = {}): TransactionDto => ({
  ...transactionFixture,
  transactionKey: key,
  transactionMerchantKey: { name: merchant },
  settlementAmount: -60,
  appuserSettlementAmount: -60,
  ...overrides,
})
const onAccount = (accountKey: number) => ({ accountKey: { ...transactionFixture.accountKey, accountKey } })
const shared = { splits: [{
  transactionSplitKey: 5, amount: -60, appuserAmount: -60, category: null, notes: null, position: 0,
  expenseGroupMember: { expenseGroupKey: 9, expenseGroupMemberKey: 1, isHouseholdMember: true, name: 'Ana' },
}] }

type Page = { transactions: TransactionDto[]; nextCursor?: string | null }
const accounts = { accounts: [{ accountKey: 7, myAccess: 'write' }, { accountKey: 8, myAccess: 'read' }] }

/** Pages in order: the first request gets the first, one with a cursor the next. */
function serve(...pages: Page[]) {
  mockRead.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/v1/account') return accounts
    if (path.startsWith('/v1/account/transaction')) return path.includes('cursor=') ? pages[1] : pages[0]
    throw new Error(`Unexpected read ${path}`)
  })
}

async function renderScreen() {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0 } } })
  const onClose = jest.fn()
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AddGroupExpenseScreen group={groupFixture} locale="en" onClose={onClose} />
      </I18nextProvider>
    </QueryClientProvider>,
  )
  return { view, onClose }
}

beforeEach(() => {
  mockRead.mockReset()
  mockWrite.mockReset()
  mockWrite.mockImplementation(async (_endpoint, options: { commit: () => void }) => { options.commit(); return {} })
})

describe('Add shared expense', () => {
  it('asks for money out without transfers, and offers what the reader can share', async () => {
    serve({ transactions: [expense(41, 'Tasca'), expense(42, 'Theirs', onAccount(8)), expense(43, 'Taxi', shared)] })
    const { view } = await renderScreen()

    // The row is one button, so it reads its amount, day and account too.
    expect(await view.findByRole('button', { name: /^Tasca, -€60\.00, Jul 18(, 2026)? · Daily account$/ })).toBeOnTheScreen()
    expect(view.getByText('Choose a posted expense, then decide who paid and how to split it.')).toBeOnTheScreen()
    // One only shared with the reader to view, and one already in a group.
    expect(view.queryByText('Theirs')).toBeNull()
    expect(view.queryByText('Taxi')).toBeNull()
    const path = mockRead.mock.calls.map(([endpoint]) => endpoint.path as string).find((value) => value.startsWith('/v1/account/transaction'))!
    expect(path).toContain('direction=out')
    expect(path).toContain('excludeTransfers=true')
    expect(path).toContain('limit=25')
  })

  it('marks one already split by category, and warns in the form that the shares replace that split', async () => {
    const byCategory = (key: number, name: string) => ({ transactionSplitKey: key, amount: -30, appuserAmount: -30, category: { categoryKey: key, name, isSystem: false }, notes: null, position: key })
    serve({ transactions: [expense(41, 'Tasca'), expense(45, 'Market', { splits: [byCategory(1, 'Food'), byCategory(2, 'Home')] as unknown as TransactionDto['splits'] })] })
    const { view } = await renderScreen()

    expect(await view.findAllByText(/Split · 2 categories/)).toHaveLength(1)
    await fireEvent.press(view.getByRole('button', { name: /^Market, .* · Daily account, Split · 2 categories$/ }))
    expect(view.getByText('Its current split is replaced by the shares.')).toBeOnTheScreen()
  })

  it('splits the chosen one in this group with the same form, and closes when it is saved', async () => {
    serve({ transactions: [expense(41, 'Tasca')] })
    const { view, onClose } = await renderScreen()
    await fireEvent.press(await view.findByRole('button', { name: /^Tasca/ }))

    expect(view.getByRole('header', { name: 'Split with group' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Group, Lisbon trip' })).toBeDisabled()
    // An uneven split, checked by the form's own rules.
    await fireEvent.press(view.getByRole('tab', { name: 'By amount' }))
    await fireEvent.changeText(view.getByLabelText('Amount for Ana'), '30')
    await fireEvent.changeText(view.getByLabelText('Amount for Rui'), '20')
    await fireEvent.changeText(view.getByLabelText('Amount for Sam'), '9')
    expect(view.getByTestId('split-with-group-save')).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Amount for Sam'), '10')
    await fireEvent.press(view.getByTestId('split-with-group-save'))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(mockWrite.mock.calls.map(([endpoint, options]) => [endpoint.method, endpoint.path, options.body])).toEqual([[
      'POST',
      '/v1/expense-groups/4/shares',
      { transactionId: 41, paidByMemberId: 1, method: 'amounts', shares: [{ memberId: 1, amount: 30 }, { memberId: 2, amount: 20 }, { memberId: 3, amount: 10 }] },
    ]])
  })

  it('goes back to the list from the form, and stays in the form when the API refuses', async () => {
    serve({ transactions: [expense(41, 'Tasca')] })
    mockWrite.mockRejectedValue(new ApiError('http', 409, { serverCode: 'expense_group_transaction_conflict' }))
    const { view, onClose } = await renderScreen()
    await fireEvent.press(await view.findByRole('button', { name: /^Tasca/ }))
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    expect(await view.findByRole('alert')).toHaveTextContent(/can't be shared/)

    await fireEvent.press(view.getByTestId('split-with-group-close'))
    expect(await view.findByRole('button', { name: /^Tasca/ })).toBeOnTheScreen()
    expect(onClose).not.toHaveBeenCalled()
    await fireEvent.press(view.getByTestId('add-group-expense-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('loads older transactions when none of the first ones can be shared, and says when there are none', async () => {
    serve({ transactions: [expense(43, 'Taxi', shared)], nextCursor: 'older' }, { transactions: [expense(44, 'Hostel')], nextCursor: null })
    const { view } = await renderScreen()
    expect(await view.findByText('No eligible expenses on this page. Try loading older transactions.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Load older transactions' }))
    expect(await view.findByRole('button', { name: /^Hostel/ })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Load older transactions' })).toBeNull()
    await view.unmount()

    serve({ transactions: [] })
    const empty = await renderScreen()
    expect(await empty.view.findByText('No expenses to share.')).toBeOnTheScreen()
  })

  it('offers nothing until it knows which accounts are only to view, and retries what failed', async () => {
    mockRead.mockImplementation(async ({ path }: { path: string }) => {
      if (path === '/v1/account') throw new ApiError('network')
      return { transactions: [expense(41, 'Tasca')] }
    })
    const { view } = await renderScreen()
    expect(await view.findByText('Transactions could not be loaded.')).toBeOnTheScreen()
    expect(view.queryByText('Tasca')).toBeNull()
    serve({ transactions: [expense(41, 'Tasca')] })
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(await view.findByRole('button', { name: /^Tasca/ })).toBeOnTheScreen()
  })
})

it('asks before changed shares are lost on the way back to the list', async () => {
  serve({ transactions: [expense(41, 'Tasca')] })
  const { view, onClose } = await renderScreen()
  const back = () => fireEvent(view.getAllByTestId('native-window')[0]!, 'requestClose')
  const isOpen = () => view.queryByRole('header', { name: 'Split with group' }) !== null
  const choose = async () => fireEvent.press(await view.findByRole('button', { name: /^Tasca/ }))
  await choose()
  await expectClosedAtOnce(back, isOpen)
  await choose()
  await fireEvent.press(view.getByRole('tab', { name: 'By amount' }))
  await expectAskedBeforeClosing(back, isOpen)
  expect(onClose).not.toHaveBeenCalled()
  await expectClosedAtOnce(back, () => onClose.mock.calls.length === 0)
})
