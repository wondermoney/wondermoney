import { bankKeySetupWebUrl, isBankKeyWaiting } from '../bank-key-handoff'

describe('bankKeySetupWebUrl', () => {
  it("links the web app's home in the app's language at the step", () => {
    expect(bankKeySetupWebUrl('https://app.example.test', 'en', 'activate')).toBe('https://app.example.test/en?bankKeyStep=activate')
    expect(bankKeySetupWebUrl('https://app.example.test/', 'pt-PT', 'create_application')).toBe('https://app.example.test/pt?bankKeyStep=create_application')
    expect(bankKeySetupWebUrl('https://money.example.test/app', 'es', 'activate')).toBe('https://money.example.test/app/es?bankKeyStep=activate')
    expect(bankKeySetupWebUrl('https://app.example.test', 'fr', 'activate')).toBe('https://app.example.test/fr?bankKeyStep=activate')
  })

  it('leaves German out of the link, which a web app without German has no page for', () => {
    expect(bankKeySetupWebUrl('https://app.example.test', 'de', 'activate')).toBe('https://app.example.test/?bankKeyStep=activate')
    expect(bankKeySetupWebUrl('https://money.example.test/app/', 'de', 'sign_in')).toBe('https://money.example.test/app?bankKeyStep=sign_in')
  })

  it.each(['sign_in', 'create_application', 'activate', 'application_id'] as const)('links the %s step', (step) => {
    expect(bankKeySetupWebUrl('https://app.example.test', 'it', step)).toBe(`https://app.example.test/it?bankKeyStep=${step}`)
  })

  it('reads a language the web app has no copy in as English', () => {
    expect(bankKeySetupWebUrl('https://app.example.test', 'nl', 'activate')).toBe('https://app.example.test/en?bankKeyStep=activate')
  })

  it('allows plain http only on a local-network host, as the app does for its own server', () => {
    expect(bankKeySetupWebUrl('http://192.168.1.20:3000', 'en', 'activate')).toBe('http://192.168.1.20:3000/en?bankKeyStep=activate')
    expect(bankKeySetupWebUrl('http://money.example.test', 'en', 'activate')).toBeNull()
  })

  it.each([null, undefined, '', 'not a url', 'javascript:alert(1)', 'https://user:secret@app.example.test'])('gives no link for %p', (appUrl) => {
    expect(bankKeySetupWebUrl(appUrl, 'en', 'activate')).toBeNull()
  })
})

describe('isBankKeyWaiting', () => {
  const pending = { certificatePem: null, expiresAt: '2026-12-22T09:30:00.000Z' }

  it('is true while a generated key waits and none is active', () => {
    expect(isBankKeyWaiting({ applicationId: null, pending, status: 'pending' })).toBe(true)
    expect(isBankKeyWaiting({ applicationId: 'app', pending, status: 'invalid' })).toBe(true)
  })

  it('is false with no waiting key, or with an active one', () => {
    expect(isBankKeyWaiting(null as never)).toBe(false)
    expect(isBankKeyWaiting(undefined)).toBe(false)
    expect(isBankKeyWaiting({ applicationId: 'app', pending, status: 'active' })).toBe(false)
    expect(isBankKeyWaiting({ applicationId: 'app', pending: null, status: 'active' })).toBe(false)
  })
})
