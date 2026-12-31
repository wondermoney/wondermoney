import { resolveLocale, type SupportedLocale } from '@/components/providers/session-preferences-provider'

import type { ApiClient } from '@/lib/api/client'
import { ApiError } from '@/lib/api/errors'

import { accountLanguageEndpoint, saveAccountLanguage, toAccountLanguage } from './account-language'

describe('toAccountLanguage', () => {
  it('maps every app locale to the account language the API stores', () => {
    const locales: SupportedLocale[] = ['en', 'pt-PT', 'es', 'it', 'fr', 'de']
    expect(locales.map((locale) => [locale, toAccountLanguage(locale)])).toEqual([
      ['en', 'EN'],
      ['pt-PT', 'PT'],
      ['es', 'ES'],
      ['it', 'IT'],
      ['fr', 'FR'],
      ['de', 'DE'],
    ])
  })

  it('follows the device language when the person keeps "Device language"', () => {
    expect(toAccountLanguage(resolveLocale('device', 'es-MX'))).toBe('ES')
    expect(toAccountLanguage(resolveLocale('device', 'pt-BR'))).toBe('PT')
    expect(toAccountLanguage(resolveLocale('device', 'it-IT'))).toBe('IT')
    expect(toAccountLanguage(resolveLocale('device', 'fr-FR'))).toBe('FR')
    expect(toAccountLanguage(resolveLocale('device', 'de-DE'))).toBe('DE')
    expect(toAccountLanguage(resolveLocale('device', 'nl-NL'))).toBe('EN')
  })
})

describe('accountLanguageEndpoint', () => {
  it('patches the current user', () => {
    const endpoint = accountLanguageEndpoint('a/b c')
    expect(endpoint.method).toBe('PATCH')
    expect(endpoint.path).toBe('/v1/user/a%2Fb%20c')
  })
})

describe('saveAccountLanguage', () => {
  const unknownLanguage = new ApiError('http', 400, { serverCode: 'bad_request' })
  const save = async (write: jest.Mock, language: Parameters<typeof saveAccountLanguage>[2]) => {
    const client: ApiClient = { read: jest.fn(), readRaw: jest.fn(), stream: jest.fn(), write }
    const outcome = await saveAccountLanguage(client, 'user-1', language).then(() => 'saved', () => 'failed')
    return { bodies: write.mock.calls.map(([, options]) => options.body), outcome }
  }

  it.each(['FR', 'DE'] as const)('saves %s on a server that has it', async (language) => {
    await expect(save(jest.fn().mockResolvedValue(undefined), language)).resolves.toEqual({ bodies: [{ language }], outcome: 'saved' })
  })

  it.each(['FR', 'DE'] as const)('saves English on a server that predates %s', async (language) => {
    const write = jest.fn().mockRejectedValueOnce(unknownLanguage).mockResolvedValueOnce(undefined)
    await expect(save(write, language)).resolves.toEqual({ bodies: [{ language }, { language: 'EN' }], outcome: 'saved' })
  })

  it.each([
    ['the server is down', new ApiError('http', 503)],
    ['the phone is offline', new ApiError('network')],
    ['the profile update is refused for another reason', new ApiError('http', 400, { serverCode: 'demo_forbidden' })],
  ])('does not turn the account to English when %s', async (_label, error) => {
    await expect(save(jest.fn().mockRejectedValue(error), 'DE')).resolves.toEqual({ bodies: [{ language: 'DE' }], outcome: 'failed' })
  })

  it('leaves the account as it was when another language is refused', async () => {
    await expect(save(jest.fn().mockRejectedValue(unknownLanguage), 'IT')).resolves.toEqual({ bodies: [{ language: 'IT' }], outcome: 'failed' })
  })
})
