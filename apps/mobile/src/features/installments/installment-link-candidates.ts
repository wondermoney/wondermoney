import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { roundedUnits } from '@wondermoney/shared/decimal'

import type { TransactionFilters } from '@/features/transactions/transactions-contract'
import type { TransactionViewModel } from '@/features/transactions/transactions-view-model'
import { localCalendarDay, localDayRange } from '@/lib/dates/transaction-date'

import type { InstallmentDto } from './installments-contract'

/**
 * Choosing a posted card row to link to an installment by hand (web:
 * `lib/installments/installment-link-candidates.ts`, same rules). The API links a row by itself only
 * when its marker, amount, card and date fit exactly one plan; the rest is linked here. The picker
 * offers posted charges on the plan's card within about a month of the scheduled day, of about the
 * installment's amount; "Show other amounts" drops the amount rule. Positive statement payments
 * are included only on request; automatic matching stays charge-only.
 */

/** How far either side of the scheduled day a posted row is still offered. */
export const LINK_WINDOW_DAYS = 31
/** The most rows one search reads: two months of a busy card. */
export const LINK_SEARCH_LIMIT = 500

const DAY_MS = 24 * 60 * 60 * 1000

/** The most an amount may differ and still read as the installment: 10%, at least 1.00. */
export const amountTolerance = (amount: number): number => Math.max(1, Math.abs(amount) * 0.1)

const dayNumber = (value: string): number => Math.round(Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`) / DAY_MS)
const isoDay = (dayIndex: number): string => new Date(dayIndex * DAY_MS).toISOString().slice(0, 10)

/** The transaction-list filters that search for an installment's charge. */
export function linkSearchFilters(scheduledDate: string, { includePositivePayments = false }: { includePositivePayments?: boolean } = {}): TransactionFilters {
  const day = dayNumber(scheduledDate)
  return {
    ...localDayRange(isoDay(day - LINK_WINDOW_DAYS), isoDay(day + LINK_WINDOW_DAYS)),
    direction: includePositivePayments ? undefined : 'out',
    statuses: ['BOOKED'],
    limit: LINK_SEARCH_LIMIT,
  }
}

/** The fields of a transaction row the picker reads. */
export type LinkableRow = Readonly<{
  transactionKey: number
  transactionDate: string
  settlementAmount?: number | null
  editedSettlementAmount?: number | null
  uneditedSettlementAmount?: number | null
  hidden?: boolean
  installment?: unknown
  description?: string | null
  transactionMerchantKey?: { name?: string | null } | null
  transactionTypeKey?: { name?: string | null } | null
  transferDestination?: TransactionViewModel['transferDestination']
}>

/** A bank correction limits the amount that can still pay an installment. */
function paymentAmount(row: LinkableRow): number | null {
  const amount = row.editedSettlementAmount ?? row.settlementAmount ?? null
  const bank = row.uneditedSettlementAmount
  if (amount === null || bank == null) return amount
  const direction = Math.sign(amount)
  return direction === Math.sign(bank) ? direction * Math.min(Math.abs(amount), Math.abs(bank)) : 0
}

/** A real, visible nonzero transaction that pays no installment yet. */
export const isLinkableRow = (row: LinkableRow): boolean => {
  const amount = paymentAmount(row)
  return row.transactionKey > 0 && Number.isFinite(amount) && amount !== 0 && row.hidden !== true && !row.installment
}

export type LinkCandidate = Readonly<{
  transactionKey: number
  /** Its merchant or description, and what `transactionTitle` names a transfer with neither from. */
  title: string | null
  type?: string | null
  transferDestination?: TransactionViewModel['transferDestination']
  /** `YYYY-MM-DD`. */
  day: string
  /** The transaction's magnitude, for comparison with the scheduled amount. */
  amount: number
  /** Positive card inflows need an explicit statement-payment choice. */
  isPositive: boolean
  /** Row amount minus installment amount; 0 when they agree to the cent (or to the fils). */
  amountDifference: number
  dayDistance: number
}>

/**
 * The posted rows that could pay `installment`, closest first (amount, then date): within the date
 * window, and of about the installment's amount unless `showAllAmounts`.
 */
export function linkCandidates(
  rows: readonly LinkableRow[],
  installment: Pick<InstallmentDto, 'amount' | 'scheduledDate'>,
  { currency = '', showAllAmounts = false, includePositivePayments = false }: { currency?: string; showAllAmounts?: boolean; includePositivePayments?: boolean } = {},
): LinkCandidate[] {
  const decimals = Math.max(2, currencyDecimals(currency))
  const scale = 10 ** decimals
  const scheduled = dayNumber(installment.scheduledDate)
  const tolerance = amountTolerance(installment.amount)
  return rows
    .filter(isLinkableRow)
    .filter((row) => includePositivePayments || (paymentAmount(row) ?? 0) < 0)
    .map((row) => {
      const amount = paymentAmount(row) ?? 0
      const amountUnits = roundedUnits(amount, decimals)
      const amountDifference = (amountUnits - roundedUnits(installment.amount, decimals)) / scale
      const day = localCalendarDay(row.transactionDate)
      return {
        transactionKey: row.transactionKey,
        title: row.transactionMerchantKey?.name?.trim() || row.description?.trim() || null,
        type: row.transactionTypeKey?.name,
        transferDestination: row.transferDestination,
        day,
        amount: amountUnits / scale,
        isPositive: amount > 0,
        amountDifference,
        dayDistance: Math.abs(dayNumber(day) - scheduled),
      }
    })
    .filter((candidate) => candidate.dayDistance <= LINK_WINDOW_DAYS && (showAllAmounts || Math.abs(candidate.amountDifference) <= tolerance + 1e-9))
    .sort((a, b) => Math.abs(a.amountDifference) - Math.abs(b.amountDifference) || a.dayDistance - b.dayDistance)
}
