import type { CreditCardSummaryDto } from '@/features/accounts/accounts-contract'
import type { LoanDto } from '@/features/loans/loans-contract'
import type { RecurringOccurrenceDto } from '@/features/recurring/recurring-contract'
import { inTimeZone } from '@/test/time-zone'

import { peakDay, timelineDays, timelineScale, upcomingPayments } from './home-timeline'

// The same cases as web's `lib/home/timeline.test.ts`: the two apps list the same payments.
const check = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected)

const today = new Date(2026, 11, 24, 12)
const until = new Date(2027, 0, 20, 12)

const bill = (
  overrides: Partial<RecurringOccurrenceDto> = {},
): RecurringOccurrenceDto => ({
  currency: 'EUR',
  date: '2027-01-10T00:00:00.000Z',
  expectedAmount: 35,
  name: 'Internet',
  seriesKey: 3,
  status: 'projected',
  ...overrides,
})

const loan = {
  currency: { code: 'EUR' },
  loanKey: 1,
  name: 'Mortgage',
  nextPaymentDate: '2027-01-01T00:00:00.000Z',
  regularPaymentAmount: 600,
  status: 'ACTIVE',
} as unknown as LoanDto

const card = (dueDate: string, balance: number) =>
  ({
    accountKey: 7,
    accountName: 'Card',
    currency: 'EUR',
    installments: { amount: 50, count: 1 },
    openStatement: { balance, dueDate },
    unpaid: null,
  }) as unknown as CreditCardSummaryDto

const names = (input: Partial<Parameters<typeof upcomingPayments>[0]>) =>
  upcomingPayments({
    bills: [],
    cards: [],
    loans: [],
    today,
    until,
    ...input,
  }).map(({ name, day }) => [name, day])

test('what comes next is in date order, from today to the last day', () => {
  check(
    names({
      bills: [
        bill(),
        bill({ name: 'Today', date: '2026-12-24T00:00:00.000Z' }),
        bill({ name: 'Paid', status: 'paid' }),
        bill({ name: 'Later', date: '2027-01-21T00:00:00.000Z' }),
      ],
      cards: [card('2027-01-20', 200)],
      loans: [loan],
    }),
    [
      ['Today', '2026-12-24'],
      ['Mortgage', '2027-01-01'],
      ['Internet', '2027-01-10'],
      ['Card', '2027-01-20'],
    ],
  )
})

const mortgageBill = bill({
  name: 'MORTGAGE DD',
  date: '2027-01-03T00:00:00.000Z',
  expectedAmount: 612.4,
})

test('a loan payment that is also a detected bill shows once, though the debit differs a little', () => {
  check(names({ bills: [mortgageBill], loans: [loan] }), [
    ['Mortgage', '2027-01-01'],
  ])
})

test.each([
  ['another amount', { expectedAmount: 60 }],
  ['an unknown amount', { expectedAmount: null }],
  ['another currency', { currency: 'USD' }],
])('a bill for %s is not the loan’s payment', (_label, overrides) => {
  check(
    names({ bills: [{ ...mortgageBill, ...overrides }], loans: [loan] }).length,
    2,
  )
})

test('a loan payment already made is not to pay', () => {
  const paidEarly = {
    ...mortgageBill,
    date: '2026-12-30T00:00:00.000Z',
    status: 'paid' as const,
  }
  check(names({ bills: [paidEarly], loans: [loan] }), [])

  const repayment = (transactionDate: string, loanKey = 1) => ({
    loanRepayment: { loanKey, loanKeys: [loanKey], loanName: 'Mortgage' } as never,
    transactionDate,
  })
  const linked = (row: ReturnType<typeof repayment>) =>
    names({ loans: [loan], transactions: [row] }).length
  check(linked(repayment('2026-12-30T12:00:00.000Z')), 0)
  // Last month’s payment, or another loan’s, does not settle this one.
  check(linked(repayment('2026-12-01T12:00:00.000Z')), 1)
  check(linked(repayment('2026-12-30T12:00:00.000Z', 2)), 1)
})

