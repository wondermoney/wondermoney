import type { CashflowDto } from '@/features/account-insights/insights-contract'
import type { CreditCardSummaryDto } from '@/features/accounts/accounts-contract'
import type { LoanDto } from '@/features/loans/loans-contract'
import type { InstallmentOccurrenceDto, RecurringOccurrenceDto } from '@/features/recurring/recurring-contract'
import type { TransactionDto } from '@/features/transactions/transactions-contract'
import { localCalendarDay } from '@/lib/dates/transaction-date'

import { calendarDay, upcomingLoanPayments } from './home-model'

/*
 * The home's cash flow: a few days of what moved and the weeks of what comes next.
 * Web's `lib/home/timeline.ts`, the same rules and the same windows.
 */
export const DAYS_BACK = 7
export const DAYS_AHEAD = 27

export type UpcomingPayment = Readonly<{
  key: string
  kind: 'bill' | 'loan' | 'card' | 'installment'
  name: string
  /** `YYYY-MM-DD`. */
  day: string
  /** Null when the bill's amount is not known yet. */
  amount: number | null
  currency: string | null
  href: string
  /** Its day has passed and it is still to pay. */
  overdue: boolean
}>

export const addDaysTo = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** A bill or a posted payment this near a loan's due date can be that payment. */
const SAME_PAYMENT_DAYS = 7
/** A debit differs a little from the typed instalment: a rate change, an insurance. */
const SAME_PAYMENT_TOLERANCE = 0.1

/** Whole calendar days between two `YYYY-MM-DD` days; rounded, for the hour a clock change moves. */
const daysApart = (a: string, b: string) =>
  Math.abs(Math.round((calendarDay(a).getTime() - calendarDay(b).getTime()) / 86_400_000))

const isSamePayment = (loan: UpcomingPayment, bill: UpcomingPayment) =>
  loan.amount !== null
  && bill.amount !== null
  && loan.currency === bill.currency
  && daysApart(loan.day, bill.day) <= SAME_PAYMENT_DAYS
  && Math.abs(loan.amount - bill.amount) <= loan.amount * SAME_PAYMENT_TOLERANCE

/**
 * What is still to pay up to `until`: what is overdue first, then by date.
 *
 * - A loan's payment is often also a bill found in the transactions. Near the same day, for about
 *   the same amount, it shows once, as the loan; once that bill is paid, or a transaction is linked
 *   to the loan, it is not to pay.
 * - A card's closed statements come as one sum dated by the oldest, so an overdue one stays, marked,
 *   with what the later ones owe in it.
 * - Card installments are inside their card's statement. They stand on their own only when no card
 *   gives statements.
 */
