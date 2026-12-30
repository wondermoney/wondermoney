import { resolveLocale, resolveTheme } from './session-preferences-provider'

describe('session preference resolution', () => {
  it.each([
    ['device', 'pt-BR', 'pt-PT'], ['device', 'es-MX', 'es'], ['device', 'nl-NL', 'en'], ['en', 'pt-PT', 'en'],
    ['device', 'it-IT', 'it'], ['device', 'it_CH', 'it'], ['it', 'en-US', 'it'],
    ['device', 'fr-FR', 'fr'], ['device', 'fr_CA', 'fr'], ['fr', 'en-US', 'fr'], ['es', 'fr-FR', 'es'],
    ['device', 'de-DE', 'de'], ['device', 'de_AT', 'de'], ['de', 'en-US', 'de'], ['en', 'de-DE', 'en'], ['fr', 'de-CH', 'fr'],
  ] as const)('resolves %s with device %s to %s', (preference, device, expected) => expect(resolveLocale(preference, device)).toBe(expected))

  it('resolves explicit and system themes', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark')
    expect(resolveTheme('system', null)).toBe('light')
    expect(resolveTheme('light', 'dark')).toBe('light')
  })
})
