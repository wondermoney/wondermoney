/**
 * This oracle owns the two limits the API puts on a loan repayment: no more principal than the loan owes
 * and no more in total than its transaction paid, give or take one cent. The promise is owed on
 * `assertPrincipalWithinOutstanding` and `assertAllocationWithinTransactionAmount`.
 *
 * ```ts
 * assertPrincipalWithinOutstanding(11.3, 11.29) // → undefined: one cent over passes
 * assertPrincipalWithinOutstanding(11.3001, 11.29) // → throws 'principalAmount exceeds outstanding principal'
 * const paid = repaymentPaymentMaximum({ originalAmount: -60, settlementAmount: -50, editedSettlementAmount: -40 }, 1)
 * assertAllocationWithinTransactionAmount(40.01, paid) // → undefined: the edited amount is the limit
 * assertAllocationWithinTransactionAmount(40.0101, paid) // → throws 'totalPaymentAmount exceeds transaction amount'
 * ```
 *
 * As doubles, `11.29 + 0.01` is a hair less than 11.3, so a plain comparison refuses the one cent the
 * rule allows.
 *
 * The law:
 *
 * - Inclusive cent. For every repayment, an amount at or below the limit plus one cent is accepted and
 *   any larger amount is rejected. `loan-repayment.test.ts` accepts that cent at both limits.
 *
 * The model compares integer ledger units. Histories ask for up to two cents more than the limit, a
 * ten-thousandth at a time.
 *
 * Limits. A transaction with no amount has a limit of zero, and so has one edited to zero.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

vi.mock('@app/app', () => ({ DI: {} }));
vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), warn: vi.fn() } }));

import { assertAllocationWithinTransactionAmount, assertPrincipalWithinOutstanding } from '@controller/loan';

import { repaymentPaymentMaximum } from '../loan-repayment-validity';

interface History {
  limit: number;
  overage: number;
  source: 'edited' | 'original' | 'settlement' | 'unknown';
}

interface Result {
  allocation: null | string;
  principal: null | string;
}

const INCLUSIVE_CENT = 'a repayment may exceed either limit by one cent';
const UNIT = 10_000;
const CENT = 100;
const PRINCIPAL_ERROR = 'principalAmount exceeds outstanding principal';
const ALLOCATION_ERROR = 'totalPaymentAmount exceeds transaction amount';

function errorFrom(operation: () => void): null | string {
  try {
    operation();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

oracleProperty<History, Result>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'repayment limit'
        ? { ...item, value: { allocation: ALLOCATION_ERROR, principal: PRINCIPAL_ERROR } }
        : item),
      history: { constructed: 'one cent above 11.29 is still allowed' },
      law: INCLUSIVE_CENT,
      name: 'rejects the exact allowed amount',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'repayment limit'
        ? { ...item, value: { allocation: null, principal: PRINCIPAL_ERROR } }
        : item),
      history: { constructed: 'the payment limit follows a saved reduction' },
      law: INCLUSIVE_CENT,
      name: 'accepts a repayment against the old settlement amount',
    },
  ],
  check: (_history, seen, expected) =>
    differs('repayment limit', INCLUSIVE_CENT, seen.find((item) => item.checkpoint === 'repayment limit')?.value, expected) ?? pass,
  driver: ({ limit, overage, source }, observe) => {
    const maximum = limit / UNIT;
    const requested = (limit + overage) / UNIT;
    const transaction = {
      editedSettlementAmount: source === 'edited' ? -maximum : undefined,
      originalAmount: source === 'original' ? -maximum : source === 'edited' ? -(maximum + 20) : undefined,
      settlementAmount: source === 'settlement' ? -maximum : source === 'edited' ? -(maximum + 10) : undefined,
    };
    observe('repayment limit', {
      allocation: errorFrom(() => { assertAllocationWithinTransactionAmount(requested, repaymentPaymentMaximum(transaction, 1)); }),
      principal: errorFrom(() => { assertPrincipalWithinOutstanding(requested, maximum); }),
    });
  },
  histories: {
    arbitrary: fc.record({
      limit: fc.nat(300_000_000),
      overage: fc.integer({ max: 200, min: 0 }),
      source: fc.constantFrom('edited', 'original', 'settlement', 'unknown'),
    }),
    constructed: [
      { build: () => ({ limit: 112_900, overage: 100, source: 'settlement' }), enters: ['within allowance'], name: 'one cent above 11.29 is still allowed' },
      { build: () => ({ limit: 112_900, overage: 99, source: 'original' }), enters: ['within allowance'], name: 'one ledger unit inside the tolerance is allowed' },
      { build: () => ({ limit: 112_900, overage: 101, source: 'settlement' }), enters: ['beyond allowance'], name: 'one ledger unit outside the tolerance is rejected' },
      { build: () => ({ limit: 400_000, overage: 101, source: 'edited' }), enters: ['beyond allowance'], name: 'the payment limit follows a saved reduction' },
      { build: () => ({ limit: 0, overage: 101, source: 'edited' }), enters: ['beyond allowance'], name: 'a saved zero still caps the payment in the amount guard' },
      { build: () => ({ limit: 1000, overage: 0, source: 'unknown' }), enters: ['within allowance'], name: 'the transaction guard needs an amount to allow larger repayments' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['beyond allowance', 'within allowance'],
  },
  id: 'repayment allocation limits include the exact allowed cent',
  law: {
    authority: 'loan-repayment.test.ts explicitly accepts the configured one-cent tolerance at both the outstanding-principal limit and the transaction-amount limit.',
    limits: 'Nonnegative principal and payment values at the four-decimal ledger scale, including a transaction read from its original amount or with no amount.',
    statement: 'For every repayment, accept an amount at or below the limit plus one cent and reject any larger amount.',
  },
  model: ({ limit, overage, source }) => ({
    allocation: (source === 'unknown' ? limit + overage : overage) > CENT ? ALLOCATION_ERROR : null,
    principal: overage > CENT ? PRINCIPAL_ERROR : null,
  }),
  owns: ['src/services/loan/loan-calculation.service.ts#exceedsRepaymentLimit'],
  reached: ({ overage }) => [overage > CENT ? 'beyond allowance' : 'within allowance'],
});
