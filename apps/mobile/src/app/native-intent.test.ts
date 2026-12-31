import { setNavigatorMounted, setSignedOut, takeEarlyLink } from '@/lib/navigation/early-link'

import { redirectSystemPath } from './+native-intent'

describe('redirectSystemPath', () => {
  beforeEach(() => {
    setNavigatorMounted(true)
    setSignedOut(false)
    takeEarlyLink()
  })

  it('opens the connections list with the outcome when the bank return link starts the app', () => {
    expect(redirectSystemPath({ path: 'wondermoney://more/banking?enableBankingConnection=success', initial: true }))
      .toBe('/more/banking?justStarted=1&connection=success')
    expect(redirectSystemPath({ path: 'wondermoney://more/banking?enableBankingConnection=bogus', initial: true }))
      .toBe('/more/banking?justStarted=1')
  })

  it('leaves the bank return link to the auth session while the app is running, so it navigates once', () => {
    expect(redirectSystemPath({ path: 'wondermoney://more/banking?enableBankingConnection=success', initial: false })).toBeNull()
  })

  it('passes every other link through unchanged', () => {
    for (const initial of [true, false]) {
      expect(redirectSystemPath({ path: 'wondermoney://goals', initial })).toBe('wondermoney://goals')
      expect(redirectSystemPath({ path: 'wondermoney://more/banking', initial })).toBe('wondermoney://more/banking')
    }
  })

  it('drops a page link tapped while signed out, and keeps one to a signed-out screen or that starts the app', () => {
    setSignedOut(true)
    for (const path of ['wondermoney://goals', 'wondermoney:///goals?tab=1', 'wondermoney://', 'wondermoney://signing-in']) {
      expect(redirectSystemPath({ path, initial: false })).toBeNull()
      expect(redirectSystemPath({ path, initial: true })).toBe(path)
    }
    for (const path of ['wondermoney://sign-in?notice=passwordUpdated', 'wondermoney:///sign-up', 'wondermoney://welcome']) {
      expect(redirectSystemPath({ path, initial: false })).toBe(path)
    }
  })

  it('opens sign-in with the pairing code, whether the app was running or not', () => {
    const link = 'wondermoney://pair?server=https%3A%2F%2Fapi.example.test&code=abcdefghijklmnop'
    const expected = '/sign-in?pairCode=abcdefghijklmnop&pairServer=https%3A%2F%2Fapi.example.test'

    expect(redirectSystemPath({ path: link, initial: true })).toBe(expected)
    expect(redirectSystemPath({ path: link, initial: false })).toBe(expected)
  })

  it.each([
    ['a household invite', 'wondermoney://join?token=invite-token'],
    ['a password reset', 'wondermoney://reset-password?token=abc'],
    ['a password reset that ran out', 'wondermoney://reset-password?error=INVALID_TOKEN'],
  ])('leaves %s to the hook that reads it, on a page that exists', (_case, link) => {
    expect(redirectSystemPath({ path: link, initial: true })).toBe('/sign-in')
    expect(redirectSystemPath({ path: link, initial: false })).toBeNull()
  })

  it.each([
    ['a page', 'wondermoney://goals?from=mail', '/goals?from=mail'],
    ['a bank return', 'wondermoney://more/banking?enableBankingConnection=success', '/more/banking?justStarted=1&connection=success'],
    ['an address dressed as a page', 'wondermoney:////example.com/x', '/example.com/x'],
    ['an invite, which its own hook reads', 'wondermoney://join?token=invite-token', null],
    ['a password reset, which its own hook reads', 'wondermoney://reset-password?token=abc', null],
  ])('keeps %s that comes before the navigator', (_case, path, kept) => {
    setNavigatorMounted(false)
    expect(redirectSystemPath({ path, initial: false })).toBeNull()
    expect(takeEarlyLink()).toBe(kept)
  })

  // Expo builds the address with three slashes; the server may send either back.
  it.each(['wondermoney:///auth/complete', 'wondermoney://auth/complete'])('keeps the end of a single sign-on, which carries the session, out of the router: %s', (address) => {
    const link = `${address}?cookie=session-secret`
    expect(redirectSystemPath({ path: link, initial: false })).toBeNull()
    expect(redirectSystemPath({ path: link, initial: true })).toBe('/sign-in')
    setNavigatorMounted(false)
    expect(redirectSystemPath({ path: link, initial: false })).toBeNull()
    expect(takeEarlyLink()).toBeNull()
  })

  it('still lands on sign-in for a malformed pairing link', () => {
    expect(redirectSystemPath({ path: 'wondermoney://pair?code=short', initial: true })).toBe('/sign-in')
  })
})
