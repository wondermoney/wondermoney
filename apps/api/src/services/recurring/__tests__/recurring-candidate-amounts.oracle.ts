/**
 * This oracle owns the amounts of a detected recurring charge: the last, average and expected amounts on
 * each candidate from `buildRecurringCandidatesFromTransactions`.
 *
 * ```ts
 * const charges = (...amounts) => amounts.map((amount, month) => ({ description: 'Monthly expense',
 *   settlementAmount: -amount, transactionDate: new Date(Date.UTC(2026, month, 5)), transactionKey: month + 1 }))
 * const options = { referenceDate: new Date('2026-04-06') }
 * buildRecurringCandidatesFromTransactions(charges(10.045, 10.045, 10.045), options)[0].averageAmount // → 10.045
 * buildRecurringCandidatesFromTransactions(charges(20, 20.0001, 20, 20.0001), options)[0].averageAmount // → 20: a tie
 * const changed = charges(20.0011, 19.9991, 20.0001), variable = charges(30.0007, 10, 20)
 * buildRecurringCandidatesFromTransactions(changed, options)[0].expectedAmount // → 20.0001: the latest
 * buildRecurringCandidatesFromTransactions(variable, options)[0].expectedAmount // → undefined
 * buildRecurringCandidatesFromTransactions(variable, options)[0].expectedAmountMax // → 30.0007
 * ```
 *
 * Detected recurring candidates store charge magnitudes to the four decimals of RecurringSeries.
 * The latest occurrence supplies the expected fixed amount and the last amount. Variable bills
 * report the range of their occurrences. Both report the average rounded once, half to even,
 * under the exact-money rule in utils/money.ts.
 *
 * The law:
 *
 * - Four decimals kept. For every valid monthly expense history in this scenario, detection returns a
 *   candidate whose last amount is the exact latest charge. A fixed series expects that amount, a variable
 *   one reports its smallest and largest charge, and both report the exact mean rounded once to four
 *   decimals, half to even.
 *
 * Generated monthly histories are fixed or deliberately variable. The model calculates in
 * integer ten-thousandths and predicts the amount fields on the returned candidate. A valid
 * history must return a candidate.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

vi.mock('@app/app', () => ({ DI: {} }));

import { buildRecurringCandidatesFromTransactions } from '../recurring-detection.service';
import { RecurringAmountType } from '../recurring-types';

type AmountPattern = 'average rounds down at a tie' | 'average rounds up at a tie' | 'constant charge' | 'fixed changes' | 'variable bill';
interface Amounts {
  amountType: RecurringAmountType;
  averageAmount: number;
  expectedAmount?: number;
  expectedAmountMax?: number;
  expectedAmountMin?: number;
  lastAmount: number;
}
interface History { baseUnits: number; pattern: AmountPattern; reverse: boolean }

const STORED_PRECISION = 'recurring candidates preserve precision at four decimals';
const PATTERNS: AmountPattern[] = ['constant charge', 'fixed changes', 'variable bill', 'average rounds down at a tie', 'average rounds up at a tie'];
const toAmount = (units: number) => units / 10_000;

function chargesOf({ baseUnits, pattern }: History): number[] {
  const even = 2 * Math.floor(baseUnits / 2);
  switch (pattern) {
    case 'average rounds down at a tie': return [even, even + 1, even, even + 1];
    case 'average rounds up at a tie': return [even + 1, even + 2, even + 1, even + 2];
    case 'constant charge': return [baseUnits, baseUnits, baseUnits];
    case 'fixed changes': return [baseUnits + 11, baseUnits - 9, baseUnits + 1];
    case 'variable bill': return [3 * baseUnits + 7, baseUnits, 2 * baseUnits];
  }
}

function roundedMean(units: number[]): number {
  const sum = units.reduce((a, b) => a + b, 0);
  const quotient = Math.floor(sum / units.length);
  const twiceRemainder = 2 * (sum % units.length);
  return quotient + Number(twiceRemainder > units.length || (twiceRemainder === units.length && quotient % 2 === 1));
}

oracleProperty<History, Amounts>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { ...Object(o.value), averageAmount: 10.04, expectedAmount: 10.05, lastAmount: 10.04 } })),
      history: { constructed: 'constant charge' },
      law: STORED_PRECISION,
      name: 'the same charge has different reported amounts after cent rounding',
    },
  ],
  check: (_h, observations, expected) =>
    differs('candidate amounts', STORED_PRECISION, observations.find((o) => o.checkpoint === 'candidate amounts')?.value, expected) ?? pass,
  driver: (h, observe) => {
    const transactions = chargesOf(h).map((units, month) => ({
      description: 'Monthly expense',
      settlementAmount: -toAmount(units),
      transactionDate: new Date(Date.UTC(2026, month, 5)),
      transactionKey: month + 1,
    }));
    if (h.reverse) transactions.reverse();
    try {
      const [candidate] = buildRecurringCandidatesFromTransactions(transactions, { referenceDate: new Date('2026-04-06') });
      if (!candidate) {
        observe('candidate amounts', null);
        return;
      }
      const { amountType, averageAmount, expectedAmount, expectedAmountMax, expectedAmountMin, lastAmount } = candidate;
      observe('candidate amounts', { amountType, averageAmount, expectedAmount, expectedAmountMax, expectedAmountMin, lastAmount });
    } catch (error) {
      observe('candidate amounts', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      baseUnits: fc.integer({ max: 5_000_000, min: 100_000 }),
      pattern: fc.constantFrom(...PATTERNS),
      reverse: fc.boolean(),
    }),
    constructed: PATTERNS.map((pattern) => ({
      build: (h: History): History => ({ ...h, baseUnits: pattern === 'constant charge' ? 100_450 : h.baseUnits, pattern, reverse: true }),
      enters: [pattern],
      name: pattern,
    })),
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: PATTERNS,
  },
  id: 'recurring candidates preserve precision at four decimals',
  law: {
    authority: 'RecurringSeries columns are numeric(18,4). utils/money.ts: money operations use exact decimal arithmetic and round once at the target column scale, half to even. recurring-detection.service.test.ts: keeps latest fixed amount behavior and builds a variable bill candidate.',
    limits: 'One merchant, one account and currency, three or four genuine monthly expenses. Amount types have a clear fixed or variable pattern away from the classification tolerance.',
    statement: 'For every valid monthly expense history in this scenario, detection returns a candidate whose last amount is the exact latest charge magnitude at four decimals. A fixed series expects that amount, a variable series reports the smallest and largest charge, and both report the exact mean rounded once to four decimals, half to even.',
  },
  model: (h) => {
    const charges = chargesOf(h);
    const lastAmount = toAmount(charges.at(-1) ?? 0);
    const variable = h.pattern === 'variable bill';
    return {
      amountType: variable ? RecurringAmountType.variable : RecurringAmountType.fixed,
      averageAmount: toAmount(roundedMean(charges)),
      expectedAmount: variable ? undefined : lastAmount,
      expectedAmountMax: variable ? toAmount(Math.max(...charges)) : undefined,
      expectedAmountMin: variable ? toAmount(Math.min(...charges)) : undefined,
      lastAmount,
    };
  },
  owns: ['src/services/recurring/recurring-detection.service.ts#summarizeRecurringAmounts'],
  reached: (h) => [h.pattern],
});
