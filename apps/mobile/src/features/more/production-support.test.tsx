import { fireEvent, render } from '@testing-library/react-native'
import * as Clipboard from 'expo-clipboard'
import { I18nextProvider } from 'react-i18next'

import AccessRoute from '@/app/access'
import { parseEnv } from '@/lib/env/env'
import { initMobileI18n } from '@/lib/i18n'

import easConfig from '../../../eas.json'
import { MoreRoute } from './more-route'

// The store build's own settings, and nothing about the environment mocked: a mocked environment is
// how Support and Share feedback could fail in every store build with these screens' tests green (#2728).
const production = easConfig.build.production.env

const mockOpenURL = jest.fn()
jest.mock('expo-linking', () => ({ openURL: (destination: string) => mockOpenURL(destination) }))
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }))
jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.0.30', nativeBuildVersion: '30' }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ routeState: { status: 'sign-out-failed' }, signOut: jest.fn(), retrySignOut: jest.fn() }),
}))
jest.mock('@/features/auth/use-mfa-challenge', () => ({ useMfaChallenge: () => ({ submitting: false, failure: null }) }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({ data: undefined }) }))
jest.mock('@/features/assistant-proposals/use-assistant-proposals', () => ({ usePendingProposalCount: () => ({ available: false }) }))
jest.mock('@/features/assistant/use-assistant-consent', () => ({ useAssistantAvailable: () => false }))
jest.mock('@/lib/server/use-instance', () => ({ useFeature: () => true, useServerBuildInfo: () => null }))

const before = { ...process.env }

describe('support and feedback in the store build', () => {
  beforeEach(() => {
    Object.assign(process.env, production)
    mockOpenURL.mockReset().mockResolvedValue(true)
  })
  afterEach(() => {
    for (const key of Object.keys(production)) delete process.env[key]
    Object.assign(process.env, before)
  })

  const open = async (screen: React.ReactElement) => {
    const i18n = await initMobileI18n('en')
    return render(<I18nextProvider i18n={i18n}>{screen}</I18nextProvider>)
  }

  it('builds with settings the app accepts', () => {
    expect(parseEnv(production).appEnv).toBe('production')
  })

  it('shows the version without naming the environment', async () => {
    const view = await open(<MoreRoute />)
    expect(view.getByText('Version 1.0.30 (30)')).toBeOnTheScreen()
    expect(view.queryByText(/^Environment/)).toBeNull()
  })

  it('opens the mail app for Support from More', async () => {
    const view = await open(<MoreRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Support, opens your mail app' }))
    expect(mockOpenURL).toHaveBeenCalledWith(
      `mailto:support@wonder.money?subject=WonderMoney%20support&body=${encodeURIComponent('App version: 1.0.30\nEnvironment: production')}`,
    )
    expect(view.queryByText('Could not open Support. Try again')).toBeNull()
  })

  it('opens the mail app with the message for Share feedback', async () => {
    const view = await open(<MoreRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Share feedback, opens in the app' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Bug' }))
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'The chart is slow')
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    expect(mockOpenURL.mock.calls.at(-1)?.[0]).toMatch(/^mailto:support@wonder\.money\?.*The%20chart%20is%20slow.*Environment%3A%20production$/)
    expect(view.queryByLabelText('Your feedback')).toBeNull()
  })

  it('opens the mail app for Support when sign-in is blocked', async () => {
    const view = await open(<AccessRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Support, opens your mail app' }))
    expect(mockOpenURL.mock.calls.at(-1)?.[0]).toMatch(/^mailto:support@wonder\.money\?.*Environment%3A%20production$/)
  })

  it.each([
    ['More', <MoreRoute key="more" />],
    ['the blocked sign-in', <AccessRoute key="access" />],
  ])('gives the address to copy from %s when there is no mail app', async (_name, screen) => {
    mockOpenURL.mockRejectedValue(new Error('No mail app'))
    const view = await open(screen)
    expect(view.queryByText('You can email us at support@wonder.money.')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Support, opens your mail app' }))
    expect(await view.findByText('You can email us at support@wonder.money.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Copy email address' }))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('support@wonder.money')
    expect(await view.findByText('Email address copied')).toBeOnTheScreen()
  })
})
