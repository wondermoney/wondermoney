/**
 * This oracle owns the check that a PDF statement was read in full: whether its opening balance and rows
 * add up to its closing balance. The promise is owed on `readPdfStatement`, which reports what
 * `reconcileStatement` finds.
 *
 * ```ts
 * const statement = { amounts: [0.013, 0.013], closingBalance: 100.026, currency: 'KWD', openingBalance: 100 }
 * reconcileStatement(statement).status // → 'matched'
 * reconcileStatement({ ...statement, closingBalance: 100.024 }).difference // → -0.002: in cents, it would match
 * reconcileStatement({ ...statement, amounts: [0.12345, -0.54325] }).rowsTotal // → -0.4198: 0.1235 less 0.5433
 * reconcileStatement({ ...statement, openingBalance: null }).status // → 'unavailable'
 * reconcileStatement({ ...statement, mixedCurrencies: true }).status // → 'unavailable'
 * ```
 *
 * A dinar has three decimals, so a check in cents would call a statement complete with two fils missing.
 *
 * The law:
 *
 * - Checked at the staged precision. The reader stages each amount at the import precision, four decimals,
 *   half away from zero. With two balances and one currency, the check reports the signed difference at
 *   that precision; missing balances and unlike currencies make it unavailable. The PDF statement
 *   guide documents the equation, and `packages/shared/lib/import/amount.ts` the precision.
 *
 * The driver reads a one-page statement through a stand-in for the model that reads pages, and compares
 * the staged amounts too.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { readPdfStatement } from '../pdf-statement-reader';

const BALANCE_CHECK = 'PDF balances agree with the staged amounts in the statement currency';
const CURRENCY = 'KWD';
const DATE = '2026-10-10';

interface History {
  /** Transaction amounts in hundred-thousandths before normalizing for storage. */
  amounts: number[];
  /** A discrepancy in ten-thousandths of the statement currency. */
  delta: number;
  missing: 'closing' | 'opening' | 'present';
  mixed: boolean;
  opening: number;
}

interface Outcome {
  amounts: (number | undefined)[];
  closingBalance: null | number;
  currency: null | string;
  difference: null | number;
  openingBalance: null | number;
  reason: 'mixed_currencies' | undefined;
  rowsTotal: null | number;
  status: 'matched' | 'mismatch' | 'unavailable';
}

const stagedUnits = (units: number) => units < 0 ? -Math.floor((-units + 5) / 10) : Math.floor((units + 5) / 10);
const asAmount = (units: number) => units === 0 ? 0 : units / 10_000;

