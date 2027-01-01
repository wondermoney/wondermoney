import { ApiError, isUnsentWrite } from '@/lib/api/errors'

import type { MatchTransactionDto } from './transaction-match-contract'
import type { TransactionViewModel } from './transactions-view-model'

/** What a transaction is called beside its copy; null when it has no text. */
export function matchTransactionTitle(transaction: Pick<MatchTransactionDto, 'description' | 'merchantName'>): string | null {
  return transaction.merchantName?.trim() || transaction.description?.trim() || null
}

/** The entry, in the shape of the bank's transaction it is compared with. */
export function enteredSide(transaction: TransactionViewModel): MatchTransactionDto {
  return {
    description: transaction.description,
    merchantName: transaction.merchant,
    pending: false,
    settlementAmount: transaction.storedAmount,
    settlementCurrencyKey: transaction.settlementCurrency ? { code: transaction.settlementCurrency } : null,
    transactionDate: transaction.date,
    transactionKey: transaction.id,
  }
}

export type MatchFailure =
  | 'account-read-only' | 'cancelled' | 'demo' | 'error' | 'loan-repayment' | 'mfa' | 'network' | 'not-possible' | 'pending' | 'read-only'

/** Why an answer was refused, in the terms the screen words (`transactions.match.errors.*`). */
export function classifyMatchFailure(error: unknown): MatchFailure {
  if (!(error instanceof ApiError)) return 'error'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'cancelled') return 'cancelled'
  if (isUnsentWrite(error)) return 'error'
  if (error.code === 'network') return 'network'
  if (error.serverCode === 'transaction_pending') return 'pending'
  if (error.serverCode === 'transaction_has_loan_repayment') return 'loan-repayment'
  return error.code === 'http' && (error.status === 404 || error.status === 409) ? 'not-possible' : 'error'
}
