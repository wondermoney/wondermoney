/**
 * This oracle owns what Recalculate balances reports for a manual account: the running balances
 * `recalculateAccount` stores, the account's balance, how many rows it says it changed, and the
 * balance audit entries it writes. It owns the comparison that decides whether a row changed,
 * `moved` and `changed` in `services/account/account-recalculation.service.ts`.
 *
 * ```ts
 * recalculateAccount(em, wallet)       // opening 100, rows +50, -20.004, +10   → balances 150, 129.996, 139.996
 *                                      // row 2 stored as 130 (0.004 off)       → rowsChanged 1, one audit entry
 * recalculateAccount(em, correctWallet) //                                      → rowsChanged 0, no audit entry
 * ```
 *
 * A balance off by 0.004 is wrong at the scale the money columns store (four decimals), so
 * putting it right is a change: the person who pressed Recalculate is told one row changed, and
 * the audit log says from what to what. A tolerance of half a cent, kept from when balances
 * were summed in floats, called that "already correct".
 *
 * Two parts decide the answer. The exact chain is the opening balance plus each booked amount,
 * in date order, at four decimals. A row changed when its stored balance differs from its exact
 * one at that scale.
 *
 * The laws:
 *
 * - Every correction is reported and audited. For every manual account with an opening balance
 *   and booked rows whose stored running balances (or owner-currency balances) are off by any amount
 *   (none, a ten-thousandth, less than half a cent, or whole units) or missing, `recalculateAccount` stores the exact chain, sets the
 *   account's balance to its tail, reports as changed exactly the rows whose stored balances
 *   differed at four decimals or were missing, and writes one balance audit entry for each. The recalculation
 *   tests: "every row it corrects is audited. A correct account changes nothing". Balances are
 *   `numeric(18, 4)`, and `moved` compares "the canonical numbers of four-decimal values".
 *   Decision by nip10 (GitHub nip10), 2026-12-04: a change at the columns' four
 *   decimals counts, compared exactly.
 * - A corrected conversion counts as a changed row even if both running balances and the FX
 *   status stay the same. The conversion has its own audit entry. The authority is
 *   `AccountRecalculationResult.rowsChanged` and the audit contract in `fx-reconvert.service.ts`.
 *
 * The model sums the amounts in integer ten-thousandths. Histories are accounts of one to six
 * booked rows in the owner's currency, amounts and the opening balance up to ±500 with four
 * decimals, and each stored balance (with its owner-currency balance) off by an offset that is
 * mostly zero, sometimes a few ten-thousandths, and sometimes whole units. Constructed histories
 * reach a correct account, a row a ten-thousandth off, a row 0.004 off, and a row units off. The
 * driver seeds each account on the in-process database, runs `recalculateAccount`, and reads the
 * rows, the account and the audit log back.
 *
 * For the conversion law, a manual USD account with one booked row has correct running balances
 * but can have an outdated provisional conversion to EUR. The model calculates the amount from
 * the supplied rate and compares the stored amount, balances, status, counts and audit events.
 * Bank-linked accounts, other FX scenarios and the chain-rebuild counts are outside.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';
import { vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { FxStatus, Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { recalculateAccount } from '@service/account/account-recalculation.service';

interface Expected { accountBalance: number; audits: number; balances: number[]; rowsChanged: number }
interface RecalcHistory { opening: number; rows: Row[] }
/**
 * Amounts and offsets in ten-thousandths, the money columns' unit: how far the stored balance and
 * the stored owner-currency balance are off, or whether the row has no stored balance at all.
 */
interface Row { amount: number; missing: boolean; offset: number; ownerOffset: number }

const db = useTestDatabase();
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n, 12));

const unitsArb = fc.integer({ max: 5_000_000, min: -5_000_000 });
const offsetArb = fc.oneof(
  { arbitrary: fc.constant(0), weight: 6 },
  { arbitrary: fc.integer({ max: 49, min: -49 }), weight: 2 },
  { arbitrary: fc.integer({ max: 1_000_000, min: -1_000_000 }), weight: 2 },
);
const historyArb: fc.Arbitrary<RecalcHistory> = fc.record({
  opening: unitsArb,
  rows: fc.array(fc.record({ amount: unitsArb, missing: fc.oneof({ arbitrary: fc.constant(false), weight: 9 }, { arbitrary: fc.constant(true), weight: 1 }), offset: offsetArb, ownerOffset: offsetArb }), { maxLength: 6, minLength: 1 }),
});

