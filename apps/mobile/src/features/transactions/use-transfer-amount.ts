import { useTranslation } from 'react-i18next'

import { useFormatMoney } from '@/lib/formatters/money-display'

import type { TransactionDto } from './transactions-contract'

/** The amount of the one payment a deletion or an undo is about, as text; undefined when several are. */
export type TransferAmount = (transactionIds: readonly number[]) => string | undefined

/** Reads the amount off the rows on screen. An id that is not among them leaves the amount out. */
export function useTransferAmount(rows: readonly TransactionDto[] | undefined): TransferAmount {
  const { i18n } = useTranslation()
  const formatMoney = useFormatMoney()
  return (transactionIds) => {
    const ids = new Set(transactionIds)
    const selected = (rows ?? []).filter((row) => ids.has(row.transactionKey))
    if (selected.length !== ids.size) return undefined
    const payments = selected.length === 1 ? selected : selected.filter((row) => row.transactionTypeKey?.name === 'TRANSFER_OUT')
    const [payment] = payments
    const amount = payment?.editedSettlementAmount ?? payment?.settlementAmount
    const currency = payment?.settlementCurrencyKey?.code
    if (payments.length !== 1 || amount == null || !currency) return undefined
    return formatMoney(Math.abs(amount), { locale: i18n.resolvedLanguage ?? i18n.language ?? 'en', currency })
  }
}
