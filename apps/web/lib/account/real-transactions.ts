/**
 * Whether a row is an account's opening balance rather than a transaction: what the account held
 * before its oldest one. The API lists it under a negative key, below that transaction in one
 * account's list and alone for a manual account with none.
 */
export function isOpeningBalance(row: { transactionKey: number }): boolean {
  return row.transactionKey < 0;
}

/**
 * Whether a page of the transaction list holds a real transaction, not only opening balances
 * (`isOpeningBalance`). Those come on top of the page's `limit`, so a first page of one row holds a
 * real transaction whenever there is any.
 */
export function hasRealTransaction(
  transactions: readonly { transactionKey: number }[] | undefined,
): boolean {
  return (transactions ?? []).some(
    (transaction) => transaction.transactionKey > 0,
  );
}
