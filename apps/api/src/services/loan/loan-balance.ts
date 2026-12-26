import { type EntityManager, type FilterQuery, LoadStrategy, raw } from '@mikro-orm/core';

import type { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';
import { transactionCalendarDay } from '@service/transaction/transaction-date-range';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';

import { calculateOutstandingPrincipalWithAdjustments } from './loan-calculation.service';
import { liveLoanLinkWhere } from './loan-link';
import { appliedRepaymentSql } from './loan-repayment-validity';

export interface LoanBalances {
  /** The dates the balance moves on: one for each loaded repayment and adjustment, in no order. */
  eventDates(loan: LoanOpening): Date[];
  /** The date of the loan's latest loaded repayment or adjustment; null when none is recorded. */
  lastRecordedEventDate(loan: LoanOpening): Date | null;
  outstandingPrincipal(loan: LoanOpening, asOfDate: Date, excludedLinkKey?: number): number;
}

interface LoadedRepayment {
  amount: number;
  /** The day it counts from, on the calendar the balances were loaded for. */
  day: Date;
  /** Its UTC day, which places it among the adjustments whichever calendar `day` is on. */
  effectiveDate: Date;
  linkKey: number;
}

interface LoanHistory {
  adjustments: LoanAdjustment[];
  repayments: LoadedRepayment[];
}

/** What a balance is replayed from, besides the recorded repayments and adjustments. */
type LoanOpening = Pick<Loan, 'loanKey' | 'openingBalanceDate' | 'openingPrincipalBalance'>;

export function appliedLoanRepaymentWhere(throughDate?: Date) {
  return liveLoanRepaymentWhere({ appliedOnly: true, throughDate });
}

/** A bank can update the transaction date after linking. The stored date covers undated transactions. */
export function liveLoanRepaymentWhere({ appliedOnly = false, throughDate }: { appliedOnly?: boolean; throughDate?: Date } = {}) {
  // A retracted transaction leaves its link available for reconciliation. The link contributes
  // to the loan again if the provider books the transaction.
  return {
    ...liveLoanLinkWhere(),
    [raw((alias) => `exists (
      select 1 from "transaction" as repayment_tx
      where repayment_tx."transaction_key" = "${alias}"."transaction_key"
        and repayment_tx."tenant_key" = "${alias}"."tenant_key"
        and repayment_tx."deleted_at" is null
        and ${notExpiredTransactionSql('repayment_tx')}
        ${appliedOnly ? `and ${appliedRepaymentSql(alias, 'repayment_tx')}` : ''}
        ${throughDate ? `and coalesce((repayment_tx."transaction_date" at time zone 'UTC')::date, "${alias}"."payment_date") <= ?::date` : ''}
    )`, throughDate ? [throughDate.toISOString().slice(0, 10)] : [])]: true,
  } satisfies FilterQuery<LoanRepaymentLink>;
}

/** The day of a repayment, as its UTC midnight: its transaction's, on the calendar of `timeZone`. */
export function repaymentDateOf(repayment: Pick<LoanRepaymentLink, 'paymentDate'>, transaction: Pick<Transaction, 'transactionDate'>, timeZone = 'UTC'): Date {
  const date = transaction.transactionDate;
  return date ? new Date(transactionCalendarDay(date, timeZone)) : repayment.paymentDate;
}

/**
 * Load the histories of visible loans in two queries for balances through `throughDate` inclusive,
 * or every recorded repayment and adjustment without it. Read as stored, past the rows this unit
 * of work already holds, so a caller can compare the balances before and after a change.
 */
export function loadLoanBalances(em: EntityManager, loans: readonly Loan[], throughDate?: Date): Promise<LoanBalances> {
  return loadBalances(em, loans, { throughDate });
}

/**
 * {@link loadLoanBalances} with every recorded event, for the balances on past days of the calendar
 * of `timeZone` (UTC without one): each repayment counts from the day its payment leaves the account
 * there. Only that day moves. The replay order stays that of the UTC days, so once every event is
 * past the balance is the one shown today.
 */
export function loadLoanHistory(em: EntityManager, loans: readonly Loan[], timeZone: string | undefined): Promise<LoanBalances> {
  return loadBalances(em, loans, { timeZone });
}

export async function outstandingPrincipalsOn(em: EntityManager, loans: readonly Loan[], asOfDate: Date): Promise<Map<number, number>> {
  const balances = await loadLoanBalances(em, loans, asOfDate);
  return new Map(loans.map((loan) => [loan.loanKey, balances.outstandingPrincipal(loan, asOfDate)]));
}

async function loadBalances(em: EntityManager, loans: readonly Loan[], { throughDate, timeZone }: { throughDate?: Date | undefined; timeZone?: string | undefined }): Promise<LoanBalances> {
  const histories = new Map<number, LoanHistory>();
  for (const loan of loans) histories.set(loan.loanKey, { adjustments: [], repayments: [] });
  if (loans.length > 0) {
    const loanKey = { $in: [...loans] };
    const [repayments, adjustments] = await Promise.all([
      em.find(LoanRepaymentLink, { ...appliedLoanRepaymentWhere(throughDate), loanKey }, {
        disableIdentityMap: true,
        fields: ['loanKey', 'loanRepaymentLinkKey', 'paymentDate', 'principalAmount', 'transactionKey.transactionDate'],
        // The authorized loan and live repayment predicate scope the ledger. Account visibility
        // and hiding a bank row have never removed an existing repayment from its balance.
        filters: false,
        populate: ['transactionKey'],
        strategy: LoadStrategy.JOINED,
      }),
      em.find(LoanAdjustment, { deletedAt: undefined, loanKey, ...(throughDate ? { effectiveDate: { $lte: throughDate } } : {}) }, { disableIdentityMap: true }),
    ]);
    for (const adjustment of adjustments) histories.get(adjustment.loanKey.loanKey)?.adjustments.push(adjustment);
    for (const repayment of repayments) {
      histories.get(repayment.loanKey.loanKey)?.repayments.push({
        amount: repayment.principalAmount,
        day: repaymentDateOf(repayment, repayment.transactionKey, timeZone),
        effectiveDate: repaymentDateOf(repayment, repayment.transactionKey),
        linkKey: repayment.loanRepaymentLinkKey,
      });
    }
  }
  const eventDates = (loan: LoanOpening) => {
    const history = histories.get(loan.loanKey);
    return [...(history?.adjustments ?? []).map((adjustment) => adjustment.effectiveDate), ...(history?.repayments ?? []).map((repayment) => repayment.day)];
  };
  return {
    eventDates,
    lastRecordedEventDate(loan) {
      const times = eventDates(loan).map((date) => date.getTime());
      return times.length === 0 ? null : new Date(Math.max(...times));
    },
    outstandingPrincipal(loan, asOfDate, excludedLinkKey) {
      const history = histories.get(loan.loanKey);
      return calculateOutstandingPrincipalWithAdjustments({
        adjustments: history?.adjustments.filter((adjustment) => adjustment.effectiveDate <= asOfDate),
        openingBalanceDate: loan.openingBalanceDate,
        openingPrincipalBalance: loan.openingPrincipalBalance,
        principalRepayments: history?.repayments.filter((repayment) => repayment.day <= asOfDate && repayment.linkKey !== excludedLinkKey),
      });
    },
  };
}
