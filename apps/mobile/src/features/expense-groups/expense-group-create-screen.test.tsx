import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { chooseSwissFranc, serverCurrencies } from '@/test/currency-picker'

import { ExpenseGroupCreateScreen } from './expense-group-create-screen'
import { MAX_GROUP_PEOPLE } from './expense-groups-contract'

async function renderScreen(defaultCurrency: string | null, language = 'en') {
  const i18n = await initMobileI18n(language)
  const onSubmit = jest.fn()
  const screen = (currency: string | null) => (
    <I18nextProvider i18n={i18n}>
      <ExpenseGroupCreateScreen candidates={[]} currencies={serverCurrencies} defaultCurrency={currency} error={null} onClose={jest.fn()} onSubmit={onSubmit} pending={false} />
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

  it("names currencies in the reader's language, the viewer's own first, and finds one by its name", async () => {
    const { view, onSubmit } = await renderScreen('USD', 'pt-PT')
    await fireEvent.press(view.getByRole('button', { name: 'Moeda, USD · Dólar dos Estados Unidos' }))
    expect(view.getAllByRole('radio').slice(0, 2).map((option) => option.props.accessibilityLabel)).toEqual(['USD · Dólar dos Estados Unidos', 'EUR · Euro'])
    await fireEvent.press(view.getByRole('radio', { name: 'USD · Dólar dos Estados Unidos' }))
    const name = await chooseSwissFranc(view, /^Moeda,/)
    expect(view.getByRole('button', { name: `Moeda, ${name}` })).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Nome'), 'Férias')
    await fireEvent.press(view.getByRole('button', { name: 'Criar' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'CHF' }))
  })
})

describe('what the group form reports as changed', () => {
  it('is a name, a person or another currency, and nothing while the group may already be saved', async () => {
    const i18n = await initMobileI18n('en')
    const onDirtyChange = jest.fn()
    const screen = (props: Partial<React.ComponentProps<typeof ExpenseGroupCreateScreen>>) => (
      <I18nextProvider i18n={i18n}>
        <ExpenseGroupCreateScreen candidates={[{ appuserKey: 8, name: 'Sam' }]} currencies={serverCurrencies} defaultCurrency="EUR" error={null} onClose={jest.fn()} onDirtyChange={onDirtyChange} onSubmit={jest.fn()} pending={false} {...props} />
      </I18nextProvider>
    )
    const view = await render(screen({ defaultCurrency: null }))
    await view.rerender(screen({}))
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
    await fireEvent(view.getByRole('switch', { name: 'Sam' }), 'valueChange', true)
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent(view.getByRole('switch', { name: 'Sam' }), 'valueChange', false)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.press(view.getByRole('button', { name: 'Add person' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.press(view.getByRole('button', { name: 'Remove 1' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.press(view.getByRole('button', { name: /^Currency,/ }))
    await fireEvent.press(view.getByRole('radio', { name: /^USD/ }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await view.rerender(screen({ saveCheck: { status: 'needed', blocksSave: true, check: jest.fn(), watch: jest.fn() } }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    // The check found it: only what is typed from here on can still be lost.
    await view.rerender(screen({ saveCheck: { status: 'found', blocksSave: false, check: jest.fn(), watch: jest.fn() } }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Another trip')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })
})
