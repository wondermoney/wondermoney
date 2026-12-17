import { viewerCurrencyCode } from './viewer-currency'

/** A household where the first account is a partner's, in EUR, and the viewer keeps USD (#1537). */
const account = (currency: string, isOwnedByViewer: boolean) => ({ accountOwnerAppuserKey: { currencyKey: { code: currency } }, isOwnedByViewer }) as never

describe('viewerCurrencyCode', () => {
  it('is the currency the accounts response names, not the first account owner\'s', () => {
    expect(viewerCurrencyCode({ accounts: [account('EUR', false), account('USD', true)], currencyCode: 'USD' })).toBe('USD')
  })
  it('from an older API that names none, is the owner currency of an account the viewer owns', () => {
    expect(viewerCurrencyCode({ accounts: [account('EUR', false), account('USD', true)] })).toBe('USD')
  })
  it('is unknown when the viewer owns no account and the response names none', () => {
    expect(viewerCurrencyCode({ accounts: [account('EUR', false)] })).toBeNull()
    expect(viewerCurrencyCode(undefined)).toBeNull()
  })
})
