import { accountTransactionsKey, transactionsKey, transactionsRootKey } from './query-keys'

describe('transaction query keys', () => {
  it('isolates epoch, endpoint, account, and retrieval filters', () => {
    const filters = { fromDate: '2026-07-01T00:00:00Z', needsReview: true }
    expect(transactionsRootKey(4)).toEqual(['transactions', 4])
    expect(transactionsKey(4, filters)).not.toEqual(transactionsKey(5, filters))
    expect(accountTransactionsKey(4, 7, filters)).not.toEqual(accountTransactionsKey(4, 8, filters))
    expect(accountTransactionsKey(4, 7, filters)).not.toEqual(transactionsKey(4, filters))
    expect(transactionsKey(4, filters)).not.toEqual(transactionsKey(4, {}))
    expect(transactionsKey(4, { includeHidden: true })).not.toEqual(transactionsKey(4, {}))
  })

  // Two lists with different filters never share an entry, or one would show the other's rows
  // (two home insights for two categories, or a merchant search and the list without it).
  it('differs for every filter the request sends', () => {
    const variants = [
      {},
      { categoryIds: [7] },
      { categoryIds: [8] },
      { accountIds: [3] },
      { merchantIds: [3] },
      { memberCurrency: 'USD' },
      { transactionTypes: ['credit'] },
      { merchantSearch: 'bakery' },
      { direction: 'out' as const },
      { excludeTransfers: true },
      { excludeNonSpending: true },
      { statuses: ['BOOKED' as const] },
      { needsReview: true },
      { limit: 500 as const },
    ]
    const keys = variants.map((filters) => JSON.stringify(transactionsKey(1, filters)))
    expect(new Set(keys).size).toBe(variants.length)
    expect(accountTransactionsKey(1, 4, { categoryIds: [7] })).not.toEqual(accountTransactionsKey(1, 4, { categoryIds: [8] }))
  })
})
