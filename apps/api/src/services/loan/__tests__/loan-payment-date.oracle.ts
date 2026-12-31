/**
 * This oracle owns the dates a monthly loan is paid on: the next one from today
 * (`calculateNextPaymentDate`) and that of any instalment (`scheduledLoanPaymentDate`).
 *
 * ```ts
 * calculateNextPaymentDate(new Date('2026-02-28T15:00:00Z'), 31) // → 2026-02-28: due today, all day
 * calculateNextPaymentDate(new Date('2026-12-31T23:00:00Z'), 1) // → 2027-01-01
 * scheduledLoanPaymentDate(new Date('2026-02-28'), 1, 31) // → 2026-03-31: a short month doesn't move the payment day
 * scheduledLoanPaymentDate(new Date('2026-02-28'), 1) // → 2026-03-28: with no payment day, the first date's day
 * scheduledLoanPaymentDate(new Date('2026-01-20'), 0, 31) // → 2026-01-20: the first payment keeps its own date
 * ```
 *
 * The controller reports the next loan payment as a calendar date. A due date remains current
 * throughout its UTC day, and a short month uses its last day. The model enumerates the
 * contractual dates for the current and next months, then picks the first one on or after today.
 *
 * The laws:
 *
 * - The next date includes today. For every monthly loan in this scenario, the next payment date is the
 *   first contractual date on or after the current UTC day. A month without the payment day uses its
 *   last day, as `loan-calculation.service.test.ts` states.
 * - A short month never changes the regular day. The first payment keeps its explicit date. Other months
 *   use the regular payment day, or the first date's day when none is stored, clamped to the last day of
 *   the target month. A loan stores the two separately.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { scheduledLoanPaymentDate } from '../amortization-schedule';
import { calculateNextPaymentDate } from '../loan-calculation.service';

interface History { day: number; dueDay: number; hour: number; month: number; year: number }
const DUE_DATE = 'the next payment date includes today';

function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month] ?? 31;
}

const today = (h: History) => Math.min(h.day, daysInMonth(h.year, h.month));

oracleProperty<History, number>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: Date.UTC(2026, 2, 31) })),
      history: { constructed: 'the last day of a short month is still due' },
      law: DUE_DATE,
      name: 'skips to March on the February due date',
    },
  ],
  check: (_h, observations, expected) =>
    differs('payment date', DUE_DATE, observations.find((o) => o.checkpoint === 'payment date')?.value, expected) ?? pass,
  driver: (h, observe) => {
    try {
      const reference = new Date(Date.UTC(h.year, h.month, today(h), h.hour));
      observe('payment date', calculateNextPaymentDate(reference, h.dueDay).getTime());
    } catch (error) {
      observe('payment date', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      day: fc.integer({ max: 31, min: 1 }),
      dueDay: fc.integer({ max: 31, min: 1 }),
      hour: fc.integer({ max: 23, min: 0 }),
      month: fc.integer({ max: 11, min: 0 }),
      year: fc.integer({ max: 2101, min: 2020 }),
    }),
    constructed: [
      { build: () => ({ day: 28, dueDay: 31, hour: 15, month: 1, year: 2026 }), enters: ['due today', 'short month'], name: 'the last day of a short month is still due' },
      { build: () => ({ day: 29, dueDay: 31, hour: 23, month: 1, year: 2028 }), enters: ['due today', 'short month'], name: 'the leap day is still due' },
      { build: () => ({ day: 31, dueDay: 1, hour: 23, month: 11, year: 2026 }), enters: ['past due date'], name: 'the next date is in a new year' },
      { build: () => ({ day: 1, dueDay: 31, hour: 1, month: 1, year: 2100 }), enters: ['before due date', 'short month'], name: 'a century without a leap day' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['before due date', 'due today', 'past due date', 'short month'],
  },
  id: 'the loan next payment date includes today',
  law: {
    authority: 'loan-calculation.service.test.ts: a missing payment day uses the last day of the month, and the next month is used when the target day has already passed. controller/loan.ts passes the current time to calculateNextPaymentDate.',
    limits: 'A monthly loan with a payment day from 1 to 31 and a valid UTC reference time. Times on the same UTC date yield the same payment date.',
    statement: 'For every monthly loan in this scenario, the next payment date is the first contractual date on or after the current UTC day. A month without the payment day uses its last day.',
  },
  model: (h) => {
    const sameMonth = Math.min(daysInMonth(h.year, h.month), h.dueDay);
    if (sameMonth >= today(h)) return Date.UTC(h.year, h.month, sameMonth);
    const nextMonth = (h.month + 1) % 12;
    const year = h.year + (nextMonth === 0 ? 1 : 0);
    return Date.UTC(year, nextMonth, Math.min(h.dueDay, daysInMonth(year, nextMonth)));
  },
  owns: ['src/services/loan/loan-calculation.service.ts#calculateNextPaymentDate'],
  reached: (h) => {
    const lastDay = daysInMonth(h.year, h.month);
    const due = Math.min(lastDay, h.dueDay);
    const onDay = today(h);
    const state = onDay === due ? 'due today' : onDay < due ? 'before due date' : 'past due date';
    return due < h.dueDay ? [state, 'short month'] : [state];
  },
});

interface ScheduleHistory {
  firstDay: number;
  firstMonth: number;
  firstYear: number;
  offset: number;
  regularDay: number | undefined;
}

const SCHEDULE_DAY = 'a short month never changes the regular loan payment day';
const savedFirstDay = (history: ScheduleHistory) => Math.min(history.firstDay, daysInMonth(history.firstYear, history.firstMonth));

oracleProperty<ScheduleHistory, number>({
  calibrations: [{
    corrupt: (trace) => trace.map((item) => ({ ...item, value: Date.UTC(2026, 2, 28) })),
    history: { constructed: 'a clipped February first payment returns to the 31st in March' },
    law: SCHEDULE_DAY,
    name: 'repeats the clipped first payment day',
  }],
  check: (_history, observations, expected) =>
    differs('scheduled payment date', SCHEDULE_DAY, observations.find((item) => item.checkpoint === 'scheduled payment date')?.value, expected) ?? pass,
  driver: (history, observe) => {
    const first = new Date(Date.UTC(history.firstYear, history.firstMonth, savedFirstDay(history)));
    const paymentDate = scheduledLoanPaymentDate(first, history.offset, history.regularDay);
    observe('scheduled payment date', paymentDate.getTime());
  },
  histories: {
    arbitrary: fc.record({
      firstDay: fc.integer({ max: 31, min: 1 }),
      firstMonth: fc.integer({ max: 11, min: 0 }),
      firstYear: fc.integer({ max: 2101, min: 2020 }),
      offset: fc.integer({ max: 24, min: -1 }),
      regularDay: fc.option(fc.integer({ max: 31, min: 1 }), { nil: undefined }),
    }),
    constructed: [
      { build: () => ({ firstDay: 28, firstMonth: 1, firstYear: 2026, offset: 1, regularDay: 31 }), enters: ['regular day'], name: 'a clipped February first payment returns to the 31st in March' },
      { build: () => ({ firstDay: 20, firstMonth: 0, firstYear: 2026, offset: 0, regularDay: 31 }), enters: ['first payment'], name: 'an explicit first payment stays on its own date' },
      { build: () => ({ firstDay: 31, firstMonth: 11, firstYear: 2026, offset: 2, regularDay: undefined }), enters: ['inferred day'], name: 'an absent regular day follows the first payment into the following year' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['first payment', 'inferred day', 'regular day'],
  },
  id: 'loan schedules retain the regular payment day',
  law: {
    authority: 'A loan stores its regular payment day and can specify its first payment date separately.',
    limits: 'Monthly loans with valid UTC dates and payment days from 1 to 31.',
    statement: 'The first payment keeps its explicit date. Other months use the regular payment day or the first day when no regular day is stored, clamped to the last day of the target month.',
  },
  model: (history) => {
    const monthIndex = history.firstMonth + history.offset;
    const year = history.firstYear + Math.floor(monthIndex / 12);
    const month = monthIndex - 12 * Math.floor(monthIndex / 12);
    const paymentDay = history.offset === 0 ? savedFirstDay(history) : history.regularDay ?? savedFirstDay(history);
    return Date.UTC(year, month, Math.min(paymentDay, daysInMonth(year, month)));
  },
  owns: ['src/services/loan/amortization-schedule.ts#scheduledLoanPaymentDate'],
  reached: ({ offset, regularDay }) => [offset === 0 ? 'first payment' : regularDay === undefined ? 'inferred day' : 'regular day'],
});
