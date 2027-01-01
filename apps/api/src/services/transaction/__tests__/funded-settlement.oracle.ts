/**
 * This oracle owns how much of a transaction a linked payment can use, after a person edited it and the
 * bank corrected it: `fundedSettlementAmount`, and the same rule in SQL, `fundedSettlementAmountSql`.
 *
 * ```ts
 * const refund = { editedSettlementAmount: 50, settlementAmount: 50 }
 * fundedSettlementAmount({ ...refund, uneditedSettlementAmount: 30 }) // → 30: the bank now says less
 * fundedSettlementAmount({ ...refund, uneditedSettlementAmount: 80 }) // → 50: the edit is the smaller part
 * fundedSettlementAmount({ ...refund, uneditedSettlementAmount: -30 }) // → 0: it became an expense
 * fundedSettlementAmount({ editedSettlementAmount: -12.3456, settlementAmount: -50 }) // → -12.3456: no bank amount kept
 * fundedSettlementAmount({}) // → null
 * ```
 *
 * A saved edit selects part of a bank settlement. If the bank later records
 * less money in that direction, reimbursement and settlement links share
 * only the reduced amount. A direction change leaves nothing to allocate.
 * The reference compares integer ledger units against the service helper
 * and the SQL expression that supplies reports and group balances.
 *
 * The law:
 *
 * - The smaller amount, in the same direction. For every recorded edit, the amount available to a link
 *   keeps its direction and is limited to the money the bank sent in that direction. The transaction and
 *   expense-group guides require links to use the smaller settlement and drop reversals.
 */

import { PGlite } from '@electric-sql/pglite';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { afterAll, beforeAll } from 'vitest';

import { fundedSettlementAmount, fundedSettlementAmountSql } from '../funded-settlement';

interface History {
  bank: null | number;
  edit: null | number;
  stored: null | number;
}

const LAW = 'a saved edit can use only the payment available in the same direction';
const SCALE = 10_000;
const toAmount = (units: null | number) => units === null ? undefined : units / SCALE;
const amount = fc.option(fc.integer({ max: 1_000_000, min: -1_000_000 }));
let database: PGlite;

beforeAll(() => { database = new PGlite(); });
afterAll(async () => { await database.close(); });

function model({ bank, edit, stored }: History): null | number {
  const selected = edit ?? stored;
  if (selected === null) return null;
  const actual = bank ?? selected;
  if (selected * actual <= 0) return 0;
  return (Math.abs(selected) < Math.abs(actual) ? selected : actual) / SCALE;
}

oracleProperty<History, null | number>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'funded amount' ? { ...item, value: 50 } : item),
      history: { constructed: 'the bank reduces a refund' },
      law: LAW,
      name: 'takes the entire saved refund after a smaller bank settlement',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'funded amount in SQL' ? { ...item, value: -50 } : item),
      history: { constructed: 'the bank reverses an expense' },
      law: LAW,
      name: 'keeps applying a reversed expense in SQL',
    },
  ],
  check: (_history, seen, expected) =>
    differs('funded amount', LAW, seen.find((item) => item.checkpoint === 'funded amount')?.value, expected)
    ?? differs('funded amount in SQL', LAW, seen.find((item) => item.checkpoint === 'funded amount in SQL')?.value, expected)
    ?? pass,
  driver: async ({ bank, edit, stored }, observe) => {
    observe('funded amount', fundedSettlementAmount({
      editedSettlementAmount: toAmount(edit), settlementAmount: toAmount(stored), uneditedSettlementAmount: toAmount(bank),
    }));
    try {
      const { rows: [row] } = await database.query<{ funded: null | string }>(
        `select ${fundedSettlementAmountSql('payment')}::text as funded
         from (values ($1::numeric, $2::numeric, $3::numeric))
           payment(edited_settlement_amount, settlement_amount, unedited_settlement_amount)`,
        [toAmount(edit) ?? null, toAmount(stored) ?? null, toAmount(bank) ?? null],
      );
      observe('funded amount in SQL', row?.funded == null ? null : Number(row.funded));
    } catch (error) {
      observe('funded amount in SQL', String(error));
    }
  },
  histories: {
    arbitrary: fc.record({ bank: amount, edit: amount, stored: amount }),
    constructed: [
      { build: () => ({ bank: 300_000, edit: 500_000, stored: 500_000 }), enters: ['funded'], name: 'the bank reduces a refund' },
      { build: () => ({ bank: -300_000, edit: -500_000, stored: -500_000 }), enters: ['funded'], name: 'the bank reduces an expense' },
      { build: () => ({ bank: -300_000, edit: 500_000, stored: 500_000 }), enters: ['unfunded'], name: 'the bank reverses a refund' },
      { build: () => ({ bank: 300_000, edit: -500_000, stored: -500_000 }), enters: ['unfunded'], name: 'the bank reverses an expense' },
      { build: () => ({ bank: 300_000, edit: 0, stored: 500_000 }), enters: ['unfunded'], name: 'the member edits an amount to zero' },
      { build: () => ({ bank: null, edit: -123_456, stored: -500_000 }), enters: ['funded'], name: 'an older transaction retains its edit' },
      { build: () => ({ bank: null, edit: null, stored: null }), enters: ['unfunded'], name: 'a transaction has no amount' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['funded', 'unfunded'],
  },
  id: 'bank corrections bound edits on both sides of a linked payment',
  law: {
    authority: 'The transaction and expense-group guides require recorded links to use the smaller settlement and drop reversals.',
    limits: 'Signed settlement amounts at the four-decimal ledger scale, including absent bank values on older transactions.',
    statement: 'For every recorded edit, the amount available to a link keeps its direction and is limited to the money the bank sent in that direction.',
  },
  model,
  owns: ['src/services/transaction/funded-settlement.ts#fundedSettlementAmount', 'src/services/transaction/funded-settlement.ts#fundedSettlementAmountSql'],
  reached: (input) => model(input) ? ['funded'] : ['unfunded'],
});
