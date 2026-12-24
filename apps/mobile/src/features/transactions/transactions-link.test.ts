import { initialFilters, REVIEW_FILTERS, withNeedsReview } from './transactions-link'

describe('the needs-review filter', () => {
  it('opens from home on the same rows as from the ledger', () => {
    expect(initialFilters({}, true)).toEqual(REVIEW_FILTERS)
  })

  it('leaves transfers out while on, and brings them back when off', () => {
    const on = withNeedsReview({ fromDate: 'a', limit: 100 }, true)
    expect(on).toEqual({ excludeTransfers: true, fromDate: 'a', limit: 100, needsReview: true })
    expect(withNeedsReview(on, false)).toEqual({ fromDate: 'a', limit: 100 })
  })

  it('keeps transfers out for a home link that had left them out', () => {
    expect(withNeedsReview({ excludeNonSpending: true, excludeTransfers: true, needsReview: true }, false)).toEqual({ excludeNonSpending: true, excludeTransfers: true })
  })
})
