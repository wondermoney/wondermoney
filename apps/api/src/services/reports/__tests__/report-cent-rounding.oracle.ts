/**
 * This oracle owns how a report rounds an amount to cents: `round2`.
 *
 * ```ts
 * round2(10.075) // → 10.08: as a double it is a hair less, and `Math.round(10.075 * 100) / 100` gives 10.07
 * round2(-1.005) // → -1.01: away from zero, not up
 * round2(-0.1049) // → -0.1
 * round2(Infinity) // → Infinity
 * ```
 *
 * The law:
 *
 * - Decimal digits, half away from zero. A report value rounds once to cents from its decimal digits, with
 *   exact ties moving away from zero in either direction. The report CSV contract in `csv.ts` states it.
 *   `utils/money.ts` rounds half to even instead, so 10.085 is 10.09 in a report and 10.08 there.
 *
 * The model rounds integer ten-thousandths. Values that are not finite come back as they are.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { round2 } from '../csv';

type History = NonFinite | number;
type NonFinite = '-Infinity' | 'Infinity' | 'NaN';

const DECIMAL_CENTS = 'report values round to cents symmetrically at a decimal tie';

oracleProperty<History, string>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'rounded value' ? { ...item, value: '10.07' } : item),
      history: { constructed: 'positive half-cent tie' },
      law: DECIMAL_CENTS,
      name: 'rounds an inexact binary tie down',
    },
  ],
  check: (_history, seen, expected) =>
    differs('rounded value', DECIMAL_CENTS, seen.find((item) => item.checkpoint === 'rounded value')?.value, expected) ?? pass,
  driver: (history, observe) => {
    const value = typeof history === 'number' ? history / 10_000 : Number(history);
    try {
      observe('rounded value', String(round2(value)));
    } catch (error) {
      observe('rounded value', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.oneof(
      fc.integer({ max: 1_000_000_000, min: -1_000_000_000 }),
      fc.integer({ max: 9_999_999, min: -10_000_000 }).map((cents) => cents * 100 + 50),
      fc.constantFrom('-Infinity', 'Infinity', 'NaN'),
    ),
    constructed: [
      { build: () => 100_750, enters: ['positive tie'], name: 'positive half-cent tie' },
      { build: () => -10_050, enters: ['negative tie'], name: 'negative half-cent tie' },
      { build: () => -1049, enters: ['between ties'], name: 'just below a half-cent in magnitude' },
      { build: () => 'Infinity', enters: ['non-finite'], name: 'non-finite number' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['between ties', 'negative tie', 'non-finite', 'positive tie'],
  },
  id: 'report cent rounding follows the decimal amount',
  law: {
    authority: 'Report CSV contract in csv.ts and its existing positive half-cent test in csv.test.ts. The agreed amount rounding rule is half away from zero.',
    limits: 'Finite values at the four-decimal ledger scale, including either sign and zero. Non-finite sentinels keep the helper’s existing result.',
    statement: 'A report value rounds once to cents from its decimal digits, with exact ties moving away from zero in either direction.',
  },
  model: (history) => {
    if (typeof history === 'string') return history;
    const cents = Math.floor((Math.abs(history) + 50) / 100);
    return String(Math.sign(history) * cents / 100);
  },
  owns: ['src/services/reports/csv.ts#round2'],
  reached: (history) => {
    if (typeof history === 'string') return ['non-finite'];
    if (Math.abs(history) % 100 !== 50) return ['between ties'];
    return [history < 0 ? 'negative tie' : 'positive tie'];
  },
});
