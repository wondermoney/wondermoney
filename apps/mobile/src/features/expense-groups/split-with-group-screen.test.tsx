import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { transactionFixture } from '@/features/transactions/test-fixtures'
import type { TransactionDto } from '@/features/transactions/transactions-contract'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import type { ExpenseGroupDto, GroupExpenseDto } from './expense-groups-contract'
import { expenseGroupsListKey } from './query-keys'
import { SplitWithGroupScreen } from './split-with-group-screen'
import { expenseFixture, groupFixture } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('react-native', () => jest.requireActual<typeof import('@/test/native-window')>('@/test/native-window').reactNativeWithWindow())

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const dinner = mapTransactions({ transactions: [{
  ...transactionFixture,
  transactionKey: 41,
  transactionTypeKey: { name: 'debit' },
  transactionMerchantKey: { name: 'Tasca' },
  settlementAmount: 60,
  appuserSettlementAmount: 60,
}] })[0]!

const sharedLine = (key: number, memberKey: number, name: string, position: number) => ({
  transactionSplitKey: key,
  amount: -20,
  appuserAmount: -20,
  category: null,
  notes: null,
  position,
  expenseGroupMember: { expenseGroupKey: 4, expenseGroupMemberKey: memberKey, isHouseholdMember: memberKey !== 3, name },
})
const sharedDinner = mapTransactions({ transactions: [{
  ...transactionFixture,
  transactionKey: 41,
  transactionTypeKey: { name: 'debit' },
  settlementAmount: 60,
  appuserSettlementAmount: 60,
  splits: [sharedLine(5, 1, 'Ana', 0), sharedLine(6, 2, 'Rui', 1), sharedLine(7, 3, 'Sam', 2)],
}] })[0]!

const category = (categoryKey: number, name: string, isSystemCategory: boolean) => ({ categoryKey, name, textColor: '#000000', bgColor: '#FFFFFF', icon: 'coffee', isSystemCategory })
/** A built-in main category with a child, and one the household made. */
const categories = [
  { ...category(1, 'FOOD', true), childCategory: [category(3, 'GROCERIES', true)] },
  { ...category(8, 'Trips', false), childCategory: [category(9, 'Lisbon', false)] },
]

function serve(groups: ExpenseGroupDto[] = [groupFixture, { ...groupFixture, expenseGroupKey: 9, name: 'Old flat', archived: true }], expense: GroupExpenseDto = expenseFixture()) {
  mockRead.mockImplementation(async (endpoint: { path: string }) => {
    if (endpoint.path === '/v1/expense-groups') return { groups }
    if (endpoint.path === '/v1/expense-groups/4/shares/41') return { expense }
    if (endpoint.path === '/v1/category') return { categories }
    throw new Error(`Unexpected read ${endpoint.path}`)
  })
}

async function renderScreen(transaction = dinner, canWrite = true, hidden = false, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } } })
  const onClose = jest.fn()
  const view = await render(
    <QueryClientProvider client={client}>
      <PrivacyModeProvider hidden={hidden}>
        <I18nextProvider i18n={i18n}>
          <SplitWithGroupScreen canWrite={canWrite} locale={locale} onClose={onClose} transaction={transaction} />
        </I18nextProvider>
      </PrivacyModeProvider>
    </QueryClientProvider>,
  )
  return { view, onClose, client }
}

const writes = () => mockWrite.mock.calls.map(([endpoint, options]) => ({ method: endpoint.method, path: endpoint.path, body: options.body }))

beforeEach(() => {
  mockRead.mockReset()
  mockWrite.mockReset()
  mockWrite.mockImplementation(async (_endpoint, options: { commit: () => void }) => { options.commit(); return {} })
})

