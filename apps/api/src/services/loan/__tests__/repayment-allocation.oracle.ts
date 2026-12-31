/**
 * This oracle owns the suggested split of a loan payment into interest and principal, and whether a
 * person has to review it: what `estimateRepaymentAllocation` returns.
 *
 * ```ts
 * const loan = { annualInterestRateBps: 1200, outstandingPrincipal: 1000, paymentDate: new Date('2026-02-28'),
 *   ratePeriods: [{ annualInterestRateBps: 2400, effectiveDate: new Date('2026-01-31') }] }
 * const due31 = { ...loan, paymentDayOfMonth: 31 }
 * estimateRepaymentAllocation({ ...due31, totalPaymentAmount: 200 }).interestAmount // → 20: since 31 January, at 24%
 * estimateRepaymentAllocation({ ...loan, totalPaymentAmount: 200 }).interestAmount // → 10: since 28 January, at 12%
 * estimateRepaymentAllocation({ ...due31, totalPaymentAmount: 5 }).principalAmount // → 0: all of it is interest
 * estimateRepaymentAllocation({ ...due31, totalPaymentAmount: 5 }).needsReview // → true
 * estimateRepaymentAllocation({ ...due31, totalPaymentAmount: 1020.01 }).needsReview // → false: one cent too much
 * estimateRepaymentAllocation({ ...due31, totalPaymentAmount: 1020.0101 }).needsReview // → true
 * ```
 *
 * A loan due on the 31st is paid on 28 February, and its month began on 31 January. One month back from
 * the payment is 28 January, which misses a rate that changed on the 31st.
 *
 * The law:
 *
 * - Rate at the previous due date, exact remainder. For a repayment on a scheduled due date, the rate is
 *   the one at the preceding due date; a supplied opening date comes first, and off schedule the posting
 *   date decides. Interest on positive principal is capped at the payment, the exact residual is
 *   principal, and a split needs review if its principal is zero or more than one cent over the balance.
 *   "Track Repayments" uses the rate when the month began, and the link schema requires the parts to add up.
 *
 * The driver also passes each split to `validateRepaymentAllocation`, which must accept it.
 *
 * Limits. One rate change, on 31 January, and balances in whole currency units. A payment without a date
 * uses the base rate.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { estimateRepaymentAllocation, validateRepaymentAllocation } from '../loan-calculation.service';

interface History {
  balance: number;
  paidUnits: number;
  scenario: Scenario;
  year: number;
}

type Scenario = 'early payment' | 'explicit opening' | 'long month' | 'no due day' | 'no payment date' | 'short month';

const RATE = 'interest uses the rate in force when the period began';
const REVIEW = 'a suggestion needs review if its principal cannot be saved';
const TOTAL = 'the suggested parts reconcile to the original payment';
const UNIT = 10_000;
const scenarios: Scenario[] = ['early payment', 'explicit opening', 'long month', 'no due day', 'no payment date', 'short month'];
const fixture = (scenario: Scenario, paidUnits = 200 * UNIT, balance = 1000): History => ({ balance, paidUnits, scenario, year: 2026 });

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
  }, {
    corrupt: (trace) => trace.map((item) => item.checkpoint === 'parts reconcile' ? { ...item, value: false } : item),
    history: { constructed: 'the principal keeps a fractional cent' },
    law: TOTAL,
    name: 'rounds the residual before checking the payment total',
  }],
  check: (_history, seen, expected) =>
    differs('parts reconcile', TOTAL, seen.find((item) => item.checkpoint === 'parts reconcile')?.value, true)
    ?? differs('needs review', REVIEW, seen.find((item) => item.checkpoint === 'needs review')?.value, expected.needsReview)
    ?? differs('allocation', RATE, seen.find((item) => item.checkpoint === 'allocation')?.value, expected)
    ?? pass,
  driver: ({ balance, paidUnits, scenario, year }, observe) => {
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
        outstandingPrincipal: balance,
        paymentDate,
        paymentDayOfMonth: scenario === 'no due day' ? undefined : 31,
        periodOpeningDate: scenario === 'explicit opening' ? new Date(Date.UTC(year, 0, 30)) : undefined,
        ratePeriods: [{ annualInterestRateBps: 2400, effectiveDate: new Date(Date.UTC(year, 0, 31)) }],
        totalPaymentAmount: paidUnits / UNIT,
      });
      observe('allocation', allocation);
      observe('needs review', allocation.needsReview);
      observe('parts reconcile', validateRepaymentAllocation(allocation).valid);
    } catch (error) {
      observe('allocation', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      balance: fc.integer({ max: 100_000, min: -100_000 }),
      paidUnits: fc.nat(30_000_000),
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
      { build: () => fixture('short month', 5 * UNIT), enters: ['short month'], name: 'a partial interest payment leaves no principal' },
      { build: () => fixture('short month', 20 * UNIT), enters: ['short month'], name: 'a payment covering interest exactly leaves no principal' },
      { build: () => fixture('short month', 1020 * UNIT + 100), enters: ['short month'], name: 'one cent above outstanding principal is allowed' },
      { build: () => fixture('short month', 1020 * UNIT + 101), enters: ['short month', 'fractional payment'], name: 'a fraction beyond the one-cent allowance needs review' },
      { build: () => fixture('no due day', 100_050, 101), enters: ['no due day', 'fractional payment'], name: 'the principal keeps a fractional cent' },
      { build: () => fixture('no due day', 10_101, 101), enters: ['no due day', 'fractional payment'], name: 'a tiny positive principal remains payable' },
      { build: () => fixture('no due day', 10_099, 101), enters: ['no due day', 'fractional payment'], name: 'a payment just below interest caps the interest' },
      { build: () => fixture('short month', 100_050, -101), enters: ['short month', 'fractional payment', 'credit balance'], name: 'a credit balance produces zero estimated interest' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: [...scenarios, 'fractional payment', 'credit balance'],
  },
  id: 'repayment allocation starts on the prior scheduled due date',
  law: {
    authority: 'Track Repayments uses the rate when the month began. Loan repayments store amounts to four decimals and the link schema requires the parts to reconcile, with nonnegative interest and positive principal. The write guard allows one cent above the outstanding principal.',
    limits: 'Monthly estimates with a rate change on January 31, including exact due dates, payments off schedule and explicit opening dates. Balances are whole currency units and payments can use all four ledger decimals.',
    statement: 'For a repayment on a scheduled due date, use the rate at the preceding due date. Use a supplied opening date when present, and keep the posting-date convention when the schedule does not identify a due date. Charge interest on positive principal, cap it at the payment, and assign the exact residual to principal. Flag a split for review if principal is zero or exceeds the balance by more than one cent.',
  },
  model: ({ balance, paidUnits, scenario }) => {
    const monthlyInterest = Math.max(0, balance) * (scenario === 'short month' || scenario === 'long month' ? 200 : 100);
    const principal = Math.max(0, paidUnits - monthlyInterest);
    return {
      feeAmount: 0,
      interestAmount: Math.min(paidUnits, monthlyInterest) / UNIT,
      needsReview: principal === 0 || principal > balance * UNIT + 100,
      negativeAmortization: paidUnits < monthlyInterest,
      principalAmount: principal / UNIT,
      totalPaymentAmount: paidUnits / UNIT,
    };
  },
  owns: [
    'src/services/loan/loan-calculation.service.ts#estimateRepaymentAllocation',
    'src/services/loan/loan-calculation.service.ts#previousRepaymentDate',
  ],
  reached: ({ balance, paidUnits, scenario }) => [
    scenario,
    ...(paidUnits % 100 !== 0 ? ['fractional payment'] : []),
    ...(balance < 0 ? ['credit balance'] : []),
  ],
});
