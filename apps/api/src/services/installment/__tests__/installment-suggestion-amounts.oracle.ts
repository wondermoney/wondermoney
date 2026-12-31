/**
 * This oracle owns the two amounts of a suggested installment plan, `installmentAmount` and `totalAmount`
 * from `buildInstallmentSuggestions`.
 *
 * ```ts
 * const posted = (number, amount) => ({ accountKey: 1, amount: -amount, description: `LOJA PARC ${number}/2`,
 *   transactionDate: new Date('2026-01-15'), transactionKey: number })
 * buildInstallmentSuggestions([posted(1, 1.005)])[0].installmentAmount // → 1.01: as a double, 1.005 is a hair less
 * buildInstallmentSuggestions([posted(1, 1.005)])[0].totalAmount // → 2.02: two of what it shows, not 2.01
 * buildInstallmentSuggestions([posted(1, 1.0049), posted(2, 1.0149)])[0].totalAmount // → 2.01: the last one as posted
 * ```
 *
 * The law:
 *
 * - The plan's cent rule. The suggestion uses the exact rounded amount of the first installment, half a
 *   cent up, and keeps a separately posted last installment in the estimated total.
 *   `installment-split.ts` and the installment-plan amount oracle state the same rule for a saved plan.
 *
 * Limits. One marked charge, with or without its final installment, within a cent of it. No history names
 * a currency, whose own decimals replace the two.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { buildInstallmentSuggestions } from '../installment-suggestions';

const EXACT_CENTS = 'installment suggestions apply the plan cent rule';
interface Amounts {
  installmentAmount: number;
  totalAmount: number;
}
interface History {
  count: number;
  lastDelta: null | number;
  units: number;
}

oracleProperty<History, Amounts>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((observation) => observation.checkpoint === 'suggested amounts'
        ? { ...observation, value: { installmentAmount: 1, totalAmount: 2 } }
        : observation),
      history: { constructed: 'a half-cent posted installment' },
      law: EXACT_CENTS,
      name: 'half-cent decimal ties round down',
    },
  ],
  check: (_history, seen, expected) => differs('suggested amounts', EXACT_CENTS, seen.find((observation) => observation.checkpoint === 'suggested amounts')?.value, expected) ?? pass,
  driver: (history, observe) => {
    const transaction = (installmentNumber: number, units: number) => ({
      accountKey: 1,
      amount: -units / 10_000,
      description: `LOJA PARC ${installmentNumber}/${history.count}`,
      transactionDate: new Date(Date.UTC(2026, 0, 15)),
      transactionKey: installmentNumber,
    });
    const rows = [transaction(1, history.units)];
    if (history.lastDelta !== null) rows.push(transaction(history.count, history.units + history.lastDelta));
    try {
      const [suggestion] = buildInstallmentSuggestions(rows);
      observe('suggested amounts', suggestion && { installmentAmount: suggestion.installmentAmount, totalAmount: suggestion.totalAmount });
    } catch (error) {
      observe('suggested amounts', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      count: fc.integer({ max: 12, min: 2 }),
      lastDelta: fc.option(fc.integer({ max: 100, min: -100 })),
      units: fc.oneof(
        fc.integer({ max: 10_000_000, min: 10_000 }),
        fc.integer({ max: 99_999, min: 100 }).map((cents) => cents * 100 + 50),
      ),
    }),
    constructed: [
      { build: () => ({ count: 2, lastDelta: null, units: 10_050 }), enters: ['half-cent tie'], name: 'a half-cent posted installment' },
      { build: () => ({ count: 2, lastDelta: 100, units: 10_049 }), enters: ['posted last installment'], name: 'a different posted final installment' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['half-cent tie', 'posted last installment'],
  },
  id: 'installment suggestion amounts use exact cent rounding',
  law: {
    authority: 'Existing plan policy in installment-split.ts and the approved installment-plan amount oracle. Positive amounts are rounded to the nearest cent, with decimal halves rounded up.',
    limits: 'One marked posted charge, optionally with its final installment within a cent. The receipts are normalized to four decimal places.',
    statement: 'The suggestion uses the exact rounded amount of the first installment and preserves a separately posted last installment in the estimated total.',
  },
  model: ({ count, lastDelta, units }) => {
    const regular = Math.floor((units + 50) / 100);
    const last = Math.floor((units + (lastDelta ?? 0) + 50) / 100);
    return { installmentAmount: regular / 100, totalAmount: ((count - 1) * regular + last) / 100 };
  },
  owns: ['src/services/installment/installment-suggestions.ts#cents'],
  reached: ({ lastDelta, units }) => [
    ...(units % 100 === 50 ? ['half-cent tie'] : []),
    ...(lastDelta !== null ? ['posted last installment'] : []),
  ],
});
