/**
 * Every key of `useCreditCardSummaries`, for invalidation: a transaction, an installment or a
 * card setting moves them. Kept apart from the hook so the invalidation helpers import no client.
 */
export const creditCardSummariesRootKey = ["credit-card-summaries"] as const;
