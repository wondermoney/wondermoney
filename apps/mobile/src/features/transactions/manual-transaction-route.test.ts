import { resolveMerchantSearchStatus } from './manual-transaction-route'

describe('manual transaction route merchant search state', () => {
  it('exposes current loading, error, and conclusive loaded states with error precedence', () => {
    expect(resolveMerchantSearchStatus({ isError: false, isFetching: true, isPending: true })).toBe('loading')
    expect(resolveMerchantSearchStatus({ isError: true, isFetching: false, isPending: false })).toBe('error')
    expect(resolveMerchantSearchStatus({ isError: true, isFetching: true, isPending: false })).toBe('error')
    expect(resolveMerchantSearchStatus({ isError: false, isFetching: false, isPending: false })).toBe('loaded')
  })

  it('does not report no matches while an offline lookup is paused', () => {
    expect(resolveMerchantSearchStatus({ isError: false, isFetching: false, isPending: true })).toBe('loading')
  })
})
