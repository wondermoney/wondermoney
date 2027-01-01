import { type EntityManager, type FilterQuery, LockMode, raw } from '@mikro-orm/core';

import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { addedEntryOf, lockTransactionRows } from '@service/transaction/transaction-lock';
import { BadRequestError, ConflictError, type ErrorCode } from '@utils/errors';

import { loadLoanLedger } from './loan-balance';
import { exceedsRepaymentLimit } from './loan-calculation.service';
import { liveLoanLinkSql, liveLoanLinkWhere } from './loan-link';

export const principalExceeded = (code?: ErrorCode) => new BadRequestError('principalAmount exceeds outstanding principal', code);

/** How often a write starts over because its row was linked to a loan while it waited for a lock. */
const MAX_RESTARTS = 3;

/**
 * Lock the live loans these transactions repay, in key order. Every change to a
 * loan's balance holds this lock, so two of them never both pass
 * {@link keepLoanBalancesCovered}. The loan's own routes lock the loan before the transaction:
 * take this lock first too.
 */
export function lockLoansRepaidBy(em: EntityManager, tenantKey: number, ...transactionKeys: number[]): Promise<Loan[]> {
  if (transactionKeys.length === 0) return Promise.resolve([]);
  return em.find(Loan, repaidByWhere(tenantKey, transactionKeys), { lockMode: LockMode.PESSIMISTIC_WRITE, orderBy: { loanKey: 'asc' }, refresh: true });
}

/**
 * Whether the transaction repays a live loan missing from `locked`: one linked after
 * {@link lockLoansRepaidBy} ran. Takes no lock. Once the transaction's own lock is held the answer
 * stands, since linking takes that lock.
 */
export async function repaysUnlockedLoan(em: EntityManager, tenantKey: number, transactionKey: number, locked: readonly Loan[]): Promise<boolean> {
  const linked = await em.find(Loan, repaidByWhere(tenantKey, [transactionKey]), { disableIdentityMap: true, fields: ['loanKey'] });
  return linked.some(({ loanKey }) => !locked.some((loan) => loan.loanKey === loanKey));
}

