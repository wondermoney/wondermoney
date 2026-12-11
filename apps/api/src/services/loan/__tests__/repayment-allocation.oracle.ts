import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { estimateRepaymentAllocation } from '../loan-calculation.service';

interface History {
  balanceUnits: number;
  paidCents: number;
  scenario: Scenario;
  year: number;
}

type Scenario = 'early payment' | 'explicit opening' | 'long month' | 'no due day' | 'no payment date' | 'short month';

const RATE = 'interest uses the rate in force when the period began';
const REVIEW = 'a suggestion needs review if its principal cannot be saved';
const scenarios: Scenario[] = ['early payment', 'explicit opening', 'long month', 'no due day', 'no payment date', 'short month'];
const fixture = (scenario: Scenario, paidCents = 20_000): History => ({ balanceUnits: 10, paidCents, scenario, year: 2026 });

oracleProperty<History, ReturnType<typeof estimateRepaymentAllocation>>({
  calibrations: [{
    corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation'
      ? { ...item, value: { feeAmount: 0, interestAmount: 10, needsReview: false, negativeAmortization: false, principalAmount: 190, totalPaymentAmount: 200 } }
      : item),
    history: { constructed: 'February preserves the scheduled 31st in January' },
    law: RATE,
    name: 'looks up January 28 instead of the scheduled January 31',
  }, {
    corrupt: (trace) => trace.map((item) => item.checkpoint === 'needs review' ? { ...item, value: false } : item),
    history: { constructed: 'a payment covering interest exactly leaves no principal' },
    law: REVIEW,
    name: 'offers an interest-only split as ready to save',
  }],
  check: (_history, seen, expected) =>
    differs('needs review', REVIEW, seen.find((item) => item.checkpoint === 'needs review')?.value, expected.needsReview)
    ?? differs('allocation', RATE, seen.find((item) => item.checkpoint === 'allocation')?.value, expected)
    ?? pass,
  driver: ({ balanceUnits, paidCents, scenario, year }, observe) => {
    const februaryEnd = new Date(Date.UTC(year, 2, 0));
    const paymentDate = {
      'early payment': new Date(Date.UTC(year, 1, 26)),
      'explicit opening': februaryEnd,
      'long month': new Date(Date.UTC(year, 2, 31)),
      'no due day': februaryEnd,
      'no payment date': undefined,
      'short month': februaryEnd,
    }[scenario];
    try {
      const allocation = estimateRepaymentAllocation({
        annualInterestRateBps: 1200,
        outstandingPrincipal: balanceUnits * 100,
        paymentDate,
        paymentDayOfMonth: scenario === 'no due day' ? undefined : 31,
        periodOpeningDate: scenario === 'explicit opening' ? new Date(Date.UTC(year, 0, 30)) : undefined,
        ratePeriods: [{ annualInterestRateBps: 2400, effectiveDate: new Date(Date.UTC(year, 0, 31)) }],
        totalPaymentAmount: paidCents / 100,
      });
      observe('allocation', allocation);
      observe('needs review', allocation.needsReview);
    } catch (error) {
      observe('allocation', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      balanceUnits: fc.integer({ max: 1_000, min: 1 }),
      paidCents: fc.nat(300_000),
      scenario: fc.constantFrom(...scenarios),
      year: fc.integer({ max: 2200, min: 1900 }),
    }),
    constructed: [
      { build: () => fixture('short month'), enters: ['short month'], name: 'February preserves the scheduled 31st in January' },
      { build: () => fixture('long month'), enters: ['long month'], name: 'the previous scheduled date can be clamped as well' },
      { build: () => fixture('early payment'), enters: ['early payment'], name: 'a payment outside the due day uses its own date' },
      { build: () => fixture('no due day'), enters: ['no due day'], name: 'a date without a due day uses the posting day' },
      { build: () => fixture('no payment date'), enters: ['no payment date'], name: 'an undated payment uses the base rate' },
      { build: () => fixture('explicit opening'), enters: ['explicit opening'], name: 'the supplied opening date controls the rate' },
      { build: () => fixture('short month', 500), enters: ['short month'], name: 'a partial interest payment leaves no principal' },
      { build: () => fixture('short month', 2_000), enters: ['short month'], name: 'a payment covering interest exactly leaves no principal' },
      { build: () => fixture('short month', 102_001), enters: ['short month'], name: 'one cent above outstanding principal is allowed' },
      { build: () => fixture('short month', 102_002), enters: ['short month'], name: 'two cents above outstanding principal needs review' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: scenarios,
  },
  id: 'repayment allocation starts on the prior scheduled due date',
  law: {
    authority: 'Track Repayments uses the rate when the month began. The monthly schedule retains the contract due day across short months. The link schema requires positive principal and the write guard allows one cent above the outstanding principal.',
    limits: 'Monthly estimates with a rate change on January 31, including exact due dates, payments off schedule and explicit opening dates. The estimated interest is in whole currency units and payments can include cents.',
    statement: 'For a repayment on a scheduled due date, use the rate at the preceding due date. Use a supplied opening date when present, and keep the posting-date convention when the schedule does not identify a due date. Flag a split for review if principal is zero or exceeds the balance by more than one cent.',
  },
  model: ({ balanceUnits, paidCents, scenario }) => {
    const monthlyInterest = balanceUnits * (scenario === 'short month' || scenario === 'long month' ? 200 : 100);
    const principal = Math.max(0, paidCents - monthlyInterest);
    return {
      feeAmount: 0,
      interestAmount: Math.min(paidCents, monthlyInterest) / 100,
      needsReview: principal === 0 || principal > balanceUnits * 10_000 + 1,
      negativeAmortization: paidCents < monthlyInterest,
      principalAmount: principal / 100,
      totalPaymentAmount: paidCents / 100,
    };
  },
  owns: [
    'src/services/loan/loan-calculation.service.ts#estimateRepaymentAllocation',
    'src/services/loan/loan-calculation.service.ts#previousRepaymentDate',
  ],
  reached: ({ scenario }) => [scenario],
});
