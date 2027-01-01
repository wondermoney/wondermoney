import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { BudgetAccountsScreen } from './budget-accounts-screen'
import { BudgetEditScreen } from './budget-edit-screen'
import { BudgetIncomeScreen } from './budget-income-screen'

jest.mock('expo-router', () => ({ useIsFocused: () => true }))

type Node = { props: { contentContainerStyle?: unknown; style?: unknown }; parent: Node | null }
/** The space above the page that holds `node`, in the scroll view under the form's bar. */
const spaceAbovePage = (node: unknown) => {
  for (let at = node as Node | null; at; at = at.parent) {
    const style = StyleSheet.flatten((at.props.contentContainerStyle ?? at.props.style) as never) as Record<string, unknown> | undefined
    if (style?.paddingBottom === themeTokens.spacing[12]) return style.paddingTop ?? style.paddingVertical ?? style.padding ?? 0
  }
  throw new Error('No page around it')
}
const show = async (screen: React.ReactElement) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{screen}</I18nextProvider>)
}
const noop = jest.fn()
const accounts = { status: 'ready' as const, accounts: [{ id: 9, name: 'Daily account' }], linkedIds: [9], pending: false, failure: null, onBack: noop, onRefresh: noop }

// The first box, or the message after a refused save, touched the line under the header.
describe('the space under the header of a budget form', () => {
  it('is there in an income, also above a message', async () => {
    const view = await show(
      <BudgetIncomeScreen
        isSaved={jest.fn().mockResolvedValue(false)}
        onBack={noop}
        onDelete={noop}
        onRetry={noop}
        onSave={jest.fn().mockRejectedValue(new ApiError('network'))}
        pending={false}
        state={{ status: 'ready', income: { id: 4, name: 'Salary', amount: 1800, recurrence: 'MONTHLY' }, currency: 'EUR' }}
      />,
    )
    expect(spaceAbovePage(view.getByDisplayValue('Salary'))).toBe(themeTokens.layout.screenPadding)
    await fireEvent.changeText(view.getByDisplayValue('Salary'), 'Wages')
    await fireEvent.press(view.getByRole('button', { name: /save/i }))
    expect(spaceAbovePage(await view.findByRole('alert'))).toBe(themeTokens.layout.screenPadding)
  })

  it('is there in the settings', async () => {
    const view = await show(<BudgetEditScreen onBack={noop} onRetry={noop} onSaveMetadata={noop} pending={false} state={{ status: 'loaded', model: { id: 7, name: 'Household plan', description: null, rolloverCarriesOverspend: true, periodStartDay: 1, countsGoals: null } }} />)
    expect(spaceAbovePage(view.getByLabelText('Name'))).toBe(themeTokens.layout.screenPadding)
  })

  it.each([['to change', jest.fn()], ['to read', undefined]])('is there in the linked accounts %s', async (_, onSubmit) => {
    const view = await show(<BudgetAccountsScreen {...accounts} onSubmit={onSubmit} />)
    expect(spaceAbovePage(view.getByText('Daily account'))).toBe(themeTokens.layout.screenPadding)
  })
})
