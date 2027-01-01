import type Big from 'big.js';

import type { Transaction } from '@entity/Transaction';
import { isForeignToAccount } from '@service/transaction/balance-chain.service';
import { fundedSettlementAmount } from '@service/transaction/funded-settlement';
import { big } from '@utils/money';

/*
 * What a payment is to the goals that pay for it.
 *
 * A transaction stores its amount twice: in its owner's main currency and, as settled, in its
 * account's. A goal pays in its own currency, so it can pay when that is one of the two. Goals in both
 * can pay for one transaction. Their amounts are never added up: each is a share of the payment's
 * amount in its own currency, and the shares together are at most the whole payment.
 *
 * The shares are read from the amounts stored now. When those change (a bank books another amount, a
 * better rate replaces an estimate), what left each goal stays and only its share moves.
 */

type Numeric = null | number | string;

/** The stored amounts of a transaction, negative when it is money out. */
export interface StoredPayment {
  ownerAmount: Numeric;
  ownerCurrency: null | number;
  settlement: Numeric;
  settlementCurrency: null | number;
  /** The settlement amount, less what the bank has since taken off an edited one. */
  standing: Numeric;
}

/** Money of one currency a goal paid. */
export interface PaidByGoal {
  amount: number | string;
  currency: number;
}

export function storedPaymentOf(transaction: Transaction): StoredPayment {
  return {
    ownerAmount: transaction.appuserSettlementAmount ?? null,
    ownerCurrency: transaction.appuserCurrencyKey?.currencyKey ?? null,
    settlement: transaction.editedSettlementAmount ?? transaction.settlementAmount ?? null,
    settlementCurrency: (transaction.settlementCurrencyKey ?? transaction.accountKey?.currencyKey)?.currencyKey ?? null,
    standing: fundedSettlementAmount(transaction),
  };
}

/** What was paid in `currency`, above zero for money out; null when the payment has no amount in it. */
export function paidIn(payment: StoredPayment, currency: number): Big | null {
  const ownerCurrency = payment.ownerCurrency ?? payment.settlementCurrency ?? currency;
  if (ownerCurrency === currency && payment.ownerAmount !== null) return big(payment.ownerAmount).neg();
  if (payment.settlementCurrency === currency && payment.settlement !== null) return big(payment.settlement).neg();
  return null;
}

/**
 * What a goal in `currency` may pay toward, or null. A row still in the purchase's own currency is not
 * settled, so only its owner's amount counts: the other gives way to one in the account's currency once
 * a rate arrives.
 */
export function payableIn(transaction: Transaction, currency: number): Big | null {
  const payment = storedPaymentOf(transaction);
  if (isForeignToAccount(transaction) && (payment.ownerCurrency !== currency || payment.ownerAmount === null)) return null;
  return paidIn(payment, currency);
}

/**
 * What goals paid, as an amount of `currency`: an amount in the payment's other currency counts for
 * the share of the payment it is. `complete` is false when one is in a currency the payment has no
 * amount in any longer: its share isn't known, and it is left out.
 */
export function paidByGoals(payment: StoredPayment, fundings: readonly PaidByGoal[], currency: number): { amount: Big; complete: boolean } {
  const paid = paidIn(payment, currency);
  let [amount, complete] = [big(0), true];
  for (const [from, ofCurrency] of Map.groupBy(fundings, (funding) => funding.currency)) {
    const sum = ofCurrency.reduce((total, funding) => total.plus(funding.amount), big(0));
    const whole = paidIn(payment, from);
    if (from === currency) amount = amount.plus(sum);
    // Divided last, so that what is left is exact whenever it can be typed.
    else if (paid && whole?.gt(0)) amount = amount.plus(sum.times(paid).div(whole));
    else complete = false;
  }
  return { amount, complete };
}

/**
 * What is left to pay, never below zero, of the `payable` a goal in `currency` may pay toward: nothing
 * when the share another goal paid isn't known. A bank that lowered the payment below an edited amount
 * lowers it in both currencies.
 */
export function leftToPay(payment: StoredPayment, payable: Big, fundings: readonly PaidByGoal[], currency: number): Big {
  const covered = paidByGoals(payment, fundings, currency);
  const settled = big(payment.settlement);
  const stands = settled.eq(0) ? payable : payable.times(big(payment.standing)).div(settled);
  const left = stands.minus(covered.amount);
  return covered.complete && left.gt(0) ? left : big(0);
}
