import { effectiveAmount } from "@/lib/account/transaction-reimbursement";
import type { Transaction } from "@/lib/api/account/useTransactions";
import type { GoalLeftToPayResponse } from "@/lib/api/goals/types";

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

/** The amounts less what goals already paid; as they are where that isn't known. */
export function stillFundable(
  amounts: FundableAmount[],
  left: GoalLeftToPayResponse["amounts"] | undefined,
): FundableAmount[] {
  return amounts.map((amount) => {
    const max = left?.find(
      ({ currency }) => currency === amount.currencyCode,
    )?.max;
    return max === undefined
      ? amount
      : { ...amount, maxAmount: Math.min(amount.maxAmount, max) };
  });
}
