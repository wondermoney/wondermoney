import { createRulePresetsEndpoint } from '@/features/rules/rule-presets-contract'
import { resolveBankCountryCode } from '@/features/banking/bank-country'
import { memoryAppLanguage } from '@/test/app-language'

import { phoneLanguages, phoneLanguageSetting, phoneRegion } from './phone-language'

/** Android 13 on a phone in French (France): a language set for the app comes first, with its own region. */
const mockPhone = { setting: null as string | null }
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) => (name === 'AppLanguage' ? {
    hasSetting: true,
    getSetting: () => mockPhone.setting,
    setSetting: (language: string | null) => { mockPhone.setting = language },
    getPhoneLanguages: () => ['fr-FR'],
    getPhoneRegion: () => 'FR',
  } : null),
}))
jest.mock('expo-localization', () => ({
  getLocales: () => [
    ...(mockPhone.setting ? [{ languageTag: mockPhone.setting, regionCode: 'PT' }] : []),
    { languageTag: 'fr-FR', regionCode: 'FR' },
  ],
}))

describe('a phone in France with the app in Portuguese', () => {
  it('lists French banks and offers no Portuguese rules', () => {
    phoneLanguageSetting?.set('pt-PT')

    expect(phoneLanguageSetting?.get()).toBe('pt-PT')
    expect(phoneLanguages()).toEqual(['fr-FR'])
    expect(resolveBankCountryCode()).toBe('FR')
    expect(createRulePresetsEndpoint({ language: 'pt', region: phoneRegion() }).path).toBe('/v1/rule/presets?language=pt&region=FR')
  })

  it('gives the app its language back from the phone when the setting is cleared', () => {
    phoneLanguageSetting?.set(null)
    expect(memoryAppLanguage({ languages: phoneLanguages() }).launch().deviceLanguage()).toBe('fr')
  })
})
