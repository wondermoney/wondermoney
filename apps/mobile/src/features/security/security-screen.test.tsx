import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { SecurityScreen } from './security-screen'

async function renderScreen(overrides: Partial<React.ComponentProps<typeof SecurityScreen>> = {}) {
  const i18n = await initMobileI18n('en')
  const props: React.ComponentProps<typeof SecurityScreen> = {
    onBack: jest.fn(),
    mfa: {
      status: 'off',
      blocked: null,
      enrollment: null,
      enrollBusy: false,
      enrollFailure: null,
      confirmBusy: false,
      confirmFailure: null,
      unenrollBusy: false,
      unenrollFailure: null,
      onRetryStatus: jest.fn(),
      onTurnOn: jest.fn(),
      onCancelTurnOn: jest.fn(),
      onConfirm: jest.fn(),
      onCancelEnrollment: jest.fn(),
      onTurnOff: jest.fn(),
      onCancelTurnOff: jest.fn(),
    },
    password: {
      pending: false,
      succeeded: false,
      failure: null,
      onSubmit: jest.fn(),
    },
    appLock: {
      isLoaded: true,
      enabled: false,
      pending: false,
      failure: null,
      onTurnOn: jest.fn(),
      onTurnOff: jest.fn(),
    },
    ...overrides,
  }
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <SecurityScreen {...props} />
    </I18nextProvider>,
  )
  return { view, props }
}

describe('SecurityScreen', () => {
  it('holds how the person signs in, and leaves the export and account deletion to Privacy', async () => {
    const { view } = await renderScreen()
    expect(view.getByRole('header', { name: 'Settings' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Settings, Security' })).toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'App lock' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Export all data' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Delete account permanently' })).not.toBeOnTheScreen()
  })

  it('renders the two-factor authentication section and forwards its actions', async () => {
    const onTurnOn = jest.fn()
    const { view } = await renderScreen({ mfa: {
      status: 'off',
      blocked: null,
      enrollment: null,
      enrollBusy: false,
      enrollFailure: null,
      confirmBusy: false,
      confirmFailure: null,
      unenrollBusy: false,
      unenrollFailure: null,
      onRetryStatus: jest.fn(),
      onTurnOn,
      onCancelTurnOn: jest.fn(),
      onConfirm: jest.fn(),
      onCancelEnrollment: jest.fn(),
      onTurnOff: jest.fn(),
      onCancelTurnOff: jest.fn(),
    } })
    expect(view.getByRole('header', { name: 'Two-factor authentication' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Turn on two-factor authentication' }))
    await fireEvent.changeText(view.getByLabelText('Password'), 'account-password')
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(onTurnOn).toHaveBeenCalledWith('account-password')
  })
})