/** Ten-thousandths as the decimal they are, read as the JS number nearest it. */
function toAmount(units: number): number {
  const magnitude = Math.abs(units);
  const text = `${Math.floor(magnitude / 10_000)}.${String(magnitude % 10_000).padStart(4, '0')}`;
  return units < 0 && magnitude > 0 ? -Number(text) : Number(text);
}

/** The exact running balances, in ten-thousandths. */
function chain(h: RecalcHistory): number[] {
  let balance = h.opening;
  return h.rows.map((row) => (balance += row.amount));
}

/** A row is corrected when it had no stored balance, or either stored balance was off. */
const isOff = (row: Row) => row.missing || row.offset !== 0 || row.ownerOffset !== 0;

const EVERY_CORRECTION = 'every correction is reported and audited';

oracleProperty<RecalcHistory, Expected>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'rowsChanged' ? { ...o, value: 0 } : o)),
      history: { constructed: 'a row units off' },
      law: EVERY_CORRECTION,
      name: 'a correction reported as already correct',
    },
  ],
  check: (_h, observations, expected) => {
    const seen = (checkpoint: string) => observations.find((o) => o.checkpoint === checkpoint)?.value;
    return (
      differs('balances', EVERY_CORRECTION, seen('balances'), expected.balances) ??
      differs('accountBalance', EVERY_CORRECTION, seen('accountBalance'), expected.accountBalance) ??
      differs('rowsChanged', EVERY_CORRECTION, seen('rowsChanged'), expected.rowsChanged) ??
      differs('audits', EVERY_CORRECTION, seen('audits'), expected.audits) ??
      pass
    );
  },
  driver: async (h, observe) => {
    try {
      const em = db.em();
      const household = await seedHousehold(em);
      const exact = chain(h);
      const account = await addAccount(em, household, { appuserCurrencyBalance: 0, balance: 0, name: 'Wallet' });
      account.openingBalance = toAmount(h.opening);
      account.openingBalanceDate = day(0);
      await em.flush();
      const keys: number[] = [];
      for (const [index, row] of h.rows.entries()) {
        const transaction = await addTransaction(em, household, { account, amount: toAmount(row.amount), date: day(index + 1), status: 'BOOKED' });
        transaction.balance = row.missing ? undefined : toAmount((exact[index] ?? 0) + row.offset);
        transaction.appuserCurrencyBalance = row.missing ? undefined : toAmount((exact[index] ?? 0) + row.ownerOffset);
        keys.push(transaction.transactionKey);
      }
      await em.flush();
      const result = await recalculateAccount(db.em(), account.accountKey, { now: day(30) });
      const reader = db.em();
      const balances = await Promise.all(keys.map(async (key) => (await reader.findOneOrFail(Transaction, { transactionKey: key }, { filters: false })).balance));
      observe('balances', balances);
      observe('accountBalance', (await reader.findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance);
      observe('rowsChanged', result?.rowsChanged ?? null);
      observe('audits', await reader.count(TransactionAuditLog, { accountKey: { accountKey: account.accountKey } }, { filters: false }));
    } catch (error) {
      observe('balances', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: historyArb,
    constructed: [
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row) => ({ ...row, missing: false, offset: 0, ownerOffset: 0 })) }),
        enters: ['already correct'],
        name: 'already correct',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: false, offset: i === 0 ? 1 : 0, ownerOffset: i === 0 ? 1 : 0 })) }),
        enters: ['a ten-thousandth off'],
        name: 'a ten-thousandth off',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: false, offset: i === 0 ? 40 : 0, ownerOffset: i === 0 ? 40 : 0 })) }),
        enters: ['under half a cent off'],
        name: 'a row 0.004 off',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: false, offset: i === 0 ? 500_000 : 0, ownerOffset: i === 0 ? 500_000 : 0 })) }),
        enters: ['units off'],
        name: 'a row units off',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: false, offset: i === 0 ? 40 : 0, ownerOffset: 0 })) }),
        enters: ['only the balance off'],
        name: 'only the balance off',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: false, offset: 0, ownerOffset: i === 0 ? 40 : 0 })) }),
        enters: ['only the owner-currency balance off'],
        name: 'only the owner-currency balance off',
      },
      {
        build: (g: RecalcHistory): RecalcHistory => ({ opening: g.opening, rows: g.rows.map((row, i) => ({ ...row, missing: i === 0, offset: 0, ownerOffset: 0 })) }),
        enters: ['no stored balance'],
        name: 'no stored balance',
      },
    ],
    fixedSeeds: [1, 2],
    measured: ['several rows off'],
    runs: 25,
    states: ['already correct', 'a ten-thousandth off', 'under half a cent off', 'units off', 'only the balance off', 'only the owner-currency balance off', 'no stored balance'],
  },
  id: 'account recalculation: every correction is reported and audited',
  law: {
    authority:
      'src/services/account/__tests__/account-recalculation.test.ts header: "every row it corrects is audited. A correct account changes nothing"; account-recalculation.service.ts moved: "Both sides are the canonical numbers of four-decimal values"; utils/money.ts moneyEquals. Decision by nip10 (GitHub nip10), 2026-12-04: a change at the columns\' four decimals counts, compared exactly.',
    limits: 'Manual accounts in the owner\'s currency. Bank-linked accounts, currency conversion and the chain-rebuild counts in balance-chain.service.ts are outside.',
    statement:
      'For every manual account with an opening balance and booked rows whose stored running balances (or owner-currency balances) are off by any amount or missing, recalculateAccount stores the exact chain, sets the account\'s balance to its tail, reports as changed exactly the rows whose stored balances differed at four decimals or were missing, and writes one balance audit entry for each.',
  },
  // The exact chain; a row changed when its stored balance was off at all.
  model: (h) => {
    const exact = chain(h);
    const changed = h.rows.filter(isOff).length;
    return { accountBalance: toAmount(exact.at(-1) ?? h.opening), audits: changed, balances: exact.map(toAmount), rowsChanged: changed };
  },
  owns: [
    'src/services/account/account-recalculation.service.ts#moved',
    'src/services/account/account-recalculation.service.ts#changed',
  ],
  reached: (h) => {
    const off = h.rows.filter((row) => !row.missing && (row.offset !== 0 || row.ownerOffset !== 0));
    const states: string[] = [];
    if (!h.rows.some(isOff)) states.push('already correct');
    if (h.rows.some((row) => row.missing)) states.push('no stored balance');
    if (off.some((row) => row.offset !== 0 && row.ownerOffset === 0)) states.push('only the balance off');
    if (off.some((row) => row.offset === 0 && row.ownerOffset !== 0)) states.push('only the owner-currency balance off');
    if (off.some((row) => Math.abs(row.offset) === 1 || Math.abs(row.ownerOffset) === 1)) states.push('a ten-thousandth off');
    if (off.some((row) => (row.offset !== 0 && Math.abs(row.offset) < 50) || (row.ownerOffset !== 0 && Math.abs(row.ownerOffset) < 50))) states.push('under half a cent off');
    if (off.some((row) => Math.abs(row.offset) >= 10_000 || Math.abs(row.ownerOffset) >= 10_000)) states.push('units off');
    if (h.rows.filter(isOff).length > 1) states.push('several rows off');
    return states;
  },
  timeout: 300_000,
});

