/**
 * This oracle owns the balance of the accounts that a register import creates: what
 * `importAccountBalances` adds up for each of them.
 *
 * ```ts
 * const row = (sourceAccountLabel, amount) => ({ normalized: { amount, sourceAccountLabel } })
 * const savings = [row('Savings', 12.3456), row('Savings', -2.3451), row('Other', 1), { normalized: null }]
 * importAccountBalances(savings, ['Savings', 'Empty']) // → new Map([['Savings', 10.0005], ['Empty', 0]])
 * const large = [row('Savings', 750000000000), row('Savings', 750000000000), row('Savings', 0.0001),
 *   row('Savings', -750000000000), row('Savings', -750000000000)]
 * importAccountBalances(large, ['Savings']) // → new Map([['Savings', 0.0001]]): doubles lose it, and give 0
 * ```
 *
 * Register imports carry four decimal places into transaction storage. The new manual account's
 * closing balance must add up to those same signed amounts so the balance chain starts at zero.
 *
 * The law:
 *
 * - The exact register total. For each account selected for creation, the closing balance equals the exact
 *   sum of the signed amounts from its readable rows, with zero for an empty account. An unreadable row
 *   and one of another account don't count. `TransactionImportService.setAccountMapping` promises the
 *   register's closing balance.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { importAccountBalances } from '../import-account-balances';

const EXACT_TOTAL = 'a new account preserves its register closing balance';
const LABELS = ['Savings', 'Card', 'Empty'];
const LARGE_MOVEMENT_UNITS = 7_500_000_000_000_000;
interface Row { label: null | string; units: null | number }

const largeCancellation: Row[] = [LARGE_MOVEMENT_UNITS, LARGE_MOVEMENT_UNITS, 1, -LARGE_MOVEMENT_UNITS, -LARGE_MOVEMENT_UNITS]
  .map((units) => ({ label: 'Savings', units }));

oracleProperty<Row[], [string, number][]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((observation) => observation.checkpoint === 'balances'
        ? { ...observation, value: [['Savings', 10], ['Card', -4.75], ['Empty', 0]] }
        : observation),
      history: { constructed: 'positive and negative fractional cent balances' },
      law: EXACT_TOTAL,
      name: 'stores only display cents',
    },
  ],
  check: (_rows, observations, expected) =>
    differs('balances', EXACT_TOTAL, observations.find((observation) => observation.checkpoint === 'balances')?.value, expected) ?? pass,
  driver: (rows, observe) => {
    const staged = rows.map(({ label, units }) => ({
      normalized: label === null ? null : { amount: units === null ? undefined : units / 10_000, sourceAccountLabel: label },
    }));
    try {
      observe('balances', [...importAccountBalances(staged, LABELS)]);
    } catch (error) {
      observe('balances', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.oneof(
      { arbitrary: fc.array(fc.record({
        label: fc.constantFrom(null, 'Savings', 'Card', 'Other'),
        units: fc.option(fc.integer({ max: 10_000_000, min: -10_000_000 })),
      }), { maxLength: 30 }), weight: 9 },
      { arbitrary: fc.constant(largeCancellation), weight: 1 },
    ),
    constructed: [
      {
        build: () => [{ label: 'Savings', units: 123456 }, { label: 'Savings', units: -23451 }, { label: 'Card', units: -47501 }],
        enters: ['fractional cents'],
        name: 'positive and negative fractional cent balances',
      },
      {
        build: () => largeCancellation,
        enters: ['fractional cents', 'large cancellation'],
        name: 'large movements cancel around a small deposit',
      },
      {
        build: () => [{ label: null, units: 1 }, { label: 'Savings', units: null }, { label: 'Other', units: 10000 }],
        enters: ['excluded rows'],
        name: 'only unreadable and unmapped rows',
      },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['fractional cents', 'excluded rows', 'large cancellation'],
  },
  id: 'import-created account balances preserve register amounts',
  law: {
    authority: 'TransactionImportService.setAccountMapping promises the closing balance in the register. Account.balance and Transaction.settlementAmount use four decimal places. The approved register import contract retains four places.',
    limits: 'New manual accounts as part of a register import, using normalized four-decimal amounts in the account currency.',
    statement: 'For each account selected for creation, the closing balance equals the exact sum of the signed amounts from its readable rows, with zero for an empty account.',
  },
  model: (rows) => LABELS.map((label) => {
    const units = rows.reduce((total, row) => row.label === label ? total + BigInt(row.units ?? 0) : total, 0n);
    return [label, Number(units) / 10_000];
  }),
  owns: ['src/services/transaction-import/import-account-balances.ts#importAccountBalances'],
  reached: (rows) => [
    ...(rows.some(({ units }) => units !== null && units % 100 !== 0) ? ['fractional cents'] : []),
    ...(rows.some(({ label, units }) => label === null || label === 'Other' || units === null) ? ['excluded rows'] : []),
    ...(rows.some(({ units }) => units === LARGE_MOVEMENT_UNITS) ? ['large cancellation'] : []),
  ],
});
