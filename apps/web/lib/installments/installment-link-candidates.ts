import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import { roundedUnits } from "@wondermoney/shared/decimal";

import { effectiveAmount } from "@/lib/account/transaction-reimbursement";
import type {
  Installment,
  InstallmentPlanDetail,
} from "@/lib/api/installment-plans/types";
import { localCalendarDay } from "@/lib/utils/transaction-date";

/**
 * Choosing what to link by hand: a posted card row and an installment of a plan on that card.
 *
 * The API links a row automatically only when its marker ("PARC 03/12"), amount, card and date fit
 * exactly one plan. Everything else is linked here, so the pickers offer what is likely to be the
 * same charge: a posted charge on the plan's card, within about a month of the installment's
 * scheduled day, for about the installment's amount. "Show other amounts" drops the amount rule,
 * because a bank can charge an installment with interest or a different rounding. Positive
 * statement payments are included only on request; automatic matching stays charge-only.
 */

/** How far either side of the scheduled day a posted row is still offered. */
export const LINK_WINDOW_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The most an amount may differ and still read as the installment: 10%, at least 1.00. */
export function amountTolerance(amount: number): number {
  return Math.max(1, Math.abs(amount) * 0.1);
}

/** Calendar day number of a `YYYY-MM-DD` day or of an ISO instant's UTC date. */
function dayNumber(value: string): number {
  return Math.round(Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`) / DAY_MS);
}

/** Cents, or fils for a currency with three decimals. */
const comparedDecimals = (currency: string) => Math.max(2, currencyDecimals(currency));

/**
 * The days to search for an installment's charge, as local calendar days (the transaction list
 * takes whole days on the viewer's calendar).
 */
export function linkSearchWindow(scheduledDate: string): {
  fromDate: Date;
  toDate: Date;
} {
  const [year, month, day] = scheduledDate
    .slice(0, 10)
    .split("-")
    .map(Number) as [number, number, number];
  return {
    fromDate: new Date(year, month - 1, day - LINK_WINDOW_DAYS),
    toDate: new Date(year, month - 1, day + LINK_WINDOW_DAYS),
  };
}

/** The fields of a transaction row the pickers read. */
export interface LinkableRow {
  transactionKey: number;
  transactionDate: string;
  settlementAmount: number;
  editedSettlementAmount?: number | null;
  uneditedSettlementAmount?: number | null;
  hidden?: boolean;
  installment?: unknown;
}

type Settlement = Pick<
  LinkableRow,
  "settlementAmount" | "editedSettlementAmount" | "uneditedSettlementAmount"
>;

/** Match the amount the API accepts after a bank correction. */
export function installmentPaymentAmount(row: Settlement): number {
  const amount = effectiveAmount(row);
  const bank = row.uneditedSettlementAmount;
  if (bank == null) return amount;
  const direction = Math.sign(amount);
  return direction === Math.sign(bank)
    ? direction * Math.min(Math.abs(amount), Math.abs(bank))
    : 0;
}

/**
 * A row that could pay an installment: a real (not synthetic opening-balance) transaction, not hidden,
 * and not already paying one.
 */
export function isLinkableRow(row: LinkableRow): boolean {
  const amount = installmentPaymentAmount(row);
  return (
    row.transactionKey > 0 &&
    Number.isFinite(amount) &&
    amount !== 0 &&
    row.hidden !== true &&
    !row.installment
  );
}

export interface Closeness {
  /** The transaction's magnitude, for comparison with the scheduled amount. */
  amount: number;
  /** Row amount minus installment amount; 0 when they agree to the cent (or to the fils). */
  amountDifference: number;
  /** Whole days between the row's date and the scheduled day. */
  dayDistance: number;
  /** The amount is within {@link amountTolerance}. */
  amountClose: boolean;
}

export function closeness(
  row: Settlement & Pick<LinkableRow, "transactionDate">,
  installment: Pick<Installment, "amount" | "scheduledDate">,
  currency: string,
): Closeness {
  const decimals = comparedDecimals(currency);
  const scale = 10 ** decimals;
  const amountUnits = roundedUnits(installmentPaymentAmount(row), decimals);
  const amountDifference =
    (amountUnits - roundedUnits(installment.amount, decimals)) / scale;
  return {
    amount: amountUnits / scale,
    amountDifference,
    dayDistance: Math.abs(
      dayNumber(localCalendarDay(row.transactionDate)) -
        dayNumber(installment.scheduledDate),
    ),
    amountClose:
      Math.abs(amountDifference) <= amountTolerance(installment.amount) + 1e-9,
  };
}

const byCloseness = (a: Closeness, b: Closeness) =>
  Math.abs(a.amountDifference) - Math.abs(b.amountDifference) ||
  a.dayDistance - b.dayDistance;

/**
 * The posted rows that could pay `installment`, closest first (amount, then date). Rows outside
 * the date window are dropped; rows with another amount only when `showAllAmounts` is off.
 */
export function linkCandidates<Row extends LinkableRow>(
  rows: readonly Row[],
  installment: Pick<Installment, "amount" | "scheduledDate">,
  currency: string,
  {
    showAllAmounts = false,
    includePositivePayments = false,
  }: { showAllAmounts?: boolean; includePositivePayments?: boolean } = {},
): (Closeness & { row: Row })[] {
  return rows
    .filter(isLinkableRow)
    .filter(
      (row) => includePositivePayments || installmentPaymentAmount(row) < 0,
    )
    .map((row) => ({ row, ...closeness(row, installment, currency) }))
    .filter(
      (candidate) =>
        candidate.dayDistance <= LINK_WINDOW_DAYS &&
        (showAllAmounts || candidate.amountClose),
    )
    .sort(byCloseness);
}

/** An installment a posted row could be linked to, from the plans on the row's card. */
export interface InstallmentTarget extends Closeness {
  plan: Pick<
    InstallmentPlanDetail,
    "installmentPlanKey" | "description" | "installmentCount" | "currency"
  >;
  installment: Installment;
}

/**
 * The open installments (not matched, or upcoming) of `plans` that `row` could pay, closest first.
 * Like {@link linkCandidates} the other way round: within the date window and of about the same
 * amount, or every open installment with `showAllAmounts` (a bank that dates every installment on
 * the purchase day posts far from the schedule).
 */
export function installmentTargets(
  plans: readonly InstallmentPlanDetail[],
  row: Settlement & Pick<LinkableRow, "transactionDate">,
  { showAllAmounts = false }: { showAllAmounts?: boolean } = {},
): InstallmentTarget[] {
  return plans
    .flatMap((plan) =>
      plan.installments
        .filter((installment) => installment.status !== "paid")
        .map((installment) => ({
          plan,
          installment,
          ...closeness(row, installment, plan.currency),
        })),
    )
    .filter(
      (target) =>
        showAllAmounts ||
        (target.dayDistance <= LINK_WINDOW_DAYS && target.amountClose),
    )
    .sort(byCloseness);
}
