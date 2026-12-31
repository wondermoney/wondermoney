/**
 * This oracle owns how a booked CAMT.053 batch entry becomes rows: its signed details when they
 * add up exactly to the booked amount, or the entry itself as one row. The promise is owed on the
 * rows that `camt053ImportAdapter.parse` returns. It owns `splitDetails` and `camtAmountUnits` in
 * `lib/import/camt053.ts`.
 *
 * ```ts
 * camt053ImportAdapter.parse(file) // → [0.1, 0.2] when a `0.30` entry has details `0.10` and `0.20`
 * camt053ImportAdapter.parse(file) // → [0.3] when a `0.30` entry has details `0.10` and `0.2001`
 * camt053ImportAdapter.parse(file) // → [-5, 2.5] when a `-2.50` entry has details `-5.00` and `2.50`
 * camt053ImportAdapter.parse(file) // → [-7.5] when a `-7.50` entry has details `-2.50` and `-5.00 USD`
 * camt053ImportAdapter.parse(file) // → [-7.5] when a `-7.50` entry has the one detail `-7.50`
 * ```
 *
 * 0.10 and 0.20 must make 0.30, which they don't as doubles, while a batch of fifty trillion that is
 * off by a ten-thousandth must stay whole, which it doesn't once a double or a tolerance rounds it.
 *
 * The law:
 *
 * - Balanced batches split. For every booked entry in a known currency, several readable details
 *   become rows of their own when their signed amounts, at four decimals, add up exactly in the
 *   booked currency. Otherwise the booked entry is one row: when the sum is off by one
 *   ten-thousandth, when a detail is in another currency or unreadable, and when there is only one
 *   detail. A detail that names no currency inherits the booked one. The import guide
 *   (accounts-transactions/import-transactions-csv) and the v1.26.10 release notes state the rule,
 *   and amounts in different currencies cannot add up without a conversion. A caller who breaks this
 *   imports a total that the bank never booked.
 *
 * The direction (`CdtDbtInd`) decides an amount's sign and overrides a minus in its text; without
 * one, the text's own sign counts, and a detail without one takes the entry's direction.
 *
 * The histories generate signed values at the storage scale and render a statement with one
 * batch. The model calculates the booked total in integer ten-thousandths. It predicts the
 * amounts, currencies and bank references in the rows returned by the real adapter.
 *
 * Limits. One booked entry with a reference, a known currency and one or two details, with amounts of
 * four decimals or fewer. Dates, merchants, remittance text and the other amounts of a file are
 * outside; `import-amounts.oracle.ts` covers how an amount's text is read.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { camt053ImportAdapter } from '../lib/import/camt053';

type BatchShape = 'balanced' | 'off by one unit' | 'foreign currency' | 'unreadable detail' | 'one detail';
type AmountNotation = 'direction' | 'negative text with direction' | 'signed text only';
type BatchHistory = {
  debit: boolean;
  first: number;
  inheritCurrency: boolean;
  large: boolean;
  notation: AmountNotation;
  oppositeSecond: boolean;
  second: number;
  shape: BatchShape;
};
type BatchRow = { amount: number; currency: string; reference: string };

const BATCH_TOTAL = 'a CAMT batch split preserves its booked amount and currency';
const SCALE = BigInt(10_000);
const LARGE_AMOUNT = BigInt('50000000000000000');
const ZERO = BigInt(0);

function rowAmounts(h: BatchHistory) {
  const magnitude = h.large ? LARGE_AMOUNT : ZERO;
  const first = (BigInt(h.first) + magnitude) * BigInt(h.debit ? -1 : 1);
  const second = (BigInt(h.second) + magnitude) * BigInt(h.debit !== h.oppositeSecond ? -1 : 1);
  const total = h.shape === 'one detail' ? first : first + second + BigInt(h.shape === 'off by one unit' ? 1 : 0);
  return { first, second, total };
}

function amountText(units: bigint): string {
  const magnitude = units < ZERO ? -units : units;
  const whole = magnitude / SCALE;
  const fraction = String(magnitude % SCALE).padStart(4, '0');
  return `${whole}.${fraction}`;
}

const directionOf = (units: bigint) => units < ZERO ? 'DBIT' : 'CRDT';
const signedText = (units: bigint) => `${units < ZERO ? '-' : ''}${amountText(units)}`;

function statement(h: BatchHistory): Uint8Array {
  const { first, second, total } = rowAmounts(h);
  const direction = directionOf(total);
  const indicator = (units: bigint) => h.notation === 'signed text only' ? '' : `<CdtDbtInd>${directionOf(units)}</CdtDbtInd>`;
  const written = (units: bigint) => h.notation === 'signed text only'
    ? signedText(units)
    : `${h.notation === 'negative text with direction' ? '-' : ''}${amountText(units)}`;
  const firstIndicator = directionOf(first) === direction ? '' : indicator(first);
  const detailCurrency = h.shape === 'foreign currency' ? ' Ccy="USD"' : h.inheritCurrency ? '' : ' Ccy="EUR"';
  const detailAmount = h.shape === 'unreadable detail' ? 'unavailable' : written(second);
  const secondDetail = h.shape === 'one detail' ? '' : `
      <TxDtls><Refs><AcctSvcrRef>B</AcctSvcrRef></Refs><Amt${detailCurrency}>${detailAmount}</Amt>${indicator(second)}</TxDtls>`;
  return new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Id>STATEMENT</Id>
  <Acct><Id><Othr><Id>Checking</Id></Othr></Id><Ccy>EUR</Ccy></Acct>
  <Ntry>
    <Amt Ccy="EUR">${written(total)}</Amt>${indicator(total)}<Sts><Cd>BOOK</Cd></Sts>
    <BookgDt><Dt>2026-03-02</Dt></BookgDt><AcctSvcrRef>BOOKING</AcctSvcrRef>
    <NtryDtls>
      <TxDtls><Refs><AcctSvcrRef>A</AcctSvcrRef></Refs><Amt Ccy="EUR">${written(first)}</Amt>${firstIndicator}</TxDtls>${secondDetail}
    </NtryDtls>
  </Ntry>
</Stmt></BkToCstmrStmt></Document>`);
}

oracleProperty<BatchHistory, BatchRow[]>({
  id: 'CAMT batch preserves the booked amount and currency',
  law: {
    statement: 'For every booked CAMT.053 entry in a known currency, several readable details split into individual rows when their signed amounts at four decimals add up exactly in the booked currency. Otherwise the booked entry is one row. An omitted detail currency inherits the booked currency.',
    authority: 'Import guide accounts-transactions/import-transactions-csv and v1.26.10 release notes: batch entries split only when their details add up exactly to the booked amount. camt053.ts draftsOf: a detail without a currency inherits the booked currency.',
    limits: 'One booked entry with a reference, a known currency, and one or two details. The amounts have four decimals or fewer. Date, merchant, remittance, and other amounts in the file are outside this property.',
  },
  owns: ['lib/import/camt053.ts#splitDetails', 'lib/import/camt053.ts#camtAmountUnits'],
  histories: {
    arbitrary: fc.record({
      debit: fc.boolean(),
      first: fc.integer({ min: 1, max: 1_000_000 }),
      inheritCurrency: fc.boolean(),
      large: fc.boolean(),
      notation: fc.constantFrom<AmountNotation>('direction', 'negative text with direction', 'signed text only'),
      oppositeSecond: fc.boolean(),
      second: fc.integer({ min: 1, max: 1_000_000 }),
      shape: fc.constantFrom<BatchShape>('balanced', 'off by one unit', 'foreign currency', 'unreadable detail', 'one detail'),
    }),
    constructed: [
      { name: 'balanced large debit', enters: ['balanced', 'debit', 'large', 'direction'], build: (h) => ({ ...h, debit: true, first: 25_000, large: true, notation: 'direction', oppositeSecond: false, second: 50_000, shape: 'balanced' }) },
      { name: 'large batch off by a ten-thousandth', enters: ['off by one unit', 'large'], build: (h) => ({ ...h, first: 10_000, large: true, oppositeSecond: false, second: 20_000, shape: 'off by one unit' }) },
      { name: 'detail in a different currency', enters: ['foreign currency', 'credit'], build: (h) => ({ ...h, debit: false, large: false, shape: 'foreign currency' }) },
      { name: 'balanced detail inherits the booked currency', enters: ['balanced', 'inherited currency'], build: (h) => ({ ...h, inheritCurrency: true, shape: 'balanced' }) },
      { name: 'unreadable detail', enters: ['unreadable detail'], build: (h) => ({ ...h, shape: 'unreadable detail' }) },
      { name: 'one detail stays a booked entry', enters: ['one detail'], build: (h) => ({ ...h, shape: 'one detail' }) },
      { name: 'a credit offsets part of a debit', enters: ['opposite directions'], build: (h) => ({ ...h, debit: true, first: 50_000, oppositeSecond: true, second: 25_000, shape: 'balanced' }) },
      { name: 'credit direction overrides negative text', enters: ['negative text with direction'], build: (h) => ({ ...h, debit: false, notation: 'negative text with direction', oppositeSecond: false, shape: 'balanced' }) },
      { name: 'signed amounts without indicators', enters: ['signed text only'], build: (h) => ({ ...h, debit: true, notation: 'signed text only', shape: 'balanced' }) },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['balanced', 'debit', 'credit', 'large', 'off by one unit', 'foreign currency', 'inherited currency', 'unreadable detail', 'one detail', 'opposite directions', 'direction', 'negative text with direction', 'signed text only'],
  },
  reached: (h) => [
    h.shape,
    h.notation,
    h.debit ? 'debit' : 'credit',
    ...(h.large ? ['large'] : []),
    ...(h.shape === 'balanced' && h.inheritCurrency ? ['inherited currency'] : []),
    ...(h.shape === 'balanced' && h.oppositeSecond ? ['opposite directions'] : []),
  ],
  model: (h) => {
    const { first, second, total } = rowAmounts(h);
    const row = (units: bigint, id: string): BatchRow => ({
      amount: Number(signedText(units)),
      currency: 'EUR',
      reference: `camt:${id}`,
    });
    return h.shape === 'balanced' ? [row(first, 'A'), row(second, 'B')] : [row(total, 'BOOKING')];
  },
  driver: async (h, observe) => {
    try {
      const { rows } = await camt053ImportAdapter.parse(statement(h), {});
      observe('rows', rows.map((row) => row.normalized
        ? { amount: row.normalized.amount, currency: row.normalized.currency, reference: row.normalized.externalId }
        : { error: row.error }));
    } catch (error) {
      observe('rows', { threw: String(error) });
    }
  },
  check: (_h, observations, expected) =>
    differs('rows', BATCH_TOTAL, observations.find((o) => o.checkpoint === 'rows')?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'splits a large batch even though its amounts differ beyond float precision',
      law: BATCH_TOTAL,
      history: { constructed: 'large batch off by a ten-thousandth' },
      corrupt: (trace, h) => {
        const { first, second } = rowAmounts(h);
        const row = (units: bigint, reference: string) => ({
          amount: Number(signedText(units)), currency: 'EUR', reference,
        });
        return trace.map((o) => ({ ...o, value: [row(first, 'camt:A'), row(second, 'camt:B')] }));
      },
    },
  ],
});
