import { fireEvent, render } from '@testing-library/react-native'
import type { ComponentProps } from 'react'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { transactionFixture, unconvertedTransactionFixture } from './test-fixtures'
import type { BankWait, TransactionDto } from './transactions-contract'
import { TransactionsScreen } from './transactions-screen'
import { mapTransactions } from './transactions-view-model'

jest.mock('./transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))

type Props = ComponentProps<typeof TransactionsScreen>
const entry = (bankWait: BankWait | null, more: Partial<TransactionDto> = {}): TransactionDto => ({
  ...transactionFixture, bankWait, bankWaitAnswerable: bankWait !== null, reviewed: true, ...more,
})
const WAITING = 'Waiting for the bank'
const NOT_SENT = 'Not sent by the bank'
const IN_BALANCE = 'Already in the bank’s balance'
const TAKE_BACK = 'Not in the bank’s balance yet'
const WAITING_NOTE = 'Counted in the expected balance for 7 days from its date, or until the bank sends it.'
const UPCOMING_NOTE = 'Counts in the expected balance from its date on.'

async function renderRow(transaction: TransactionDto, extra: Partial<Props> = {}) {
  const i18n = await initMobileI18n('en')
  const answer = jest.fn().mockResolvedValue('success')
  const done = jest.fn().mockResolvedValue('success')
  const screen = (dto: TransactionDto) => (
    <I18nextProvider i18n={i18n}>
      <TransactionsScreen
        categories={{ status: 'loaded', categories: [] }}
        filters={{}}
        onAnswerBankWait={answer}
        onAssignCategory={done}
        onBack={jest.fn()}
        onBulkReview={done}
        onEditAmount={done}
        onFiltersChange={jest.fn()}
        onMarkReviewed={done}
        onRefresh={jest.fn()}
        onSetHidden={done}
        pending={false}
        state={{ status: 'loaded', transactions: mapTransactions({ transactions: [dto] }), refreshing: false }}
        {...extra}
      />
    </I18nextProvider>
  )
  const view = await render(screen(transaction))
  const row = () => view.getByRole('button', { name: /^Corner shop,/ })
  return { answer, open: () => fireEvent.press(row()), row, show: (dto: TransactionDto) => view.rerender(screen(dto)), view }
}

describe('an entry the bank has not sent', () => {
  it.each([['waiting', WAITING], ['not_sent', NOT_SENT]] as const)('has a quiet mark on its row, read out with it, while %s', async (state, mark) => {
    const { row, view } = await renderRow(entry(state))
    expect(view.getByTestId('transaction-bank-wait')).toHaveTextContent(mark)
    expect(row().props.accessibilityLabel).toContain(mark)
  })

  it.each(['in_balance', 'upcoming', null] as const)('has no mark when %s', async (state) => {
    const { row, view } = await renderRow(entry(state))
    expect(view.queryByTestId('transaction-bank-wait')).toBeNull()
    expect(row().props.accessibilityLabel).not.toMatch(/bank/i)
  })

  it.each([
    ['waiting', [WAITING, WAITING_NOTE]],
    ['upcoming', [UPCOMING_NOTE]],
    ['not_sent', [NOT_SENT, 'The bank didn’t send it within 7 days, so it no longer counts in the expected balance. Match it with the bank’s transaction, or say it is already in the bank’s balance.']],
    ['in_balance', [IN_BALANCE]],
  ] as const)('says how it stands in its details: %s', async (state, words) => {
    const { open, view } = await renderRow(entry(state))
    await open()
    expect(view.getByTestId('transaction-bank-wait-state')).toHaveTextContent(words.join(''))
  })

  it('does not say what to do about an entry the bank did not send to someone who cannot answer', async () => {
    const { open, view } = await renderRow(entry('not_sent', { bankWaitAnswerable: false }))
    await open()
    expect(view.getByTestId('transaction-bank-wait-state')).toHaveTextContent(`${NOT_SENT}The bank didn’t send it within 7 days, so it no longer counts in the expected balance.`)
  })

  it('says nothing for a row that waits for no bank, or from an older server', async () => {
    const { bankWait: _state, bankWaitAnswerable: _answerable, ...older } = entry(null)
    for (const transaction of [entry(null), older]) {
      const { open, view } = await renderRow(transaction)
      await open()
      expect(view.getByText('Balance after transaction')).toBeOnTheScreen()
      expect(view.queryByTestId('transaction-bank-wait-state')).toBeNull()
      expect(view.queryByRole('button', { name: IN_BALANCE })).toBeNull()
      await view.unmount()
    }
  })

  it.each([
    ['hidden', entry('waiting', { hidden: true })],
    ['with no exchange rate', { ...unconvertedTransactionFixture, bankWait: 'waiting' as const, bankWaitAnswerable: true }],
  ])('does not say that a %s entry is counted', async (_name, transaction) => {
    const i18n = await initMobileI18n('en')
    const [item] = mapTransactions({ transactions: [transaction] })
    const { view } = await renderRow(transaction)
    await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${item!.title},`) }))
    expect(view.getByTestId('transaction-bank-wait-state')).toHaveTextContent(i18n.t('transactions.bankWait.waiting'))
  })

  it('shows no balance after it, until the bank’s balance has it', async () => {
    const { open, show, view } = await renderRow(entry('waiting', { balance: null, appuserCurrencyBalance: null }))
    await open()
    expect(view.queryByText('Balance after transaction')).toBeNull()
    await show(entry('in_balance'))
    expect(view.getByText('Balance after transaction')).toBeOnTheScreen()
  })

  it.each(['waiting', 'upcoming', 'not_sent'] as const)('is answered from its details while %s', async (state) => {
    const { answer, open, view } = await renderRow(entry(state))
    await open()
    await fireEvent.press(view.getByRole('button', { name: IN_BALANCE }))
    expect(answer).toHaveBeenCalledWith(transactionFixture.transactionKey, true)
  })

  it('takes an answer back in the same place', async () => {
    const { answer, open, view } = await renderRow(entry('in_balance'))
    await open()
    await fireEvent.press(view.getByRole('button', { name: TAKE_BACK }))
    expect(answer).toHaveBeenCalledWith(transactionFixture.transactionKey, false)
  })

  it.each([
    ['the server does not let this reader answer', entry('waiting', { bankWaitAnswerable: false }), {}],
    ['the account is only viewed', entry('waiting'), { readOnlyAccountIds: new Set([transactionFixture.accountKey.accountKey]) }],
  ] as const)('offers no answer when %s', async (_name, transaction, extra) => {
    const { open, view } = await renderRow(transaction, extra)
    await open()
    expect(view.getByTestId('transaction-bank-wait-state')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: IN_BALANCE })).toBeNull()
  })

  it('keeps matching with the bank’s transaction as it was', async () => {
    const onMatchBank = jest.fn()
    const { open, view } = await renderRow(entry('not_sent', { bankMatchable: true }), { onMatchBank })
    await open()
    await fireEvent.press(view.getByRole('button', { name: 'Match with a bank transaction' }))
    expect(onMatchBank).toHaveBeenCalledTimes(1)
  })

  it('says that the entry changed when the answer no longer applies', async () => {
    const { open, view } = await renderRow(entry('waiting'), { onAnswerBankWait: jest.fn().mockResolvedValue('not-waiting') })
    await open()
    await fireEvent.press(view.getByRole('button', { name: IN_BALANCE }))
    expect(await view.findByText('This entry has changed, so your answer wasn’t saved.')).toBeOnTheScreen()
  })
})
