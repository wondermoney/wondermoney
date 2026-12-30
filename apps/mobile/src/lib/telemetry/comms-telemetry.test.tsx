import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { IntroScreen } from '@/features/intro/intro-screen'
import { BankAlertBanner } from '@/features/net-worth/bank-alert-banner'
import { BankKeyWaitingCard } from '@/features/net-worth/bank-key-waiting-card'
import { SetupChecklist } from '@/features/net-worth/home-sections'
import { notificationPushCategory } from '@/features/notifications/push-deep-link'
import { OnboardingScreen } from '@/features/onboarding/onboarding-screen'
import { initMobileI18n } from '@/lib/i18n'

const mockCapture = jest.fn()

jest.mock('@/lib/telemetry/analytics', () => ({
  captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args),
}))

jest.mock('@/features/example-data/example-data-option', () => ({
  ExampleDataOption: () => null,
}))

describe('mobile comms and onboarding telemetry', () => {
  const initial = AppState.currentState
  afterEach(() => { AppState.currentState = initial })
  beforeEach(() => {
    mockCapture.mockReset()
  })

  it('resolves push categories from notification payloads and ignores test notifications', () => {
    expect(notificationPushCategory({ url: '/more/banking' })).toBe('bankSyncAlerts')
    expect(notificationPushCategory({ url: '/budgets' })).toBe('budgetAlerts')
    expect(notificationPushCategory({ url: '/budgets/2/2026/12' })).toBe('budgetAlerts')
    expect(notificationPushCategory({ url: '/accounts/9' })).toBe('creditCardDueReminders')
    expect(notificationPushCategory({ url: '/settings/notifications' })).toBeNull()
    expect(notificationPushCategory({ category: 'bankSyncAlerts', url: '/unknown' })).toBeNull()
    expect(notificationPushCategory({ category: 'budgetAlerts', url: '/settings/notifications' })).toBeNull()
    expect(notificationPushCategory({ category: 'invalid' })).toBeNull()
  })

  it('emits onboarding_step_viewed and onboarding_step_skipped across IntroScreen', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <IntroScreen
          onSignIn={jest.fn()}
          saveActions={() => null}
        />
      </I18nextProvider>,
    )

    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_viewed', { step: 'welcome' })

    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_viewed', { step: 'goals' })

    await fireEvent.press(view.getByRole('button', { name: 'Decide later' }))
    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_skipped', { step: 'goals' })
    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_viewed', { step: 'save' })
  })

  it('emits onboarding_step_viewed and onboarding_step_skipped across OnboardingScreen', async () => {
    const i18n = await initMobileI18n('en')
    const onSkip = jest.fn()
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <OnboardingScreen
          onConnectBank={jest.fn()}
          onCreateAccount={jest.fn()}
          onImportStatement={jest.fn()}
          onRetry={jest.fn()}
          onSkip={onSkip}
          outcome="idle"
          pending={false}
          state={{
            status: 'loaded',
            view: {
              cards: [],
              completed: false,
              completedVersion: null,
              createAccountActionAvailable: true,
              primaryActionAvailable: true,
              required: true,
              skippable: true,
              skipActionAvailable: true,
              supportedActions: ['connect_bank', 'create_manual_account', 'skip'],
              version: 1,
            },
          }}
        />
      </I18nextProvider>,
    )

    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_viewed', { step: 'welcome' })

    await fireEvent.press(view.getByRole('button', { name: 'Skip setup' }))
    expect(mockCapture).toHaveBeenCalledWith('onboarding_step_skipped', { step: 'welcome' })
    expect(onSkip).toHaveBeenCalledTimes(1)
  })

  it('emits in_app_nudge_interacted once on mount, plus clicked and dismissed on mobile nudges', async () => {
    const i18n = await initMobileI18n('en')
    const onNavigate = jest.fn()
    const onDismiss = jest.fn()

    const checklist = await render(
      <I18nextProvider i18n={i18n}>
        <SetupChecklist
          onDismiss={onDismiss}
          onNavigate={onNavigate}
          steps={{ account: false, budget: false, portfolio: false, transactions: false }}
        />
      </I18nextProvider>,
    )
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'shown', nudge: 'setup_checklist' })
    // Re-rendering does not emit shown again.
    await checklist.rerender(
      <I18nextProvider i18n={i18n}>
        <SetupChecklist
          onDismiss={onDismiss}
          onNavigate={onNavigate}
          steps={{ account: true, budget: false, portfolio: false, transactions: false }}
        />
      </I18nextProvider>,
    )
    expect(mockCapture.mock.calls.filter(([e, p]) => e === 'in_app_nudge_interacted' && p?.action === 'shown')).toHaveLength(1)

    await fireEvent.press(checklist.getByRole('button', { name: 'Hide for now' }))
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'dismissed', nudge: 'setup_checklist' })
    await checklist.unmount()

    mockCapture.mockReset()
    const bankBanner = await render(
      <I18nextProvider i18n={i18n}>
        <BankAlertBanner
          locale="en"
          model={{
            ids: ['a1'],
            moreCount: 0,
            primary: {
              action: 'reconnect',
              bankId: null,
              daysUntilExpiry: 3,
              expiresAt: null,
              failingSince: null,
              id: 'a1',
              institutionName: 'Demo Bank',
              kind: 'consent_expiring',
            },
          }}
          onDismiss={onDismiss}
          onNavigate={onNavigate}
        />
      </I18nextProvider>,
    )
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'shown', nudge: 'bank_alert_banner' })
    await fireEvent.press(bankBanner.getByRole('button', { name: 'Reconnect' }))
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'clicked', nudge: 'bank_alert_banner' })
    await bankBanner.unmount()

    mockCapture.mockReset()
    AppState.currentState = 'active'
    const keyCard = await render(
      <I18nextProvider i18n={i18n}>
        <BankKeyWaitingCard
          visible
          locale="en"
          model={{ expiresAt: new Date('2026-12-31T00:00:00Z') }}
          onNavigate={onNavigate}
        />
      </I18nextProvider>,
    )
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'shown', nudge: 'waiting_bank_key_card' })
    await fireEvent.press(keyCard.getByRole('button', { name: 'Continue' }))
    expect(mockCapture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'clicked', nudge: 'waiting_bank_key_card' })
  })
})
