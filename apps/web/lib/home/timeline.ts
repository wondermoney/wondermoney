import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";

import type { AccountCashflow } from "@/lib/api/account/useAccountsCashflow";
import type { CreditCardSummary } from "@/lib/api/account/useCreditCardSummaries";
import type { Transaction } from "@/lib/api/account/useTransactions";
import type { LoanListItem } from "@/lib/api/loan/types";
import type {
  InstallmentOccurrence,
  RecurringOccurrence,
} from "@/lib/api/recurring/useRecurringOccurrences";
import { localCalendarDay } from "@/lib/utils/transaction-date";

import { upcomingLoanPayments } from "./month-overview";

/** The home's cash flow: a few days of what moved and the weeks of what comes next. */
export const DAYS_BACK = 7;
export const DAYS_AHEAD = 27;

export interface UpcomingPayment {
  key: string;
  kind: "bill" | "loan" | "card" | "installment";
  name: string;
  /** `YYYY-MM-DD`. */
  day: string;
  /** Null when the bill's amount is not known yet. */
  amount: number | null;
  currency: string | null;
  href: string;
  /** Its day has passed and it is still to pay. */
  overdue: boolean;
}

export const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

/** A bill or a posted payment this near a loan's due date can be that payment. */
const SAME_PAYMENT_DAYS = 7;
/** A debit differs a little from the typed instalment: a rate change, an insurance. */
const SAME_PAYMENT_TOLERANCE = 0.1;

const daysApart = (a: string, b: string) =>
  Math.abs(differenceInCalendarDays(parseISO(a), parseISO(b)));

const isSamePayment = (loan: UpcomingPayment, bill: UpcomingPayment) =>
  loan.amount !== null &&
  bill.amount !== null &&
  loan.currency === bill.currency &&
  daysApart(loan.day, bill.day) <= SAME_PAYMENT_DAYS &&
  Math.abs(loan.amount - bill.amount) <= loan.amount * SAME_PAYMENT_TOLERANCE;

/**
 * What is still to pay up to `until`: what is overdue first, then by date.
 *
 * - A loan's payment is often also a bill found in the transactions. Near the
 *   same day, for about the same amount, it shows once, as the loan; once that
 *   bill is paid, or a transaction is linked to the loan, it is not to pay.
 * - A card's closed statements come as one sum dated by the oldest, so an
 *   overdue one stays, marked, with what the later ones owe in it.
 * - Card installments are inside their card's statement. They stand on their
 *   own only when no card gives statements.
 */
