import { transactionFilterParams, type TransactionFilters } from './transactions-contract'

/**
 * The cache identity of a list: every filter the request sends, and its page size. A filter left
 * out here would let two different lists (two categories from two home insights) share an entry.
 * The device's time zone is left out: it only qualifies the dates, which are in the key. A link's own is not.
 */
const sorted = <Value extends number | string>(values: readonly Value[] | undefined) => (
  values ? [...values].sort((left, right) => String(left).localeCompare(String(right), 'en', { numeric: true })) : undefined
)
const normalized = (filters: TransactionFilters) => ({
  // Sets, not lists: the same tags (or accounts, categories, types) in another order are one list.
  ...transactionFilterParams({
    ...filters,
    tagIds: sorted(filters.tagIds),
    accountIds: sorted(filters.accountIds),
    categoryIds: sorted(filters.categoryIds),
    merchantIds: sorted(filters.merchantIds),
    transactionTypes: sorted(filters.transactionTypes),
    statuses: sorted(filters.statuses),
  }, filters.timeZone ?? ''),
  limit: filters.limit ?? 100,
})

export const transactionsRootKey = (epochId: number) => ['transactions', epochId] as const
export const transactionsKey = (epochId: number, filters: TransactionFilters) => (
  [...transactionsRootKey(epochId), 'aggregate', normalized(filters)] as const
)
export const accountTransactionsKey = (
  epochId: number,
  accountId: number,
  filters: TransactionFilters,
) => [...transactionsRootKey(epochId), 'account', accountId, normalized(filters)] as const
export const recentTransactionsKey = (epochId: number, accountId: number) => (
  [...transactionsRootKey(epochId), 'recent', accountId] as const
)
export const transactionReviewSummaryKey = (epochId: number) => (
  [...transactionsRootKey(epochId), 'review-summary'] as const
)

export const transactionAttachmentsKey = (epochId: number, transactionId: number) => (
  [...transactionsRootKey(epochId), 'attachments', transactionId] as const
)

/** The bank's transactions an entry may be matched with; under the transactions root, so a list change refreshes it. */
export const matchCandidatesKey = (epochId: number, transactionId: number, search: string) => (
  [...transactionsRootKey(epochId), 'match-candidates', transactionId, search] as const
)

/** One transaction's reimbursement links; under the transactions root, so a list change refreshes it. */
export const transactionReimbursementsKey = (epochId: number, transactionId: number) => (
  [...transactionsRootKey(epochId), 'reimbursements', transactionId] as const
)
export const reimbursementSuggestionsKey = (epochId: number, transactionId: number, search: string) => (
  [...transactionReimbursementsKey(epochId, transactionId), 'suggestions', search] as const
)
