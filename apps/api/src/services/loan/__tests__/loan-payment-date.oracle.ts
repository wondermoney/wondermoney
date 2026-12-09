/**
 * The controller reports the next loan payment as a calendar date. A due date remains current
 * throughout its UTC day, and a short month uses its last day. The model enumerates the
 * contractual dates for the current and next months, then picks the first one on or after today.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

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
