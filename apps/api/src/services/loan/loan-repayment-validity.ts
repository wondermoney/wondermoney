import type { EntityManager } from '@mikro-orm/core';
import { Big } from 'big.js';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';
import { effectiveSettlementAmount } from '@service/transaction/transaction-split.service';
import { ConflictError, ERROR_CODE } from '@utils/errors';
import { big } from '@utils/money';

import { exceedsRepaymentLimit, REPAYMENT_LIMIT_TOLERANCE } from './loan-calculation.service';
import { LINK_LOAN, liveLoanLinkSql, liveLoanLinkWhere } from './loan-link';

type Payment = Pick<Transaction, 'editedSettlementAmount' | 'originalAmount' | 'originalCurrencyKey' | 'settlementAmount' | 'settlementCurrencyKey' | 'uneditedSettlementAmount'>;

/** A saved edit can cover part of the current bank payment, even after the bank revises it. */
export function fundingSettlementAmount(transaction: Payment, editedAmount?: number): number {
  const amount = editedAmount ?? effectiveSettlementAmount(transaction) ?? transaction.originalAmount ?? 0;
  return Math.max(amount, transaction.uneditedSettlementAmount ?? amount);
}

/** The bank-confirmed cap in the loan's currency, if the transaction records that currency. */
export function repaymentPaymentMaximum(transaction: Payment, loanCurrencyKey: number, editedAmount?: number): null | number {
  const amount = fundingSettlementAmount(transaction, editedAmount);
  if (amount >= 0) return 0;
  const originalCurrency = transaction.originalCurrencyKey?.currencyKey;
  const settlementCurrency = transaction.settlementCurrencyKey?.currencyKey ?? originalCurrency;
  if (settlementCurrency == null || settlementCurrency === loanCurrencyKey) return -amount;

  // The provider's two amounts capture the actual exchange, including the bank's rate.
  // An amount edit selects a portion of that payment, so apply the same proportion.
  const original = transaction.originalAmount ?? 0;
  const settlement = transaction.uneditedSettlementAmount ?? transaction.settlementAmount ?? 0;
  if (originalCurrency !== loanCurrencyKey || original >= 0 || settlement >= 0) return null;
  return big(-original).times(amount).div(settlement).round(4, Big.roundHalfUp).toNumber();
}

/**
 * Refuse an edit after which the payment no longer covers the loan repayments linked to it: they
 * would stop counting, and the loan would owe more. `editedAmount` is the amount it would get;
 * without it, the payment is taken as it now stands.
 */
export async function assertRepaymentsStayCovered(em: EntityManager, transaction: Transaction, tenantKey: number, editedAmount?: number): Promise<void> {
  const repayments = await em.find(
    LoanRepaymentLink, { ...liveLoanLinkWhere(), tenantKey: { tenantKey }, transactionKey: transaction }, { fields: ['loanKey.currencyKey', 'totalPaymentAmount'], filters: { [HIDDEN_FILTER]: false }, populate: ['loanKey'] },
  );
  if (repayments.length === 0) return;
  const byCurrency = new Map<number, ReturnType<typeof big>>();
  for (const repayment of repayments) {
    const currency = repayment.loanKey.currencyKey.currencyKey;
    byCurrency.set(currency, big(byCurrency.get(currency)).plus(repayment.totalPaymentAmount));
  }
  const underfunded = [...byCurrency].some(([currency, allocated]) => {
    const maximum = repaymentPaymentMaximum(transaction, currency, editedAmount);
    return maximum !== null && exceedsRepaymentLimit(allocated, maximum);
  });
  if (fundingSettlementAmount(transaction, editedAmount) >= 0 || underfunded) {
    throw new ConflictError('Adjust the loan repayment before changing this transaction', ERROR_CODE.TRANSACTION_HAS_LOAN_REPAYMENT);
  }
}

/** A provider correction can invalidate a saved split without deleting the user's allocation. */
export function repaymentFitsTransaction(
  link: Pick<LoanRepaymentLink, 'totalPaymentAmount'>,
  transaction: Payment,
  loan: Pick<Loan, 'currencyKey'>,
): boolean {
  const maximum = repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey);
  return fundingSettlementAmount(transaction) < 0 && (maximum === null || !exceedsRepaymentLimit(link.totalPaymentAmount, maximum));
}

/**
 * Whether the saved split counts: toward the loan's balance, and as interest and fees instead of the
 * whole payment. One in review (`needsReview`: the bank brought it back when the loan had no room
 * for it, `loan-balance-guard.ts`) does not, though the payment covers it, until a person saves it.
 */
export function repaymentApplies(link: Pick<LoanRepaymentLink, 'needsReview' | 'totalPaymentAmount'>, transaction: Payment, loan: Pick<Loan, 'currencyKey'>): boolean {
  return !link.needsReview && repaymentFitsTransaction(link, transaction, loan);
}

/** SQL form of {@link repaymentApplies}, for a link to a live loan. Callers scope the transaction and its status. */
export function appliedRepaymentSql(linkAlias: string, transactionAlias: string): string {
  const link = `"${linkAlias}"`;
  const tx = `"${transactionAlias}"`;
  const amount = `greatest(coalesce(${tx}."edited_settlement_amount", ${tx}."settlement_amount", ${tx}."original_amount", 0), ${tx}."unedited_settlement_amount")`;
  const currency = `coalesce(${tx}."settlement_currency_key", ${tx}."original_currency_key")`;
  const bankSettlement = `coalesce(${tx}."unedited_settlement_amount", ${tx}."settlement_amount")`;
  const maximum = `case
    when ${currency} is null or ${currency} = ${LINK_LOAN}."currency_key" then -${amount}
    when ${tx}."original_currency_key" = ${LINK_LOAN}."currency_key" and ${tx}."original_amount" < 0 and ${bankSettlement} < 0
      then round(-${tx}."original_amount" * ${amount} / ${bankSettlement}, 4)
    end`;
  return `${link}."tenant_key" = ${tx}."tenant_key"
    and not ${link}."needs_review"
    and ${amount} < 0
    and ${liveLoanLinkSql(linkAlias, `coalesce(${link}."total_payment_amount" <= (${maximum}) + ${REPAYMENT_LIMIT_TOLERANCE}, true)`)}`;
}
