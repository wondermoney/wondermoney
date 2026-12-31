import { fireEvent, render, waitFor } from '@testing-library/react-native'
import type { i18n as I18n } from 'i18next'
import { type ReactNode, useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'

import { SessionPreferencesProvider, useSessionPreferences } from '@/components/providers/session-preferences-provider'

import { Amount } from '@/components/ui/amount'
import { initMobileI18n } from '@/lib/i18n'
import { memoryAppLanguage } from '@/test/app-language'
import { memoryPreferenceStorage, PrivacyModeProvider } from '@/test/privacy-mode'

import { PreferencesScreen } from './preferences-screen'

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }))
jest.mock('./preview-features-section', () => ({ PreviewFeaturesSection: () => null }))
jest.mock('./ai-hidden-section', () => ({ AiHiddenSection: () => null }))

describe('PreferencesScreen: privacy mode', () => {
  it('switches amounts off and on, and saves each choice on the device', async () => {
    const i18n = await initMobileI18n('en')
    const storage = memoryPreferenceStorage(null)
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <PrivacyModeProvider storage={storage}>
          <PreferencesScreen />
          <Amount currency="EUR" locale="en" value={42} />
        </PrivacyModeProvider>
      </I18nextProvider>,
    )

    const toggle = view.getByTestId('preferences-privacy-mode')
    expect(toggle.props.value).toBe(false)
    expect(view.getByLabelText('€42.00')).toBeOnTheScreen()

    await fireEvent(toggle, 'valueChange', true)
    expect(await view.findByLabelText('Hidden amount')).toBeOnTheScreen()
    expect(view.getByTestId('preferences-privacy-mode').props.value).toBe(true)

    await fireEvent(view.getByTestId('preferences-privacy-mode'), 'valueChange', false)
    expect(await view.findByLabelText('€42.00')).toBeOnTheScreen()
    expect(storage.saved).toEqual([true, false])
  })
})

describe('PreferencesScreen: language', () => {
  /** Applies the resolved app language to i18n, as `AppProviders` does from the root layout. */
  function FollowLocale({ i18n, children }: { i18n: I18n; children: ReactNode }) {
    const { resolvedLocale } = useSessionPreferences()
    useEffect(() => {
      void i18n.changeLanguage(resolvedLocale)
    }, [i18n, resolvedLocale])
    return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  }

  async function renderScreen(phone = memoryAppLanguage({ languages: ['en-US'] })) {
    const i18n = await initMobileI18n('en')
    const language = phone.launch()
    const view = await render(
      <SessionPreferencesProvider appearance={{ setColorScheme: () => undefined }} deviceLocale={language.deviceLanguage()} deviceTheme="light" language={language} storage={memoryPreferenceStorage(false)}>
        <FollowLocale i18n={i18n}>
          <PreferencesScreen />
        </FollowLocale>
      </SessionPreferencesProvider>,
    )
    const pick = async (label: string) => {
      await fireEvent.press(view.getByTestId('preferences-language'))
      await fireEvent.press(view.getByText(label))
    }
    const scope = (locale: string) => i18n.getFixedT(locale)('preferences.languageScope')
    return { i18n, phone: phone.phone, pick, scope, view }
  }

  it.each([['Italiano', 'it'], ['Français', 'fr'], ['Deutsch', 'de'], ['Español', 'es'], ['Português (Portugal)', 'pt-PT']] as const)('switches the app and the phone’s setting to %s', async (label, locale) => {
    const { i18n, phone, pick, scope, view } = await renderScreen()

    await pick(label)

    await waitFor(() => expect(view.getByText(scope(locale))).toBeOnTheScreen())
    expect(i18n.language).toBe(locale)
    expect(phone.setting).toBe(locale)
  })

  it('goes back to the phone’s language with Device language', async () => {
    const { i18n, phone, pick, scope, view } = await renderScreen(memoryAppLanguage({ languages: ['nl-NL', 'fr-FR'], setting: 'pt-PT' }))
    await waitFor(() => expect(view.getByText(scope('pt-PT'))).toBeOnTheScreen())

    await pick(i18n.getFixedT('pt-PT')('preferences.locale.device'))

    await waitFor(() => expect(view.getByText(scope('fr'))).toBeOnTheScreen())
    expect(phone.setting).toBeNull()
  })
})
