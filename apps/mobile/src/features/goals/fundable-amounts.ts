import type { TransactionViewModel } from '@/features/transactions/transactions-view-model'

import type { GoalLeftToPayDto } from './goals-contract'

/** What a goal in `currency` can pay toward a transaction, before what other goals already paid. */
export type FundableAmount = Readonly<{ currency: string | null; max: number }>

type Spent = Pick<TransactionViewModel, 'amount' | 'balanceCurrency' | 'currency' | 'settlementCurrency' | 'storedAmount'>

/**
 * An expense's amounts that goals can pay, each in a goal's own currency: the converted one and the
 * account's. Empty for money in, and for an expense still waiting to be converted. A purchase typed in
 * another currency than the account's is not in the account's currency until it is converted.
 */
export function fundableAmounts({ amount, balanceCurrency, currency, settlementCurrency, storedAmount }: Spent): FundableAmount[] {
  const converted = { currency: currency ?? settlementCurrency, max: -(amount ?? 0) }
  const settled = settlementCurrency !== null && settlementCurrency === balanceCurrency
    ? [{ currency: settlementCurrency, max: -(storedAmount ?? 0) }]
    : []
  const payable = [converted, ...settled].filter(({ max }) => max > 0)
  return payable.filter((item, index) => payable.findIndex((other) => other.currency === item.currency) === index)
}

/** The amounts less what goals already paid; as they are where that isn't known. */
export const stillFundable = (amounts: readonly FundableAmount[], left: GoalLeftToPayDto['amounts'] | undefined): FundableAmount[] => (
  amounts.map((amount) => {
    const max = left?.find(({ currency }) => currency === amount.currency)?.max
    return max === undefined ? amount : { ...amount, max: Math.min(amount.max, max) }
  })
)

/** "Fund from goal" is offered on money out, also while it can't be paid yet: the form says why. */
export const canFundFromGoal = ({ direction, id, synthetic }: Pick<TransactionViewModel, 'direction' | 'id' | 'synthetic'>): boolean => (
  !synthetic && id > 0 && direction === 'debit'
)