function repaidByWhere(tenantKey: number, transactionKeys: number[]): FilterQuery<Loan> {
  return {
    deletedAt: null,
    [raw((alias) => `exists (
      select 1 from "loan_repayment_link" as link
      where link."loan_key" = "${alias}"."loan_key" and link."transaction_key" in (?) and ${liveLoanLinkSql('link')}
    )`, [transactionKeys])]: true,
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
 * `timeZone` is the member's; a change that names none is checked on UTC days, as the balances are shown without one.
 * `code` is the refusal's, where it has one of its own.
 */
export async function keepLoanBalancesCovered<T>(em: EntityManager, loans: readonly Loan[], change: () => Promise<T>, timeZone?: string, code?: ErrorCode): Promise<T> {
  const { overpaid, result } = await changeBalances(em, loans, change, timeZone);
  if (overpaid.length > 0) throw principalExceeded(code);
  return result;
}

/**
 * Run `change`, which writes and flushes what the bank says about the transaction `transactionKey`.
 * The bank's transaction always stands, so where {@link keepLoanBalancesCovered} would refuse the
 * change, the transaction's repayment is marked for review instead: its split is kept as it was
 * saved, and counts for nothing until a person saves one that fits. The caller holds the lock on
 * every loan, then the transaction's. Returns the links it marked, without those that were already
 * in review: once every row is written, the caller checks them again with {@link clearReviewThatFits},
 * since the order of the bank's rows must not decide what counts.
 */
export async function reviewRepaymentPastBalance(em: EntityManager, loans: readonly Loan[], transactionKey: number, change: () => Promise<unknown>): Promise<LoanRepaymentLink[]> {
  const { overpaid } = await changeBalances(em, loans, change);
  if (overpaid.length === 0) return [];
  const links = await em.find(LoanRepaymentLink, { ...liveLoanLinkWhere(), loanKey: { $in: overpaid }, needsReview: false, transactionKey: { transactionKey } }, { filters: false, refresh: true });
  for (const link of links) link.needsReview = true;
  await em.flush();
  return links;
}

/**
 * {@link reviewRepaymentPastBalance} for one row of a bank sync, in a transaction of its own with the
 * locks it needs. The mark is stored as unchecked, so a sync that stops before {@link checkSyncReviews}
 * leaves it to the next one. Returns the keys of the links it marked.
 */
export async function writeBankTransaction(em: EntityManager, tenantKey: number, transactionKey: number, change: (tx: EntityManager) => Promise<unknown>): Promise<number[]> {
  return withRepaidLoansLocked(em, tenantKey, transactionKey, async (tx, loans) => {
    const marked = await reviewRepaymentPastBalance(tx, loans, transactionKey, () => change(tx));
    for (const link of marked) link.reviewUncheckedSince = new Date();
    await tx.flush();
    return marked.map((link) => link.loanRepaymentLinkKey);
  });
}

/**
 * Check again the repayments on the accounts of one sync that it marked for review itself (`marked`),
 * or that another sync marked and no sync has finished checking, the earliest payment first: one that
 * fits after all counts again. Its own marks are checked even when a shorter sync finished checking
 * them meanwhile, since that one had not read the rows this one stored after. With `complete` (the
 * sync read and stored everything it was due), one that doesn't fit is left to a person from now on.
 * A repayment whose check fails is passed to `onError` and keeps its mark as it was.
 */
export async function checkSyncReviews(em: EntityManager, tenantKey: number, sync: { accountKeys: readonly number[]; complete: boolean; marked: readonly number[] }, onError: (error: unknown, transactionKey: number) => void): Promise<void> {
  // A person's save takes a repayment out of review, so one saved since the mark is not among these.
  const toCheck = { ...liveLoanLinkWhere(), $or: [{ reviewUncheckedSince: { $ne: null } }, { loanRepaymentLinkKey: { $in: [...sync.marked] } }], needsReview: true };
  const inReview = await em.find(LoanRepaymentLink, { ...toCheck, tenantKey: { tenantKey }, transactionKey: { accountKey: { accountKey: { $in: [...sync.accountKeys] } }, tenantKey: { tenantKey } } }, {
    disableIdentityMap: true, fields: ['loanRepaymentLinkKey', 'transactionKey'], filters: false, orderBy: { transactionKey: { transactionDate: 'ASC', transactionKey: 'ASC' } },
  });
  for (const { loanRepaymentLinkKey, transactionKey: { transactionKey } } of inReview) {
    try {
      await withRepaidLoansLocked(em, tenantKey, transactionKey, async (tx, loans) => {
        // Read under the lock: a person may have saved the split since.
        const link = await tx.findOne(LoanRepaymentLink, { ...toCheck, loanRepaymentLinkKey, tenantKey: { tenantKey } }, { filters: false, refresh: true });
        if (!link || (!(await clearReviewThatFits(tx, loans, link)) && !sync.complete)) return;
        link.reviewUncheckedSince = null;
        await tx.flush();
      });
    } catch (error) {
      onError(error, transactionKey);
    }
  }
}

/** Take `link` out of review where it fits after all, and tell whether it did. The caller holds the lock on `loans`, its own among them, and on its transaction. */
export async function clearReviewThatFits(em: EntityManager, loans: readonly Loan[], link: LoanRepaymentLink): Promise<boolean> {
  const { overpaid } = await changeBalances(em, loans, () => {
    link.needsReview = false;
    return em.flush();
  });
  if (overpaid.length === 0) return true;
  link.needsReview = true;
  await em.flush();
  return false;
}

/**
 * Run `work` in a transaction that locks the loans `transactionKey` repays, then its row, with the entry
 * added for it as the other side of a transfer. One that starts over has done no work yet.
 */
async function withRepaidLoansLocked<T>(em: EntityManager, tenantKey: number, transactionKey: number, work: (tx: EntityManager, loans: Loan[]) => Promise<T>): Promise<T> {
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts += 1) {
    const done = await em.transactional(async (tx) => {
      const loans = await lockLoansRepaidBy(tx, tenantKey, transactionKey);
      const entry = await addedEntryOf(tx, tenantKey, transactionKey);
      await lockTransactionRows(tx, tenantKey, entry ? [transactionKey, entry.transactionKey] : [transactionKey]);
      if (await repaysUnlockedLoan(tx, tenantKey, transactionKey, loans)) return null;
      const linked = await addedEntryOf(tx, tenantKey, transactionKey);
      if (linked && linked.transactionKey !== entry?.transactionKey) return null;
      return { result: await work(tx, loans) };
    });
    if (done) return done.result;
  }
  throw new ConflictError('The transaction was linked during the write. Try again');
}

/** Run `change`, and tell which `loans` it takes further below zero on some date. */
async function changeBalances<T>(em: EntityManager, loans: readonly Loan[], change: () => Promise<T>, timeZone?: string): Promise<{ overpaid: Loan[]; result: T }> {
  if (loans.length === 0) return { overpaid: [], result: await change() };
  const before = await loadLoanLedger(em, loans, timeZone);
  // The old terms are copied, since the change may be to the loan itself.
  const terms = loans.map((loan) => {
    const { loanKey, openingBalanceDate, openingPrincipalBalance } = loan;
    return { loan, was: { loanKey, openingBalanceDate, openingPrincipalBalance } };
  });
  const result = await change();
  const after = await loadLoanLedger(em, loans, timeZone);
  const overpaid = terms.filter(({ loan, was }) => {
    const dates = new Map([...before.eventDates(was), ...after.eventDates(loan)].map((date) => [date.getTime(), date]));
    return [...dates.values()].some((date) => {
      const balance = after.outstandingPrincipal(loan, date);
      return exceedsRepaymentLimit(-balance, 0) && balance < before.outstandingPrincipal(was, date);
    });
  });
  return { overpaid: overpaid.map(({ loan }) => loan), result };
}
