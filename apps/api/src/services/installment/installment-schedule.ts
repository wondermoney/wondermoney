import { type CreditCardCycle, statementForDate, type StatementPeriod, utcDayNumber } from '@service/account/credit-card-cycle';

import { splitInstallmentAmounts } from './installment-split';

/**
 * The schedule of an installment plan, as pure calendar arithmetic.
 *
 * - The amounts come from `splitInstallmentAmounts`: they sum to the total exactly, with the
 *   rounding on the last one.
 * - On a card with a statement cycle (`credit-card-cycle.ts`), the first installment is in the
 *   statement that contains the purchase and each next one in the statement after: one per
 *   statement, never two, never a gap. An installment is dated on the purchase's day of the month
 *   in its own month (clamped to a short month's end) and moved inside its statement when that day
 *   falls outside it.
 * - Without a cycle, the installments simply fall monthly on the purchase's day of the month.
 * - When the card's cycle changes, `rescheduleInstallments` dates the installments still open by the
 *   same walk over the new cycle's statements, around the ones that keep their dates.
 *
 * Every date is a UTC calendar day.
 */

const MS_PER_DAY = 86_400_000;

export interface InstallmentScheduleInput {
  cycle: CreditCardCycle | null;
  installmentCount: number;
  purchaseDate: Date;
  totalAmount: number;
}

/** Where an installment falls: its day, and its statement's close and due days (null without a cycle). */
export interface InstallmentDates {
  dueDate: Date | null;
  scheduledDate: Date;
  statementDate: Date | null;
}

export type InstallmentStatus = 'paid' | 'unmatched' | 'upcoming';

export interface ScheduledInstallment extends InstallmentDates {
  amount: number;
  installmentNumber: number;
}

/** UTC midnight of the date's calendar day. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** `date` moved by whole months, keeping its day of the month and clamping it to a short month. */
export function addMonthsClamped(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(date.getUTCDate(), lastDay)));
}

export function buildInstallmentSchedule(input: InstallmentScheduleInput): ScheduledInstallment[] {
  const purchase = startOfUtcDay(input.purchaseDate);
  const amounts = splitInstallmentAmounts(input.totalAmount, input.installmentCount);
  const dates = input.cycle ? datesOnCycle(input.cycle, purchase, amounts.map(() => null)) : null;
  return amounts.map((amount, index) => ({
    amount,
    installmentNumber: index + 1,
    ...(dates?.[index] ?? { dueDate: null, scheduledDate: addMonthsClamped(purchase, index), statementDate: null }),
  }));
}

/**
 * A plan's dates after its card's cycle became `cycle`, for its installments in order. One that is
 * `kept` (paid, or on a statement that has closed) keeps its dates. Every other one gets the dates
 * the same purchase would get on the new cycle, or the following statements where those would put it
 * on, or before, the statement of an installment ahead of it. An open installment with no statement
 * of its own left before a kept one behind it stays where it was, so the order never changes.
 */
export function rescheduleInstallments(input: { cycle: CreditCardCycle; installments: readonly (InstallmentDates & { kept: boolean })[]; purchaseDate: Date }): InstallmentDates[] {
  const isKept = input.installments.map((row) => row.kept);
  const current = input.installments.map(({ dueDate, scheduledDate, statementDate }): InstallmentDates => ({ dueDate, scheduledDate, statementDate }));
  const dates = datesOnCycle(input.cycle, startOfUtcDay(input.purchaseDate), current.map((row, index) => (isKept[index] ? row : null)));
  return dates.reduceRight<InstallmentDates[]>((later, own, index) => {
    const [next] = later;
    const crowded = !isKept[index] && next && own.statementDate && utcDayNumber(own.statementDate) >= utcDayNumber(next.scheduledDate);
    return [(crowded ? current[index] : undefined) ?? own, ...later];
  }, []);
}

/**
 * The dates of a purchase's installments on a card's cycle: one per statement from the purchase's
 * own on. An installment with dates in `kept` has those instead, and the ones after it are on later
 * statements than it.
 */
function datesOnCycle(cycle: CreditCardCycle, purchase: Date, kept: readonly (InstallmentDates | null)[]): InstallmentDates[] {
  const dates: InstallmentDates[] = [];
  let statement = statementForDate(cycle, purchase);
  for (const [index, keptDates] of kept.entries()) {
    const previous = dates.at(-1);
    if (keptDates) {
      dates.push(keptDates);
    } else {
      let own = statement;
      while (previous && !isAfter(own, previous)) own = nextStatement(cycle, own);
      dates.push({ dueDate: own.dueDate, scheduledDate: clampInto(addMonthsClamped(purchase, index), own), statementDate: own.periodEnd });
    }
    statement = nextStatement(cycle, statement);
  }
  return dates;
}

/** The date moved inside a statement's period when it falls outside it. */
function clampInto(date: Date, period: StatementPeriod): Date {
  const day = utcDayNumber(date);
  if (day < utcDayNumber(period.periodStart)) return period.periodStart;
  if (day > utcDayNumber(period.periodEnd)) return period.periodEnd;
  return date;
}

/** The day after a close is the first day of the next statement. */
function nextStatement(cycle: CreditCardCycle, statement: StatementPeriod): StatementPeriod {
  return statementForDate(cycle, new Date(statement.periodEnd.getTime() + MS_PER_DAY));
}

/** Whether a statement closes after an installment's own and does not count the installment's day. */
function isAfter(statement: StatementPeriod, previous: InstallmentDates): boolean {
  return utcDayNumber(statement.periodStart) > utcDayNumber(previous.scheduledDate)
    && (!previous.statementDate || utcDayNumber(statement.periodEnd) > utcDayNumber(previous.statementDate));
}

/**
 * Where one installment stands: `paid` once a posted transaction is linked to it, `upcoming` (a
 * projection) from its scheduled day on, and `unmatched` when its day has passed and no posted
 * transaction was linked.
 */
export function installmentStatus(row: { linked: boolean; scheduledDate: Date }, today: Date): InstallmentStatus {
  if (row.linked) return 'paid';
  return utcDayNumber(row.scheduledDate) >= utcDayNumber(today) ? 'upcoming' : 'unmatched';
}
