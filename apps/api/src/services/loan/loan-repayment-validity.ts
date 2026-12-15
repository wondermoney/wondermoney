import { Big } from 'big.js';

import type { Loan } from '@entity/Loan';
import type { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';
import { effectiveSettlementAmount } from '@service/transaction/transaction-split.service';
import { big } from '@utils/money';

import { exceedsRepaymentLimit, REPAYMENT_LIMIT_TOLERANCE } from './loan-calculation.service';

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

/** A provider correction can invalidate a saved split without deleting the user's allocation. */
export function repaymentFitsTransaction(
  link: Pick<LoanRepaymentLink, 'totalPaymentAmount'>,
  transaction: Payment,
  loan: Pick<Loan, 'currencyKey'>,
): boolean {
  const maximum = repaymentPaymentMaximum(transaction, loan.currencyKey.currencyKey);
  return fundingSettlementAmount(transaction) < 0 && (maximum === null || !exceedsRepaymentLimit(link.totalPaymentAmount, maximum));
}

/** SQL form of {@link repaymentFitsTransaction}. Callers scope the transaction and its status. */
export function appliedRepaymentSql(linkAlias: string, transactionAlias: string): string {
  const link = `"${linkAlias}"`;
  const tx = `"${transactionAlias}"`;
  const amount = `greatest(coalesce(${tx}."edited_settlement_amount", ${tx}."settlement_amount", ${tx}."original_amount", 0), ${tx}."unedited_settlement_amount")`;
  const currency = `coalesce(${tx}."settlement_currency_key", ${tx}."original_currency_key")`;
  const bankSettlement = `coalesce(${tx}."unedited_settlement_amount", ${tx}."settlement_amount")`;
  const maximum = `case
    when ${currency} is null or ${currency} = repayment_loan."currency_key" then -${amount}
    when ${tx}."original_currency_key" = repayment_loan."currency_key" and ${tx}."original_amount" < 0 and ${bankSettlement} < 0
      then round(-${tx}."original_amount" * ${amount} / ${bankSettlement}, 4)
    end`;
  return `${link}."deleted_at" is null
    and ${link}."tenant_key" = ${tx}."tenant_key"
    and ${amount} < 0
    and exists (
      select 1 from "loan" as repayment_loan
      where repayment_loan."loan_key" = ${link}."loan_key" and repayment_loan."tenant_key" = ${link}."tenant_key"
        and coalesce(${link}."total_payment_amount" <= (${maximum}) + ${REPAYMENT_LIMIT_TOLERANCE}, true)
    )`;
}
