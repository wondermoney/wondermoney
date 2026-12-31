import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'
import { I18nextProvider } from 'react-i18next'
import { Alert, Text } from 'react-native'

import { ServerSwitchProvider } from '@/components/providers/server-switch-provider'
import { externalDestinations } from '@/features/more/link-policy'
import { initMobileI18n } from '@/lib/i18n'

import { touchHeight } from '@/test/touch-target'
import { SignUpScreen } from './sign-up-screen'

jest.mock('expo-linking', () => ({ openURL: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))
const openURL = jest.mocked(Linking.openURL)
const openBrowserAsync = jest.mocked(WebBrowser.openBrowserAsync)
// The mock leaves out the module's enums; 'dismiss' is WebBrowserResultType.DISMISS.
const dismissed = { type: 'dismiss' } as WebBrowser.WebBrowserResult

async function renderScreen(onSubmit = jest.fn(), locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <SignUpScreen onSubmit={onSubmit} />
    </I18nextProvider>,
  )
  return { view, onSubmit }
}

async function fillValidForm(view: Awaited<ReturnType<typeof render>>) {
  await fireEvent.changeText(view.getByLabelText('Email'), 'a@b.co')
  await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
  await fireEvent.changeText(view.getByLabelText('Confirm password'), 'pw12345678')
  await fireEvent.press(view.getByLabelText('I agree to the Terms and Privacy Policy'))
}

