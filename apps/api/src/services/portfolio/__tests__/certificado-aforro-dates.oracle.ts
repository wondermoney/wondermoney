/**
 * This oracle owns the days a savings certificate credits its interest: the quarters and the current
 * quarter that `computeCertificateLotValue` returns.
 *
 * ```ts
 * const lot = { logger: console, maturityDate: new Date(2039, 0, 31), premiumBrackets: [], principal: 1000,
 *   ratePeriods: [{ baseRateBps: 250, effectiveMonth: new Date(2024, 0, 1) }], subscriptionDate: new Date(2024, 0, 31),
 *   taxExempt: true }
 * computeCertificateLotValue({ ...lot, asOfDate: new Date(2024, 3, 30) }).quarters.length // → 0: April has no 31st
 * computeCertificateLotValue({ ...lot, asOfDate: new Date(2024, 4, 1) }).quarters[0].quarterEnd // → 2024-05-01
 * computeCertificateLotValue({ ...lot, asOfDate: new Date(2024, 4, 1) }).currentQuarter.quarterEnd // → 2024-07-31
 * computeCertificateLotValue({ ...lot, asOfDate: new Date(2039, 0, 31) }).currentQuarter // → null: it matured
 * ```
 *
 * Savings certificate interest capitalizes on the subscription day every three months, or the
 * first day of the following month if the due month has no such day. IGCP specifies this in the
 * term sheets for Series C, D, E and F. A later quarter returns to the original subscription day.
 *
 * The law:
 *
 * - The contractual day. For every valid subscription and valuation date in this scenario, only quarters
 *   due by the valuation date and maturity are credited. Each is due on the original subscription day, every
 *   three months, or on the first of the next month when that day is missing. The current quarter runs
 *   from the last credited date, or the subscription, to the next due date, and there is none at maturity.
 *
 * The model lays out the contractual calendar from the subscription and compares the credited
 * dates and next capitalization date in the real accrual result.
 *
 * Limits. Local calendar dates, a positive rate and a supplied maturity date. How interest rounds is in
 * `certificado-aforro-value.oracle.ts`.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { computeCertificateLotValue } from '../certificado-aforro-calculation.service';

interface History {
  day: number;
  month: number;
  offset: -1 | 0 | 1;
  targetQuarter: number;
  termYears: 10 | 15;
  year: number;
}

interface Timeline {
  credited: number[];
  hasInterest: boolean;
  next: null | { end: number; start: number };
}

const CAPITALIZATION_DATE = 'certificates capitalize on the contractual day';

function dueDate(subscription: Date, quarter: number): Date {
  const year = subscription.getFullYear();
  const nominalMonth = subscription.getMonth() + quarter * 3;
  const day = subscription.getDate();
  const lastDay = new Date(year, nominalMonth + 1, 0).getDate();
  if (day > lastDay) return new Date(year, nominalMonth + 1, 1);
  return new Date(year, nominalMonth, day);
}

function timelineOf(h: History) {
  const year = h.termYears === 10 ? Math.max(2018, h.year - 6) : h.year;
  const lastDay = new Date(year, h.month + 1, 0).getDate();
  const subscription = new Date(year, h.month, Math.min(h.day, lastDay));
  const maturity = dueDate(subscription, h.termYears * 4);
  const due = dueDate(subscription, Math.min(h.targetQuarter, h.termYears * 4));
  const asOf = new Date(due.getFullYear(), due.getMonth(), due.getDate() + h.offset);
  const schedule = Array.from({ length: h.termYears * 4 }, (_, index) => dueDate(subscription, index + 1));
  return { asOf, due, maturity, schedule, subscription };
}

const principal = 1000;

oracleProperty<History, Timeline>({
  calibrations: [
    {
      corrupt: (trace, h) => {
        const { asOf } = timelineOf(h);
        return trace.map((o) => ({ ...o, value: { ...Object(o.value), credited: [asOf.getTime()], hasInterest: true } }));
      },
      history: { constructed: 'April has no thirty-first' },
      law: CAPITALIZATION_DATE,
      name: 'credits interest the day before the rollover date',
    },
  ],
  check: (_h, observations, expected) =>
    differs('capitalization', CAPITALIZATION_DATE, observations.find((o) => o.checkpoint === 'capitalization')?.value, expected) ?? pass,
  driver: (h, observe) => {
    const { asOf, maturity, subscription } = timelineOf(h);
    try {
      const result = computeCertificateLotValue({
        asOfDate: asOf,
        logger: { warn: () => undefined },
        maturityDate: maturity,
        premiumBrackets: [],
        principal,
        ratePeriods: [{ baseRateBps: 250, effectiveMonth: new Date(subscription.getFullYear(), subscription.getMonth(), 1) }],
        subscriptionDate: subscription,
        taxExempt: true,
      });
      const current = result.currentQuarter;
      observe('capitalization', {
        credited: result.quarters.map((quarter) => quarter.quarterEnd.getTime()),
        hasInterest: result.accruedValue > principal,
        next: current ? { end: current.quarterEnd.getTime(), start: current.quarterStart.getTime() } : null,
      });
    } catch (error) {
      observe('capitalization', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      day: fc.integer({ max: 31, min: 1 }),
      month: fc.integer({ max: 11, min: 0 }),
      offset: fc.constantFrom<History['offset']>(-1, 0, 1),
      targetQuarter: fc.integer({ max: 60, min: 1 }),
      termYears: fc.constantFrom<History['termYears']>(10, 15),
      year: fc.integer({ max: 2028, min: 2023 }),
    }),
    constructed: [
      {
        build: (h) => ({ ...h, day: 31, month: 0, offset: -1, targetQuarter: 1, termYears: 15, year: 2024 }),
        enters: ['before due', 'short month'],
        name: 'April has no thirty-first',
      },
      {
        build: (h) => ({ ...h, day: 31, month: 0, offset: 0, targetQuarter: 1, termYears: 15, year: 2024 }),
        enters: ['on due', 'short month'],
        name: 'credits interest on the first of May',
      },
      {
        build: (h) => ({ ...h, day: 31, month: 0, offset: 1, targetQuarter: 2, termYears: 15, year: 2024 }),
        enters: ['after due', 'subscription day exists'],
        name: 'returns to the original day in July',
      },
      {
        build: (h) => ({ ...h, day: 29, month: 10, offset: 0, targetQuarter: 1, termYears: 15, year: 2023 }),
        enters: ['on due', 'subscription day exists'],
        name: 'a leap February has the due day',
      },
      {
        build: () => ({ day: 31, month: 7, offset: 0, targetQuarter: 2, termYears: 15, year: 2023 }),
        enters: ['on due', 'short month'],
        name: 'February rollover stops on the first day of March',
      },
      {
        build: () => ({ day: 29, month: 1, offset: 1, targetQuarter: 60, termYears: 15, year: 2024 }),
        enters: ['after due', 'short month', 'matured'],
        name: 'a leap-day subscription matures on March first',
      },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['before due', 'on due', 'after due', 'short month', 'subscription day exists', 'matured'],
  },
  id: 'savings certificate capitalization dates',
  law: {
    authority: 'IGCP term sheets for Series D, E and F, and Portaria 73-A/2008 for Series C: if the subscription day does not exist in the due month, interest falls due on the first day of the following month.',
    limits: 'Accruing Series C to F. Local calendar dates, a positive rate, a supplied contractual maturity date and a valuation between subscription and the day after maturity. Tests quarterly capitalization dates, without imposing a cash rounding or redemption credit policy.',
    statement: 'For every valid subscription and valuation date in this scenario, only quarters due by the valuation date and maturity are credited. Each due date is the day of the original subscription every three months, or the first day of the following month when that day is missing. The current quarter begins at the most recent credited date or the subscription, and ends on the next due date. At maturity there is no current quarter.',
  },
  model: (h) => {
    const { asOf, maturity, schedule, subscription } = timelineOf(h);
    const credited = schedule.filter((due) => due <= asOf);
    return {
      credited: credited.map((due) => due.getTime()),
      hasInterest: credited.length > 0,
      next: asOf >= maturity ? null : {
        end: dueDate(subscription, credited.length + 1).getTime(),
        start: (credited.at(-1) ?? subscription).getTime(),
      },
    };
  },
  owns: ['src/services/portfolio/certificado-aforro-calculation.service.ts#certificateCapitalizationDate'],
  reached: (h) => {
    const { asOf, due, maturity, subscription } = timelineOf(h);
    return [
      h.offset === -1 ? 'before due' : h.offset === 0 ? 'on due' : 'after due',
      due.getDate() === subscription.getDate() ? 'subscription day exists' : 'short month',
      ...(asOf >= maturity ? ['matured'] : []),
    ];
  },
});
