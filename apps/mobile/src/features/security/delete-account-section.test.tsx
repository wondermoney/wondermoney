import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { touchHeight } from '@/test/touch-target'

import { DeleteAccountSection, type DeleteAccountSectionProps } from './delete-account-section'

async function renderSection(overrides: Partial<DeleteAccountSectionProps> = {}) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><DeleteAccountSection onDelete={jest.fn()} outcome={null} pending={false} {...overrides} /></I18nextProvider>)
}

describe('DeleteAccountSection', () => {
  it('distinguishes permanent deletion from sign-out and bank disconnection', async () => {
    const view = await renderSection()
    expect(view.getByText(/not the same as signing out/i)).toBeOnTheScreen()
    expect(view.getByText(/not the same as disconnecting a bank/i)).toBeOnTheScreen()
    expect(view.getByText(/permanent and cannot be undone/i)).toBeOnTheScreen()
  })

  it('requires a deliberate acknowledgement before deletion can be requested', async () => {
    const onDelete = jest.fn()
    const view = await renderSection({ onDelete })
    const button = view.getByRole('button', { name: 'Delete account permanently' })
    expect(button.props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(button)
    expect(onDelete).not.toHaveBeenCalled()

    const checkbox = view.getByRole('checkbox')
    expect(checkbox.props.accessibilityState.checked).toBe(false)
    await fireEvent.press(checkbox)
    expect(view.getByRole('checkbox').props.accessibilityState.checked).toBe(true)

    await fireEvent.press(view.getByRole('button', { name: 'Delete account permanently' }))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('meets the minimum touch target for the destructive action', async () => {
    const view = await renderSection()
    const button = view.getByRole('button', { name: 'Delete account permanently' })
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44)
  })

  it('disables interaction and shows progress while a deletion is pending', async () => {
    const onDelete = jest.fn()
    const view = await renderSection({ pending: true, onDelete })
    const button = view.getByRole('button', { name: 'Deleting account…' })
    expect(button.props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(button)
    expect(onDelete).not.toHaveBeenCalled()
    expect(view.getByRole('checkbox').props.accessibilityState.disabled).toBe(true)
  })

  it.each([
    ['unknown', /couldn't confirm whether your account was deleted/i],
    ['demo', /unavailable in demo mode/i],
    ['access', /could not authorize this action/i],
    ['mfa', /multi-factor authentication is required/i],
    ['cancelled', /deletion was cancelled/i],
    ['totp-required', /enter your authenticator code/i],
    ['invalid-totp', /authenticator code isn't valid/i],
    ['rate-limited', /too many attempts/i],
  ] as const)('surfaces a specific, non-success alert for the %s outcome', async (outcome, pattern) => {
    const view = await renderSection({ outcome })
    const alert = view.getByRole('alert')
    expect(alert).toBeOnTheScreen()
    expect(view.getByText(pattern)).toBeOnTheScreen()
    // No failure may imply the account was deleted.
    expect(view.queryByText(/account (was |has been )?deleted successfully/i)).not.toBeOnTheScreen()
  })

  it('asks for an authenticator code when required, sends it normalized, and clears it after submit', async () => {
    const onDelete = jest.fn()
    const view = await renderSection({ askForCode: true, onDelete })

    await fireEvent.press(view.getByRole('checkbox'))
    const input = view.getByLabelText('Authenticator code')
    await fireEvent.changeText(input, '123 456')
    await fireEvent.press(view.getByRole('button', { name: 'Delete account permanently' }))

    expect(onDelete).toHaveBeenCalledWith('123456')
    expect(view.getByLabelText('Authenticator code').props.value).toBe('')
  })

  it('replaces the delete action with a sign-in-again prompt when the session is stale', async () => {
    const onSignInAgain = jest.fn()
    const view = await renderSection({ needsSignIn: true, onSignInAgain })

    expect(view.queryByRole('button', { name: 'Delete account permanently' })).not.toBeOnTheScreen()
    expect(view.getByText('Sign in again first')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Sign in again' }))
    expect(onSignInAgain).toHaveBeenCalledTimes(1)
  })
})