describe('SignUpScreen', () => {
  it('validates required fields locally', async () => {
    const { view, onSubmit } = await renderScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(view.getByText('Enter your email address')).toBeOnTheScreen())
    expect(view.getByText('Enter your password')).toBeOnTheScreen()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('blocks submit until terms are accepted and passwords match', async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const { view } = await renderScreen(onSubmit)
    await fireEvent.changeText(view.getByLabelText('Email'), 'a@b.co')
    await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
    await fireEvent.changeText(view.getByLabelText('Confirm password'), 'different')
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(view.getByText('Passwords do not match')).toBeOnTheScreen()
  })

  it('blocks submit until terms are accepted', async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const { view } = await renderScreen(onSubmit)
    await fireEvent.changeText(view.getByLabelText('Email'), 'a@b.co')
    await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
    await fireEvent.changeText(view.getByLabelText('Confirm password'), 'pw12345678')
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(view.getByText('Accept the Terms to continue')).toBeOnTheScreen()
  })

  it("does not ask someone who chose another server to accept wonder.money's terms", async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <ServerSwitchProvider value={{ apiBaseUrl: 'https://money.example.com', usesDefaultServer: false, switchServer: jest.fn() }}>
          <SignUpScreen onSubmit={onSubmit} />
        </ServerSwitchProvider>
      </I18nextProvider>,
    )
    expect(view.queryByLabelText('I agree to the Terms and Privacy Policy')).not.toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Email'), 'a@b.co')
    await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
    await fireEvent.changeText(view.getByLabelText('Confirm password'), 'pw12345678')
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('a@b.co', 'pw12345678'))
  })

  it('rejects a password shorter than 8 characters', async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const { view } = await renderScreen(onSubmit)
    await fireEvent.changeText(view.getByLabelText('Email'), 'a@b.co')
    await fireEvent.changeText(view.getByLabelText('Password'), 'short1')
    await fireEvent.changeText(view.getByLabelText('Confirm password'), 'short1')
    await fireEvent.press(view.getByLabelText('I agree to the Terms and Privacy Policy'))
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits when valid and terms accepted', async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const { view } = await renderScreen(onSubmit)
    await fillValidForm(view)
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('a@b.co', 'pw12345678'))
  })

  it.each([
    ['email-taken', 'That email already has an account. Sign in instead'],
    ['weak-password', 'Choose a stronger password (at least 8 characters)'],
    ['app-check-failed', "We couldn't verify this copy of the app. Update it from the App Store or Google Play, or continue with Apple or Google"],
    ['unavailable', 'Account creation is unavailable. Try again'],
  ] as const)('renders %s outcome as an error', async (outcome, message) => {
    const onSubmit = jest.fn().mockResolvedValue(outcome)
    const { view } = await renderScreen(onSubmit)
    await fillValidForm(view)
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(view.getByRole('alert', { name: message })).toBeOnTheScreen())
  })

  it('toggles the terms checkbox state', async () => {
    const { view } = await renderScreen()
    const checkbox = view.getByLabelText('I agree to the Terms and Privacy Policy')
    expect(checkbox.props.accessibilityRole).toBe('checkbox')
    expect(checkbox.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }))
    await fireEvent.press(checkbox)
    expect(view.getByLabelText('I agree to the Terms and Privacy Policy').props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    )
  })

  it('uses secure, scalable 48dp controls', async () => {
    const { view } = await renderScreen()
    const password = view.getByLabelText('Password')
    expect(password.props.secureTextEntry).toBe(true)
    const confirm = view.getByLabelText('Confirm password')
    expect(confirm.props.secureTextEntry).toBe(true)
    expect(view.getByLabelText('Email').props.autoCapitalize).toBe('none')
    const button = view.getByRole('button', { name: 'Join now' })
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44)
  })

  it('prevents a second submit while loading', async () => {
    let resolve: (value: 'accepted') => void = () => undefined
    const onSubmit = jest.fn(() => new Promise<'accepted'>((done) => { resolve = done }))
    const { view } = await renderScreen(onSubmit)
    await fillValidForm(view)
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(view.getByRole('button', { name: 'Creating account' })).toBeDisabled())
    await fireEvent.press(view.getByRole('button', { name: 'Creating account' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => resolve('accepted'))
  })

  it('renders an optional footer under the submit button', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <SignUpScreen onSubmit={jest.fn()} footer={<Text>Already have an account? Sign in</Text>} />
      </I18nextProvider>,
    )
    expect(view.getByText('Already have an account? Sign in')).toBeOnTheScreen()
  })

  it('says above the form why the last sign-up did not go through', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <SignUpScreen notice="The last one failed" onSubmit={jest.fn()} />
      </I18nextProvider>,
    )
    expect(view.getByText('The last one failed')).toBeOnTheScreen()
  })

  it('pre-fills and locks the email field for a validated household invite', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <SignUpScreen onSubmit={jest.fn()} initialEmail="partner@example.com" emailLocked />
      </I18nextProvider>,
    )
    const email = view.getByLabelText('Email')
    expect(email.props.value).toBe('partner@example.com')
    expect(email.props.editable).toBe(false)
  })

  it('renders an invite greeting above the title when provided', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <SignUpScreen onSubmit={jest.fn()} greeting="Alex invited you to their household" />
      </I18nextProvider>,
    )
    expect(view.getByText('Alex invited you to their household')).toBeOnTheScreen()
  })

  it('submits the locked email unchanged', async () => {
    const onSubmit = jest.fn().mockResolvedValue('accepted')
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <SignUpScreen onSubmit={onSubmit} initialEmail="partner@example.com" emailLocked />
      </I18nextProvider>,
    )
    await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
    await fireEvent.changeText(view.getByLabelText('Confirm password'), 'pw12345678')
    await fireEvent.press(view.getByLabelText('I agree to the Terms and Privacy Policy'))
    await fireEvent.press(view.getByRole('button', { name: 'Join now' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('partner@example.com', 'pw12345678'))
  })

  describe('Terms and Privacy Policy links (#830)', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    beforeEach(() => {
      openURL.mockReset().mockResolvedValue(true)
      openBrowserAsync.mockReset().mockResolvedValue(dismissed)
      alert.mockClear()
    })

    it('identifies the English legal pages in Italian and opens their official URLs', async () => {
      const { view } = await renderScreen(jest.fn(), 'it')
      await fireEvent.press(view.getByRole('link', { name: 'Termini (in inglese)' }))
      expect(openURL).toHaveBeenLastCalledWith('https://docs.wonder.money/about/terms-of-service')
      await fireEvent.press(view.getByRole('link', { name: "l'Informativa sulla privacy (in inglese)" }))
      expect(openURL).toHaveBeenLastCalledWith('https://docs.wonder.money/about/privacy-policy')
    })

    it.each([
      ['Terms', externalDestinations.terms],
      ['Privacy Policy', externalDestinations.privacy],
    ])('opens %s in the in-app browser when iOS refuses the link', async (name, url) => {
      openURL.mockRejectedValue(new Error(`Unable to open URL: ${url}`))
      const { view } = await renderScreen()
      await fireEvent.press(view.getByRole('link', { name }))
      await waitFor(() => expect(openBrowserAsync).toHaveBeenCalledWith(url))
      expect(openURL).toHaveBeenCalledWith(url)
      expect(alert).not.toHaveBeenCalled()
    })

    it('shows the address when the page opens neither way', async () => {
      openURL.mockRejectedValue(new Error('Unable to open URL'))
      openBrowserAsync.mockRejectedValue(new Error('No browser'))
      const { view } = await renderScreen()
      await fireEvent.press(view.getByRole('link', { name: 'Privacy Policy' }))
      await waitFor(() => expect(alert).toHaveBeenCalledWith(
        'Could not open the page',
        `Open ${externalDestinations.privacy} in your browser.`,
      ))
    })
  })
})
