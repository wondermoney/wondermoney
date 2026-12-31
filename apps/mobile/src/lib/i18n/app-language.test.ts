import { resolveLocale } from '@/components/providers/session-preferences-provider'
import { memoryAppLanguage } from '@/test/app-language'

import { ACCOUNT_LANGUAGE_KEY, type AppLanguage, createAppLanguage, LANGUAGE_KEY, supportedLocale } from './app-language'

const inUse = (language: AppLanguage) => resolveLocale(language.preference(), language.deviceLanguage())

describe('supportedLocale', () => {
  it.each([
    ['pt-BR', 'pt-PT'], ['es_MX', 'es'], ['de-AT', 'de'], ['fr', 'fr'], [' IT-it ', 'it'], ['en-FR', 'en'],
    ['nl-NL', null], ['', null], [null, null],
  ])('reads %s as %s', (tag, locale) => {
    expect(supportedLocale(tag)).toBe(locale)
  })
})

describe('the language of the phone', () => {
  it.each([
    [['nl-NL', 'de-DE', 'fr-FR'], 'de'],
    [['ca-ES', 'es-ES'], 'es'],
    [['fr-FR', 'en-GB'], 'fr'],
    [['nl-NL', 'pl-PL'], 'en'],
    [[], 'en'],
  ])('is the first of %j the app has: %s', (languages, locale) => {
    expect(inUse(memoryAppLanguage({ languages }).launch())).toBe(locale)
  })
})

describe('one choice for the app and the phone', () => {
  it('writes a choice made in the app to the phone’s setting, and clears it for the device language', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR'] })
    const language = launch()

    language.choose('pt-PT')
    expect(phone.setting).toBe('pt-PT')
    expect(inUse(language)).toBe('pt-PT')

    language.choose('device')
    expect(phone.setting).toBeNull()
    expect(inUse(language)).toBe('fr')
  })

  it('follows a change in the phone’s settings, and the latest change wins either way', () => {
    const { changeInSettings, launch } = memoryAppLanguage({ languages: ['fr-FR'] })
    const language = launch()
    const seen: string[] = []
    language.subscribe(() => seen.push(inUse(language)))

    language.choose('pt-PT')
    changeInSettings({ setting: 'de' })
    language.choose('it')
    changeInSettings({ setting: null })
    changeInSettings({ languages: ['es-ES'] })

    expect(seen).toEqual(['pt-PT', 'de', 'it', 'fr', 'es'])
  })

  it('does not bring an older choice back on the next start', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['en-US'], stored: 'fr' })
    launch().choose('it')
    phone.setting = 'de'

    expect(inUse(launch())).toBe('de')
  })
})

describe('the first start after the update', () => {
  it.each(['pt-PT', 'en', 'de'] as const)('keeps %s, chosen in the app, and hands it to the phone', (stored) => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR'], stored, signedInBefore: true })

    expect(inUse(launch())).toBe(stored)
    expect(phone.setting).toBe(stored)
  })

  it('lets the choice in the app win over the phone’s setting for the app', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR'], stored: 'pt-PT', setting: 'de' })

    expect(inUse(launch())).toBe('pt-PT')
    expect(phone.setting).toBe('pt-PT')
  })

  it.each([
    [['nl-NL', 'de-DE'], 'device', 'en'],
    [['nl-NL', 'de-DE'], null, 'en'],
    [['fr-FR', 'de-DE'], null, 'fr'],
    [['nl-NL', 'pl-PL'], null, 'en'],
  ])('shows someone on a phone in %j (choice: %s) the %s they had', (languages, stored, locale) => {
    const { launch } = memoryAppLanguage({ languages, stored, signedInBefore: true })

    expect(inUse(launch())).toBe(locale)
    expect(inUse(launch())).toBe(locale)
  })

  it('sets nothing on the phone when following it already gives the same language', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR', 'de-DE'], stored: 'device', signedInBefore: true })
    launch()
    expect(phone.setting).toBeNull()
  })

  it('leaves a new installation following the phone, also once the person has signed in', () => {
    const store = memoryAppLanguage({ languages: ['nl-NL', 'de-DE'] })
    expect(inUse(store.launch())).toBe('de')

    const later = memoryAppLanguage({ languages: ['nl-NL', 'de-DE'], account: store.items.get(ACCOUNT_LANGUAGE_KEY), signedInBefore: true })
    expect(inUse(later.launch())).toBe('de')
    expect(later.phone.setting).toBeNull()
  })
})

describe('Android 12 and older', () => {
  it('keeps the choice in the app, across starts', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR'], hasSetting: false })
    launch().choose('pt-PT')

    const restarted = launch()
    expect(inUse(restarted)).toBe('pt-PT')
    expect(phone.setting).toBeNull()

    restarted.choose('device')
    expect(inUse(launch())).toBe('fr')
  })

  it('keeps a choice made before this version, and what someone on another phone language saw', () => {
    expect(inUse(memoryAppLanguage({ hasSetting: false, stored: 'es', signedInBefore: true }).launch())).toBe('es')

    const dutch = memoryAppLanguage({ languages: ['nl-NL', 'de-DE'], hasSetting: false, signedInBefore: true })
    dutch.launch()
    expect(inUse(dutch.launch())).toBe('en')
  })

  it('hands the choice to the phone once it runs Android 13', () => {
    const { phone, launch } = memoryAppLanguage({ languages: ['fr-FR'], stored: 'pt-PT', account: 'pt-PT' })

    expect(inUse(launch())).toBe('pt-PT')
    expect(phone.setting).toBe('pt-PT')
  })
})

describe('what the account knows', () => {
  it('has nothing to hear from an update or from a phone’s own language', () => {
    expect(memoryAppLanguage({ stored: 'fr', signedInBefore: true }).launch().accountLanguage()).toBe('fr')
    expect(memoryAppLanguage({ languages: ['de-DE'] }).launch().accountLanguage()).toBe('de')
  })

  it('hears of a choice made in the phone’s settings before the first start', () => {
    expect(memoryAppLanguage({ languages: ['fr-FR'], setting: 'de' }).launch().accountLanguage()).toBe('')
  })

  it('hears of every choice in the app, also of the language already in use', () => {
    const language = memoryAppLanguage({ languages: ['fr-FR'] }).launch()
    language.choose('fr')
    expect(language.accountLanguage()).toBe('')
    language.accountHeardOf('fr')
    expect(language.accountLanguage()).toBe('fr')
  })
})

describe('storage that cannot be read yet', () => {
  it('changes nothing until it can', () => {
    const set = jest.fn()
    const language = createAppLanguage({
      setting: { get: () => null, set },
      phoneLanguages: () => ['fr-FR'],
      store: { get: () => { throw new Error('locked') }, set },
      signedInBefore: () => false,
      onForeground: () => undefined,
    })
    language.start()

    expect(inUse(language)).toBe('fr')
    expect(language.accountLanguage()).toBeNull()
    expect(set).not.toHaveBeenCalled()
  })
})

it('reads the choice earlier versions stored', () => {
  expect(LANGUAGE_KEY).toBe('wondermoney.language-preference')
})