export function upcomingPayments({
  bills,
  installments = [],
  loans,
  cards,
  transactions = [],
  today,
  until,
}: {
  /** From `DAYS_BACK` days ago, so overdue bills and early payments are in it. */
  bills: RecurringOccurrence[];
  installments?: InstallmentOccurrence[];
  loans: LoanListItem[];
  cards: CreditCardSummary[];
  /** The latest ones, for the loans they repaid. */
  transactions?: Pick<Transaction, "transactionDate" | "loanRepayment">[];
  today: Date;
  until: Date;
}): UpcomingPayment[] {
  const from = dayKey(today);
  const to = dayKey(until);
  const allBills = bills.map((bill) => ({
    paid: bill.status === "paid",
    payment: {
      key: `bill-${bill.seriesKey}-${bill.date}`,
      kind: "bill",
      name: bill.name,
      day: bill.date.slice(0, 10),
      amount: bill.expectedAmount,
      currency: bill.currency,
      href: "/accounts/recurring",
      overdue: bill.status === "overdue",
    } satisfies UpcomingPayment,
  }));
  const loanPayments = upcomingLoanPayments(loans, today).map(
    (loan) =>
      ({
        loanKey: loan.loanKey,
        payment: {
          key: `loan-${loan.loanKey}`,
          kind: "loan",
          name: loan.name,
          day: (loan.nextPaymentDate ?? "").slice(0, 10),
          amount: loan.regularPaymentAmount ?? null,
          currency: loan.currency.code,
          href: `/loans/${loan.loanKey}`,
          overdue: false,
        } satisfies UpcomingPayment,
      }) as const,
  );
  const openLoans = loanPayments
    .filter(
      ({ loanKey, payment }) =>
        !allBills.some(
          (bill) => bill.paid && isSamePayment(payment, bill.payment),
        ) &&
        !transactions.some(({ loanRepayment, transactionDate }) => {
          if (!loanRepayment || !transactionDate) return false;
          const keys = loanRepayment.loanKeys ?? [loanRepayment.loanKey];
          return (
            keys.includes(loanKey) &&
            daysApart(payment.day, localCalendarDay(transactionDate)) <=
              SAME_PAYMENT_DAYS
          );
        }),
    )
    .map(({ payment }) => payment);
  const openBills = allBills
    .filter(
      (bill) =>
        !bill.paid &&
        !loanPayments.some((loan) => isSamePayment(loan.payment, bill.payment)),
    )
    .map((bill) => bill.payment);
  const statements = cards.flatMap((card) =>
    [card.unpaid, card.openStatement].flatMap(
      (statement, index): UpcomingPayment[] =>
        statement && statement.balance > 0
          ? [
              {
                key: `card-${card.accountKey}-${index}`,
                kind: "card",
                name: card.accountName ?? "",
                day: statement.dueDate.slice(0, 10),
                amount: statement.balance,
                currency: card.currency,
                href: `/accounts/${card.accountKey}?tab=statements`,
                overdue: statement.dueDate.slice(0, 10) < from,
              },
            ]
          : [],
    ),
  );
  const openInstallments =
    cards.length > 0
      ? []
      : installments
          .filter((installment) => installment.status === "projected")
          .map(
            (installment): UpcomingPayment => ({
              key: `installment-${installment.installmentPlanKey}-${installment.installmentNumber}`,
              kind: "installment",
              name: installment.name,
              day: installment.date,
              amount: installment.amount,
              currency: installment.currency,
              href: "/accounts/recurring",
              overdue: false,
            }),
          );

  return [...openBills, ...openLoans, ...statements, ...openInstallments]
    .filter(
      (payment) =>
        payment.overdue || (payment.day >= from && payment.day <= to),
    )
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        a.day.localeCompare(b.day) ||
        a.name.localeCompare(b.name),
    );
}

export interface TimelineDay {
  date: Date;
  moneyIn: number;
  moneyOut: number;
  /** Still to pay that day, in the timeline's currency. */
  due: number;
  isToday: boolean;
}

/**
 * One entry per calendar day. A payment in another currency has no size on
 * this scale, an overdue one has no day ahead, and a card's statement adds up
 * purchases the line already drew: those are in the list beside the drawing.
 */
export function timelineDays({
  cashflow,
  payments,
  currency,
  today,
  back,
  ahead,
}: {
  /** Daily cash flow (`groupBy=day`). */
  cashflow: AccountCashflow[];
  payments: UpcomingPayment[];
  currency: string | undefined;
  today: Date;
  back: number;
  ahead: number;
}): TimelineDay[] {
  const moved = new Map(cashflow.map((row) => [row.date.slice(0, 10), row]));
  const due = new Map<string, number>();
  for (const { amount, currency: code, day, kind, overdue } of payments) {
    if (amount === null || code !== currency || overdue || kind === "card")
      continue;
    due.set(day, (due.get(day) ?? 0) + amount);
  }

  return Array.from({ length: back + ahead + 1 }, (_, index) => {
    const date = addDays(today, index - back);
    const key = dayKey(date);
    return {
      date,
      moneyIn: moved.get(key)?.income ?? 0,
      moneyOut: moved.get(key)?.expenses ?? 0,
      due: due.get(key) ?? 0,
      isToday: index === back,
    };
  });
}
