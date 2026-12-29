import { UNCATEGORIZED } from "@wondermoney/shared/first-spending";
import { z } from "zod";

import type { TransactionDateRangeParams } from "@/lib/api/date-range";
import type { ReportFilters } from "@/lib/api/reports/types";
import { MEMBER_FILTER_PARAM } from "@/lib/household/member-attribution";
import {
  REPORT_DEFAULT_TIME_ZONE,
  toReportTimeZone,
} from "@/lib/reports/viewer-timezone";

/**
 * The rows behind a report total, as the transaction list asks the API for them.
 *
 * Every report counts a scope of transactions (the API's `reportScope`): posted only unless pending
 * is switched on, no transfers between own accounts unless switched on, and only the category lines
 * that count as spending. The list endpoint takes the same options
 * (`GET /v1/account/transaction`: `statuses`, `excludeTransfers`, `excludeNonSpending`,
 * `direction`), so a report total links to a list of exactly its rows, and the list's summed
 * amount is the report's total. The API mirrors this mapping in `listFiltersForReport`.
 *
 * The scope travels in the transactions page's URL under the API's own parameter names.
 */
export interface TransactionReportScope {
  fromDate: string;
  toDate: string;
  /**
   * The calendar the figure's days are on: a bank booking has a date and no time, so which days the
   * instants cover depends on it. Absent, the viewer's.
   */
  timezone?: string;
  /** Empty: every status but expired, rows with none included. */
  statuses: ("BOOKED" | "PENDING")[];
  excludeTransfers: boolean;
  excludeNonSpending: boolean;
  /** Money out only for a spending total, money in only for an income total. */
  direction?: "in" | "out";
  accountKeys: string[];
  categoryKeys: string[];
  tagKeys: string[];
  merchantKeys: string[];
  /** The report's currency filter: rows stored in this member currency. */
  memberCurrency?: string;
  /**
   * The report's member filter. It travels as the transactions page's own `member` filter
   * (`lib/household/useMemberFilter.ts`), not as part of the scope, so the page reads it from
   * there and the list's member control shows it.
   */
  memberKeys?: string[];
}

const TRANSACTIONS_PATH = "/accounts/transactions";

/** The scope of a report with these filters; `null` without a date range (the API would pick one). */
export function reportTransactionScope(
  filters: ReportFilters,
  direction?: "in" | "out",
): TransactionReportScope | null {
  if (!filters.fromDate || !filters.toDate) return null;
  return {
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    // A report sent without a time zone was counted in the API's default one.
    timezone: filters.timezone ?? REPORT_DEFAULT_TIME_ZONE,
    statuses: filters.includePending ? ["BOOKED", "PENDING"] : ["BOOKED"],
    excludeTransfers: !filters.includeTransfers,
    excludeNonSpending: true,
    direction,
    accountKeys: filters.accountKeys ?? [],
    categoryKeys: filters.categoryKeys ?? [],
    tagKeys: filters.tagKeys ?? [],
    merchantKeys: filters.merchantKeys ?? [],
    memberCurrency: filters.currencyKey,
    ...(filters.memberKeys?.length ? { memberKeys: filters.memberKeys } : {}),
  };
}

/** The transactions page showing exactly `scope`'s rows. */
export function transactionReportScopeHref(scope: TransactionReportScope): string {
  const params = new URLSearchParams();
  params.set("fromDate", scope.fromDate);
  params.set("toDate", scope.toDate);
  if (scope.timezone) params.set("timezone", scope.timezone);
  if (scope.excludeTransfers) params.set("excludeTransfers", "true");
  if (scope.excludeNonSpending) params.set("excludeNonSpending", "true");
  if (scope.direction) params.set("direction", scope.direction);
  const list = (name: string, values: string[]) => {
    if (values.length > 0) params.set(name, values.join(","));
  };
  list("statuses", scope.statuses);
  list("accountKeys", scope.accountKeys);
  list("categoryKeys", scope.categoryKeys);
  list("tagKeys", scope.tagKeys);
  list("merchantKeys", scope.merchantKeys);
  if (scope.memberCurrency) params.set("memberCurrency", scope.memberCurrency);
  const member = scope.memberKeys?.[0];
  if (member) params.set(MEMBER_FILTER_PARAM, member);
  return `${TRANSACTIONS_PATH}?${params.toString()}`;
}

type SearchParams = Record<string, string | string[] | undefined>;

const KEY = /^[1-9]\d*$/;
const scopeDate = z.union([z.iso.datetime({ offset: true }), z.iso.date()]);

function first(params: SearchParams, name: string): string | undefined {
  const value = params[name];
  return Array.isArray(value) ? value[0] : value;
}

function keys(params: SearchParams, name: string): string[] {
  const parsed = (first(params, name) ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => KEY.test(part) && Number.isSafeInteger(Number(part)));
  return [...new Set(parsed)];
}

function instant(value: string | undefined): string | undefined {
  return scopeDate.safeParse(value).success ? value : undefined;
}

/**
 * The scope the transactions page's URL carries, or `null` when it carries none (an ordinary
 * visit) or not a usable one. Unknown values are dropped rather than guessed at.
 */
export function parseTransactionReportScope(
  params: SearchParams,
): TransactionReportScope | null {
  const fromDate = instant(first(params, "fromDate"));
  const toDate = instant(first(params, "toDate"));
  const statusParam = first(params, "statuses");
  const excludeNonSpending = first(params, "excludeNonSpending") === "true";
  const statuses = (statusParam ?? "")
    .split(",")
    .filter((status): status is "BOOKED" | "PENDING" =>
      status === "BOOKED" || status === "PENDING",
    );
  if (!fromDate || !toDate || Date.parse(fromDate) > Date.parse(toDate) ) return null;
  // A link that names no status is a report's by its other options; one whose statuses are all
  // unknown is not usable.
  if (statuses.length === 0 && (statusParam !== undefined || !excludeNonSpending)) return null;
  const timezone = toReportTimeZone(first(params, "timezone"));
  const direction = first(params, "direction");
  const memberCurrency = first(params, "memberCurrency");
  return {
    fromDate,
    toDate,
    ...(timezone ? { timezone } : {}),
    statuses: [...new Set(statuses)],
    excludeTransfers: first(params, "excludeTransfers") === "true",
    excludeNonSpending,
    direction: direction === "in" || direction === "out" ? direction : undefined,
    accountKeys: keys(params, "accountKeys"),
    categoryKeys: first(params, "categoryKeys") === UNCATEGORIZED ? [UNCATEGORIZED] : keys(params, "categoryKeys"),
    tagKeys: keys(params, "tagKeys"),
    merchantKeys: keys(params, "merchantKeys"),
    memberCurrency:
      memberCurrency && /^[A-Z]{3}$/.test(memberCurrency)
        ? memberCurrency
        : undefined,
  };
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
