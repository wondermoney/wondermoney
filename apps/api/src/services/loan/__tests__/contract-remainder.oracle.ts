import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { buildLoanProjection } from '../loan-projection.service';
import { LoanAmortizationMethod } from '../loan-types';

interface History {
  day: 14 | 15 | 16;
  month: number;
  rateUnits: number;
  repaymentUnits: number;
  term: number;
}

interface Remainder {
  contractInterest: number;
  contractMonths: number;
  nextPayoff: null | string;
}

const REMAINING = 'the contract remainder starts with the first due instalment on or after today';
const date = (month: number, day = 15) => new Date(Date.UTC(2024, month, day));
const asDay = (month: number) => date(month).toISOString().slice(0, 10);
const loan = (fields: Partial<History> = {}): History => ({
  day: 16, month: 10, rateUnits: 10, repaymentUnits: 20, term: 11, ...fields,
});

oracleProperty<History, Remainder>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'contract remainder'
        ? { ...item, value: { contractInterest: 2, contractMonths: 1, nextPayoff: asDay(11) } }
        : item),
      history: { constructed: 'the day after maturity has no contract instalment left' },
      law: REMAINING,
      name: 'includes the last contract instalment after maturity',
    },
  ],
  check: (_history, seen, expected) =>
    differs('contract remainder', REMAINING, seen.find((item) => item.checkpoint === 'contract remainder')?.value, expected) ?? pass,
  driver: ({ day, month, rateUnits, repaymentUnits, term }, observe) => {
    try {
      const now = date(month, day);
      const projection = buildLoanProjection({
        amortizationMethod: LoanAmortizationMethod.CONSTANT_PRINCIPAL,
        annualInterestRateBps: rateUnits * 120,
        extraPayment: 0,
        firstPaymentDate: date(0),
        frequency: 'monthly',
        now,
        originalPrincipal: term * repaymentUnits * 10,
        outstandingPrincipal: 1,
        startDate: now,
        termMonths: term,
      });
      observe('contract remainder', {
        contractInterest: projection.contractInterest,
        contractMonths: projection.contractMonths,
        nextPayoff: projection.payoffDate,
      });
    } catch (error) {
      observe('contract remainder', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      day: fc.constantFrom(14, 15, 16),
      month: fc.integer({ max: 26, min: -1 }),
      rateUnits: fc.nat(20),
      repaymentUnits: fc.integer({ max: 100, min: 1 }),
      term: fc.integer({ max: 24, min: 1 }),
    }),
    constructed: [
      { build: () => loan(), enters: ['past maturity'], name: 'the day after maturity has no contract instalment left' },
      { build: () => loan({ day: 15 }), enters: ['on maturity'], name: 'the final instalment is still due on maturity day' },
      { build: () => loan({ day: 16, month: 4 }), enters: ['before maturity'], name: 'a passed mid-term instalment leaves the future instalments and their interest' },
      { build: () => loan({ day: 16, month: -1 }), enters: ['before maturity'], name: 'all contract instalments remain before the first payment' },
      { build: () => loan({ month: 13 }), enters: ['past maturity'], name: 'an overdue balance still projects on the next payment date' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['before maturity', 'on maturity', 'past maturity'],
  },
  id: 'loan projection reports only upcoming contract instalments',
  law: {
    authority: 'LoanProjection describes contractMonths and contractInterest as instalments and interest from the next instalment to maturity. buildLoanProjection documents projecting an overdue balance from the next monthly payment date.',
    limits: 'Monthly constant-principal contracts with the 15th as the payment day, constant integer basis points, and a projected balance small enough to clear at the next payment.',
    statement: 'For every projection, report remaining contract instalments and interest due today or later. Once maturity has passed, a balance can still pay off on the next payment date.',
  },
  model: ({ day, month, rateUnits, repaymentUnits, term }) => {
    const nextContract = Math.max(0, month + Number(day > 15));
    const remaining = Math.max(0, term - nextContract);
    const interestCents = rateUnits * repaymentUnits * remaining * (remaining + 1) / 2;
    return {
      contractInterest: interestCents / 100,
      contractMonths: remaining,
      nextPayoff: asDay(remaining > 0 ? nextContract : month + Number(day > 15)),
    };
  },
  owns: ['src/services/loan/amortization-schedule.ts#remainingAmortization'],
  reached: ({ day, month, term }) => [
    month > term - 1 || (month === term - 1 && day > 15)
      ? 'past maturity'
      : month === term - 1 && day === 15 ? 'on maturity' : 'before maturity',
  ],
});
