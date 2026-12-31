/**
 * This oracle owns the payoff projection of a loan or a debt goal: each month's interest and principal,
 * the total, and whether the debt is ever paid off. The promise is owed on `projectPayoff` and, for one
 * debt, on `compareStrategies`.
 *
 * ```ts
 * const debt = { annualInterestRateBps: 100, balance: 54, monthlyPayment: 54 }
 * projectPayoff(debt).totalInterest // → 0.04: a tie, 0.045, goes to the even cent
 * projectPayoff({ ...debt, balance: 18, monthlyPayment: 18 }).totalInterest // → 0.02: and so does 0.015
 * projectPayoff({ annualInterestRateBps: 0, balance: 12, monthlyPayment: 0.01 }).months // → 1200: 100 years, the limit
 * projectPayoff({ annualInterestRateBps: 0, balance: 12.01, monthlyPayment: 0.01 })
 * // → { months: null, paysOff: false, schedule: [], totalInterest: 0 }: one cent is still owed after 100 years
 * projectPayoff({ annualInterestRateBps: 1200, balance: 10, monthlyPayment: 0.1 }).paysOff // → false: interest only
 * projectPayoff({ ...debt, balance: 0 }).months // → 0
 * ```
 *
 * Loan and goal payoff projections post interest to the cent, consistently with actual
 * repayment allocation and the amortization schedule. This oracle models each monthly posting
 * with integer cents, including the final partial payment. A projection only reports payoff
 * when its ending balance actually reached zero.
 *
 * The laws:
 *
 * - Interest to the cent, half to even. For every valid debt in this scenario, each month charges the
 *   annual rate divided by twelve, rounded once to cents, and the rest of the payment is principal,
 *   capped by the balance. The total is the sum of the monthly interest, in the strategy comparison too.
 *   `utils/money.ts` states the rounding.
 * - Payoff means zero. For every debt in this scenario, the projection reports payoff only when the
 *   balance reaches zero within the projection limit. A debt still owing principal has no payoff date and
 *   no completed schedule, and a zero balance is already paid.
 *
 * Limits. Payments that reach payoff, except in the second law. Calendar examples use one rate cut or one
 * final payment of the whole balance.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { compareStrategies } from '@service/goal/debt-projection.service';

import { projectPayoff } from '../payoff-projection';

interface History {
  annualBps: number;
  mode: 'calendar rate cut' | 'contract final payment' | 'fixed payment';
  openingCents: number;
  paymentCents: number;
}

interface Observation {
  projection: Projection;
  strategyInterest: null | number;
}
type Projection = ReturnType<typeof projectPayoff>;

const CENTS = 'payoff interest uses the same cent rounding as repayment';
const GUARD = 'a payoff projection clears its balance';
const TERM_LIMIT = 1200;
const toAmount = (cents: number) => cents / 100;

function installments(h: History): Projection {
  let balance = h.openingCents;
  let total = 0;
  const schedule: Projection['schedule'] = [];
  for (let month = 1; balance > 0; month++) {
    const rate = h.mode === 'calendar rate cut' && month >= 2 ? 0 : h.annualBps;
    const interest = interestCents(balance, rate);
    const allowed = h.mode === 'contract final payment' && month >= 4 ? balance + interest : h.paymentCents;
    const principal = Math.min(allowed - interest, balance);
    schedule.push({
      endingBalance: toAmount(balance - principal),
      interest: toAmount(interest),
      month,
      principal: toAmount(principal),
      startingBalance: toAmount(balance),
    });
    balance -= principal;
    total += interest;
  }
  return { months: schedule.length, paysOff: true, schedule, totalInterest: toAmount(total) };
}

/** Half-even rounding from exact rational cents, before a month updates the balance. */
function interestCents(balanceCents: number, annualBps: number): number {
  const numerator = balanceCents * annualBps;
  const whole = Math.floor(numerator / 120_000);
  const remainder = numerator % 120_000;
  return whole + Number(remainder > 60_000 || (remainder === 60_000 && whole % 2 !== 0));
}

