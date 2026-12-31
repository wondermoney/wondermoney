/**
 * This oracle owns what is still owed on a loan on a date: the balance that
 * `calculateOutstandingPrincipalWithAdjustments` replays from the opening balance, the lender's
 * statements and the principal paid.
 *
 * ```ts
 * const paid = (amount, day) => ({ amount, effectiveDate: new Date(day) })
 * const loan = { openingPrincipalBalance: 1000, openingBalanceDate: new Date('2026-01-05') }
 * const early = [paid(100, '2026-01-04'), paid(50, '2026-01-05')]
 * calculateOutstandingPrincipalWithAdjustments({ ...loan, principalRepayments: early })
 * // → 950: the opening balance already counts what came before it
 * const adjustments = [
 *   { ...paid(700, '2026-01-08'), loanAdjustmentKey: 2, type: 'BALANCE_CORRECTION' },
 *   { ...paid(800, '2026-01-08'), loanAdjustmentKey: 1, type: 'BALANCE_CORRECTION' },
 *   { ...paid(25, '2026-01-08'), loanAdjustmentKey: 3, type: 'FEE' },
 * ]
 * calculateOutstandingPrincipalWithAdjustments({ ...loan, adjustments, principalRepayments: [paid(50, '2026-01-08')] })
 * // → 675: the statement saved last, then that day's fee and repayment
 * calculateOutstandingPrincipalWithAdjustments({ ...loan, adjustments, asOfDate: new Date('2026-01-07') }) // → 1000
 * calculateOutstandingPrincipalWithAdjustments({ openingPrincipalBalance: 0, principalRepayments: [{ amount: 0.125 }] })
 * // → -0.12: half to even, and overpaid
 * ```
 *
 * A lender's statement replaces the balance. The order within its day is what goes wrong: two statements
 * on one day are taken in the order they were saved, whatever order the database returns.
 *
 * The law:
 *
 * - Latest statement, then principal activity. For every balance replay, the baseline is the last
 *   eligible lender statement, or the opening balance in its absence. Only principal activity from there
 *   through the cutoff counts, and a repayment on the statement's date counts once, after it. The guides
 *   "Add Loan Credit Facility", "Track Repayments" and "Net Worth History" define the parts.
 *
 * The model picks the last statement and sums the movements after it in integer ledger units. The driver
 * passes repayments in reverse and, when adjustments have keys, reads the balance again with those
 * reversed, so an answer that depends on their order fails.
 *
 * Limits. Old adjustments without keys keep the order they are given in on one date, and an entry without
 * a date always counts, after the dated ones.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { calculateOutstandingPrincipalWithAdjustments } from '../loan-calculation.service';

type Adjustment = 'BALANCE_CORRECTION' | 'CAPITALIZED_INTEREST' | 'FEE' | 'PRINCIPAL_DECREASE' | 'PRINCIPAL_INCREASE' | 'WRITE_OFF';
interface Entry {
  day: null | number;
  kind: Kind;
  units: number;
}

interface History {
  asOf: null | number;
  entries: Entry[];
  keyed: boolean;
  opening: number;
  start: null | number;
}

type Kind = 'repayment' | Adjustment;

const BALANCE = 'the balance follows the latest statement and the eligible principal activity';
const day = (offset: number) => new Date(Date.UTC(2026, 0, offset + 1));
const date = (offset: null | number) => offset === null ? undefined : day(offset);
const entry = (kind: Kind, when: null | number, units: number): Entry => ({ day: when, kind, units });
const history = (fields: Partial<History> = {}): History => ({ asOf: 12, entries: [], keyed: true, opening: 10_013_700, start: 5, ...fields });
const atOpening = () => history({ entries: [
  entry('repayment', 1, 1_000_000),
  entry('FEE', 2, 250_000),
  entry('BALANCE_CORRECTION', 3, 5_000_000),
  entry('repayment', 5, 500_000),
  entry('repayment', 10, 200_000),
] });
const sameDayStatements = () => history({ asOf: 8, entries: [
  entry('BALANCE_CORRECTION', 8, 8_000_000),
  entry('BALANCE_CORRECTION', 8, 7_000_000),
  entry('FEE', 8, 250_000),
  entry('repayment', 8, 500_000),
  entry('repayment', 9, 100_000),
] });

const adjustmentArbitrary = fc.constantFrom<Kind>(
  'BALANCE_CORRECTION', 'CAPITALIZED_INTEREST', 'FEE', 'PRINCIPAL_DECREASE', 'PRINCIPAL_INCREASE', 'repayment', 'WRITE_OFF',
);

function toCents(units: number): number {
  const magnitude = Math.abs(units);
  const whole = Math.floor(magnitude / 100);
  const fraction = magnitude % 100;
  const cents = whole + Number(fraction > 50 || (fraction === 50 && whole % 2 !== 0));
  return Math.sign(units) * cents / 100 + 0;
}

oracleProperty<History, number[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'outstanding principal' ? { ...item, value: [675, 745] } : item),
      history: { constructed: 'same-day lender statements follow the stored adjustment sequence' },
      law: BALANCE,
      name: 'chooses the first correction returned by the database',
    },
  ],
  check: (_history, seen, expected) =>
    differs('outstanding principal', BALANCE, seen.find((item) => item.checkpoint === 'outstanding principal')?.value, expected) ?? pass,
  driver: ({ asOf, entries, keyed, opening, start }, observe) => {
    const adjustments = entries.flatMap(({ day, kind, units }, index) =>
      kind === 'repayment' ? [] : [{
        amount: units / 10_000,
        effectiveDate: date(day),
        loanAdjustmentKey: keyed ? index + 1 : undefined,
        type: kind,
      }]);
    const principalRepayments = entries.flatMap(({ day, kind, units }) =>
      kind === 'repayment' ? [{ amount: units / 10_000, effectiveDate: date(day) }] : []);
    const input = {
      adjustments: adjustments.length === 0 ? undefined : adjustments,
      asOfDate: date(asOf),
      openingBalanceDate: date(start),
      openingPrincipalBalance: opening / 10_000,
      principalRepayments: principalRepayments.length === 0 ? undefined : principalRepayments.toReversed(),
    };
    try {
      const balances = [calculateOutstandingPrincipalWithAdjustments(input) + 0];
      if (keyed) balances.push(calculateOutstandingPrincipalWithAdjustments({ ...input, adjustments: input.adjustments?.toReversed() }) + 0);
      observe('outstanding principal', balances);
    } catch (error) {
      observe('outstanding principal', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      asOf: fc.option(fc.integer({ max: 18, min: 0 })),
      entries: fc.array(fc.record({
        day: fc.option(fc.integer({ max: 20, min: 0 })),
        kind: adjustmentArbitrary,
        units: fc.nat(30_000_000),
      }), { maxLength: 18 }),
      keyed: fc.boolean(),
      opening: fc.nat(60_000_000),
      start: fc.option(fc.integer({ max: 12, min: 0 })),
    }),
    constructed: [
      { build: atOpening, enters: ['dated opening'], name: 'the opening statement already reflects earlier activity' },
      { build: sameDayStatements, enters: ['as of a date', 'dated opening'], name: 'same-day lender statements follow the stored adjustment sequence' },
      { build: () => history({ asOf: null, entries: [entry('CAPITALIZED_INTEREST', 5, 5000), entry('PRINCIPAL_INCREASE', 6, 2000), entry('PRINCIPAL_DECREASE', 7, 1000), entry('WRITE_OFF', 8, 4000), entry('repayment', null, 150)], start: null }), enters: ['without a cutoff'], name: 'additions and principal reductions include an undated repayment' },
      { build: () => history({ asOf: 4, entries: [entry('FEE', 5, 4000)] }), enters: ['as of a date', 'dated opening'], name: 'the cutoff can precede the opening date' },
      { build: () => history({ entries: [entry('BALANCE_CORRECTION', null, 100_000), entry('FEE', null, 2000), entry('repayment', null, 3000)] }), enters: ['as of a date', 'dated opening'], name: 'undated entries follow dated entries' },
      { build: () => history({ entries: sameDayStatements().entries, keyed: false }), enters: ['as of a date', 'dated opening'], name: 'records without stored keys keep input order on a date' },
      { build: () => history({ asOf: null, entries: [], start: null }), enters: ['without a cutoff'], name: 'no activity leaves the opening balance' },
      { build: () => history({ entries: [entry('repayment', 5, 10_014_250)] }), enters: ['dated opening'], name: 'posted principal can leave a negative balance rounded symmetrically' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['as of a date', 'dated opening', 'without a cutoff'],
  },
  id: 'loan outstanding principal follows dated balance statements',
  law: {
    authority: 'Add Loan Credit Facility defines principal as the balance on the start date. Track Repayments defines corrections as replacement balances and counts only principal. Net Worth History orders same-day adjustments by loanAdjustmentKey and loan-calculation.service.test.ts includes repayments on the correction date.',
    limits: 'Four-decimal ledger amounts, eligible dates inclusive, persisted adjustment keys in creation order, and legacy rows with missing dates or keys.',
    statement: 'For every balance replay, select the last eligible lender statement as the baseline, or use the opening balance in its absence. Sum only principal activity from that baseline through the cutoff, counting same-date repayments once after the statement.',
  },
  model: ({ asOf, entries, keyed, opening, start }) => {
    const inScope = entries
      .map((item, index) => ({ ...item, sequence: index, when: item.day ?? Infinity }))
      .filter(({ day }) => day === null || (day >= (start ?? -Infinity) && day <= (asOf ?? Infinity)));
    const lastStatement = inScope
      .filter(({ kind }) => kind === 'BALANCE_CORRECTION')
      .toSorted((left, right) => right.when - left.when || right.sequence - left.sequence)[0];
    const movements = inScope.filter(({ kind, sequence, when }) => kind !== 'BALANCE_CORRECTION' && (
      lastStatement === undefined ||
      when > lastStatement.when ||
      (when === lastStatement.when && (kind === 'repayment' || sequence > lastStatement.sequence))
    ));
    const change = movements.reduce((sum, { kind, units }) =>
      sum + (kind === 'CAPITALIZED_INTEREST' || kind === 'FEE' || kind === 'PRINCIPAL_INCREASE' ? units : -units), 0);
    const balance = toCents((lastStatement?.units ?? opening) + change);
    return keyed ? [balance, balance] : [balance];
  },
  owns: ['src/services/loan/loan-calculation.service.ts#calculateOutstandingPrincipalWithAdjustments'],
  reached: ({ asOf, start }) => [
    asOf === null ? 'without a cutoff' : 'as of a date',
    ...(start === null ? [] : ['dated opening']),
  ],
});
