/**
 * Every key of `useCreditCardStatements` and `useCreditCardStatementDetail`, for invalidation: a
 * transaction or a card setting moves a card's statements. Kept apart from the hooks so the
 * invalidation helpers import no client.
 */
export const creditCardStatementsRootKey = ["credit-card-statements"] as const;

/** One card's statements and the statement open in its tab. */
export const creditCardStatementsKey = (accountKey: number | string) =>
  [...creditCardStatementsRootKey, accountKey] as const;
