import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import type { ComponentProps } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Dimensions } from 'react-native'

import { formatCurrency } from '@/lib/formatters/financial'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'
import { touchHeight } from '@/test/touch-target'

import { ExpectedBalance } from './expected-balance'

const usd = (value: number) => formatCurrency(value, { locale: 'en', currency: 'USD' })
const eur = (value: number) => formatCurrency(value, { locale: 'en', currency: 'EUR' })
const expected = {
  appuserCurrencyBalance: 846,
  balance: 940,
  entries: [
    { amount: -75, description: 'dinner', merchantName: 'Corner Bistro', transactionDate: '2026-12-28T12:00:00.000Z', transactionKey: 91 },
    { amount: 15, description: 'Paid back', merchantName: null, transactionDate: '2026-12-27T12:00:00.000Z', transactionKey: 90 },
  ],
}

async function renderLine(props: Partial<ComponentProps<typeof ExpectedBalance>> = {}, { hidden, language = 'en' }: { hidden?: boolean; language?: string } = {}) {
  const i18n = await initMobileI18n(language)
  const line = <ExpectedBalance bankBalance={1000} currency="USD" expected={expected} locale={language} {...props} />
  return render(<I18nextProvider i18n={i18n}>{hidden ? <PrivacyModeProvider>{line}</PrivacyModeProvider> : line}</I18nextProvider>)
}

describe('ExpectedBalance', () => {
  it('is one line a finger can press, named with its amount', async () => {
    const view = await renderLine()
    const line = view.getByRole('button', { name: `Expected balance, ${usd(940)}` })
    expect(touchHeight(line)).toBeGreaterThanOrEqual(44)
    expect(view.queryByText('Bank’s balance')).toBeNull()
  })

  it('opens to what it is, the bank’s balance, each entry with its date and amount, and the total', async () => {
    const view = await renderLine()
    await fireEvent.press(view.getByTestId('account-expected-balance'))
    expect(view.getByText('The bank’s balance plus what you added that the bank hasn’t sent yet.')).toBeOnTheScreen()
    expect(view.getByLabelText(`Bank’s balance, ${usd(1000)}`)).toBeOnTheScreen()
    expect(view.getAllByTestId('expected-balance-entry').map((row) => row.props.accessibilityLabel)).toEqual([
      `Corner Bistro, ${usd(-75)}, Dec 28, 2026`,
      `Paid back, +${usd(15)}, Dec 27, 2026`,
    ])
    expect(view.getByTestId('expected-balance-total').props.accessibilityLabel).toBe(`Expected balance, ${usd(940)}`)
  })

  it('leads in the owner’s currency like the balance above, and adds up in the account’s', async () => {
    const view = await renderLine({ ownerCurrency: 'EUR' })
    await fireEvent.press(view.getByRole('button', { name: `Expected balance, ${eur(846)}` }))
    expect(view.getByTestId('expected-balance-total').props.accessibilityLabel).toBe(`Expected balance, ${usd(940)}, ${eur(846)}`)
  })

  it('stays in the account’s currency when an entry has no rate', async () => {
    const view = await renderLine({ expected: { ...expected, appuserCurrencyBalance: null }, ownerCurrency: 'EUR' })
    expect(view.getByRole('button', { name: `Expected balance, ${usd(940)}` })).toBeOnTheScreen()
  })

  it('keeps a credit card’s sign, as its balance does', async () => {
    const view = await renderLine({ bankBalance: -300, expected: { appuserCurrencyBalance: null, balance: -375, entries: [expected.entries[0]!] } })
    await fireEvent.press(view.getByRole('button', { name: `Expected balance, ${usd(-375)}` }))
    expect(view.getByLabelText(`Bank’s balance, ${usd(-300)}`)).toBeOnTheScreen()
  })

  it('opens an entry’s transaction, and closes', async () => {
    const onOpenEntry = jest.fn()
    const view = await renderLine({ onOpenEntry })
    await fireEvent.press(view.getByTestId('account-expected-balance'))
    await fireEvent.press(view.getByRole('button', { name: /^Corner Bistro/ }))
    expect(onOpenEntry).toHaveBeenCalledWith(expected.entries[0])
    expect(view.queryByTestId('expected-balance-entry')).toBeNull()
  })

  it('names an entry with no name of its own', async () => {
    const view = await renderLine({ expected: { ...expected, entries: [{ ...expected.entries[0]!, description: ' ', merchantName: null }] } })
    await fireEvent.press(view.getByTestId('account-expected-balance'))
    expect(view.getByLabelText(/^Transaction, /)).toBeOnTheScreen()
  })

  it('says and shows the same sum at large text, each amount on its own line', async () => {
    const window = Dimensions.get('window')
    const view = await renderLine({ ownerCurrency: 'EUR' })
    await act(async () => { Dimensions.set({ window: { ...window, fontScale: 2.3 } } as never) })
    await fireEvent.press(view.getByTestId('account-expected-balance'))
    expect(view.getByText('Bank\u2019s balance')).toBeOnTheScreen()
    expect(view.getByLabelText(`Bank\u2019s balance, ${usd(1000)}`)).toBeOnTheScreen()
    expect(view.getByTestId('expected-balance-total').props.accessibilityLabel).toBe(`Expected balance, ${usd(940)}, ${eur(846)}`)
    await act(async () => { Dimensions.set({ window } as never) })
  })

  it('shows and says no amount in privacy mode', async () => {
    const view = await renderLine({ ownerCurrency: 'EUR' }, { hidden: true })
    await waitFor(() => expect(view.getByTestId('account-expected-balance').props.accessibilityLabel).not.toMatch(/846/))
    await fireEvent.press(view.getByTestId('account-expected-balance'))
    expect(view.getByText('Corner Bistro')).toBeOnTheScreen()
    expect(renderedText(view.toJSON())).not.toMatch(/846|940|1,000|75\.00|15\.00/)
  })
})
