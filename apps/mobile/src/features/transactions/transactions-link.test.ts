import { monthComparisonScope, reportTransactionScope, spendingVsNormalScope } from '@wondermoney/shared/report-transactions'

import { createAggregateTransactionsEndpoint } from './transactions-contract'
import { initialFilters, reportSource, reportTransactionsHref, REVIEW_FILTERS, type TransactionsReport, withNeedsReview } from './transactions-link'

describe('the needs-review filter', () => {
  it('opens from home on the same rows as from the ledger', () => {
    expect(initialFilters({}, true)).toEqual(REVIEW_FILTERS)
  })

  it('keeps the transfers the list showed, as on web', () => {
    const on = withNeedsReview({ fromDate: 'a', limit: 100 }, true)
    expect(on).toEqual({ fromDate: 'a', limit: 100, needsReview: true })
    expect(withNeedsReview(on, false)).toEqual({ fromDate: 'a', limit: 100 })
  })

  it('brings transfers back when leaving the list the review count opened', () => {
    expect(withNeedsReview(REVIEW_FILTERS, false)).toEqual({ limit: 100 })
  })

  it('keeps transfers out for a home link that had left them out', () => {
    const fromLink = { excludeNonSpending: true, excludeTransfers: true }
    expect(withNeedsReview(fromLink, true)).toEqual({ ...fromLink, needsReview: true })
    expect(withNeedsReview({ excludeNonSpending: true, excludeTransfers: true, needsReview: true }, false)).toEqual({ excludeNonSpending: true, excludeTransfers: true })
  })
})

describe('a report figure', () => {
  const filters = {
    accountKeys: ['4', '5'], categoryKeys: ['17'], currencyKey: 'USD', fromDate: '2026-11-01T00:00:00.000Z', includePending: true, includeTransfers: true,
    memberKeys: ['8'], merchantKeys: ['9'], tagKeys: ['2', '3'], timezone: 'Europe/Lisbon', toDate: '2026-11-30T23:59:59.999Z',
  }
  /** What the list asks the API for once the figure's link is followed. */
  const requested = (report: TransactionsReport, scope: Parameters<typeof reportTransactionsHref>[1]) => {
    const { params } = reportTransactionsHref(report, scope) as { params: Record<string, string> }
    const source = reportSource(params)
    expect(source?.report).toBe(report)
    return Object.fromEntries(new URL(createAggregateTransactionsEndpoint(source!.filters).path, 'https://api.example.test').searchParams)
  }
  const november = { fromDate: String(Date.parse(filters.fromDate)), toDate: String(Date.parse(filters.toDate)) }

  it('opens the list with every filter the report applied', () => {
    expect(requested('spending-by-category', reportTransactionScope(filters, 'out')!)).toEqual({
      ...november, accountKeys: '4,5', categoryKeys: '17', direction: 'out', excludeNonSpending: 'true', limit: '100', memberCurrency: 'USD',
      memberKeys: '8', merchantKeys: '9', statuses: 'BOOKED,PENDING', tagKeys: '2,3', timezone: 'Europe/Lisbon',
    })
  })

  it('opens one category in one of the months compared', () => {
    expect(requested('month-comparison', monthComparisonScope({ ...filters, includePending: false, memberKeys: ['shared'] }, { categoryKey: '23', month: '2026-07' })!)).toMatchObject({
      categoryKeys: '23', fromDate: String(Date.parse('2026-06-30T23:00:00.000Z')), memberKeys: 'shared', statuses: 'BOOKED', toDate: String(Date.parse('2026-07-31T22:59:59.999Z')),
    })
  })

  it('opens a category with its subcategories, any status and no direction, for spending vs normal', () => {
    const scope = spendingVsNormalScope({ ...filters, categoryKeys: [] }, { categoryKey: '9', children: new Map([['9', new Set(['10', '11'])]]), month: '2026-11', readAt: '2026-11-10T00:00:00.000Z' })!
    expect(requested('spending-vs-normal', scope)).toEqual({
      accountKeys: '4,5', categoryKeys: '9,10,11', excludeNonSpending: 'true', excludeTransfers: 'true', fromDate: november.fromDate, limit: '100', memberKeys: '8',
      tagKeys: '2,3', timezone: 'Europe/Lisbon', toDate: String(Date.parse('2026-11-10T00:00:00.000Z')),
    })
  })

  it('opens the uncategorized rows by their own filter', () => {
    const scope = { ...reportTransactionScope(filters, 'out')!, categoryKeys: ['__uncategorized__'] }
    expect(requested('spending-by-category', scope)).toMatchObject({ categoryKeys: '__uncategorized__' })
    const { params } = reportTransactionsHref('spending-by-category', scope) as { params: Record<string, string> }
    expect(reportSource(params)!.filters).toMatchObject({ uncategorized: true })
    expect(reportSource(params)!.filters).not.toHaveProperty('categoryIds')
  })

  it('is no source without a known report and a whole range', () => {
    const link = { excludeNonSpending: 'true', fromDate: filters.fromDate, statuses: 'BOOKED', toDate: filters.toDate }
    expect(reportSource(link)).toBeNull()
    expect(reportSource({ ...link, report: 'toString' })).toBeNull()
    expect(reportSource({ ...link, report: 'month-comparison', toDate: undefined })).toBeNull()
    expect(reportSource({ ...link, report: 'month-comparison' })).not.toBeNull()
  })
})