describe('Split with group', () => {
  it('stops using a selected group when a refresh shows it was archived', async () => {
    const other = { ...groupFixture, expenseGroupKey: 9, name: 'Housemates' }
    serve([groupFixture, other])
    const { view, client } = await renderScreen()
    await fireEvent.press(await view.findByRole('button', { name: 'Group, Choose' }))
    await fireEvent.press(await view.findByText('Lisbon trip'))
    expect(view.getByTestId('split-with-group-save')).not.toBeDisabled()
    await act(async () => {
      client.setQueryData(expenseGroupsListKey(3), { groups: [{ ...groupFixture, archived: true }, other] })
    })
    expect(await view.findByRole('button', { name: 'Group, Choose' })).toBeOnTheScreen()
    expect(view.getByTestId('split-with-group-save')).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Group, Choose' }))
    await fireEvent.press(await view.findByText('Housemates'))
    expect(view.getByTestId('split-with-group-save')).not.toBeDisabled()
    client.clear()
  })

  it('requires a new payer if the selected payer disappears on refresh', async () => {
    serve()
    const { view, client } = await renderScreen()
    await fireEvent.press(await view.findByRole('button', { name: 'Paid by, Ana (you)' }))
    await fireEvent.press(await view.findByRole('radio', { name: 'Rui' }))
    expect(view.getByTestId('split-with-group-save')).not.toBeDisabled()
    await act(async () => {
      const members = groupFixture.members.filter((member) => member.name !== 'Rui')
      client.setQueryData(expenseGroupsListKey(3), { groups: [{ ...groupFixture, members }] })
    })
    await waitFor(() => expect(view.getByTestId('split-with-group-save')).toBeDisabled())
    await fireEvent.press(view.getByRole('button', { name: 'Paid by, Choose' }))
    await fireEvent.press(await view.findByRole('radio', { name: 'Ana (you)' }))
    expect(view.getByTestId('split-with-group-save')).not.toBeDisabled()
    client.clear()
  })

  it('offers to retry loading an existing split without losing the visible shares', async () => {
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/expense-groups') return { groups: [groupFixture] }
      throw new ApiError('network')
    })
    const { view, client } = await renderScreen(sharedDinner)
    expect(view.getByText('Current shares')).toBeOnTheScreen()
    const retry = await view.findByRole('button', { name: 'Retry' })
    serve(undefined, expenseFixture({ splitMethod: 'amounts', paidByMemberKey: 2 }))
    await fireEvent.press(retry)
    expect(await view.findByLabelText('Amount for Sam')).toHaveDisplayValue('20')
    client.clear()
  })

  it('starts with the only group still in use, everyone equally, paid by the reader, and saves it', async () => {
    serve()
    const { view, onClose, client } = await renderScreen()
    expect(view.getByRole('header', { name: 'Split with group' })).toBeOnTheScreen()
    // The archived group is not offered; the only other one is chosen already.
    expect(await view.findByRole('button', { name: 'Group, Lisbon trip' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Paid by, Ana (you)' })).toBeOnTheScreen()
    expect(view.getByRole('tab', { name: 'Equally' })).toBeSelected()
    // €60 over three: €20 each, shown beside each person.
    expect(view.getAllByText(/€20\.00/)).toHaveLength(3)
    expect(view.getByText('Shares of people outside the household don\'t count as your spending.')).toBeOnTheScreen()

    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()).toEqual([{
      method: 'POST',
      path: '/v1/expense-groups/4/shares',
      body: { transactionId: 41, paidByMemberId: 1, method: 'equal', shares: [{ memberId: 1 }, { memberId: 2 }, { memberId: 3 }] },
    }])
    client.clear()
  })

  it('checks amounts live: what is left, what is over, and saves only when they add up', async () => {
    serve()
    const { view, client } = await renderScreen()
    await fireEvent.press(await view.findByRole('tab', { name: 'By amount' }))
    // Leave Rui out.
    await fireEvent(view.getByRole('switch', { name: 'Include Rui' }), 'valueChange', false)
    await fireEvent.changeText(view.getByLabelText('Amount for Ana'), '25')
    await fireEvent.changeText(view.getByLabelText('Amount for Sam'), '20')
    expect(view.getByTestId('split-with-group-remaining')).toHaveTextContent('€15.00 left to assign')
    expect(view.getByTestId('split-with-group-save')).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Amount for Sam'), '40')
    expect(view.getByTestId('split-with-group-remaining')).toHaveTextContent('€5.00 over the total')
    expect(view.getByTestId('split-with-group-save')).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Amount for Sam'), '35')
    expect(view.getByTestId('split-with-group-remaining')).toHaveTextContent('Adds up')

    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalled())
    expect(writes()[0]?.body).toEqual({ transactionId: 41, paidByMemberId: 1, method: 'amounts', shares: [{ memberId: 1, amount: 25 }, { memberId: 3, amount: 35 }] })
    client.clear()
  })

  it('writes the percentage left, and the one over, in the app language', async () => {
    serve()
    const { view, client } = await renderScreen(dinner, true, false, 'de')
    const i18n = await initMobileI18n('de')
    const label = (key: string, name?: string) => i18n.t(`expenseGroups.split.${key}`, { name })
    await fireEvent.press(await view.findByRole('tab', { name: label('methods.percentages') }))
    await fireEvent.changeText(view.getByLabelText(label('percentOf', 'Ana')), '50')
    await fireEvent.changeText(view.getByLabelText(label('percentOf', 'Rui')), '25')
    await fireEvent.changeText(view.getByLabelText(label('percentOf', 'Sam')), '12,5')
    expect(view.getByText('Noch 12,5\u00a0% zuzuweisen')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText(label('percentOf', 'Sam')), '37,25')
    expect(view.getByText('12,25\u00a0% über 100\u00a0%')).toBeOnTheScreen()
    client.clear()
  })

  it('checks percentages: more than 0, two decimals at most, making 100', async () => {
    serve()
    const { view, client } = await renderScreen()
    await fireEvent.press(await view.findByRole('tab', { name: 'By percentage' }))
    await fireEvent.changeText(view.getByLabelText('Percentage for Ana'), '50')
    await fireEvent.changeText(view.getByLabelText('Percentage for Rui'), '25')
    await fireEvent.changeText(view.getByLabelText('Percentage for Sam'), '12.555')
    expect(view.getByText('Too many decimals.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Percentage for Sam'), '12.5')
    expect(view.getByTestId('split-with-group-remaining')).toHaveTextContent('12.5% left to assign')
    expect(view.getByTestId('split-with-group-save')).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Percentage for Sam'), '25')
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalled())
    expect(writes()[0]?.body).toMatchObject({ method: 'percentages', shares: [{ memberId: 1, percentage: 50 }, { memberId: 2, percentage: 25 }, { memberId: 3, percentage: 25 }] })
    client.clear()
  })

  it('words a refusal from the API', async () => {
    serve()
    mockWrite.mockRejectedValue(new ApiError('http', 409, { serverCode: 'expense_group_transaction_conflict' }))
    const { view, onClose, client } = await renderScreen()
    await view.findByRole('button', { name: 'Group, Lisbon trip' })
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    expect(await view.findByRole('alert')).toHaveTextContent(/can't be shared: it is a transfer/)
    expect(onClose).not.toHaveBeenCalled()
    client.clear()
  })

  it('opens a shared transaction on its shares, edits them in their group, and stops sharing', async () => {
    serve(undefined, expenseFixture({ splitMethod: 'amounts', paidByMemberKey: 2 }))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const { view, onClose, client } = await renderScreen(sharedDinner)
    expect(view.getByText('Current shares')).toBeOnTheScreen()
    expect(await view.findByText('Paid by Rui · Lisbon trip')).toBeOnTheScreen()
    // The label shows in the current shares and again in the form once the group has loaded,
    // so wait for the form first and accept more than one.
    expect(view.getAllByText('Not in the household').length).toBeGreaterThan(0)
    // The form starts from the saved shares, and the group cannot change.
    expect(view.getByRole('tab', { name: 'By amount' })).toBeSelected()
    expect(view.getByLabelText('Amount for Sam')).toHaveDisplayValue('20')
    expect(view.getByRole('button', { name: 'Paid by, Rui' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Group, Lisbon trip' })).toBeDisabled()

    await fireEvent.press(view.getByRole('button', { name: 'Stop sharing' }))
    const buttons = alert.mock.calls[0]?.[2] ?? []
    await act(async () => { await buttons.find((button) => button.style === 'destructive')?.onPress?.() })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()).toEqual([{ method: 'DELETE', path: '/v1/expense-groups/4/shares/41', body: undefined }])
    alert.mockRestore()
    client.clear()
  })

  it('says that the shares replace a split by category, which stopping does not bring back', async () => {
    const byCategory = (key: number, amount: number) => ({ transactionSplitKey: key, amount, appuserAmount: amount, category: null, notes: null, position: key })
    const splitDinner = mapTransactions({ transactions: [{ ...transactionFixture, transactionKey: 41, settlementAmount: 60, appuserSettlementAmount: 60, splits: [byCategory(1, 20), byCategory(2, 40)] }] })[0]!
    const warning = 'Its current split is replaced by the shares.'
    serve()
    const split = await renderScreen(splitDinner)
    expect(await split.view.findByText(warning)).toBeOnTheScreen()
    await split.view.unmount(); split.client.clear()

    // Nothing to lose: a whole transaction, one whose split is already the group's, and a reader who can't save.
    for (const [transaction, canWrite] of [[dinner, true], [sharedDinner, true], [splitDinner, false]] as const) {
      const { view, client } = await renderScreen(transaction, canWrite)
      expect(view.getByRole('header', { name: 'Split with group' })).toBeOnTheScreen()
      expect(view.queryByText(warning)).toBeNull()
      await view.unmount(); client.clear()
    }
  })

  it('shows a viewer the shares and nothing to change', async () => {
    serve()
    const { view, client } = await renderScreen(sharedDinner, false)
    expect(view.getByText('Current shares')).toBeOnTheScreen()
    expect(view.queryByTestId('split-with-group-save')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Stop sharing' })).not.toBeOnTheScreen()
    expect(view.queryByRole('tab', { name: 'Equally' })).not.toBeOnTheScreen()
    client.clear()
  })
})

it('masks each group share when the transaction has no currency', async () => {
  serve()
  const { view, client } = await renderScreen({ ...dinner, settlementCurrency: null, settlementAmount: -962.73 }, true, true)
  await view.findByRole('button', { name: 'Paid by, Ana (you)' })
  await waitFor(() => expect(renderedText(view.toJSON())).toContain('•••••'))
  expect(renderedText(view.toJSON())).not.toContain('320.91')
  client.clear()
})

describe('the category of the shares', () => {
  const assigned = (categoryKey: number, name: string, extra: Partial<TransactionDto> = {}) => mapTransactions({ transactions: [{
    ...transactionFixture,
    transactionKey: 41,
    transactionTypeKey: { name: 'debit' },
    settlementAmount: 60,
    appuserSettlementAmount: 60,
    appuserTransactionCategories: [category(categoryKey, name, true)],
    ...extra,
  }] })[0]!
  const groceries = assigned(3, 'GROCERIES')
  const uncategorized = { ...groceries, category: null, categoryId: null }

  it('starts on the transaction\'s own, which a save leaves to the API', async () => {
    serve()
    const { view, onClose } = await renderScreen(groceries)
    expect(await view.findByRole('button', { name: 'Category, Groceries' })).toBeOnTheScreen()
    expect(view.getByText('Every share goes in this category. Leave it to keep the current one.')).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[0]!.body).not.toHaveProperty('categoryId')
  })

  it('is saved when another is chosen, among the ones web offers', async () => {
    serve()
    const { view, onClose } = await renderScreen(groceries)
    await fireEvent.press(await view.findByRole('button', { name: 'Category, Groceries' }))
    // Built-in main categories only group the others; a household's own can be chosen.
    expect(view.getAllByRole('radio').map((option) => option.props.accessibilityLabel)).toEqual(['Groceries', 'Trips', 'Lisbon'])
    await fireEvent.press(view.getByRole('radio', { name: 'Trips' }))
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[0]!.body).toMatchObject({ categoryId: 8 })
  })

  it('starts on a split transaction\'s own category, the one its largest line gave it', async () => {
    serve()
    const line = (key: number, amount: number, name: string) => ({ transactionSplitKey: key, amount, appuserAmount: amount, category: { ...category(key, name, true) }, notes: null, position: key })
    const { view } = await renderScreen(assigned(3, 'GROCERIES', { splits: [line(4, -10, 'COFFEE'), line(3, -50, 'GROCERIES')] }))
    expect(await view.findByRole('button', { name: 'Category, Groceries' })).toBeOnTheScreen()
    expect(view.getByText('Its current split is replaced by the shares.')).toBeOnTheScreen()
  })

  it('shows a built-in main category the transaction already has', async () => {
    serve()
    const { view } = await renderScreen(assigned(1, 'FOOD'))
    expect(await view.findByRole('button', { name: /^Category, (?!Uncategorized)/ })).toBeOnTheScreen()
  })

  it('shows a transaction without one as uncategorized, and saves the shares that way', async () => {
    serve()
    const { view, onClose } = await renderScreen(uncategorized)
    expect(await view.findByRole('button', { name: 'Category, Uncategorized' })).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[0]!.body).not.toHaveProperty('categoryId')
  })

  it('can be changed on shares already saved, and is not offered to a viewer', async () => {
    serve()
    const { view, onClose } = await renderScreen({ ...sharedDinner, category: 'GROCERIES', categoryId: 3 })
    await fireEvent.press(await view.findByRole('button', { name: 'Category, Groceries' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Lisbon' }))
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[0]!.body).toMatchObject({ categoryId: 9 })
    await view.unmount()

    const viewer = await renderScreen(groceries, false)
    expect(viewer.view.queryByRole('button', { name: /^Category/ })).toBeNull()
  })

  it('is left out when the categories could not be loaded, and the shares still save', async () => {
    serve()
    const read = mockRead.getMockImplementation()!
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === '/v1/category') throw new ApiError('network')
      return read(endpoint)
    })
    const { view, onClose } = await renderScreen(groceries)
    await view.findByRole('button', { name: 'Group, Lisbon trip' })
    expect(view.queryByRole('button', { name: /^Category/ })).toBeNull()
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('names a category that was deleted, which a save keeps', async () => {
    serve()
    const { view, onClose } = await renderScreen({ ...groceries, category: 'Old trips', categoryIsSystem: false, categoryId: 77 })
    expect(await view.findByRole('button', { name: 'Category, Old trips' })).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[0]!.body).not.toHaveProperty('categoryId')
  })

  it('says a chosen category is gone and goes back to the one of the transaction', async () => {
    serve()
    const { view, onClose } = await renderScreen(groceries)
    await fireEvent.press(await view.findByRole('button', { name: 'Category, Groceries' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Lisbon' }))
    // Someone deletes it before the shares are saved.
    const read = mockRead.getMockImplementation()!
    mockRead.mockImplementation(async (endpoint: { path: string }) => (
      endpoint.path === '/v1/category' ? { categories: [categories[0], { ...categories[1]!, childCategory: [] }] } : read(endpoint)
    ))
    mockWrite.mockRejectedValueOnce(new ApiError('http', 404, { serverCode: 'not_found' }))
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    expect(await view.findByText("It was not found. It may have been deleted, or be on another member's private account.")).toBeOnTheScreen()
    expect(await view.findByRole('button', { name: 'Category, Groceries' })).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('split-with-group-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()[1]!.body).not.toHaveProperty('categoryId')
  })
})

it('asks before changed shares are lost, for a new share and for one being edited', async () => {
  serve()
  for (const transaction of [dinner, sharedDinner]) {
    const { view, onClose, client } = await renderScreen(transaction)
    const back = () => fireEvent(view.getAllByTestId('native-window')[0]!, 'requestClose')
    const close = () => fireEvent.press(view.getByRole('button', { name: 'Close' }))
    const isOpen = () => onClose.mock.calls.length === 0
    const sam = await view.findByTestId('split-with-group-include-2')
    for (const leave of [back, close]) {
      await expectClosedAtOnce(leave, isOpen)
      onClose.mockClear()
      await fireEvent(sam, 'valueChange', false)
      await expectAskedBeforeClosing(leave, isOpen)
      onClose.mockClear()
      // Put back, the shares say what they said.
      await fireEvent(sam, 'valueChange', true)
    }
    await view.unmount()
    client.clear()
  }
})
