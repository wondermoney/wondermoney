import { type EntityManager, type FilterQuery, LockMode, raw } from '@mikro-orm/core';

import { Loan } from '@entity/Loan';
import { BadRequestError } from '@utils/errors';

import { loadLoanBalances } from './loan-balance';
import { exceedsRepaymentLimit } from './loan-calculation.service';
import { liveLoanLinkSql } from './loan-link';

export const principalExceeded = () => new BadRequestError('principalAmount exceeds outstanding principal');

/**
 * Lock the live loans the transaction `transactionKey` repays, in key order. Every change to a
 * loan's balance holds this lock, so two of them never both pass
 * {@link keepLoanBalancesCovered}. The loan's own routes lock the loan before the transaction:
 * take this lock first too.
 */
export function lockLoansRepaidBy(em: EntityManager, tenantKey: number, transactionKey: number): Promise<Loan[]> {
  return em.find(Loan, repaidByWhere(tenantKey, transactionKey), { lockMode: LockMode.PESSIMISTIC_WRITE, orderBy: { loanKey: 'asc' }, refresh: true });
}

/**
 * Whether the transaction repays a live loan missing from `locked`: one linked after
 * {@link lockLoansRepaidBy} ran. Takes no lock. Once the transaction's own lock is held the answer
 * stands, since linking takes that lock.
 */
export async function repaysUnlockedLoan(em: EntityManager, tenantKey: number, transactionKey: number, locked: readonly Loan[]): Promise<boolean> {
  const linked = await em.find(Loan, repaidByWhere(tenantKey, transactionKey), { disableIdentityMap: true, fields: ['loanKey'] });
  return linked.some(({ loanKey }) => !locked.some((loan) => loan.loanKey === loanKey));
}

function repaidByWhere(tenantKey: number, transactionKey: number): FilterQuery<Loan> {
  return {
    deletedAt: null,
    [raw((alias) => `exists (
      select 1 from "loan_repayment_link" as link
      where link."loan_key" = "${alias}"."loan_key" and link."transaction_key" = ? and ${liveLoanLinkSql('link')}
    )`, [transactionKey])]: true,
    tenantKey: { tenantKey },
  };
}

/**
 * Run `change`, which writes and flushes something the balance of `loans` is made of (a repayment,
 * its transaction's date or amount, an adjustment, the starting balance), and refuse it when it
 * takes a balance below zero on any date. The whole dated series is checked, future entries
 * included, since a change to one date moves every later balance. A loan that was already below
 * zero can still be corrected: a date counts only when the change made it worse.
 *
 * The caller holds the lock on every loan, inside the transaction the refusal rolls back. The
 * series holds repayments the member cannot see, so the refusal names no row and no amount.
 */
export async function keepLoanBalancesCovered<T>(em: EntityManager, loans: readonly Loan[], change: () => Promise<T>): Promise<T> {
  if (loans.length === 0) return change();
  const before = await loadLoanBalances(em, loans);
  // The old terms are copied, since the change may be to the loan itself.
  const terms = loans.map((loan) => {
    const { loanKey, openingBalanceDate, openingPrincipalBalance } = loan;
    return { loan, was: { loanKey, openingBalanceDate, openingPrincipalBalance } };
  });
  const result = await change();
  const after = await loadLoanBalances(em, loans);
  for (const { loan, was } of terms) {
    const dates = new Map([...before.eventDates(was), ...after.eventDates(loan)].map((date) => [date.getTime(), date]));
    for (const date of dates.values()) {
      const balance = after.outstandingPrincipal(loan, date);
      if (exceedsRepaymentLimit(-balance, 0) && balance < before.outstandingPrincipal(was, date)) throw principalExceeded();
    }
  }
  return result;
}
