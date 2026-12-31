import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ProfileEditScreen } from './profile-edit-screen'

async function renderScreen(overrides: Partial<React.ComponentProps<typeof ProfileEditScreen>> = {}) {
  const i18n = await initMobileI18n('en')
  const props = {
    initialFirstName: 'Ada',
    initialLastName: 'Lovelace',
    pending: false,
    failure: null,
    onCancel: jest.fn(),
    onSubmit: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><ProfileEditScreen {...props} /></I18nextProvider>)
  return { view, props }
}

describe('ProfileEditScreen', () => {
  it('prefills the current name and submits only the trimmed field that changed', async () => {
    const onSubmit = jest.fn()
    const { view } = await renderScreen({ onSubmit })
    expect(view.getByLabelText('First name').props.value).toBe('Ada')
    await fireEvent.changeText(view.getByLabelText('First name'), '  Grace  ')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onSubmit).toHaveBeenCalledWith({ firstName: 'Grace' })
  })

  it('submits null to remove an existing last name', async () => {
    const { view, props } = await renderScreen()
    await fireEvent.changeText(view.getByLabelText('Last name'), '   ')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(props.onSubmit).toHaveBeenCalledWith({ lastName: null })
  })

  it('requires the first name even when the last name changes', async () => {
    const onSubmit = jest.fn()
    const { view } = await renderScreen({ onSubmit })
    await fireEvent.changeText(view.getByLabelText('First name'), ' ')
    await fireEvent.changeText(view.getByLabelText('Last name'), 'Hopper')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByText('Enter your first name to save.')).toBeOnTheScreen()
  })

  it('shows a newer untouched name while keeping the field being edited', async () => {
    const { view, props } = await renderScreen()
    await fireEvent.changeText(view.getByLabelText('First name'), 'Grace')
    const i18n = await initMobileI18n('en')
    await view.rerender(<I18nextProvider i18n={i18n}><ProfileEditScreen {...props} initialLastName="Hopper" /></I18nextProvider>)
    expect(view.getByLabelText('First name')).toHaveDisplayValue('Grace')
    expect(view.getByLabelText('Last name')).toHaveDisplayValue('Hopper')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(props.onSubmit).toHaveBeenCalledWith({ firstName: 'Grace' })
  })

  it('disables inputs and the save action while pending', async () => {
    const onSubmit = jest.fn()
    const { view } = await renderScreen({ pending: true, onSubmit })
    const save = view.getByRole('button', { name: 'Saving…' })
    expect(save.props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(save)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(view.getByLabelText('First name').props.editable).toBe(false)
  })

  it('closes from the form bar and keeps the bar locked while pending', async () => {
    const onCancel = jest.fn()
    const { view } = await renderScreen({ onCancel })
    expect(view.getByRole('header', { name: 'Edit name' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    const pending = await renderScreen({ pending: true })
    expect(pending.view.getByRole('button', { name: 'Close' })).toBeDisabled()
  })

  it('surfaces a specific, non-destructive failure', async () => {
    const { view } = await renderScreen({ failure: 'unknown' })
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByText(/could not be confirmed/i)).toBeOnTheScreen()
  })
})
