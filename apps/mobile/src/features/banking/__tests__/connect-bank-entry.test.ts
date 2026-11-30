import { connectBankHref, parseConnectBankEntry } from '../connect-bank-entry'

describe('the bank picker entry', () => {
  it('opens the picker with where it was opened from, and reads it back', () => {
    for (const entry of ['add_account', 'home_card', 'settings'] as const) {
      const href = connectBankHref(entry)
      expect(parseConnectBankEntry(new URLSearchParams(href.split('?')[1]).get('entry') ?? undefined, null)).toBe(entry)
    }
  })

  it('reads first run whenever onboarding opened it', () => {
    expect(parseConnectBankEntry('home_card', 2)).toBe('first_run')
    expect(parseConnectBankEntry(undefined, 0)).toBe('first_run')
  })

  it('reads a missing or unknown entry as settings', () => {
    expect(parseConnectBankEntry(undefined, null)).toBe('settings')
    expect(parseConnectBankEntry('somewhere', null)).toBe('settings')
    expect(parseConnectBankEntry(['bank_picker', 'x'], null)).toBe('bank_picker')
  })
})
