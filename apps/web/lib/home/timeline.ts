import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";

import type { AccountCashflow } from "@/lib/api/account/useAccountsCashflow";
import type { CreditCardSummary } from "@/lib/api/account/useCreditCardSummaries";
import type { LoanListItem } from "@/lib/api/loan/types";
import type { RecurringOccurrence } from "@/lib/api/recurring/useRecurringOccurrences";

import { upcomingLoanPayments } from "./month-overview";

/** The home's cash flow: a few days of what moved and the weeks of what comes next. */
export const DAYS_BACK = 7;
export const DAYS_AHEAD = 27;

export interface UpcomingPayment {
  key: string;
  kind: "bill" | "loan" | "card";
  name: string;
  /** `YYYY-MM-DD`. */
  day: string;
  /** Null when the bill's amount is not known yet. */
  amount: number | null;
  currency: string | null;
  href: string;
}

export const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

/** A loan payment and a detected bill this close together, for the same amount, are one payment. */
const SAME_PAYMENT_DAYS = 3;

/**
 * What is due from today to `until`, soonest first: bills, loan payments and
 * card statements. A card's installments are inside its statement, so they are
 * not payments of their own; a bill that is really a loan's payment, found
 * again in the transactions, shows once, as the loan.
 */
export function upcomingPayments({
  bills,
  loans,
  cards,
  today,
  until,
}: {
  bills: RecurringOccurrence[];
  loans: LoanListItem[];
  cards: CreditCardSummary[];
  today: Date;
  until: Date;
}): UpcomingPayment[] {
  const from = dayKey(today);
  const to = dayKey(until);
  const loanPayments = upcomingLoanPayments(loans, today).map(
    (loan): UpcomingPayment => ({
      key: `loan-${loan.loanKey}`,
      kind: "loan",
      name: loan.name,
      day: (loan.nextPaymentDate ?? "").slice(0, 10),
      amount: loan.regularPaymentAmount ?? null,
      currency: loan.currency.code,
      href: `/loans/${loan.loanKey}`,
    }),
  );
  const statements = cards.flatMap((card) =>
    [card.openStatement, card.unpaid].flatMap((statement, index) =>
      statement && statement.balance > 0
        ? [
            {
              key: `card-${card.accountKey}-${index}`,
              kind: "card" as const,
              name: card.accountName ?? "",
              day: statement.dueDate.slice(0, 10),
              amount: statement.balance,
              currency: card.currency,
              href: `/accounts/${card.accountKey}?tab=statements`,
            },
          ]
        : [],
    ),
  );
  const billPayments = bills
    .filter((bill) => bill.status !== "paid")
    .map(
      (bill): UpcomingPayment => ({
        key: `bill-${bill.seriesKey}-${bill.date}`,
        kind: "bill",
        name: bill.name,
        day: bill.date.slice(0, 10),
        amount: bill.expectedAmount,
        currency: bill.currency,
        href: "/accounts/recurring",
      }),
    )
    .filter(
      (bill) =>
        !loanPayments.some(
          (loan) =>
            loan.currency === bill.currency &&
            loan.amount === bill.amount &&
            Math.abs(
              differenceInCalendarDays(parseISO(loan.day), parseISO(bill.day)),
            ) <= SAME_PAYMENT_DAYS,
        ),
    );

  return [...billPayments, ...loanPayments, ...statements]
    .filter((payment) => payment.day >= from && payment.day <= to)
    .sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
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
 * this scale: it is left to the list beside the drawing.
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
  for (const { amount, currency: code, day } of payments) {
    if (amount === null || code !== currency) continue;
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
