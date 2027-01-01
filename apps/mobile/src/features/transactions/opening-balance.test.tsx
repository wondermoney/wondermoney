import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { transactionFixture } from './test-fixtures'
import { TransactionsScreen } from './transactions-screen'
import { mapTransactions } from './transactions-view-model'

let mockAmountsHidden = false
jest.mock('@/lib/privacy/privacy-mode', () => ({
  usePrivacyMode: () => ({ hidden: mockAmountsHidden, setHidden: jest.fn(), toggle: jest.fn() }),
}))
jest.mock('./transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))

/** What the account held before the fixture's purchase; the API names it in English. */
const opening = {
  ...transactionFixture,
  transactionKey: -7,
  transactionTypeKey: undefined,
  description: 'Initial balance',
  descriptionDirty: 'Initial balance',
  transactionMerchantKey: undefined,
  appuserTransactionCategories: [],
  settlementAmount: 100,
  appuserSettlementAmount: 100,
  balance: 100,
  appuserCurrencyBalance: 100,
  bankSynced: false,
  reviewed: true,
}

async function renderRow(overrides: Partial<typeof opening> = {}, props: Partial<React.ComponentProps<typeof TransactionsScreen>> = {}, language = 'en') {
  const i18n = await initMobileI18n(language)
  const save = jest.fn().mockResolvedValue('success')
  const transactions = mapTransactions({ transactions: [transactionFixture, { ...opening, ...overrides }] })
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <TransactionsScreen
        categories={{ status: 'loaded', categories: [] }}
        filters={{}}
        onBack={jest.fn()}
        onFiltersChange={jest.fn()}
        onMarkReviewed={jest.fn()}
        onRefresh={jest.fn()}
        onSaveOpeningBalance={save}
        pending={false}
        perAccount
        state={{ status: 'loaded', transactions, refreshing: false }}
        {...props}
      />
    </I18nextProvider>,
  )
  return { save, view }
}

const openRow = async (view: Awaited<ReturnType<typeof renderRow>>['view']) => { await fireEvent.press(view.getByRole('button', { name: /^Opening balance,/ })) }

describe("an account's opening balance in its ledger", () => {
  beforeEach(() => { mockAmountsHidden = false })

  it("is named in the person's language, and is not money in", async () => {
    const { view } = await renderRow({}, {}, 'pt-PT')
    expect(view.getByText('Saldo inicial')).toBeOnTheScreen()
    expect(view.queryByText('Initial balance')).not.toBeOnTheScreen()
    expect(view.queryByLabelText(/^Saldo inicial,.*\+/)).not.toBeOnTheScreen()
  })

  it('is not counted as a transaction', async () => {
    const { view } = await renderRow({}, { total: 1, hasMore: false })
    expect(view.getByText('1 transaction')).toBeOnTheScreen()
  })

  it('offers none of the actions of a transaction', async () => {
    const { view } = await renderRow()
    expect(view.queryByRole('button', { name: 'Actions for Opening balance' })).not.toBeOnTheScreen()
    await openRow(view)
    expect(view.queryByRole('button', { name: 'Edit amount' })).not.toBeOnTheScreen()
    expect(view.queryByText('Bank description')).not.toBeOnTheScreen()
  })

  it('on a bank account says where it comes from and cannot be changed', async () => {
    const { view } = await renderRow({ bankSynced: true })
    await openRow(view)
    expect(view.getByText(/your bank reports/)).toBeOnTheScreen()
    expect(view.queryByLabelText('Opening balance')).not.toBeOnTheScreen()
  })

  it.each([
    ['the person can only view the account', {}, { readOnlyAccountIds: new Set([7]) }],
    ['the API does not say who decides it', { bankSynced: undefined }, {}],
  ])('cannot be changed when %s', async (_, overrides, props) => {
    const { view } = await renderRow(overrides as Partial<typeof opening>, props)
    await openRow(view)
    expect(view.queryByRole('button', { name: 'Save changes' })).not.toBeOnTheScreen()
  })

  it('on a manual account is saved as typed, below zero too', async () => {
    const { save, view } = await renderRow()
    await openRow(view)
    const field = view.getByLabelText('Opening balance')
    expect(field.props.value).toBe('100')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await fireEvent.changeText(field, '-250.5')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(7, -250.5))
    expect(await view.findByText('Opening balance saved.')).toBeOnTheScreen()
  })

  it('stays hidden with amounts hidden, except while the person edits it', async () => {
    mockAmountsHidden = true
    const { view } = await renderRow()
    await openRow(view)
    expect(view.queryByLabelText('Opening balance')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
    expect(view.getByLabelText('Opening balance').props.value).toBe('100')
    await fireEvent.changeText(view.getByLabelText('Opening balance'), '75')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(await view.findByText('Opening balance saved.')).toBeOnTheScreen()
    expect(view.queryByLabelText('Opening balance')).not.toBeOnTheScreen()
  })

  it('keeps what was typed and says why when it was not saved, or its balances were not rebuilt', async () => {
    const { save, view } = await renderRow()
    await openRow(view)
    await fireEvent.changeText(view.getByLabelText('Opening balance'), 'abc')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()

    save.mockResolvedValueOnce('demo').mockResolvedValueOnce('rebuild-failed')
    await fireEvent.changeText(view.getByLabelText('Opening balance'), '75')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(await view.findByText(/Demo mode is read-only/)).toBeOnTheScreen()
    expect(view.getByLabelText('Opening balance').props.value).toBe('75')

    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(await view.findByText(/saved, but/)).toBeOnTheScreen()
  })

  it.each([
    ['got no answer', 'network-ambiguous', /You can safely save again/],
    ['was made, but its balances were not rebuilt', 'rebuild-failed', /saved, but/],
  ])('can be put back after a save that %s', async (_what, outcome, message) => {
    const { save, view } = await renderRow()
    await openRow(view)
    const type = (value: string) => fireEvent.changeText(view.getByLabelText('Opening balance'), value)
    const press = () => fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    save.mockResolvedValueOnce(outcome).mockResolvedValueOnce('demo')
    await type('75')
    await press()
    expect(await view.findByText(message)).toBeOnTheScreen()
    await type('100')
    await press()
    expect(await view.findByText(/Demo mode is read-only/)).toBeOnTheScreen()
    await press()
    expect(await view.findByText('Opening balance saved.')).toBeOnTheScreen()
    expect(save.mock.calls).toEqual([[7, 75], [7, 100], [7, 100]])
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  })
})
