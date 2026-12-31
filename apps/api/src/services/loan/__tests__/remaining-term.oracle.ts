/**
 * This oracle owns how many monthly payments a loan has left, as `calculateRemainingTermMonths`
 * estimates it from the balance, the rate and the regular payment.
 *
 * ```ts
 * const loan = { annualInterestRateBps: 0, outstandingPrincipal: 6212.09, regularPaymentAmount: 200.39 }
 * calculateRemainingTermMonths(loan) // → 31: exactly 31 payments
 * calculateRemainingTermMonths({ ...loan, outstandingPrincipal: 6212.0901 }) // → 32
 * const withInterest = { annualInterestRateBps: 240, outstandingPrincipal: 40040, regularPaymentAmount: 20080.08 }
 * calculateRemainingTermMonths(withInterest) // → 2
 * calculateRemainingTermMonths({ ...withInterest, regularPaymentAmount: 80.08 }) // → null: it only pays the interest
 * calculateRemainingTermMonths({ ...withInterest, outstandingPrincipal: 0 }) // → 0
 * calculateRemainingTermMonths({ ...loan, outstandingPrincipal: 0, regularPaymentAmount: 0 }) // → null: no payment
 * ```
 *
 * The annuity formula reaches an exact payoff through logarithms, so a double lands a hair to either
 * side: it gives 2.0000000000000178 for the loan that two payments clear, and rounding up says 3.
 *
 * The laws:
 *
 * - The last payment counts once. With a regular payment, a paid balance needs zero additional payments, and
 *   for every other estimate that pays off the result is the first month in which the balance is zero or
 *   below. The function's own comment defines it.
 * - No estimate. Without a regular payment, even for a paid balance, or with one at or below the monthly
 *   interest on a balance that is still owed, the result is null.
 *
 * The model pays the loan month by month in integers and never takes a logarithm. Histories sit on, one
 * ledger unit above and one below an exact payoff, up to about 1,500 payments.
 *
 * Limits. Interest is not rounded to cents, as in the annuity estimate, so a real schedule can differ.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { calculateRemainingTermMonths } from '../loan-calculation.service';

interface Loan {
  payment: number;
  principal: number;
  rate: number;
}

const TERM = 'the estimate counts the last monthly payment once';
const RATE_DENOMINATOR = 120_000n;
const opening = { payment: 2_003_900, principal: 62_120_900, rate: 0 };
const twoPayments = { payment: 200_800_800, principal: 400_400_000, rate: 240 };
const veryLongTerm = { payment: 1_000_000_000_000, principal: 1_490_657_768_407_105, rate: 1 };
const veryLongTermWithShortfall = { ...veryLongTerm, principal: veryLongTerm.principal + 1 };

function reference({ payment, principal, rate }: Loan): null | number {
  if (payment === 0) return null;
  const interestFactor = RATE_DENOMINATOR + BigInt(rate);
  let balance = BigInt(principal);
  let scale = 1n;
  const monthlyPayment = BigInt(payment) * RATE_DENOMINATOR;
  if (principal < 0) return 0;
  // The balance repeats or grows if the first payment fails to reduce it.
  if (balance * interestFactor - monthlyPayment >= balance * RATE_DENOMINATOR) return null;
  let months = 0;
  while (balance > 0n) {
    balance = balance * interestFactor - monthlyPayment * scale;
    scale *= RATE_DENOMINATOR;
    months++;
  }
  return months;
}

oracleProperty<Loan, null | number>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'remaining months' ? { ...item, value: 32 } : item),
      history: { constructed: '31 exact zero-rate payments' },
      law: TERM,
      name: 'adds a payment month after the balance reaches zero',
    },
  ],
  check: (_loan, seen, expected) =>
    differs('remaining months', TERM, seen.find((item) => item.checkpoint === 'remaining months')?.value, expected) ?? pass,
  driver: ({ payment, principal, rate }, observe) => {
    try {
      observe('remaining months', calculateRemainingTermMonths({
        annualInterestRateBps: rate,
        outstandingPrincipal: principal / 10_000,
        regularPaymentAmount: payment / 10_000,
      }));
    } catch (error) {
      observe('remaining months', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.oneof(fc.record({
      payment: fc.nat(2_000_000_000_000_000),
      principal: fc.integer({ max: 3_000_000_000_000_000, min: -10_000_000 }),
      rate: fc.nat(10_000),
    }).filter(({ payment, principal, rate }) => {
      const firstReduction = BigInt(payment) * RATE_DENOMINATOR - BigInt(principal) * BigInt(rate);
      return firstReduction <= 0n || firstReduction * 1000n >= BigInt(principal) * RATE_DENOMINATOR;
    }), fc.constantFrom(veryLongTerm, veryLongTermWithShortfall)),
    constructed: [
      { build: () => opening, enters: ['zero rate'], name: '31 exact zero-rate payments' },
      { build: () => ({ ...opening, principal: opening.principal + 1 }), enters: ['zero rate'], name: 'a fraction of a final payment needs another month' },
      { build: () => ({ ...opening, principal: opening.principal - 1 }), enters: ['zero rate'], name: 'the balance can clear just below a whole-payment boundary' },
      { build: () => twoPayments, enters: ['positive rate'], name: 'two exact interest-bearing payments' },
      { build: () => ({ payment: 18_653_832, principal: 36_324_000, rate: 2160 }), enters: ['positive rate'], name: 'the logarithm lands above two exact payments' },
      { build: () => ({ payment: 120_001, principal: 120_000, rate: 1 }), enters: ['positive rate'], name: 'fixed-precision powers can fall just short of an exact payoff' },
      { build: () => ({ payment: 144_002_880_015, principal: 432_001_440_001, rate: 1 }), enters: ['positive rate'], name: 'a shortfall can be smaller than the uncertainty in the growth factors' },
      { build: () => ({ payment: twoPayments.payment * 5_000_000, principal: twoPayments.principal * 5_000_000 + 1, rate: twoPayments.rate }), enters: ['positive rate'], name: 'a shortfall can be smaller than the uncertainty in the logarithm' },
      { build: () => ({ ...twoPayments, principal: twoPayments.principal + 1 }), enters: ['positive rate'], name: 'one ledger unit above an exact interest-bearing payoff needs another payment' },
      { build: () => ({ ...twoPayments, principal: twoPayments.principal - 1 }), enters: ['positive rate'], name: 'one ledger unit below the boundary clears at the earlier date' },
      { build: () => ({ payment: 72_000, principal: 24_000_000, rate: 360 }), enters: ['no payoff'], name: 'a payment matches the interest exactly' },
      { build: () => ({ payment: 71_999, principal: 24_000_000, rate: 360 }), enters: ['no payoff'], name: 'a payment falls just short of interest' },
      { build: () => ({ payment: 0, principal: 500_000, rate: 0 }), enters: ['no payoff'], name: 'zero payments leave a positive balance outstanding' },
      { build: () => ({ payment: 0, principal: 0, rate: 0 }), enters: ['no payoff'], name: 'without a payment a paid balance has no estimate either' },
      { build: () => ({ payment: 40_000, principal: 0, rate: 420 }), enters: ['positive rate'], name: 'a zero balance needs no payments' },
      { build: () => ({ payment: 500_000, principal: -2_000_000, rate: 120 }), enters: ['positive rate'], name: 'an overpaid balance needs no payments' },
      { build: () => ({ payment: 7_421_800, principal: 1_683_823_300, rate: 360 }), enters: ['positive rate'], name: 'a payoff estimate can run beyond the contract' },
      { build: () => veryLongTerm, enters: ['positive rate'], name: 'an uncapped estimate just below 1500 payments' },
      { build: () => veryLongTermWithShortfall, enters: ['positive rate'], name: 'an uncapped estimate just above 1500 payments' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['no payoff', 'positive rate', 'zero rate'],
  },
  id: 'loan remaining months respect exact payment boundaries',
  law: {
    authority: 'calculateRemainingTermMonths defines the uncapped fixed-rate annuity estimate, with the final partial payment counted as one month. loan-calculation.service.test.ts covers zero interest, negative amortization and a term longer than the contract.',
    limits: 'Outstanding principal and nonnegative payment at four decimal places, integer annual basis points, fixed monthly rate and unrounded interest as in the annuity estimate.',
    statement: 'Without a regular payment there is no estimate, not even for a paid balance. With one, a paid balance needs zero additional payments. For every other fixed-rate estimate that pays off, return the first payment month in which the outstanding balance is zero or below. A payment at or below the monthly interest on a balance that is still owed yields no estimate.',
  },
  model: reference,
  owns: ['src/services/loan/loan-calculation.service.ts#calculateRemainingTermMonths'],
  reached: ({ payment, principal, rate }) => [
    payment === 0 || BigInt(payment) * RATE_DENOMINATOR <= BigInt(principal) * BigInt(rate) ? 'no payoff' : rate === 0 ? 'zero rate' : 'positive rate',
  ],
  work: { ratio: 1 },
});
