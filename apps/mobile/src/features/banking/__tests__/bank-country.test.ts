import { resolveBankCountryCode } from '../bank-country'

describe('resolveBankCountryCode', () => {
  it('uppercases a valid two-letter region code', () => {
    expect(resolveBankCountryCode(() => 'pt')).toBe('PT')
  })

  it('returns undefined when the phone has no region', () => {
    expect(resolveBankCountryCode(() => null)).toBeUndefined()
  })

  it('rejects a malformed region code rather than forwarding it to the API', () => {
    expect(resolveBankCountryCode(() => 'GBR')).toBeUndefined()
    expect(resolveBankCountryCode(() => '1A')).toBeUndefined()
  })
})
