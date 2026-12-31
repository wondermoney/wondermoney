/**
 * This oracle owns the two checks a loan repayment form makes before it saves: whether an amount is
 * over its limit, and whether principal, interest and fees add up to the payment. It owns
 * `exceedsRepaymentAmountLimit`, `repaymentComponentsMatchTotal` and their helpers in
 * `lib/loan-repayment/index.ts`.
 *
 * ```ts
 * exceedsRepaymentAmountLimit(11.3, 11.29)    // → false: one cent over is allowed
 * exceedsRepaymentAmountLimit(11.3001, 11.29) // → true: any more is not
 * const interest = { interestAmount: 0.005, feeAmount: 0 }
 * repaymentComponentsMatchTotal({ ...interest, principalAmount: 10, totalPaymentAmount: 10 }) // → true: 10.005 is 10.00
 * repaymentComponentsMatchTotal({ ...interest, principalAmount: 10.01, totalPaymentAmount: 10.02 }) // → true: 10.015 is 10.02
 * repaymentComponentsMatchTotal({ ...interest, principalAmount: 10.01, totalPaymentAmount: 10.01 }) // → false
 * ```
 *
 * As doubles, `11.3 - 11.29` is a hair more than 0.01, so a plain comparison refuses the one cent the
 * API accepts. A half cent goes to the even cent, so 10.005 rounds down and 10.015 rounds up, and
 * -10.015 rounds to -10.02.
 *
 * The laws:
 *
 * - Inclusive cent. For every repayment amount and limit, the amount exceeds the limit only when it is
 *   more than one cent above it. The API's repayment-limit oracle
 *   (`repayment-limits.oracle.ts` in `apps/api`) states the same cent. A form that breaks this refuses
 *   a payment the API takes, or sends one the API refuses.
 * - Same rounded cent. For every repayment, the components match the total when their exact sum and the
 *   total round half-even to the same cent. The sum rounds once, after the addition: 10.004, 0.004 and
 *   0.004 make 10.012, which matches 10.01. The API's repayment validator and money utility state this
 *   exact addition and rounding.
 *
 * The model adds and compares with big.js decimals, never doubles. Histories mix amounts of any
 * size, up to 1e21 and on both signs, with decimals of up to eight places. Constructed ones reach the
 * exact cent, half cents on even, odd and negative cents, amounts that print with an exponent
 * (`1e-7`), large components that cancel out, and one cent at the top of the ledger's range. The
 * driver records both answers.
 *
 * Limits. Finite amounts as JSON carries them, so a number means its shortest decimal text. The form
 * schemas check that an amount is positive.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import Big from 'big.js';
import fc from 'fast-check';

import { exceedsRepaymentAmountLimit, repaymentComponentsMatchTotal } from '../lib/loan-repayment';

interface History {
  amount: number;
  feeAmount: number;
  interestAmount: number;
  limit: number;
  principalAmount: number;
  totalPaymentAmount: number;
}

interface Result {
  exceedsLimit: boolean;
  matchesTotal: boolean;
}

const LIMIT = 'the limit includes exactly one additional cent';
const TOTAL = 'the component sum and total must round half-even to the same cent';
const fixture = (fields: Partial<History> = {}): History => ({
  amount: 11.30, feeAmount: 0, interestAmount: 0.005, limit: 11.29, principalAmount: 10, totalPaymentAmount: 10, ...fields,
});
const amount = fc.oneof(
  fc.double({ min: -1e21, max: 1e21, noNaN: true }),
  fc.tuple(fc.integer({ min: -900_000_000_000, max: 900_000_000_000 }), fc.integer({ min: 0, max: 8 }))
    .map(([whole, places]) => Number(`${whole}e-${places}`)),
);

oracleProperty<History, Result>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'exceeds limit' ? { ...item, value: true } : item),
      history: { constructed: 'the exact one-cent allowance is accepted' },
      law: LIMIT,
      name: 'rejects the exact allowed cent',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'matches total' ? { ...item, value: true } : item),
      history: { constructed: 'a one-cent mismatch is rejected' },
      law: TOTAL,
      name: 'accepts a mismatched cent',
    },
  ],
  check: (_history, seen, expected) =>
    differs('exceeds limit', LIMIT, seen.find((item) => item.checkpoint === 'exceeds limit')?.value, expected.exceedsLimit)
    ?? differs('matches total', TOTAL, seen.find((item) => item.checkpoint === 'matches total')?.value, expected.matchesTotal)
    ?? pass,
  driver: (history, observe) => {
    try {
      observe('exceeds limit', exceedsRepaymentAmountLimit(history.amount, history.limit));
      observe('matches total', repaymentComponentsMatchTotal(history));
    } catch (error) {
      observe('validation error', String(error));
    }
  },
  histories: {
    arbitrary: fc.record({
      amount,
      feeAmount: amount,
      interestAmount: amount,
      limit: amount,
      principalAmount: amount,
      totalPaymentAmount: amount,
    }),
    constructed: [
      { build: () => fixture(), enters: ['exact allowance'], name: 'the exact one-cent allowance is accepted' },
      { build: () => fixture({ amount: 11.3001 }), enters: [], name: 'a fractional cent above the allowance is rejected' },
      { build: () => fixture({ principalAmount: 10.43, interestAmount: 0, totalPaymentAmount: 10.44 }), enters: [], name: 'a one-cent mismatch is rejected' },
      { build: () => fixture({ totalPaymentAmount: 10.01 }), enters: ['fractional components'], name: 'an even half-cent rounds down' },
      { build: () => fixture({ principalAmount: 10.01, totalPaymentAmount: 10.02 }), enters: ['fractional components'], name: 'an odd half-cent rounds up' },
      { build: () => fixture({ principalAmount: -10.01, interestAmount: -0.005, totalPaymentAmount: -10.02 }), enters: ['fractional components'], name: 'negative half-cents round symmetrically' },
      { build: () => fixture({ feeAmount: 1e-7, totalPaymentAmount: 10.01 }), enters: ['fractional components'], name: 'a sub-cent amount expressed with an exponent changes the rounded sum' },
      { build: () => fixture({ amount: 0.01, limit: -1e-7 }), enters: [], name: 'the allowance preserves a limit expressed with an exponent' },
      { build: () => fixture({ principalAmount: 1e21, interestAmount: 1.01, feeAmount: -1e21, totalPaymentAmount: 1.01 }), enters: [], name: 'large opposite components cancel exactly' },
      { build: () => fixture({ principalAmount: 80_000_000_000_000, interestAmount: 0.01, totalPaymentAmount: 80_000_000_000_000.02 }), enters: [], name: 'a cent remains distinct at the top of the ledger range' },
      { build: () => fixture({ principalAmount: 10.004, interestAmount: 0.004, feeAmount: 0.004, totalPaymentAmount: 10.01 }), enters: ['fractional components'], name: 'components are rounded after addition' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['exact allowance', 'fractional components'],
  },
  id: 'repayment validation uses the same cent boundaries as the API',
  law: {
    authority: 'The loan API repayment-limit Oracle specifies the inclusive cent. The repayment validator and money utility specify exact addition and half-even rounding to the display scale.',
    limits: 'Finite decimal amounts as represented on the wire, including fractions of a cent and exponent notation. The form schemas validate positivity separately.',
    statement: 'For every repayment, the limit includes exactly one additional cent, and the sum of its components and its total must round half-even to the same cent.',
  },
  model: (history) => ({
    exceedsLimit: new Big(history.amount).gt(new Big(history.limit).plus('0.01')),
    matchesTotal: new Big(history.principalAmount).plus(history.interestAmount).plus(history.feeAmount).round(2, Big.roundHalfEven)
      .eq(new Big(history.totalPaymentAmount).round(2, Big.roundHalfEven)),
  }),
  owns: [
    'lib/loan-repayment/index.ts#asDecimal',
    'lib/loan-repayment/index.ts#exceedsRepaymentAmountLimit',
    'lib/loan-repayment/index.ts#inUnits',
    'lib/loan-repayment/index.ts#repaymentComponentsMatchTotal',
    'lib/loan-repayment/index.ts#roundedCents',
  ],
  reached: (history) => [
    ...(new Big(history.amount).minus(history.limit).eq('0.01') ? ['exact allowance'] : []),
    ...([history.principalAmount, history.interestAmount, history.feeAmount].some((component) => !new Big(component).times(100).mod(1).eq(0)) ? ['fractional components'] : []),
  ],
});