function readProjection(h: History): Observation {
  const params = {
    annualInterestRateBps: h.annualBps, balance: toAmount(h.openingCents), monthlyPayment: toAmount(h.paymentCents),
  };
  if (h.mode === 'fixed payment') {
    const { avalanche } = compareStrategies({ debts: [{ annualInterestRateBps: params.annualInterestRateBps, balance: params.balance, id: 1, minimumPayment: params.monthlyPayment }], extraBudget: 0 });
    return { projection: projectPayoff(params), strategyInterest: avalanche.totalInterest };
  }
  const firstPaymentDate = new Date(Date.UTC(2026, 0, 31));
  const calendar = h.mode === 'calendar rate cut'
    ? { firstPaymentDate, ratePeriods: [{ annualInterestRateBps: 0, effectiveDate: firstPaymentDate }] }
    : { firstPaymentDate, paymentOn: (date: Date) => date >= new Date(Date.UTC(2026, 3, 30)) ? Infinity : params.monthlyPayment };
  return { projection: projectPayoff({ ...params, calendar }), strategyInterest: null };
}

oracleProperty<History, Observation>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { ...Object(o.value), strategyInterest: 0.05 } })),
      history: { constructed: 'even cent midpoint' },
      law: CENTS,
      name: 'computes 5 cents instead of the even 4 cents',
    },
  ],
  check: (_h, observations, expected) => differs('projection', CENTS, observations.find((o) => o.checkpoint === 'projection')?.value, expected) ?? pass,
  driver: (h, observe) => {
    try {
      observe('projection', readProjection(h));
    } catch (error) {
      observe('projection', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      annualBps: fc.integer({ max: 2500, min: 0 }),
      mode: fc.constantFrom<History['mode']>('calendar rate cut', 'contract final payment', 'fixed payment'),
      openingCents: fc.integer({ max: 250_000, min: 10 }),
      paymentCents: fc.integer({ max: 250_000, min: 1 }),
    }),
    constructed: [
      { build: () => ({ annualBps: 100, mode: 'fixed payment', openingCents: 5400, paymentCents: 5400 }), enters: ['fixed payment', 'point five toward even down'], name: 'even cent midpoint' },
      { build: () => ({ annualBps: 100, mode: 'fixed payment', openingCents: 1800, paymentCents: 1800 }), enters: ['fixed payment', 'point five toward even up'], name: 'odd cent midpoint' },
      { build: () => ({ annualBps: 1200, mode: 'calendar rate cut', openingCents: 2_000, paymentCents: 20 }), enters: ['calendar rate cut'], name: 'a rate cut lets interest-only payments reduce principal' },
      { build: () => ({ annualBps: 1200, mode: 'contract final payment', openingCents: 2_000, paymentCents: 200 }), enters: ['contract final payment'], name: 'contract payoff on a short month’s last day' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['calendar rate cut', 'contract final payment', 'fixed payment', 'point five toward even down', 'point five toward even up'],
  },
  id: 'payoff projections use the same cent rounding as repayment',
  law: {
    authority: 'payoff-projection.ts and debt-projection.service.ts: loan and debt payoff round to two decimals consistent with repayment allocation. utils/money.ts: exact decimal operations round once, half to even.',
    limits: 'Nonnegative fixed annual rates, positive balances, two-decimal amounts and payments that reach payoff. Calendar examples use one rate cut or a final full-balance payment. Strategy results cover one debt.',
    statement: 'For every valid debt in this scenario, the payoff schedule charges interest at the annual rate divided by twelve, rounded once to cents half to even. The principal part of each payment is the remainder after interest, capped by the balance. The sum of monthly interest is the total, including when a single debt runs through the payoff strategy comparison.',
  },
  model: (h) => {
    const projection = installments(h);
    return { projection, strategyInterest: h.mode === 'fixed payment' ? projection.totalInterest : null };
  },
  owns: ['src/services/loan/payoff-projection.ts#projectPayoff', 'src/services/loan/amortization-schedule.ts#monthlyLoanInterest'],
  reached: (h) => {
    const exact = h.openingCents * h.annualBps;
    return [
      h.mode,
      ...(exact % 120_000 === 60_000
        ? [Math.floor(exact / 120_000) % 2 === 0 ? 'point five toward even down' : 'point five toward even up']
        : []),
    ];
  },
  resolve: (h) => ({ ...h, paymentCents: Math.max(h.paymentCents, Math.ceil(h.openingCents / (h.mode === 'calendar rate cut' ? 100 : 10))) }),
});

