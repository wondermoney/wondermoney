import { act, render } from '@testing-library/react-native'

import { resolveLocale, SessionPreferencesProvider, type SupportedLocale } from '@/components/providers/session-preferences-provider'

import type { ApiClient } from '@/lib/api/client'
import { ApiError } from '@/lib/api/errors'
import { memoryAppLanguage } from '@/test/app-language'
import { memoryPreferenceStorage } from '@/test/privacy-mode'

import { accountLanguageEndpoint, saveAccountLanguage, toAccountLanguage, useAccountLanguageSync } from './account-language'

let mockRuntime: { apiClient: ApiClient; principalId: string } | null = null
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useOptionalProductRuntime: () => ({ runtime: mockRuntime }),
}))
let mockServer = 'https://api.example'
jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => ({ apiBaseUrl: mockServer }),
}))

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

describe('useAccountLanguageSync', () => {
  const write = jest.fn()
  const sent = () => write.mock.calls.map(([, options]) => options.body.language)

  beforeEach(() => {
    write.mockReset().mockResolvedValue(undefined)
    mockServer = 'https://api.example'
    signIn('user-1')
  })
  const signIn = (principalId: string) => {
    mockRuntime = { apiClient: { read: jest.fn(), readRaw: jest.fn(), stream: jest.fn(), write }, principalId }
  }

  /** One start of the app, signed in as `mockRuntime`. */
  async function start(phone: ReturnType<typeof memoryAppLanguage>, { demo = false } = {}) {
    const language = phone.launch()
    const Sync = () => {
      useAccountLanguageSync(!demo, language)
      return null
    }
    const view = await render(
      <SessionPreferencesProvider appearance={{ setColorScheme: () => undefined }} deviceLocale={language.deviceLanguage()} deviceTheme="light" language={language} storage={memoryPreferenceStorage(false)}>
        <Sync />
      </SessionPreferencesProvider>,
    )
    return { language, close: () => view.unmount() }
  }

  it('sends nothing on a start, an update or a new phone that changed no language', async () => {
    for (const phone of [
      memoryAppLanguage({ languages: ['de-DE'] }),
      memoryAppLanguage({ languages: ['fr-FR'], stored: 'pt-PT', signedInBefore: true }),
      memoryAppLanguage({ languages: ['nl-NL', 'de-DE'], signedInBefore: true }),
    ]) {
      await (await start(phone)).close()
      await (await start(phone)).close()
    }
    expect(write).not.toHaveBeenCalled()
  })

  it('sends a choice made in the app once, also when the app was in that language already', async () => {
    const phone = memoryAppLanguage({ languages: ['fr-FR'] })
    const app = await start(phone)
    await act(async () => app.language.choose('pt-PT'))
    await act(async () => app.language.choose('device'))
    await act(async () => app.language.choose('fr'))
    await app.close()
    await (await start(phone)).close()

    expect(sent()).toEqual(['PT', 'FR', 'FR'])
  })

  it('sends a change made in the phone’s settings once, while the app runs or before it starts', async () => {
    const phone = memoryAppLanguage({ languages: ['fr-FR'] })
    const app = await start(phone)
    await act(async () => phone.changeInSettings({ setting: 'pt-PT' }))
    await app.close()
    phone.phone.setting = 'de'
    await (await start(phone)).close()
    await (await start(phone)).close()

    expect(sent()).toEqual(['PT', 'DE'])
  })

  it('sends nothing for the demo account', async () => {
    const phone = memoryAppLanguage({ languages: ['fr-FR'] })
    const app = await start(phone, { demo: true })
    await act(async () => app.language.choose('it'))
    await app.close()

    expect(write).not.toHaveBeenCalled()
  })

  it('sends the language someone had set for the app in the iPhone’s settings before the update, once', async () => {
    const phone = memoryAppLanguage({ languages: ['de', 'en-US'], setting: 'de', signedInBefore: true })
    await (await start(phone)).close()
    await (await start(phone)).close()

    expect(sent()).toEqual(['DE'])
  })

  it('never gives a person the language somebody else chose, and sends their own changes', async () => {
    const phone = memoryAppLanguage({ languages: ['en-US'] })
    write.mockRejectedValue(new ApiError('network'))
    const app = await start(phone)
    await act(async () => app.language.choose('de'))
    await app.close()
    write.mockReset().mockResolvedValue(undefined)

    signIn('user-2')
    const other = await start(phone)
    expect(write).not.toHaveBeenCalled()
    await act(async () => phone.changeInSettings({ setting: 'fr' }))
    expect(sent()).toEqual(['FR'])
    await other.close()

    signIn('user-1')
    await (await start(phone)).close()
    expect(sent()).toEqual(['FR'])
  })

  it('takes the same id on another server for somebody else', async () => {
    const phone = memoryAppLanguage({ languages: ['en-US'] })
    write.mockRejectedValue(new ApiError('network'))
    const app = await start(phone)
    await act(async () => app.language.choose('de'))
    await app.close()
    write.mockReset().mockResolvedValue(undefined)

    mockServer = 'https://home.example'
    await (await start(phone)).close()
    expect(write).not.toHaveBeenCalled()
  })

  it('still sends a person’s own choice when they sign in again', async () => {
    const phone = memoryAppLanguage({ languages: ['en-US'] })
    write.mockRejectedValueOnce(new ApiError('network'))
    const app = await start(phone)
    await act(async () => app.language.choose('de'))
    await app.close()
    await (await start(phone)).close()

    expect(sent()).toEqual(['DE', 'DE'])
  })

  it('sends quick picks one at a time, the latest last', async () => {
    const answers: (() => void)[] = []
    write.mockImplementation(() => new Promise<void>((resolve) => { answers.push(resolve) }))
    const app = await start(memoryAppLanguage({ languages: ['en-US'] }))
    await act(async () => app.language.choose('de'))
    await act(async () => app.language.choose('fr'))
    await act(async () => app.language.choose('it'))
    expect(sent()).toEqual(['DE'])

    await act(async () => answers[0]())
    expect(sent()).toEqual(['DE', 'IT'])
    await act(async () => answers[1]())
    expect(sent()).toEqual(['DE', 'IT'])
    await app.close()
  })

  it('sends a new pick after one that got no answer', async () => {
    write.mockRejectedValueOnce(new ApiError('network'))
    const app = await start(memoryAppLanguage({ languages: ['en-US'] }))
    await act(async () => app.language.choose('de'))
    await act(async () => app.language.choose('de'))
    await app.close()

    expect(sent()).toEqual(['DE', 'DE'])
  })

  it('tries again on the next start after no answer, but not after a refusal', async () => {
    const phone = memoryAppLanguage({ languages: ['fr-FR'], setting: 'it' })
    write.mockRejectedValueOnce(new ApiError('network'))
    await (await start(phone)).close()
    write.mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'bad_request' }))
    await (await start(phone)).close()
    await (await start(phone)).close()

    expect(sent()).toEqual(['IT', 'IT'])
  })
})
