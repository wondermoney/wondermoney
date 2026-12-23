import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ExpenseGroupCreateScreen } from './expense-group-create-screen'
import { MAX_GROUP_PEOPLE } from './expense-groups-contract'

async function renderScreen(defaultCurrency: string | null) {
  const i18n = await initMobileI18n('en')
  const onSubmit = jest.fn()
  const screen = (currency: string | null) => (
    <I18nextProvider i18n={i18n}>
      <ExpenseGroupCreateScreen candidates={[]} currencies={['EUR', 'USD']} defaultCurrency={currency} error={null} onClose={jest.fn()} onSubmit={onSubmit} pending={false} />
    </I18nextProvider>
  )
  const view = await render(screen(defaultCurrency))
  return { view, onSubmit, rerender: (currency: string | null) => view.rerender(screen(currency)) }
}

describe('ExpenseGroupCreateScreen', () => {
  it('disables adding another person as soon as the draft reaches the limit', async () => {
    const { view } = await renderScreen('EUR')
    for (let count = 0; count < MAX_GROUP_PEOPLE; count += 1) {
      await fireEvent.press(view.getByRole('button', { name: 'Add person' }))
    }
    expect(view.getByRole('button', { name: 'Add person' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Remove 1' }))
    expect(view.getByRole('button', { name: 'Add person' })).not.toBeDisabled()
  })

  it('starts in the viewer\'s currency even when it arrives after the screen opened', async () => {
    const { view, onSubmit, rerender } = await renderScreen(null)
    await rerender('USD')
    await fireEvent.changeText(view.getByPlaceholderText('Lisbon trip'), 'Lisbon trip')
    await fireEvent.press(view.getByRole('button', { name: 'Create' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lisbon trip', currencyCode: 'USD' }))
  })
})
