/**
 * This oracle owns whether a saved loan repayment still counts after its payment changed, and how much
 * that payment can fund: `repaymentFitsTransaction` and `repaymentPaymentMaximum`.
 *
 * ```ts
 * const eur = { currencyKey: 1 }, usd = { currencyKey: 2 }
 * const loan = { currencyKey: eur }, repayment = { totalPaymentAmount: 50 }
 * repaymentFitsTransaction(repayment, { originalAmount: -50, settlementAmount: -49.99 }, loan) // → true
 * repaymentFitsTransaction(repayment, { originalAmount: -50, settlementAmount: -49.9899 }, loan) // → false
 * repaymentFitsTransaction({ totalPaymentAmount: 0.01 }, { settlementAmount: -50, editedSettlementAmount: 0 }, loan)
 * // → false: the one cent of tolerance never turns zero into a payment
 * const abroad = { originalAmount: -50, originalCurrencyKey: eur, settlementAmount: -40, settlementCurrencyKey: usd }
 * repaymentPaymentMaximum(abroad, 1) // → 50: the bank says the 40 dollars were 50 euros
 * repaymentPaymentMaximum({ ...abroad, editedSettlementAmount: -36, uneditedSettlementAmount: -40 }, 1) // → 45
 * repaymentPaymentMaximum({ ...abroad, originalCurrencyKey: usd }, 1) // → null: nothing in euros, so no cap
 * ```
 *
 * A saved allocation can outlive the payment that funded it. The repayment guide
 * keeps the allocation available for correction when the bank settles a smaller
 * outflow. A zero edit and an incoming settlement both suspend it. The repayment
 * limit allows exactly one cent of difference in the loan's own currency.
 *
 * The law:
 *
 * - Funded by the current outflow. The current outflow must fund the allocation within one cent when the
 *   bank records a comparable amount, and an edit preserves the selected fraction of the bank's original
 *   amount. The repayment guide and the bank-amount integration tests use that amount as the cap.
 *
 * Compare the allocation and effective movement in integer ledger units. If
 * the bank supplies an original amount in the loan's currency, an amount
 * edit retains the same fraction of that amount. A foreign payment without
 * comparable bank amounts supplies no exact cap. PostgreSQL integration
 * tests cover whether the same allocations apply to the loan balance.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { Currency } from '@entity/Currency';

import { repaymentFitsTransaction, repaymentPaymentMaximum } from '../loan-repayment-validity';

interface History {
  allocated: number;
  edited: null | number;
  original: number;
  originalCurrency: PaymentCurrency;
  settlement: null | number;
  settlementCurrency: PaymentCurrency;
  uneditedSettlement: null | number;
}

interface Observation {
  applies: boolean;
  maximum: null | number;
}

type PaymentCurrency = 'foreign' | 'legacy' | 'same';
const LAW = 'only a funded outflow applies the saved repayment allocation';
const UNIT = 10_000;
const local = Object.assign(new Currency(), { code: 'EUR', currencyKey: 1, num: '978' });
const foreign = Object.assign(new Currency(), { code: 'USD', currencyKey: 2, num: '840' });
const currencies = { foreign, legacy: undefined, same: local };
const history = (patch: Partial<History> = {}): History => ({
  allocated: 500_000, edited: null, original: -500_000, originalCurrency: 'same', settlement: -500_000, settlementCurrency: 'same', uneditedSettlement: null, ...patch,
});

function outcome({ allocated, edited, original, originalCurrency, settlement, settlementCurrency, uneditedSettlement }: History): Observation {
  const selected = edited ?? settlement ?? original;
  const booked = uneditedSettlement !== null && selected < uneditedSettlement ? uneditedSettlement : selected;
  if (booked >= 0) return { applies: false, maximum: 0 };
  const currency = settlementCurrency === 'legacy' ? originalCurrency : settlementCurrency;
  let maximum = -booked;
  if (currency === 'foreign') {
    const bank = -(uneditedSettlement ?? settlement ?? 0);
    if (originalCurrency !== 'same' || bank <= 0 || original >= 0) return { applies: true, maximum: null };
    const numerator = booked * original;
    maximum = Math.floor((2 * numerator + bank) / (2 * bank));
  }
  return { applies: allocated <= maximum + 100, maximum: maximum / UNIT };
}

oracleProperty<History, 'threw' | Observation>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation applies' ? { ...item, value: { applies: true, maximum: 0 } } : item),
      history: { constructed: 'the bank reverses the payment' },
      law: LAW,
      name: 'applies a positive settlement of the same size',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation applies' ? { ...item, value: { applies: false, maximum: 40 } } : item),
      history: { constructed: 'settlement is in another currency' },
      law: LAW,
      name: 'caps a foreign settlement at its face value',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation applies' ? { ...item, value: { applies: true, maximum: 50 } } : item),
      history: { constructed: 'an edited payment keeps the proportional part of the bank original' },
      law: LAW,
      name: 'uses the whole bank original after an amount edit',
    },
  ],
  check: (_history, seen, expected) => differs('allocation applies', LAW, seen.find((item) => item.checkpoint === 'allocation applies')?.value, expected) ?? pass,
  driver: ({ allocated, edited, original, originalCurrency, settlement, settlementCurrency, uneditedSettlement }, observe) => {
    let result: 'threw' | Observation;
    try {
      const transaction = {
        editedSettlementAmount: edited == null ? undefined : edited / UNIT,
        originalAmount: original / UNIT,
        originalCurrencyKey: currencies[originalCurrency],
        settlementAmount: settlement == null ? undefined : settlement / UNIT,
        settlementCurrencyKey: currencies[settlementCurrency],
        uneditedSettlementAmount: uneditedSettlement == null ? undefined : uneditedSettlement / UNIT,
      };
      result = {
        applies: repaymentFitsTransaction({ totalPaymentAmount: allocated / UNIT }, transaction, { currencyKey: local }),
        maximum: repaymentPaymentMaximum(transaction, local.currencyKey),
      };
    } catch {
      result = 'threw';
    }
    observe('allocation applies', result);
  },
  histories: {
    arbitrary: fc.record({
      allocated: fc.integer({ max: 1_000_000, min: 1 }),
      edited: fc.option(fc.integer({ max: 1_000_000, min: -1_000_000 })),
      original: fc.integer({ max: 1_000_000, min: -1_000_000 }),
      originalCurrency: fc.constantFrom('foreign', 'legacy', 'same'),
      settlement: fc.option(fc.integer({ max: 1_000_000, min: -1_000_000 })),
      settlementCurrency: fc.constantFrom('foreign', 'legacy', 'same'),
      uneditedSettlement: fc.option(fc.integer({ max: 1_000_000, min: -1_000_000 })),
    }),
    constructed: [
      { build: () => history({ settlement: 500_000 }), enters: ['suspended'], name: 'the bank reverses the payment' },
      { build: () => history({ edited: 0 }), enters: ['suspended'], name: 'a zero edit takes precedence over a negative settlement' },
      { build: () => history({ edited: -500_000, uneditedSettlement: 500_000 }), enters: ['suspended'], name: 'the bank reverses a transaction with a saved negative edit' },
      { build: () => history({ edited: -500_000, uneditedSettlement: -300_000 }), enters: ['suspended'], name: 'a smaller bank settlement caps an older edit' },
      { build: () => history({ allocated: 100, edited: 0 }), enters: ['suspended'], name: 'one cent of allowance never turns zero into an outflow' },
      { build: () => history({ settlement: -499_900 }), enters: ['applied'], name: 'the payment is exactly one cent smaller' },
      { build: () => history({ settlement: -499_899 }), enters: ['suspended'], name: 'the payment is more than one cent smaller' },
      { build: () => history({ originalCurrency: 'foreign', settlement: -400_000, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'settlement is in another currency' },
      { build: () => history({ settlement: -400_000, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'the bank records the original in the loan currency' },
      { build: () => history({ original: 0, settlement: -400_000, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'a zero original amount cannot establish a foreign funding limit' },
      { build: () => history({ edited: -400_000, settlement: 0, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'a saved foreign edit has no exchange evidence from a zero bank amount' },
      { build: () => history({ edited: -360_000, settlement: -360_000, settlementCurrency: 'foreign', uneditedSettlement: -400_000 }), enters: ['suspended'], name: 'an edited payment keeps the proportional part of the bank original' },
      { build: () => history({ allocated: 101, edited: -1, original: -1, settlement: -2, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'the exact half ledger unit rounds up before the cent tolerance' },
      { build: () => history({ originalCurrency: 'foreign', settlement: -400_000, settlementCurrency: 'legacy' }), enters: ['applied'], name: 'the original currency supplies the missing settlement currency' },
      { build: () => history({ originalCurrency: 'legacy', settlement: null, settlementCurrency: 'legacy' }), enters: ['applied'], name: 'a legacy row supplies only the original payment' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['applied', 'suspended'],
  },
  id: 'repayment allocation follows the current payment',
  law: {
    authority: 'The repayment guide and the bank-amount integration tests use the bank-recorded amount in the loan currency as the cap.',
    limits: 'Four-decimal amounts and one-cent tolerance. No assumed exchange rate in the funding check.',
    statement: 'The current outflow must fund the allocation within one cent when the bank records a comparable amount. An edit preserves the selected fraction of the bank’s original amount.',
  },
  model: outcome,
  owns: [
    'src/services/loan/loan-repayment-validity.ts#fundingSettlementAmount',
    'src/services/loan/loan-repayment-validity.ts#repaymentFitsTransaction',
    'src/services/loan/loan-repayment-validity.ts#repaymentPaymentMaximum',
  ],
  reached: (input) => outcome(input).applies ? ['applied'] : ['suspended'],
});
