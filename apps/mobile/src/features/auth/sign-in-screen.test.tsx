import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet, Text } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { touchHeight } from '@/test/touch-target'
import { SignInScreen, SignInScreenProps } from './sign-in-screen'

async function renderScreen(onSubmit = jest.fn(), extraProps: Partial<SignInScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <SignInScreen onSubmit={onSubmit} {...extraProps} />
    </I18nextProvider>,
  )
  return { view, onSubmit }
}

async function continueAs(view: Awaited<ReturnType<typeof renderScreen>>['view'], email = 'person@example.com') {
  await fireEvent.changeText(view.getByLabelText('Email'), email)
  await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
}

describe('SignInScreen', () => {
  it('asks for the email first, checking it locally, then the password', async () => {
    const { view, onSubmit } = await renderScreen()
    expect(view.queryByLabelText('Password')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(view.getByText('Enter your email address')).toBeOnTheScreen())

    await continueAs(view, 'not-an-email')
    await waitFor(() => expect(view.getByText('Enter a valid email address')).toBeOnTheScreen())
    expect(view.queryByLabelText('Password')).not.toBeOnTheScreen()

    await continueAs(view)
    expect(view.getByLabelText('Password')).toBeOnTheScreen()
    expect(view.getByText('person@example.com')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(view.getByRole('alert', { name: 'Enter your password' })).toBeOnTheScreen())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('goes back to the email from the password step', async () => {
    const { view } = await renderScreen()
    await continueAs(view)
    await fireEvent.press(view.getByRole('link', { name: 'Use a different email' }))
    expect(view.getByLabelText('Email')).toBeOnTheScreen()
    expect(view.queryByLabelText('Password')).not.toBeOnTheScreen()
  })

  it.each([
    ['invalid-credentials', 'Email or password is incorrect'],
    ['unavailable', 'Sign in is unavailable. Try again'],
  ] as const)('shows a safe translated %s outcome', async (outcome, message) => {
    const onSubmit = jest.fn().mockResolvedValue(outcome)
    const { view } = await renderScreen(onSubmit)
    await continueAs(view)
    await fireEvent.changeText(view.getByLabelText('Password'), 'secret')
    await fireEvent.press(view.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(view.getByRole('alert', { name: message })).toBeOnTheScreen())
    expect(onSubmit).toHaveBeenCalledWith('person@example.com', 'secret')
  })

  it('uses secure, scalable 44pt-target controls and exposes no forbidden auth paths', async () => {
    const { view } = await renderScreen()
    expect(view.getByLabelText('Email').props.autoCapitalize).toBe('none')
    await continueAs(view)
    const password = view.getByLabelText('Password')
    expect(password.props.secureTextEntry).toBe(true)
    const button = view.getByRole('button', { name: 'Sign in' })
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44)
    const initial = StyleSheet.flatten(button.props.style)
    expect(initial.outlineWidth).toBe(0)
    await act(async () => button.props.onFocus({ nativeEvent: {} }))
    const focused = StyleSheet.flatten(view.getByRole('button', { name: 'Sign in' }).props.style)
    expect(focused.outlineWidth).toBe(2)
    expect(focused.borderWidth).toBe(initial.borderWidth)
    await act(async () => button.props.onBlur({ nativeEvent: {} }))
    expect(StyleSheet.flatten(view.getByRole('button', { name: 'Sign in' }).props.style).outlineWidth).toBe(0)
    expect(view.queryByText(/sign up|google|apple|magic|forgot|recover|bank|billing/i)).not.toBeOnTheScreen()
  })

  it('reveals the typed password with the eye and masks it again', async () => {
    const { view, onSubmit } = await renderScreen()
    await continueAs(view)
    await fireEvent.changeText(view.getByLabelText('Password'), 'secret')
    await fireEvent.press(view.getByRole('button', { name: 'Show password' }))
    expect(view.getByLabelText('Password').props.secureTextEntry).toBe(false)
    expect(view.getByLabelText('Password').props.value).toBe('secret')
    await fireEvent.press(view.getByRole('button', { name: 'Hide password' }))
    expect(view.getByLabelText('Password').props.secureTextEntry).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('prevents a second submit while loading', async () => {
    let resolve: (value: 'accepted') => void = () => undefined
    const onSubmit = jest.fn(() => new Promise<'accepted'>((done) => { resolve = done }))
    const { view } = await renderScreen(onSubmit)
    await continueAs(view)
    await fireEvent.changeText(view.getByLabelText('Password'), 'secret')
    await fireEvent.press(view.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(view.getByRole('button', { name: 'Signing in' })).toBeDisabled())
    await fireEvent.press(view.getByRole('button', { name: 'Signing in' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => resolve('accepted'))
  })

  it('shows the provisioning notice when provided', async () => {
    const { view } = await renderScreen(jest.fn(), {
      notice: "We couldn't finish setting up your account. Try again",
    })
    expect(view.getByText("We couldn't finish setting up your account. Try again")).toBeOnTheScreen()
  })

  it('shows the other ways in on the email step only', async () => {
    const { view } = await renderScreen(jest.fn(), { footer: <Text>Continue with Google</Text> })
    expect(view.getByText('Continue with Google')).toBeOnTheScreen()
    await continueAs(view)
    expect(view.queryByText('Continue with Google')).not.toBeOnTheScreen()
  })

  it('puts "Forgot your password?" on the password step only', async () => {
    const { view } = await renderScreen(jest.fn(), { forgotPasswordLink: <Text>Forgot your password?</Text> })
    expect(view.queryByText('Forgot your password?')).not.toBeOnTheScreen()
    await continueAs(view)
    expect(view.getByText('Forgot your password?')).toBeOnTheScreen()
  })

  it('offers a way back when sign-in was opened from the intro', async () => {
    const onBack = jest.fn()
    const { view } = await renderScreen(jest.fn(), { onBack })
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })
})
