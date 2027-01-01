import { effectiveAmount } from "@/lib/account/transaction-reimbursement";
import type { Transaction } from "@/lib/api/account/useTransactions";

/** What a goal in `currencyCode` can pay toward a transaction, before what other goals already paid. */
export interface FundableAmount {
  currencyCode?: string;
  maxAmount: number;
}

/**
 * An expense's amounts that goals can pay, each in a goal's own currency: the converted one and the
 * account's. Empty for money in, and for an expense still waiting to be converted. A purchase typed in
 * another currency than the account's is not in the account's currency until it is converted.
 */
export function fundableAmounts(transaction: Transaction): FundableAmount[] {
  const {
    accountKey,
    appuserCurrencyKey,
    appuserSettlementAmount,
    settlementCurrencyKey,
  } = transaction;
  const settled = settlementCurrencyKey.code;
  const amounts: FundableAmount[] = [
    {
      currencyCode: appuserCurrencyKey?.code ?? settled,
      maxAmount: -(appuserSettlementAmount ?? 0),
    },
  ];
  if (settled === accountKey.currencyKey.code) {
    amounts.push({
      currencyCode: settled,
      maxAmount: -effectiveAmount(transaction),
    });
  }
  const payable = amounts.filter(({ maxAmount }) => maxAmount > 0);
  return payable.filter(
    ({ currencyCode }, index) =>
      payable.findIndex((other) => other.currencyCode === currencyCode) ===
      index,
  );
}