export function upcomingPayments({ bills, installments = [], loans, cards, transactions = [], today, until }: {
  /** From `DAYS_BACK` days ago, so overdue bills and early payments are in it. */
  bills: readonly RecurringOccurrenceDto[]
  installments?: readonly InstallmentOccurrenceDto[]
  loans: readonly LoanDto[]
  cards: readonly CreditCardSummaryDto[]
  /** The latest ones, for the loans they repaid. */
  transactions?: readonly Pick<TransactionDto, 'transactionDate' | 'loanRepayment'>[]
  today: Date
  until: Date
}): UpcomingPayment[] {
  const from = dayKey(today)
  const to = dayKey(until)
  const allBills = bills.map((bill) => ({
    paid: bill.status === 'paid',
    payment: {
      key: `bill-${bill.seriesKey}-${bill.date}`,
      kind: 'bill',
      name: bill.name,
      day: bill.date.slice(0, 10),
      amount: bill.expectedAmount ?? null,
      currency: bill.currency ?? null,
      href: '/accounts/recurring',
      overdue: bill.status === 'overdue',
    } satisfies UpcomingPayment,
  }))
  const loanPayments = upcomingLoanPayments(loans, today).map((loan) => ({
    loanKey: loan.loanKey,
    payment: {
      key: `loan-${loan.loanKey}`,
      kind: 'loan',
      name: loan.name,
      day: (loan.nextPaymentDate ?? '').slice(0, 10),
      amount: loan.regularPaymentAmount ?? null,
      currency: loan.currency.code,
      href: `/loans/${loan.loanKey}`,
      overdue: false,
    } satisfies UpcomingPayment,
  }))
  const openLoans = loanPayments
    .filter(({ loanKey, payment }) =>
      !allBills.some((bill) => bill.paid && isSamePayment(payment, bill.payment))
      && !transactions.some(({ loanRepayment, transactionDate }) =>
        loanRepayment
        && transactionDate
        && loanRepayment.loanKeys.includes(loanKey)
        && daysApart(payment.day, localCalendarDay(transactionDate)) <= SAME_PAYMENT_DAYS))
    .map(({ payment }) => payment)
  const openBills = allBills
    .filter((bill) => !bill.paid && !loanPayments.some((loan) => isSamePayment(loan.payment, bill.payment)))
    .map((bill) => bill.payment)
  const statements = cards.flatMap((card) =>
    [card.unpaid, card.openStatement].flatMap((statement, index): UpcomingPayment[] =>
      statement && statement.balance > 0
        ? [{
            key: `card-${card.accountKey}-${index}`,
            kind: 'card',
            name: card.accountName ?? '',
            day: statement.dueDate.slice(0, 10),
            amount: statement.balance,
            currency: card.currency,
            href: `/accounts/${card.accountKey}`,
            overdue: statement.dueDate.slice(0, 10) < from,
          }]
        : []))
  const openInstallments = cards.length > 0
    ? []
    : installments
        .filter((installment) => installment.status === 'projected')
        .map((installment): UpcomingPayment => ({
          key: `installment-${installment.installmentPlanKey}-${installment.installmentNumber}`,
          kind: 'installment',
          name: installment.name,
          day: installment.date,
          amount: installment.amount,
          currency: installment.currency,
          href: '/accounts/recurring',
          overdue: false,
        }))

  return [...openBills, ...openLoans, ...statements, ...openInstallments]
    .filter((payment) => payment.overdue || (payment.day >= from && payment.day <= to))
    .sort((a, b) =>
      Number(b.overdue) - Number(a.overdue)
      || a.day.localeCompare(b.day)
      || a.name.localeCompare(b.name))
}

export type TimelineDay = Readonly<{
  date: Date
  moneyIn: number
  moneyOut: number
  /** Still to pay that day, in the timeline's currency. */
  due: number
  isToday: boolean
}>

/**
 * One entry per calendar day. A payment in another currency has no size on this scale, an overdue
 * one has no day ahead, and a card's statement adds up purchases the line already drew: those are
 * in the list under the drawing.
 */
export function timelineDays({ cashflow, payments, currency, today, back, ahead }: {
  /** Daily cash flow (`groupBy=day`). */
  cashflow: readonly CashflowDto[]
  payments: readonly UpcomingPayment[]
  currency: string | null
  today: Date
  back: number
  ahead: number
}): TimelineDay[] {
  const moved = new Map(cashflow.map((row) => [row.date.slice(0, 10), row]))
  const due = new Map<string, number>()
  for (const { amount, currency: code, day, kind, overdue } of payments) {
    if (amount === null || code !== currency || overdue || kind === 'card') continue
    due.set(day, (due.get(day) ?? 0) + amount)
  }
  return Array.from({ length: back + ahead + 1 }, (_, index) => {
    const date = addDaysTo(today, index - back)
    const key = dayKey(date)
    return {
      date,
      moneyIn: moved.get(key)?.income ?? 0,
      moneyOut: moved.get(key)?.expenses ?? 0,
      due: due.get(key) ?? 0,
      isToday: index === back,
    }
  })
}

export type TimelineSide = 'moneyIn' | 'moneyOut' | 'due'

/** The day with the most of one kind, or -1 when there is none. */
export function peakDay(days: readonly TimelineDay[], side: TimelineSide): number {
  let best = -1
  days.forEach((day, index) => {
    if (day[side] > (best < 0 ? 0 : days[best]![side])) best = index
  })
  return best
}

/**
 * Where the zero line sits (a share of the height from the top) and how tall one unit of money is.
 * Both sides share one scale; a side with little on it keeps room for a bar.
 */
export function timelineScale(days: readonly TimelineDay[]): { zero: number; unit: number } {
  const mostIn = Math.max(0, ...days.map((day) => day.moneyIn))
  const mostOut = Math.max(0, ...days.map((day) => day.moneyOut + day.due))
  const span = mostIn + mostOut || 1
  const zero = Math.min(Math.max(mostIn / span, 0.15), 0.7)
  const unit = Math.min(mostIn > 0 ? zero / mostIn : Infinity, mostOut > 0 ? (1 - zero) / mostOut : Infinity)
  return { zero, unit: Number.isFinite(unit) ? unit : 0 }
}