test('what is overdue comes first and is not drawn ahead', () => {
  const payments = upcomingPayments({
    bills: [
      bill(),
      bill({
        name: 'Water',
        date: '2026-12-20T00:00:00.000Z',
        status: 'overdue',
      }),
    ],
    cards: [
      {
        ...card('2027-01-20', 0),
        unpaid: {
          balance: 850,
          dueDate: '2026-12-10',
          statementCount: 2,
          status: 'overdue',
        },
      },
    ],
    loans: [],
    today,
    until,
  })

  check(
    payments.map(({ name, overdue }) => [name, overdue]),
    [
      ['Card', true],
      ['Water', true],
      ['Internet', false],
    ],
  )
  const days = timelineDays({
    ahead: 27,
    back: 20,
    cashflow: [],
    currency: 'EUR',
    payments,
    today,
  })
  check(
    days.filter((day) => day.due > 0).map((day) => day.due),
    [35],
  )
})

test('installments stand alone only when no card gives statements', () => {
  const installments = [
    {
      amount: 50,
      currency: 'EUR',
      date: '2027-01-05',
      installmentCount: 6,
      installmentNumber: 4,
      installmentPlanKey: 1,
      name: 'Laptop',
      status: 'projected' as const,
    },
  ]
  check(names({ installments }), [['Laptop', '2027-01-05']])
  check(
    names({ cards: [card('2027-01-20', 200)], installments }),
    [['Card', '2027-01-20']],
  )
})

test('a card with nothing to pay has no payment coming', () => {
  check(names({ cards: [card('2027-01-20', 0)] }), [])
})

test('each day holds what moved and what is due, in the timeline’s currency only', () => {
  const days = timelineDays({
    ahead: 10,
    back: 2,
    cashflow: [
      {
        amount: 1900,
        date: '2026-12-22T00:00:00.000Z',
        expenses: 100,
        income: 2000,
        savingsRate: 0.95,
      },
    ],
    currency: 'EUR',
    payments: upcomingPayments({
      bills: [
        bill({ date: '2027-01-01T00:00:00.000Z' }),
        bill({ currency: 'USD', date: '2027-01-02T00:00:00.000Z' }),
        bill({ expectedAmount: null, date: '2027-01-03T00:00:00.000Z' }),
      ],
      cards: [],
      loans: [loan],
      today,
      until,
    }),
    today,
  })

  check(days.length, 13)
  check([days[0].moneyIn, days[0].moneyOut], [2000, 100])
  check(days.findIndex((day) => day.isToday), 2)
  check(
    days.filter((day) => day.due > 0).map((day) => [day.date.getDate(), day.due]),
    [[1, 635]],
  )
})

test('both sides share one scale, and a side with little on it keeps room for a bar', () => {
  const day = (moneyIn: number, moneyOut: number, due = 0) => ({ date: today, moneyIn, moneyOut, due, isToday: false })
  const even = timelineScale([day(100, 0), day(0, 60, 40)])
  expect(even.zero).toBeCloseTo(0.5)
  expect(even.unit * 100).toBeCloseTo(0.5)

  const oneSided = timelineScale([day(0, 100)])
  expect(oneSided.zero).toBe(0.15)
  expect(oneSided.unit * 100).toBeCloseTo(0.85)
  expect(timelineScale([day(0, 0)]).unit).toBe(0)

  expect(peakDay([day(1, 0), day(5, 0)], 'moneyIn')).toBe(1)
  expect(peakDay([day(1, 0)], 'due')).toBe(-1)
})

describe('for a viewer west of UTC', () => {
  inTimeZone('America/Sao_Paulo')

  test('a repayment booked with a date only counts on that date', () => {
    const due = { ...loan, nextPaymentDate: '2027-01-10T00:00:00.000Z' }
    const repaid = { loanRepayment: { loanKey: 1, loanKeys: [1], loanName: 'Mortgage' } as never, transactionDate: '2027-01-03T00:00:00.000Z' }
    check(names({ loans: [due], transactions: [repaid] }), [])
  })
})
