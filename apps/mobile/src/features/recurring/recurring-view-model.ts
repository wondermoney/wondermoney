import { needsRecurringReview } from '@wondermoney/shared/recurring-review'

import { localCalendarDay } from '@/lib/dates/transaction-date'

import type { InstallmentOccurrenceDto, RecurringItemDto, RecurringOccurrenceDto, RecurringSummaryDto } from './recurring-contract'

export type RecurringRowViewModel = Readonly<{
  id: number
  accountKey?: RecurringItemDto['accountKey']
  chargeChange?: RecurringItemDto['chargeChange']
  name: string
  type: RecurringItemDto['type']
  status: RecurringItemDto['status']
  cadence: RecurringItemDto['cadence']
  amountType: RecurringItemDto['amountType']
  amount: number | null
  amountMin: number | null
  amountMax: number | null
  /** Web's fallbacks when there is no expected amount. */
  averageAmount: number | null
  lastAmount: number | null
  occurrenceCount: number
  currency: string | null
  nextExpectedAt: string | null
  lastSeenAt: string | null
  categoryName: string | null
  categoryIsSystem?: boolean
  categoryId: number | null
  /** The category's icon and colours, null when it has none. */
  categoryMark: Readonly<{ name: string | null; bgColor: string | null; textColor: string | null }> | null
  confidenceScore: number
  needsReview: boolean
  includedInSummary: boolean
}>

export type RecurringSummaryViewModel = Readonly<{
  lastDetectedAt: string | null
  monthlyTotal: number
  monthlyMinTotal: number
  monthlyMaxTotal: number
  subscriptionMinTotal: number
  subscriptionMaxTotal: number
  billMinTotal: number
  billMaxTotal: number
  detectedIncludedCount: number
  needsReviewCount: number
  currencyTotals: readonly Readonly<{
    currency: string
    count: number
    monthlyTotal: number
    monthlyMinTotal: number
    monthlyMaxTotal: number
  }>[]
}>

export function mapRecurringItems(
  input: { items: readonly RecurringItemDto[] },
): RecurringRowViewModel[] {
  return input.items.map((item) => ({
    id: item.recurringSeriesKey,
    accountKey: item.accountKey,
    chargeChange: item.chargeChange,
    name: item.displayName,
    type: item.type,
    status: item.status,
    cadence: item.cadence,
    amountType: item.amountType,
    amount: item.expectedAmount ?? null,
    amountMin: item.expectedAmountMin ?? null,
    amountMax: item.expectedAmountMax ?? null,
    averageAmount: item.averageAmount ?? null,
    lastAmount: item.lastAmount ?? null,
    occurrenceCount: item.occurrenceCount,
    currency: item.currency?.code ?? null,
    nextExpectedAt: item.nextExpectedAt ?? null,
    lastSeenAt: item.lastSeenAt ?? null,
    categoryName: item.category?.name ?? null,
    categoryIsSystem: item.category?.isSystemCategory,
    categoryId: item.category?.categoryKey ?? null,
    categoryMark: item.category ? { name: item.category.icon ?? null, bgColor: item.category.bgColor ?? null, textColor: item.category.textColor ?? null } : null,
    confidenceScore: item.confidenceScore,
    needsReview: needsRecurringReview(item),
    includedInSummary: item.status === 'confirmed'
      || (item.status === 'candidate' && item.confidenceScore >= 90),
  })).sort((a, b) => {
    if (a.nextExpectedAt === null) return b.nextExpectedAt === null ? 0 : 1
    if (b.nextExpectedAt === null) return -1
    return a.nextExpectedAt.localeCompare(b.nextExpectedAt)
  })
}

export type RecurringAgendaEntry = Readonly<{
  key: string
  name: string
  date: string
  /** The calendar day (`YYYY-MM-DD`) the entry is listed under. */
  day: string
  amount: number | null
  currency: string | null
  status: RecurringOccurrenceDto['status']
  installment?: Readonly<{ number: number; count: number }>
}>

export function mapRecurringOccurrences(input: { items: readonly RecurringOccurrenceDto[]; installments?: readonly InstallmentOccurrenceDto[] }): RecurringAgendaEntry[] {
  return [
    ...input.items.map((item, index) => ({
      key: `series-${item.seriesKey}-${item.date}-${index}`,
      name: item.name,
      date: item.date,
      day: localCalendarDay(item.date),
      amount: item.expectedAmount ?? null,
      currency: item.currency ?? null,
      status: item.status,
    })),
    ...(input.installments ?? []).map((item) => ({
      key: `installment-${item.installmentPlanKey}-${item.installmentNumber}`,
      name: item.name,
      date: `${item.date}T00:00:00.000Z`,
      day: item.date,
      amount: item.amount,
      currency: item.currency,
      status: item.status,
      installment: { number: item.installmentNumber, count: item.installmentCount },
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
}

export function mapRecurringSummary(summary: RecurringSummaryDto): RecurringSummaryViewModel {
  return {
    lastDetectedAt: summary.lastDetectedAt ?? null,
    monthlyTotal: summary.monthlyTotal,
    monthlyMinTotal: summary.monthlyMinTotal,
    monthlyMaxTotal: summary.monthlyMaxTotal,
    subscriptionMinTotal: summary.subscriptionMinTotal,
    subscriptionMaxTotal: summary.subscriptionMaxTotal,
    billMinTotal: summary.billMinTotal,
    billMaxTotal: summary.billMaxTotal,
    detectedIncludedCount: summary.detectedIncludedCount,
    needsReviewCount: summary.needsReviewCount,
    currencyTotals: Object.entries(summary.currencyTotals).map(([currency, totals]) => ({
      currency,
      count: totals.count,
      monthlyTotal: totals.monthlyTotal,
      monthlyMinTotal: totals.monthlyMinTotal,
      monthlyMaxTotal: totals.monthlyMaxTotal,
    })).sort((a, b) => a.currency.localeCompare(b.currency)),
  }
}