interface ConversionHistory {
  amount: number;
  opening: number;
  storedRate: number;
}

interface ConversionObservation {
  accountBalance: null | number;
  accountOwnerBalance: null | number;
  auditEvents: TransactionAuditEventType[];
  balance: number;
  converted: number;
  fxStatus: FxStatus;
  ownerBalance: number;
  reconverted: number;
  rowsChanged: number;
}

const CONVERSION_CORRECTION = 'a corrected conversion counts as a changed row';
const AVAILABLE_RATE = 0.5;

oracleProperty<ConversionHistory, ConversionObservation>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { ...Object(o.value), rowsChanged: 0 } })),
      history: { constructed: 'only converted amount changes' },
      law: CONVERSION_CORRECTION,
      name: 'a converted amount is changed but the row is not counted',
    },
  ],
  check: (_h, observations, expected) =>
    differs('result', CONVERSION_CORRECTION, observations.find((o) => o.checkpoint === 'result')?.value, expected) ?? pass,
  driver: async (h, observe) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    const balance = h.opening + h.amount;
    const account = await addAccount(em, household, { appuserCurrencyBalance: balance / 2, balance, currency: usd });
    account.openingBalance = h.opening;
    account.fxStatus = FxStatus.PROVISIONAL;
    const row = await addTransaction(em, household, { account, amount: h.amount, appuserCurrencyBalance: balance / 2, date: day(20), status: 'BOOKED' });
    row.balance = balance;
    row.settlementCurrencyKey = usd;
    row.appuserSettlementAmount = h.amount * h.storedRate;
    row.appuserCurrencyExchangeRate = h.storedRate;
    row.fxStatus = FxStatus.PROVISIONAL;
    em.create(ExchangeRateOverride, { date: day(1), fromCurrency: usd, rate: AVAILABLE_RATE, tenantKey: household.tenant, toCurrency: household.currency }, { partial: true });
    await em.flush();

    const result = await recalculateAccount(db.em(), account.accountKey, { now: day(25) });
    const reader = db.em();
    const stored = await reader.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false });
    const audits = await reader.find(TransactionAuditLog, { transactionKey: row }, { filters: false });
    observe('result', {
      accountBalance: result?.balanceAfter,
      accountOwnerBalance: result?.appuserCurrencyBalanceAfter,
      auditEvents: audits.map((audit) => audit.eventType),
      balance: stored.balance,
      converted: stored.appuserSettlementAmount,
      fxStatus: stored.fxStatus,
      ownerBalance: stored.appuserCurrencyBalance,
      reconverted: result?.amountsReconverted,
      rowsChanged: result?.rowsChanged,
    });
  },
  histories: {
    arbitrary: fc.record({
      amount: fc.integer({ max: 500, min: -500 }),
      opening: fc.integer({ max: 1000, min: 0 }),
      storedRate: fc.constantFrom(0.25, AVAILABLE_RATE, 0.75),
    }),
    constructed: [
      { build: (h) => ({ ...h, amount: Math.max(1, Math.abs(h.amount)), storedRate: 0.25 }), enters: ['converted amount changes'], name: 'only converted amount changes' },
      { build: (h) => ({ ...h, storedRate: AVAILABLE_RATE }), enters: ['conversion is current'], name: 'conversion is current' },
      { build: (h) => ({ ...h, amount: 0, storedRate: 0.75 }), enters: ['rate changes with zero amount'], name: 'rate changes with zero amount' },
    ],
    fixedSeeds: [1, 2],
    runs: 10,
    states: ['converted amount changes', 'conversion is current', 'rate changes with zero amount'],
  },
  id: 'account recalculation: a corrected conversion counts as a changed row',
  law: {
    authority: 'AccountRecalculationResult.rowsChanged: "Chain rows whose stored balance or converted amount changed." fx-reconvert.service.ts reconvertAccountRows: audits each change as a system edit.',
    limits: 'One booked transaction in a manual foreign-currency account. Both running balances already agree with the ledger, and the available rate is still provisional.',
    statement: 'For every manual foreign-currency account in this scenario, recalculation updates an amount when a better rate changes it, reports that row as changed even with both balances and FX status unchanged, and writes a system edit audit. An already correct conversion needs no change or audit.',
  },
  model: (h) => {
    const balance = h.opening + h.amount;
    const converted = h.amount / 2;
    const reconverted = h.storedRate === AVAILABLE_RATE ? 0 : 1;
    return {
      accountBalance: balance,
      accountOwnerBalance: balance / 2,
      auditEvents: reconverted ? [TransactionAuditEventType.SYSTEM_EDIT] : [],
      balance,
      converted,
      fxStatus: FxStatus.PROVISIONAL,
      ownerBalance: balance / 2,
      reconverted,
      rowsChanged: converted === h.amount * h.storedRate ? 0 : 1,
    };
  },
  owns: ['src/services/account/account-recalculation.service.ts#changed'],
  reached: (h) => [h.storedRate === AVAILABLE_RATE ? 'conversion is current' : h.amount === 0 ? 'rate changes with zero amount' : 'converted amount changes'],
});
