import { checkServer, isOlderVersion, normalizeServerUrl } from './server-connection'

const instance = (overrides: Record<string, unknown> = {}) => ({
  apiVersion: 1,
  features: { ai: { assistant: true, csvMapping: true, enrichment: true, monthlyStory: true, ocr: true }, bankSync: true, contactForm: false, email: true, fileStorage: true, marketData: false },
  minAppVersion: null,
  name: 'Casa',
  signupMode: 'open',
  ...overrides,
})

const respond = (body: unknown, ok = true) => jest.fn().mockResolvedValue({ ok, json: () => Promise.resolve(body) })

describe('normalizeServerUrl', () => {
  it('adds https and drops a trailing slash', () => {
    expect(normalizeServerUrl(' money.example.com/ ')).toBe('https://money.example.com')
    expect(normalizeServerUrl('http://192.168.1.10:3001')).toBe('http://192.168.1.10:3001')
  })

  it('rejects anything that is not a web address', () => {
    expect(normalizeServerUrl('')).toBeNull()
    expect(normalizeServerUrl('ftp://example.com')).toBeNull()
    expect(normalizeServerUrl('not a url')).toBeNull()
    expect(normalizeServerUrl('https://money.example.com/api')).toBeNull()
    expect(normalizeServerUrl('https://user:pass@money.example.com')).toBeNull()
    expect(normalizeServerUrl('https://money.example.com?x=1')).toBeNull()
  })

  it('keeps plaintext for a server on the local network, and refuses it for a public host', () => {
    expect(normalizeServerUrl('http://localhost:3001')).toBe('http://localhost:3001')
    expect(normalizeServerUrl('http://192.168.1.10:3001')).toBe('http://192.168.1.10:3001')
    expect(normalizeServerUrl('http://example.com')).toBeNull()
    expect(normalizeServerUrl('https://example.com')).toBe('https://example.com')
  })
})

describe('isOlderVersion', () => {
  it('compares semantic versions numerically', () => {
    expect(isOlderVersion('2.0.9', '2.1.0')).toBe(true)
    expect(isOlderVersion('2.10.0', '2.9.0')).toBe(false)
    expect(isOlderVersion('2.1.0', '2.1.0')).toBe(false)
  })
})

