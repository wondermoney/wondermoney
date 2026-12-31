import {
  type TransactionReportScope,
  transactionReportScopeParams,
} from "@wondermoney/shared/report-transactions";

import type { TransactionDateRangeParams } from "@/lib/api/date-range";

/**
 * The transactions page's side of a report figure's link. Which rows a figure counted, and how the
 * link carries them, is shared with the mobile app (`@wondermoney/shared/report-transactions`).
 *
 * The scope travels in the page's URL under the API's own parameter names. Its member filter is the
 * page's own `member` filter (`lib/household/useMemberFilter.ts`).
 */
export {
  parseTransactionReportScope,
  reportTransactionScope,
  type TransactionReportScope,
} from "@wondermoney/shared/report-transactions";

const TRANSACTIONS_PATH = "/accounts/transactions";

/** The transactions page showing exactly `scope`'s rows. */
export function transactionReportScopeHref(scope: TransactionReportScope): string {
  return `${TRANSACTIONS_PATH}?${new URLSearchParams(transactionReportScopeParams(scope)).toString()}`;
}

/** Whether a scope's bound is an instant rather than a plain `yyyy-MM-dd`. */
const isInstant = (value: string) => value.includes("T");

/**
 * The scope's range as the list request sends it: its instants unchanged, on its calendar, so the
 * list stops where the figure did. A plain day is left out, for the request to widen to the
 * viewer's whole day.
 */
export function reportScopeRange(
  scope: TransactionReportScope,
): TransactionDateRangeParams {
  const { fromDate, timezone, toDate } = scope;
  const instants = {
    ...(isInstant(fromDate) ? { fromDate } : {}),
    ...(isInstant(toDate) ? { toDate } : {}),
  };
  return Object.keys(instants).length > 0 && timezone
    ? { ...instants, timezone }
    : instants;
}

/** The scope's first and last day as the date filter shows them: the days on its own calendar. */
export function reportScopeDays(scope: TransactionReportScope): {
  from: Date;
  to: Date;
} {
  const dayOf = (value: string) => {
    const date = new Date(value);
    if (!scope.timezone || !isInstant(value)) return date;
    const parts = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      month: "numeric",
      timeZone: scope.timezone,
      year: "numeric",
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((candidate) => candidate.type === type)?.value);
    return new Date(part("year"), part("month") - 1, part("day"));
  };
  return { from: dayOf(scope.fromDate), to: dayOf(scope.toDate) };
}
