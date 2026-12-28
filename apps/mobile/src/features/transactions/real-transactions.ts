/**
 * Whether a page of the transaction list holds a real transaction (web's `hasRealTransaction`).
 * A manual account with none lists a synthetic opening balance instead, under a negative key, and
 * those rows come on top of the page's limit: so a first page holds a real transaction whenever
 * there is any.
 */
export function hasRealTransaction(transactions: readonly { transactionKey: number }[] | undefined): boolean {
  return (transactions ?? []).some((transaction) => transaction.transactionKey > 0)
}

/** Whether a page of the transaction list holds one that a bank sync brought. */
export function hasBankSyncedTransaction(transactions: readonly { transactionKey: number; bankSynced?: boolean }[] | undefined): boolean {
  return (transactions ?? []).some((transaction) => transaction.transactionKey > 0 && transaction.bankSynced === true)
}
