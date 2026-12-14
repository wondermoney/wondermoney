/**
 * A saved allocation can outlive the payment that funded it. The repayment guide
 * keeps the allocation available for correction when the bank settles a smaller
 * outflow. A zero edit and an incoming settlement both suspend it. The repayment
 * limit allows exactly one cent of difference in the loan's own currency.
 *
 * Compare the saved allocation and the effective movement in integer ledger
 * units. A foreign payment enters only the direction check because its amount
 * cannot be compared at face value. The SQL readers and booking dates have
 * separate integration coverage.
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { Currency } from '@entity/Currency';

import { repaymentFitsTransaction } from '../loan-repayment-validity';

interface History {
  allocated: number;
  edited: null | number;
  original: number;
  originalCurrency: PaymentCurrency;
  settlement: null | number;
  settlementCurrency: PaymentCurrency;
}

type PaymentCurrency = 'foreign' | 'legacy' | 'same';
const LAW = 'only a funded outflow applies the saved repayment allocation';
const UNIT = 10_000;
const local = Object.assign(new Currency(), { code: 'EUR', currencyKey: 1, num: '978' });
const foreign = Object.assign(new Currency(), { code: 'USD', currencyKey: 2, num: '840' });
const currencies = { foreign, legacy: undefined, same: local };
const history = (patch: Partial<History> = {}): History => ({
  allocated: 500_000, edited: null, original: -500_000, originalCurrency: 'same', settlement: -500_000, settlementCurrency: 'same', ...patch,
});

function allocationApplies({ allocated, edited, original, originalCurrency, settlement, settlementCurrency }: History) {
  const booked = edited ?? settlement ?? original;
  const currency = settlementCurrency === 'legacy' ? originalCurrency : settlementCurrency;
  return booked < 0 && (currency === 'foreign' || allocated + booked <= 100);
}

oracleProperty<History, 'threw' | boolean>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation applies' ? { ...item, value: true } : item),
      history: { constructed: 'the bank reverses the payment' },
      law: LAW,
      name: 'applies a positive settlement of the same size',
    },
    {
      corrupt: (trace) => trace.map((item) => item.checkpoint === 'allocation applies' ? { ...item, value: false } : item),
      history: { constructed: 'settlement is in another currency' },
      law: LAW,
      name: 'caps a foreign settlement at its face value',
    },
  ],
  check: (_history, seen, expected) => differs('allocation applies', LAW, seen.find((item) => item.checkpoint === 'allocation applies')?.value, expected) ?? pass,
  driver: ({ allocated, edited, original, originalCurrency, settlement, settlementCurrency }, observe) => {
    let result: 'threw' | boolean;
    try {
      result = repaymentFitsTransaction({ totalPaymentAmount: allocated / UNIT }, {
        editedSettlementAmount: edited == null ? undefined : edited / UNIT,
        originalAmount: original / UNIT,
        originalCurrencyKey: currencies[originalCurrency],
        settlementAmount: settlement == null ? undefined : settlement / UNIT,
        settlementCurrencyKey: currencies[settlementCurrency],
      }, { currencyKey: local });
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
    }),
    constructed: [
      { build: () => history({ settlement: 500_000 }), enters: ['suspended'], name: 'the bank reverses the payment' },
      { build: () => history({ edited: 0 }), enters: ['suspended'], name: 'a zero edit takes precedence over a negative settlement' },
      { build: () => history({ allocated: 100, edited: 0 }), enters: ['suspended'], name: 'one cent of allowance never turns zero into an outflow' },
      { build: () => history({ settlement: -499_900 }), enters: ['applied'], name: 'the payment is exactly one cent smaller' },
      { build: () => history({ settlement: -499_899 }), enters: ['suspended'], name: 'the payment is more than one cent smaller' },
      { build: () => history({ settlement: -400_000, settlementCurrency: 'foreign' }), enters: ['applied'], name: 'settlement is in another currency' },
      { build: () => history({ originalCurrency: 'foreign', settlement: -400_000, settlementCurrency: 'legacy' }), enters: ['applied'], name: 'the original currency supplies the missing settlement currency' },
      { build: () => history({ originalCurrency: 'legacy', settlement: null, settlementCurrency: 'legacy' }), enters: ['applied'], name: 'a legacy row supplies only the original payment' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['applied', 'suspended'],
  },
  id: 'repayment allocation follows the current payment',
  law: {
    authority: 'The repayment ledger preserves a saved allocation for review when a same-currency payment is underfunded or a payment reverses.',
    limits: 'Four-decimal amounts and one-cent tolerance, with foreign settlements compared only by direction.',
    statement: 'The current outflow, including an explicit edit, must fund the allocation within one cent when the currencies are comparable.',
  },
  model: allocationApplies,
  owns: ['src/services/loan/loan-repayment-validity.ts#repaymentFitsTransaction'],
  reached: (input) => allocationApplies(input) ? ['applied'] : ['suspended'],
});
