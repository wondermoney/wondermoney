import type { TFunction } from 'i18next'

import type { RecentTransactionRow } from './recent-transactions-view-model'
import { isTransferType } from './transaction-mark'
import type { TransactionViewModel } from './transactions-view-model'

type TransferDestination = NonNullable<TransactionViewModel['transferDestination']>
type TitledRow = Pick<TransactionViewModel, 'title'> & Partial<Pick<TransactionViewModel, 'description' | 'type' | 'transferDestination'>>

/** A destination's name. An account the API sends with an empty name is "Unnamed account". */
export function transferDestinationName(destination: TransferDestination, t: TFunction): string {
  if (destination.name?.trim()) return destination.name
  return destination.type === 'account' ? t('accounts.unnamed') : t(`transactions.transfer.destinationGroups.${destination.type}`)
}

/**
 * What a row is called: its merchant, else its description, else what kind of transfer it is; null
 * when it has none. The transfer's title is made for display and never stored. It names only the
 * destination the API sent: that is null when the reader can't see the account, and an incoming
 * transfer never says where it came from.
 */
export function transactionTitle(row: TitledRow, t: TFunction): string | null {
  const own = row.title?.trim() || row.description?.trim()
  if (own) return own
  if (!isTransferType(row.type)) return null
  if (row.type?.trim().toUpperCase() === 'TRANSFER_IN') return t('transactions.transfer.incoming')
  if (!row.transferDestination) return t('transactions.transfer.outgoing')
  return t('transactions.transfer.titleTo', { name: transferDestinationName(row.transferDestination, t) })
}

/** The same for an account's latest rows, whose summary says only that a row is a transfer and its direction. */
export function recentTransactionTitle(row: RecentTransactionRow, t: TFunction): string {
  if (row.kind === 'synthetic-initial-balance') return t('recentTransactions.initialBalance')
  if (row.displayName) return row.displayName
  if (row.transfer && row.direction) return t(`transactions.transfer.${row.direction === 'credit' ? 'incoming' : 'outgoing'}`)
  return t('recentTransactions.unavailableName')
}