oracleProperty<History, Outcome>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((observation) => observation.checkpoint === 'balance check'
        ? { ...observation, value: { amounts: [0.01, 0.01], closingBalance: 100.024, currency: CURRENCY, difference: 0, openingBalance: 100, reason: undefined, rowsTotal: 0.02, status: 'matched' } }
        : observation),
      history: { constructed: 'a fractional difference' },
      law: BALANCE_CHECK,
      name: 'drops a discrepancy smaller than a cent',
    },
  ],
  check: (_history, seen, expected) =>
    differs('balance check', BALANCE_CHECK, seen.find((observation) => observation.checkpoint === 'balance check')?.value, expected) ?? pass,
  driver: async (history, observe) => {
    const total = history.amounts.reduce((sum, units) => sum + stagedUnits(units), 0);
    try {
      const reading = await readPdfStatement(Buffer.from('%PDF-1.7'), {
        accountCurrency: CURRENCY,
        maxPages: 1,
        open: () => Promise.resolve({ close: () => Promise.resolve(), page: () => Promise.resolve(Buffer.from('page')), pageCount: 1 }),
        readPage: () => Promise.resolve({
          closingBalance: history.missing === 'closing' ? null : asAmount(history.opening + total + history.delta),
          currency: CURRENCY,
          openingBalance: history.missing === 'opening' ? null : asAmount(history.opening),
          rows: history.amounts.map((amount, index) => ({
            amount: amount / 100_000,
            balance: null,
            currency: history.mixed && index === 0 ? 'USD' : null,
            date: DATE,
            description: 'Posted transaction',
          })),
        }),
      });
      if (reading === 'cancelled') {
        observe('balance check', { cancelled: true });
        return;
      }
      const { closingBalance, currency, difference, openingBalance, rowsTotal, status, unavailableReason: reason } = reading.reconciliation;
      observe('balance check', { amounts: reading.result.rows.map((row) => row.normalized?.amount), closingBalance, currency, difference, openingBalance, reason, rowsTotal, status });
    } catch (error) {
      observe('balance check', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.record({
      amounts: fc.array(fc.integer({ max: 1_000_000, min: -1_000_000 }), { maxLength: 12, minLength: 1 }),
      delta: fc.oneof(fc.constant(0), fc.integer({ max: 100, min: -100 })),
      missing: fc.constantFrom('closing', 'opening', 'present'),
      mixed: fc.boolean(),
      opening: fc.integer({ max: 10_000_000, min: -10_000_000 }),
    }),
    constructed: [
      { build: () => ({ amounts: [1300, 1300], delta: 0, missing: 'present', mixed: false, opening: 1_000_000 }), enters: ['balances agree'], name: 'three-decimal currency balances exactly' },
      { build: () => ({ amounts: [1300, 1300], delta: -20, missing: 'present', mixed: false, opening: 1_000_000 }), enters: ['balances differ'], name: 'a fractional difference' },
      { build: () => ({ amounts: [-1000], delta: 0, missing: 'present', mixed: true, opening: 10_000 }), enters: ['mixed currencies'], name: 'mixed currencies appear to balance' },
      { build: () => ({ amounts: [12345, -54325], delta: 0, missing: 'opening', mixed: false, opening: -10_000 }), enters: ['missing balance'], name: 'one balance missing and both rounding signs' },
      { build: () => ({ amounts: [1000], delta: 0, missing: 'closing', mixed: false, opening: 0 }), enters: ['missing balance'], name: 'closing balance missing' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 32,
    states: ['balances agree', 'balances differ', 'missing balance', 'mixed currencies'],
  },
  id: 'PDF statement balance verification uses the staged amounts and currency',
  law: {
    authority: 'Import amount policy in packages/shared/lib/import/amount.ts and the PDF balance equation documented in apps/docs/content/docs/en/accounts-transactions/import-pdf-statements.mdx.',
    limits: 'Readable rows in one model response, amounts within the storage range, with optional missing balances and one explicit foreign-currency row.',
    statement: 'The reader stages each amount at the import precision. A check with two balances and one currency reports the signed difference at that precision. Missing balances and unlike currencies make the check unavailable.',
  },
  model: (history) => {
    const amounts = history.amounts.map(stagedUnits);
    const canCheck = history.missing === 'present' && !history.mixed;
    return {
      amounts: amounts.map(asAmount),
      closingBalance: history.missing === 'closing' ? null : asAmount(history.opening + amounts.reduce((sum, units) => sum + units, 0) + history.delta),
      currency: CURRENCY,
      difference: canCheck ? asAmount(history.delta) : null,
      openingBalance: history.missing === 'opening' ? null : asAmount(history.opening),
      reason: history.mixed ? 'mixed_currencies' : undefined,
      rowsTotal: history.mixed ? null : asAmount(amounts.reduce((sum, units) => sum + units, 0)),
      status: canCheck ? history.delta === 0 ? 'matched' : 'mismatch' : 'unavailable',
    };
  },
  owns: ['src/services/transaction-import/pdf-statement/reconcile.ts#reconcileStatement', 'src/services/transaction-import/pdf-statement/reconcile.ts#roundStatementAmount'],
  reached: ({ delta, missing, mixed }) => {
    if (mixed) return ['mixed currencies'];
    if (missing !== 'present') return ['missing balance'];
    return [delta === 0 ? 'balances agree' : 'balances differ'];
  },
});
