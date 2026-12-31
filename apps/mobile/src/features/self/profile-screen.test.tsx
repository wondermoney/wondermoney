import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { getRuntimeAppVersion } from '@/features/more/app-display-info'

import { ProfileScreen } from './profile-screen'
import { touchHeight } from '@/test/touch-target'

jest.mock('@/features/more/app-display-info', () => ({ getRuntimeAppVersion: jest.fn() }))

async function renderScreen(state: React.ComponentProps<typeof ProfileScreen>['state'], locale: Parameters<typeof initMobileI18n>[0] = 'en') {
  const i18n = await initMobileI18n(locale)
  const back = jest.fn()
  const retry = jest.fn()
  const logout = jest.fn()
  const edit = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <ProfileScreen state={state} onBack={back} onRetry={retry} onLogout={logout} onEdit={edit} />
    </I18nextProvider>,
  )
  return { view, back, retry, logout, edit }
}

describe('ProfileScreen', () => {
  beforeEach(() => {
    jest.mocked(getRuntimeAppVersion).mockReset().mockReturnValue(null)
  })

  it.each([
    ['en', 'App version', 'Update ID'],
    ['pt-PT', 'Versão da aplicação', 'ID da atualização'],
    ['es', 'Versión de la aplicación', 'ID de la actualización'],
    ['it', 'Versione dell’app', 'ID dell’aggiornamento'],
    ['fr', 'Version', 'ID de mise à jour'],
    ['de', 'App-Version', 'Update-ID'],
  ] as const)('shows the native build and downloaded update ID in %s', async (locale, versionLabel, updateLabel) => {
    jest.mocked(getRuntimeAppVersion).mockReturnValue({
      version: '1.0.13', buildNumber: '37', updateId: '01234567-abcd-4567-89ab-cdef01234567',
    })
    const { view } = await renderScreen({ status: 'error' }, locale)
    expect(view.getByLabelText(`${versionLabel}, 1.0.13 (37)`)).toBeOnTheScreen()
    expect(view.getByLabelText(`${updateLabel}, 01234567`)).toBeOnTheScreen()
  })

  it('omits the update row when running the embedded bundle', async () => {
    jest.mocked(getRuntimeAppVersion).mockReturnValue({ version: '1.0.13', buildNumber: '37', updateId: null })
    const { view } = await renderScreen({ status: 'error' })
    expect(view.getByLabelText('App version, 1.0.13 (37)')).toBeOnTheScreen()
    expect(view.queryByText('Update ID')).toBeNull()
  })

  it('shows only verified read-only profile fields with neutral missing names', async () => {
    const { view } = await renderScreen({
      status: 'loaded',
      data: {
        emailAddress: 'person@example.com',
        firstName: null,
        lastName: 'Silva',
        mfaEnabled: false,
      },
    })
    expect(view.getByLabelText('Email address, person@example.com')).toBeOnTheScreen()
    expect(view.getByLabelText('First name, Not provided')).toBeOnTheScreen()
    expect(view.getByLabelText('Last name, Silva')).toBeOnTheScreen()
    expect(view.queryByText(/delete|provider|referral|tenant|currency|phone|avatar|user id/i)).not.toBeOnTheScreen()
  })

  it('offers an edit action that opens the name editor', async () => {
    const { view, edit } = await renderScreen({
      status: 'loaded',
      data: { emailAddress: 'a@b.com', firstName: 'Ada', lastName: 'Lovelace', mfaEnabled: false },
    })
    await fireEvent.press(view.getByRole('button', { name: 'Edit name' }))
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('leaves MFA to Security and shows safe loading/stale/error/access states', async () => {
    const enabled = await renderScreen({
      status: 'loaded',
      data: { emailAddress: 'a@b.com', firstName: 'Ada', lastName: null, mfaEnabled: true },
    })
    expect(enabled.view.getByLabelText('First name, Ada')).toBeOnTheScreen()
    expect(enabled.view.queryByText(/multi-factor/i)).not.toBeOnTheScreen()

    const loading = await renderScreen({ status: 'loading' })
    expect(loading.view.getByRole('progressbar', { name: 'Loading profile' })).toBeOnTheScreen()

    const stale = await renderScreen({
      status: 'refresh-error',
      data: { emailAddress: 'a@b.com', firstName: 'Ada', lastName: null, mfaEnabled: true },
    })
    expect(stale.view.getByRole('alert', { name: 'Could not refresh. Showing previously loaded profile' })).toBeOnTheScreen()
    expect(stale.view.getByLabelText('Email address, a@b.com')).toBeOnTheScreen()
    await fireEvent.press(stale.view.getByRole('button', { name: 'Retry' }))
    expect(stale.retry).toHaveBeenCalledTimes(1)

    const invalid = await renderScreen({ status: 'invalid-response' })
    expect(invalid.view.queryByText('a@b.com')).not.toBeOnTheScreen()
    expect(invalid.view.getByRole('button', { name: 'Back to More' })).toBeOnTheScreen()

    const access = await renderScreen({ status: 'access-transition' })
    expect(access.view.toJSON()).toBeNull()
  })

  it('shows a specific non-retryable not-found state', async () => {
    const { view, retry } = await renderScreen({ status: 'not-found' })
    expect(view.getByRole('header', { name: 'Profile not available' })).toBeOnTheScreen()
    expect(view.getByText('No profile information is available for this account. Return to More')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    expect(retry).not.toHaveBeenCalled()
  })

  it('marks stale retry busy and keeps its target at least 44pt', async () => {
    const { view } = await renderScreen({
      status: 'refresh-error',
      refreshing: true,
      data: { emailAddress: 'a@b.com', firstName: null, lastName: null, mfaEnabled: false },
    })
    const retry = view.getByRole('button', { name: 'Retry' })
    expect(retry.props.accessibilityState).toMatchObject({ busy: true, disabled: true })
    expect(touchHeight(retry)).toBeGreaterThanOrEqual(44)
  })

  it('keeps actions scalable and at least 44pt', async () => {
    const { view } = await renderScreen({ status: 'error' })
    for (const [name, text] of [['Back to More', 'More'], ['Retry', 'Retry'], ['Sign out', 'Sign out']] as const) {
      const action = view.getByRole('button', { name })
      expect(touchHeight(action)).toBeGreaterThanOrEqual(44)
      expect(within(action).getByText(text).props.allowFontScaling).not.toBe(false)
    }
    await fireEvent(view.getByRole('button', { name: 'Back to More' }), 'focus')
    expect(StyleSheet.flatten(view.getByRole('button', { name: 'Back to More' }).props.style).borderWidth).toBe(2)
  })
})