describe('checkServer', () => {
  it('reads the crypto wallet chains, dropping unknown ones, and none from an older server or a malformed value', async () => {
    const check = async (features: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, ...features } })) })
      return result.status === 'ok' ? result.instance.features.cryptoWalletChains : 'rejected'
    }
    await expect(check({ cryptoWalletChains: ['bitcoin', 'solana', 'ethereum'] })).resolves.toEqual(['bitcoin', 'ethereum'])
    await expect(check({ cryptoWalletChains: [] })).resolves.toEqual([])
    await expect(check({})).resolves.toBeUndefined()
    await expect(check({ cryptoWalletChains: 'bitcoin' })).resolves.toBeUndefined()
  })

  it('reads whether the server imports PDF statements, and nothing from an older server or a malformed value', async () => {
    const check = async (features: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, ...features } })) })
      return result.status === 'ok' ? result.instance.features.statementImport : 'rejected'
    }
    await expect(check({ statementImport: { maxBytes: 1, maxPages: 1, providerKind: 'azure' } })).resolves.toEqual({ maxBytes: 1, maxPages: 1 })
    await expect(check({ statementImport: null })).resolves.toBeNull()
    await expect(check({})).resolves.toBeUndefined()
    await expect(check({ statementImport: 'yes' })).resolves.toBeUndefined()
  })

  it('reads whether the server offers the example data, and nothing from an older server or a malformed value', async () => {
    const check = async (features: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, ...features } })) })
      return result.status === 'ok' ? result.instance.features.exampleData : 'rejected'
    }
    await expect(check({ exampleData: true })).resolves.toBe(true)
    await expect(check({ exampleData: false })).resolves.toBe(false)
    await expect(check({})).resolves.toBeUndefined()
    await expect(check({ exampleData: 'yes' })).resolves.toBeUndefined()
  })

  it('accepts a WonderMoney server and returns its description', async () => {
    const fetchImpl = respond(instance())
    await expect(checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl })).resolves.toEqual({ instance: expect.objectContaining({ name: 'Casa' }), status: 'ok' })
    expect(fetchImpl).toHaveBeenCalledWith('https://money.example.com/v1/instance', expect.anything())
  })

  it('reports an address that does not answer', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('offline'))
    await expect(checkServer('https://down.example.com', { appVersion: '1.0.0', fetchImpl })).resolves.toEqual({ status: 'unreachable' })
  })

  it('reports a server that is not a WonderMoney API', async () => {
    await expect(checkServer('https://example.com', { appVersion: '1.0.0', fetchImpl: respond({ hello: 'world' }) })).resolves.toEqual({ status: 'not-wondermoney' })
    await expect(checkServer('https://example.com', { appVersion: '1.0.0', fetchImpl: respond({}, false) })).resolves.toEqual({ status: 'not-wondermoney' })
  })

  it('reads whether the server can email the bank key setup link, and a server that predates it as not saying so', async () => {
    const check = async (features: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, ...features } })) })
      return result.status === 'ok' ? result.instance.features.bankKeySetupEmail : 'rejected'
    }
    expect(await check({ bankKeySetupEmail: true })).toBe(true)
    expect(await check({ bankKeySetupEmail: false })).toBe(false)
    expect(await check({})).toBeUndefined()
    expect(await check({ bankKeySetupEmail: 'yes' })).toBeUndefined()
  })

  it('still recognises a newer server that adds fields, features or a signup mode', async () => {
    const body = instance({ signupMode: 'waitlist', region: 'eu', features: { ...instance().features, payments: true } })
    const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(body) })
    expect(result).toMatchObject({ status: 'ok', instance: { signupMode: 'unknown' } })
    expect(result.status === 'ok' && result.instance).not.toHaveProperty('region')
  })

  it('reads the enabled bank-data providers, and still parses a server that sends none or a malformed list', async () => {
    const withProviders = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, bankSyncProviders: ['enable_banking', 'simplefin'] } })) })
    expect(withProviders).toMatchObject({ status: 'ok', instance: { features: { bankSyncProviders: ['enable_banking', 'simplefin'] } } })
    const without = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance()) })
    expect(without.status === 'ok' && without.instance.features.bankSyncProviders).toBeUndefined()
    const malformed = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ features: { ...instance().features, bankSyncProviders: 'simplefin' } })) })
    expect(malformed.status === 'ok' && malformed.instance.features.bankSyncProviders).toBeUndefined()
  })

  it('reads the Enable Banking Control Panel values, and none from an older server or a malformed value', async () => {
    const values = {
      applicationDescription: 'Personal use: reads my own bank accounts into WonderMoney.',
      applicationName: 'WonderMoney',
      privacyUrl: 'https://docs.example.com/privacy',
      redirectUrl: 'https://api.example.com/v1/banking/enable-banking/callback',
      termsUrl: 'https://docs.example.com/terms',
    }
    const check = async (overrides: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance(overrides)) })
      return result.status === 'ok' ? result.instance.enableBankingSetup : 'rejected'
    }
    await expect(check({ enableBankingSetup: values })).resolves.toEqual(values)
    await expect(check({ enableBankingSetup: null })).resolves.toBeNull()
    await expect(check({})).resolves.toBeUndefined()
    await expect(check({ enableBankingSetup: { applicationName: 'WonderMoney' } })).resolves.toBeUndefined()
  })

  it('reads whether the server awaits its first account, and an older server or a malformed value as not', async () => {
    const check = async (overrides: Record<string, unknown>) => {
      const result = await checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance(overrides)) })
      return result.status === 'ok' ? result.instance.setupRequired : 'rejected'
    }
    await expect(check({ setupRequired: true })).resolves.toBe(true)
    await expect(check({ setupRequired: false })).resolves.toBe(false)
    await expect(check({})).resolves.toBeUndefined()
    await expect(check({ setupRequired: 'yes' })).resolves.toBeUndefined()
  })

  it('asks for an app update when the server needs a newer version', async () => {
    await expect(checkServer('https://money.example.com', { appVersion: '1.0.0', fetchImpl: respond(instance({ minAppVersion: '1.2.0' })) })).resolves.toEqual({ minAppVersion: '1.2.0', status: 'update-required' })
  })
})
