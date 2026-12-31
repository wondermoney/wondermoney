/**
 * This oracle owns the two amounts of a suggested installment plan, `installmentAmount` and `totalAmount`
 * from `buildInstallmentSuggestions`.
 *
 * ```ts
 * const posted = (number, amount, currency) => ({ accountKey: 1, amount: -amount, currency, description: `LOJA PARC ${number}/2`,
 *   transactionDate: new Date('2026-01-15'), transactionKey: number })
 * buildInstallmentSuggestions([posted(1, 1.005)])[0].installmentAmount // → 1.01: as a double, 1.005 is a hair less
 * buildInstallmentSuggestions([posted(1, 1.005)])[0].totalAmount // → 2.02: two of what it shows, not 2.01
 * buildInstallmentSuggestions([posted(1, 1.0049), posted(2, 1.0149)])[0].totalAmount // → 2.01: the last one as posted
 * buildInstallmentSuggestions([posted(1, 100.5, 'JPY')])[0].installmentAmount // → 101: a yen has no decimals
 * buildInstallmentSuggestions([posted(1, 1.0005, 'KWD')])[0].totalAmount // → 2.002: a dinar has three
 * ```
 *
 * The law:
 *
 * - The plan's cent rule. The suggestion uses the exact amount of the first installment, rounded half up to
 *   the decimals of its currency (two when none is named), and keeps a separately posted last installment in
 *   the estimated total. `installment-split.ts` and the installment-plan amount oracle state the same rule
 *   for a saved plan.
 *
 * Limits. One marked charge, with or without its final installment, within a cent of it, or within a yen in
 * a currency with no decimals. In yen the last one may take more of the split's remainder than that.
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
  /** Null names no currency, which has two decimals. */
  currency: keyof typeof smallestAmounts | null;
  lastDelta: null | number;
  units: number;
}

/** The smallest amount of each currency in ten-thousandths, by ISO 4217: a cent, a yen and a fils. */
const smallestAmounts = { EUR: 100, JPY: 10_000, KWD: 10 };
const smallestOf = ({ currency }: History) => smallestAmounts[currency ?? 'EUR'];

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
      currency: history.currency ?? undefined,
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
    arbitrary: fc.oneof(
      {
        arbitrary: fc.record({
          count: fc.integer({ max: 12, min: 2 }),
          currency: fc.constantFrom(null, 'EUR', 'KWD'),
          lastDelta: fc.option(fc.integer({ max: 100, min: -100 })),
          units: fc.oneof(
            fc.integer({ max: 10_000_000, min: 10_000 }),
            fc.integer({ max: 99_999, min: 100 }).map((cents) => cents * 100 + 50),
            fc.integer({ max: 999_999, min: 1000 }).map((fils) => fils * 10 + 5),
          ),
        }),
        weight: 3,
      },
      {
        arbitrary: fc.record({
          count: fc.integer({ max: 12, min: 2 }),
          currency: fc.constant('JPY' as const),
          lastDelta: fc.option(fc.integer({ max: 10_000, min: -10_000 })),
          units: fc.oneof(
            fc.integer({ max: 1_000_000_000, min: 20_000 }),
            fc.integer({ max: 99_999, min: 2 }).map((yen) => yen * 10_000 + 5000),
          ),
        }),
        weight: 1,
      },
    ),
    constructed: [
      { build: () => ({ count: 2, currency: null, lastDelta: null, units: 10_050 }), enters: ['halfway tie'], name: 'a half-cent posted installment' },
      { build: () => ({ count: 2, currency: null, lastDelta: 100, units: 10_049 }), enters: ['posted last installment'], name: 'a different posted final installment' },
      { build: () => ({ count: 2, currency: 'JPY', lastDelta: null, units: 1_005_000 }), enters: ['halfway tie', 'no decimals'], name: 'a posted installment with half a yen' },
      { build: () => ({ count: 3, currency: 'JPY', lastDelta: 10_000, units: 330_000 }), enters: ['no decimals', 'posted last installment'], name: 'the last of three installments takes the spare yen' },
      { build: () => ({ count: 2, currency: 'KWD', lastDelta: null, units: 10_005 }), enters: ['halfway tie', 'three decimals'], name: 'a posted installment with half a fils' },
      { build: () => ({ count: 3, currency: 'KWD', lastDelta: 10, units: 33_330 }), enters: ['posted last installment', 'three decimals'], name: 'the last of three installments takes the spare fils' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 100,
    states: ['halfway tie', 'no decimals', 'posted last installment', 'three decimals'],
  },
  id: 'installment suggestion amounts round exactly to the decimals of their currency',
  law: {
    authority: 'Existing plan policy in installment-split.ts and the approved installment-plan amount oracle. Positive amounts are rounded to the nearest smallest amount of their currency, with decimal halves rounded up. ISO 4217 for the decimals of each currency.',
    limits: 'One marked posted charge, optionally with its final installment within a cent, or within a yen in a currency with no decimals. The receipts are normalized to four decimal places.',
    statement: 'The suggestion uses the exact amount of the first installment, rounded to the decimals of its currency (two when none is named), and preserves a separately posted last installment in the estimated total.',
  },
  model: (history) => {
    const { count, lastDelta, units } = history;
    const smallest = smallestOf(history);
    const perWhole = 10_000 / smallest;
    const rounded = (exact: number) => Math.floor((exact + smallest / 2) / smallest);
    const regular = rounded(units);
    const last = rounded(units + (lastDelta ?? 0));
    return { installmentAmount: regular / perWhole, totalAmount: ((count - 1) * regular + last) / perWhole };
  },
  owns: ['src/services/installment/installment-suggestions.ts#cents'],
  reached: (history) => [
    ...(history.units % smallestOf(history) === smallestOf(history) / 2 ? ['halfway tie'] : []),
    ...(history.lastDelta !== null ? ['posted last installment'] : []),
    ...(history.currency === 'JPY' ? ['no decimals'] : []),
    ...(history.currency === 'KWD' ? ['three decimals'] : []),
  ],
});
