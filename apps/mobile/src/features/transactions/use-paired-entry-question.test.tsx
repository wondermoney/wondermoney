import { act, fireEvent, render } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert, type AlertButton } from 'react-native'

import type { PairedEntryQuestion } from '@/lib/api/paired-entry-question'
import { initMobileI18n } from '@/lib/i18n'

import { PairedEntryUndecided, type PairedEntryReply } from './paired-entry-choice'
import { usePairedEntryQuestion } from './use-paired-entry-question'

const differs: PairedEntryQuestion = { answers: ['update', 'keep'], entryAmount: 100, entryCurrency: 'EUR', paymentAmount: 60, paymentCurrency: 'EUR', question: 'q1', reason: 'amount_differs' }
const currency: PairedEntryQuestion = { ...differs, entryCurrency: 'USD', reason: 'currency', suggestedAmount: 65.25 }

let ask: (question: PairedEntryQuestion) => Promise<PairedEntryReply>
function Host() {
  const asked = usePairedEntryQuestion()
  useEffect(() => { ask = asked.ask })
  return asked.sheet
}
let i18n: Awaited<ReturnType<typeof initMobileI18n>>
const renderHost = () => render(<I18nextProvider i18n={i18n}><Host /></I18nextProvider>)

describe('usePairedEntryQuestion', () => {
  beforeEach(async () => { i18n = await initMobileI18n('en') })
  afterEach(() => { jest.restoreAllMocks() })

  /** The alert's words, and its buttons by label. */
  const alerted = async (question: PairedEntryQuestion) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    await renderHost()
    const answer = ask(question).catch((error: unknown) => error)
    const [title, message, buttons = []] = alert.mock.calls[0]!
    return { answer, buttons: buttons.map(({ style, text }: AlertButton) => [text, style]), message, title, tap: (label: string) => buttons.find(({ text }) => text === label)?.onPress?.() }
  }

  it.each([['Update', 'update'], ['Keep', 'keep']])('compares the two amounts and answers %s', async (label, pairedEntry) => {
    const { answer, buttons, message, tap } = await alerted(differs)
    expect(message).toBe('The incoming transaction is €100.00, but this payment will be €60.00.')
    expect(buttons).toEqual([['Cancel', 'cancel'], ['Keep', undefined], ['Update', undefined]])
    tap(label)
    expect(await answer).toEqual({ pairedEntry, pairedEntryQuestion: 'q1' })
  })

  it('is undecided when cancelled', async () => {
    const { answer, tap } = await alerted(differs)
    tap('Cancel')
    expect(await answer).toBeInstanceOf(PairedEntryUndecided)
  })

  it.each([
    ['linked', /because it is linked to a reimbursement/],
    ['account_closed', /because its account is closed/],
    ['account_connected', /because its account is connected to a bank/],
    ['read_only', /because you can only view its account/],
    ['other', /^It stays at €100\.00\.$/],
  ] as const)('confirms the only answer with its reason (%s)', async (reason, words) => {
    const { answer, buttons, message, tap, title } = await alerted({ ...differs, answers: ['keep'], reason })
    expect(title).toBe('Save without changing the incoming transaction?')
    expect(message).toMatch(words)
    expect(buttons).toEqual([['Cancel', 'cancel'], ['Save', undefined]])
    tap('Save')
    expect(await answer).toEqual({ pairedEntry: 'keep', pairedEntryQuestion: 'q1' })
  })

  it.each([
    [['keep', 'delete'], [['Cancel', 'cancel'], ['Keep', undefined], ['Delete', 'destructive']], /counts as income/],
    [['keep'], [['Cancel', 'cancel'], ['Save', undefined]], /stays in its account/],
  ] as const)('offers %j when the pair ends', async (answers, expected, words) => {
    const { buttons, message } = await alerted({ ...differs, answers: [...answers], paymentAmount: 0, reason: 'transfer_ends' })
    expect(buttons).toEqual(expected)
    expect(message).toMatch(words)
  })

  /** The sheet for another currency, in the reader's language. */
  const opened = async (question: PairedEntryQuestion, language = 'en') => {
    await i18n.changeLanguage(language)
    const view = await renderHost()
    let answer!: Promise<unknown>
    await act(async () => { answer = ask(question).catch((error: unknown) => error) })
    return { answer, view }
  }

  it('takes the amount that arrived in the reader\'s format', async () => {
    const { answer, view } = await opened(currency, 'pt-PT')
    const received = view.getByLabelText('Montante recebido (USD)')
    expect(received).toHaveDisplayValue('65,25')
    await fireEvent.changeText(received, '')
    expect(view.getByRole('button', { name: 'Atualizar' })).toBeDisabled()
    await fireEvent.changeText(received, '33,5')
    await fireEvent.press(view.getByRole('button', { name: 'Atualizar' }))
    expect(await answer).toEqual({ pairedEntry: 'update', pairedEntryAmount: 33.5, pairedEntryQuestion: 'q1' })
    expect(view.queryByLabelText('Montante recebido (USD)')).toBeNull()
  })

  it('says there is no rate, and can keep the entry or be cancelled', async () => {
    const { answer, view } = await opened({ ...currency, suggestedAmount: undefined })
    expect(view.getByLabelText('Amount received (USD)')).toHaveDisplayValue('')
    expect(view.getByText('No rate is available for this date. Enter the amount received.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Keep' }))
    expect(await answer).toEqual({ pairedEntry: 'keep', pairedEntryQuestion: 'q1' })
    let again!: Promise<unknown>
    await act(async () => { again = ask(currency).catch((error: unknown) => error) })
    await fireEvent.press(view.getAllByRole('button', { name: 'Cancel' })[0]!)
    expect(await again).toBeInstanceOf(PairedEntryUndecided)
  })
})
