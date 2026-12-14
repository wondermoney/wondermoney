import type { Loan } from '@entity/Loan';
import type { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';
import { effectiveSettlementAmount } from '@service/transaction/transaction-split.service';

import { exceedsRepaymentLimit, REPAYMENT_LIMIT_TOLERANCE } from './loan-calculation.service';

/** A provider correction can invalidate a saved split without deleting the user's allocation. */
export function repaymentFitsTransaction(
  link: Pick<LoanRepaymentLink, 'totalPaymentAmount'>,
  transaction: Pick<Transaction, 'editedSettlementAmount' | 'originalAmount' | 'originalCurrencyKey' | 'settlementAmount' | 'settlementCurrencyKey'>,
  loan: Pick<Loan, 'currencyKey'>,
): boolean {
  const amount = effectiveSettlementAmount(transaction) ?? transaction.originalAmount ?? 0;
  const currencyKey = (transaction.settlementCurrencyKey ?? transaction.originalCurrencyKey)?.currencyKey;
  // A loan split is in the loan's currency. A foreign settlement amount is not a nominal cap.
  const isComparable = currencyKey == null || currencyKey === loan.currencyKey.currencyKey;
  return amount < 0 && (!isComparable || !exceedsRepaymentLimit(link.totalPaymentAmount, -amount));
}

/** SQL form of {@link repaymentFitsTransaction}. Callers scope the transaction and its status. */
export function appliedRepaymentSql(linkAlias: string, transactionAlias: string): string {
  const link = `"${linkAlias}"`;
  const tx = `"${transactionAlias}"`;
  const amount = `coalesce(${tx}."edited_settlement_amount", ${tx}."settlement_amount", ${tx}."original_amount", 0)`;
  const currency = `coalesce(${tx}."settlement_currency_key", ${tx}."original_currency_key")`;
  return `${link}."deleted_at" is null
    and ${link}."tenant_key" = ${tx}."tenant_key"
    and ${amount} < 0
    and exists (
      select 1 from "loan" as repayment_loan
      where repayment_loan."loan_key" = ${link}."loan_key" and repayment_loan."tenant_key" = ${link}."tenant_key"
        and (${currency} <> repayment_loan."currency_key"
          or ${link}."total_payment_amount" <= -${amount} + ${REPAYMENT_LIMIT_TOLERANCE})
    )`;
}
