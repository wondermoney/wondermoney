import { createRulePresetsEndpoint } from '@/features/rules/rule-presets-contract'
import { resolveBankCountryCode } from '@/features/banking/bank-country'
import { memoryAppLanguage } from '@/test/app-language'

import { phoneLanguages, phoneLanguageSetting, phoneRegion } from './phone-language'

/** Android 13 on a phone in French (France): a language set for the app comes first, with its own region. */
const mockPhone = { fails: false, setting: null as string | null }
const mockCheck = () => { if (mockPhone.fails) throw new Error('no language service') }
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) => (name === 'AppLanguage' ? {
    hasSetting: true,
    getSetting: () => { mockCheck(); return mockPhone.setting },
    setSetting: (language: string | null) => { mockCheck(); mockPhone.setting = language },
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

it('does not crash the app when the phone gives or takes no language', () => {
  mockPhone.fails = true
  expect(() => phoneLanguageSetting?.set('de')).not.toThrow()
  expect(phoneLanguageSetting?.get()).toBeNull()
  mockPhone.fails = false
})