interface PayoffHistory { interestOnly: boolean; openingCents: number }
interface PayoffResult {
  months: null | number;
  paysOff: boolean;
  remaining: null | number;
  rows: number;
  totalInterest: number;
}

oracleProperty<PayoffHistory, PayoffResult>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { months: TERM_LIMIT, paysOff: true, remaining: 0.01, rows: TERM_LIMIT, totalInterest: 0 } })),
      history: { constructed: 'one cent still unpaid' },
      law: GUARD,
      name: 'reports payoff with one cent of principal left',
    },
  ],
  check: (_h, observations, expected) => differs('payoff', GUARD, observations.find((o) => o.checkpoint === 'payoff')?.value, expected) ?? pass,
  driver: (h, observe) => {
    const annualInterestRateBps = h.interestOnly ? 1200 : 0;
    const paymentCents = h.interestOnly ? interestCents(h.openingCents, annualInterestRateBps) : Math.min(h.openingCents, 1);
    try {
      const { months, paysOff, schedule, totalInterest } = projectPayoff({
        annualInterestRateBps, balance: toAmount(h.openingCents), monthlyPayment: toAmount(paymentCents),
      });
      observe('payoff', { months, paysOff, remaining: schedule.at(-1)?.endingBalance ?? null, rows: schedule.length, totalInterest });
    } catch (error) {
      observe('payoff', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({ interestOnly: fc.boolean(), openingCents: fc.integer({ max: TERM_LIMIT + 10, min: 0 }) }),
    constructed: [
      { build: () => ({ interestOnly: false, openingCents: TERM_LIMIT }), enters: ['clears'], name: 'clears in the final supported month' },
      { build: () => ({ interestOnly: false, openingCents: TERM_LIMIT + 1 }), enters: ['still owes principal'], name: 'one cent still unpaid' },
      { build: () => ({ interestOnly: false, openingCents: 0 }), enters: ['already paid'], name: 'already paid debt has no schedule' },
      { build: () => ({ interestOnly: true, openingCents: 1000 }), enters: ['interest-only payment'], name: 'interest-only payment cannot clear principal' },
    ],
    fixedSeeds: [1, 2],
    runs: 10,
    states: ['already paid', 'clears', 'interest-only payment', 'still owes principal'],
  },
  id: 'a payoff projection clears its balance',
  law: {
    authority: 'payoff-projection.ts defines a zero ending balance and a 100-year horizon. The goal guide promises the projected date the debt is paid off.',
    limits: 'Fixed interest-only payments, a cleared debt, and zero-interest plans paid at one cent per month near the projection limit.',
    statement: 'For every debt in this scenario, the payoff projection reports payoff only when the balance reaches zero within the projection limit. A debt still owing principal has no payoff date and no completed schedule. A zero balance is already paid.',
  },
  model: ({ interestOnly, openingCents }) => {
    const paysOff = openingCents === 0 || (!interestOnly && openingCents <= TERM_LIMIT);
    return {
      months: paysOff ? openingCents : null,
      paysOff,
      remaining: paysOff && openingCents > 0 ? 0 : null,
      rows: paysOff ? openingCents : 0,
      totalInterest: 0,
    };
  },
  owns: ['src/services/loan/payoff-projection.ts#projectPayoff'],
  reached: ({ interestOnly, openingCents }) => {
    if (openingCents === 0) return ['already paid'];
    if (interestOnly) return ['interest-only payment'];
    return [openingCents > TERM_LIMIT ? 'still owes principal' : 'clears'];
  },
  work: { ratio: 1 },
});
