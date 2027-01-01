import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { BudgetAccountsScreen, type BudgetAccountOption } from './budget-accounts-screen'

const accounts: readonly BudgetAccountOption[] = [
  { id: 9, name: 'Daily account' },
  { id: 10, name: null },
  { id: 11, name: 'Savings' },
]

const renderScreen = async (overrides: Partial<React.ComponentProps<typeof BudgetAccountsScreen>> = {}) => {
  const i18n = await initMobileI18n('en')
  const props: React.ComponentProps<typeof BudgetAccountsScreen> = {
    status: 'ready',
    accounts,
    linkedIds: [9],
    pending: false,
    failure: null,
    onBack: jest.fn(),
    onRefresh: jest.fn(),
    onSubmit: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  return { props, view: await render(<I18nextProvider i18n={i18n}><BudgetAccountsScreen {...props} /></I18nextProvider>) }
}

describe('BudgetAccountsScreen', () => {
  it('shows only linked accounts without a picker or save when reading', async () => {
    const { view } = await renderScreen({ onSubmit: undefined })
    expect(view.getByText('Daily account')).toBeOnTheScreen()
    expect(view.queryByText('Savings')).toBeNull()
    expect(view.queryByRole('checkbox')).toBeNull()
    expect(view.queryByRole('button', { name: 'Save linked accounts' })).toBeNull()
    expect(view.queryByText(/Choose which accounts/)).toBeNull()
  })

  it('pre-checks currently linked accounts and labels an unnamed account honestly', async () => {
    const { view } = await renderScreen()
    expect(view.getByRole('checkbox', { name: 'Daily account' }).props.accessibilityState.checked).toBe(true)
    expect(view.getByRole('checkbox', { name: 'Savings' }).props.accessibilityState.checked).toBe(false)
    expect(view.getByRole('checkbox', { name: 'Unnamed account' }).props.accessibilityState.checked).toBe(false)
  })

  it('disables save until the selection actually changes, then submits the full new set', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onSubmit: submit })
    expect(view.getByRole('button', { name: 'Save linked accounts' }).props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    expect(view.getByRole('button', { name: 'Save linked accounts' }).props.accessibilityState.disabled).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Save linked accounts' }))
    expect(submit).toHaveBeenCalledWith(expect.arrayContaining([9, 11]))
    expect(submit.mock.calls[0][0]).toHaveLength(2)
  })

  it('toggling back to the original selection re-disables save', async () => {
    const { view } = await renderScreen()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    expect(view.getByRole('button', { name: 'Save linked accounts' }).props.accessibilityState.disabled).toBe(true)
  })

  it('allows unlinking every account down to none', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onSubmit: submit })
    await fireEvent.press(view.getByRole('checkbox', { name: 'Daily account' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save linked accounts' }))
    expect(submit).toHaveBeenCalledWith([])
  })

  it('shows a scoped failure and locks the list while pending', async () => {
    const { view } = await renderScreen({ failure: 'network-ambiguous', pending: true })
    expect(view.getByRole('alert')).toHaveTextContent(/result is unknown.*not retry automatically/i)
    expect(view.getByRole('checkbox', { name: 'Daily account' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Saving…' }).props.accessibilityState.disabled).toBe(true)
  })

  it('holds Save after a failed refresh, and then keeps the ticks together with an account linked meanwhile', async () => {
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen({ refreshFailed: true })
    const again = (next: Partial<typeof props>) => view.rerender(<I18nextProvider i18n={i18n}><BudgetAccountsScreen {...props} {...next} /></I18nextProvider>)
    const save = () => view.getByRole('button', { name: 'Save linked accounts' })
    expect(view.getAllByRole('alert')).toHaveLength(1)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    expect(save()).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRefresh).toHaveBeenCalledTimes(1)

    await again({ linkedIds: [9, 10], refreshFailed: false, refreshing: true })
    expect(save()).toBeDisabled()
    await again({ linkedIds: [9, 10], refreshFailed: false })
    expect(view.queryByRole('alert')).toBeNull()
    for (const name of ['Daily account', 'Unnamed account', 'Savings']) expect(view.getByRole('checkbox', { name })).toBeChecked()
    await fireEvent.press(save())
    expect(props.onSubmit).toHaveBeenCalledWith([9, 10, 11])
  })

  it('saves no change for a tick that was put back, whatever somebody else linked meanwhile', async () => {
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    await view.rerender(<I18nextProvider i18n={i18n}><BudgetAccountsScreen {...props} linkedIds={[9, 11]} /></I18nextProvider>)
    expect(view.getByRole('checkbox', { name: 'Savings' })).toBeChecked()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Unnamed account' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save linked accounts' }))
    expect(props.onSubmit).toHaveBeenCalledWith([9, 11, 10])
  })

  it('explains an empty account list without inventing accounts', async () => {
    const { view } = await renderScreen({ accounts: [], linkedIds: [] })
    expect(view.getByText('No accounts are available to link')).toBeOnTheScreen()
  })

  it('says why private accounts are missing when a household budget leaves them out', async () => {
    const i18n = await initMobileI18n('en')
    const hidden = (await renderScreen({ privateAccountsHidden: true })).view
    expect(hidden.getByText(i18n.t('budgetAccounts.privateHidden'))).toBeOnTheScreen()
    hidden.unmount()
    const shown = (await renderScreen()).view
    expect(shown.queryByText(i18n.t('budgetAccounts.privateHidden'))).not.toBeOnTheScreen()
  })

  it.each(['loading', 'error'] as const)('handles the %s state', async (status) => {
    const view = (await renderScreen({ status })).view
    expect(view.toJSON()).not.toBeNull()
  })
})
