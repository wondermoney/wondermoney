"use client";

import {
  clampReportRange,
  earliestReportRangeStart,
} from "@wondermoney/shared/report-range";
import {
  endOfDay,
  endOfMonth,
  startOfDay,
  startOfMonth,
  subMonths,
} from "date-fns";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { z } from "zod";

import { dateRangeParams } from "@/lib/api/date-range";
import {
  MEMBER_FILTER_PARAM,
  type MemberFilter,
  memberFilterParam,
  memberKeysFor,
  parseMemberFilter,
} from "@/lib/household/member-attribution";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

/**
 * Filter envelope matching the `/v1/reports/*` API contract.
 *
 * State is persisted in URL search params so reports stay shareable,
 * deep-linkable, and survive reloads. This is the established pattern
 * in the product (accounts, portfolio, settings, financial markets).
 *
 * @see docs/UX_PLAYBOOK.md "Smart Defaults"
 * @see web/AGENTS.md "React Query owns server state, URL params own navigable filters"
 */
export interface ReportFilters {
  fromDate: string;
  toDate: string;
  accountKeys: string[];
  categoryKeys: string[];
  merchantKeys: string[];
  /** Any-of: a transaction counts when it carries one of these tags. */
  tagKeys: string[];
  /**
   * One household member's money, or Shared (`["shared"]`); absent for everyone. Kept in the URL
   * as `member`, the parameter every page's member filter uses.
   */
  memberKeys?: string[];
  currencyKey?: string;
  includePending: boolean;
  includeTransfers: boolean;
  /**
   * The calendar the API groups report months in.
   *
   * Not a URL param: it describes the device reading the report, not the
   * report, so it must not travel in a shared link. Absent when the viewer's
   * zone is unknown (server render, or an `Intl` that cannot name one), in
   * which case the API applies its own default.
   */
  timezone?: string;
}

const PARAM_FROM = "from";
const PARAM_TO = "to";
const PARAM_ACCOUNTS = "accounts";
const PARAM_CATEGORIES = "categories";
const PARAM_MERCHANTS = "merchants";
const PARAM_TAGS = "tags";
const PARAM_CURRENCY = "currency";
const PARAM_PENDING = "pending";
const PARAM_TRANSFERS = "transfers";

function getDefaultDateRange(): { from: Date; to: Date } {
  return {
    from: startOfDay(subMonths(new Date(), 3)),
    to: endOfDay(new Date()),
  };
}

const reportCalendarDate = z.iso.date();

function parseDateParam(value: string | null, edge: "start" | "end"): Date | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/i.exec(text)?.[0];
  if (day && !reportCalendarDate.safeParse(day).success) return undefined;
  const parsed = new Date(day === text
    ? `${day}T${edge === "start" ? "00:00:00.000" : "23:59:59.999"}`
    : text);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function parseKeyArrayParam(value: string | null): string[] {
  if (!value) return [];
  return [...new Set(value.split(",").map((key) => key.trim()).filter(
    (key) => /^[1-9]\d*$/.test(key) && Number.isSafeInteger(Number(key)),
  ))];
}

function parseBoolParam(value: string | null): boolean {
  return value === "true";
}

function serializeArray(values: string[]): string | undefined {
  return values.length > 0 ? values.join(",") : undefined;
}

function serializeDate(date: Date): string {
  return date.toISOString();
}

/** Writes a picked range to the URL as whole viewer-calendar days ({@link dateRangeParams}). */
function setRangeParams(params: URLSearchParams, range: DateRangeValue) {
  const { fromDate, toDate } = dateRangeParams({
    fromDate: range.from,
    toDate: range.to,
  });
  if (fromDate) params.set(PARAM_FROM, fromDate);
  if (toDate) params.set(PARAM_TO, toDate);
}

/**
 * Assembles the request envelope from the navigable state plus the viewer's
 * calendar.
 *
 * Exported for tests: the timezone half is the part with a wrong answer
 * available (the server's zone, or a name the API would reject with a 400), so
 * it is worth being able to drive directly.
 *
 * @param searchParams - The URL state that owns the navigable filters
 * @param timezone - The viewer's IANA zone, or `undefined` when unknown
 * @param member - The member filter, once checked against the household; defaults to the URL's
 */
export function buildReportFilters(
  searchParams: URLSearchParams,
  timezone: string | undefined,
  member: MemberFilter = parseMemberFilter(searchParams.get(MEMBER_FILTER_PARAM)),
): ReportFilters {
  const memberKeys = memberKeysFor(member);
  const toDate = parseDateParam(searchParams.get(PARAM_TO), "end") ?? endOfDay(new Date());
  const fromDate = parseDateParam(searchParams.get(PARAM_FROM), "start");
  // A link or a hand-picked range can reach back further than the API accepts
  // (`MAX_REPORT_RANGE_DAYS`); it starts at the earliest day allowed instead,
  // which the picker then shows, rather than every report failing.
  const { from, to } = clampReportRange({
    from: fromDate && fromDate <= toDate ? fromDate : startOfDay(subMonths(toDate, 3)),
    to: toDate,
  });

  return {
    fromDate: serializeDate(from),
    toDate: serializeDate(to),
    accountKeys: parseKeyArrayParam(searchParams.get(PARAM_ACCOUNTS)),
    categoryKeys: parseKeyArrayParam(searchParams.get(PARAM_CATEGORIES)),
    merchantKeys: parseKeyArrayParam(searchParams.get(PARAM_MERCHANTS)),
    tagKeys: parseKeyArrayParam(searchParams.get(PARAM_TAGS)),
    // Absent for everyone, so an unfiltered report keeps its request and query key.
    ...(memberKeys ? { memberKeys } : {}),
    currencyKey: searchParams.get(PARAM_CURRENCY) ?? undefined,
    includePending: parseBoolParam(searchParams.get(PARAM_PENDING)),
    includeTransfers: parseBoolParam(searchParams.get(PARAM_TRANSFERS)),
    // Omit the key entirely rather than carrying `undefined`: the API rejects a
    // `timezone` it cannot resolve, so "no opinion" has to be indistinguishable
    // from "never asked" all the way to the wire.
    ...(timezone ? { timezone } : {}),
  };
}

export interface DateRangeValue {
  from: Date;
  to: Date;
}

export function useReportFilters() {
  const searchParams = useSearchParams();

  // Read once per mount. On the server this is `undefined` by construction, so
  // no render can send the container's zone; in the browser the very first
  // render already knows the viewer's, so the React Query key is right before
  // any request is made and there is no tz-less fetch to supersede.
  //
  // The value is deliberately never rendered — it exists only to key and
  // parameterise requests — so the server render and the hydration render
  // produce identical markup despite disagreeing about it.
  const timezone = useMemo(() => resolveViewerTimeZone(), []);
  const { filter: member } = useMemberFilter();

  const filters = useMemo(
    () => buildReportFilters(searchParams, timezone, member),
    [searchParams, timezone, member],
  );

  const dateRange = useMemo<DateRangeValue>(
    () => ({
      from: new Date(filters.fromDate),
      to: new Date(filters.toDate),
    }),
    [filters.fromDate, filters.toDate],
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.accountKeys.length > 0) count += 1;
    if (filters.categoryKeys.length > 0) count += 1;
    if (filters.merchantKeys.length > 0) count += 1;
    if (filters.tagKeys.length > 0) count += 1;
    if (filters.currencyKey) count += 1;
    if (filters.includePending) count += 1;
    if (filters.includeTransfers) count += 1;
    return count;
  }, [filters]);

  const updateParams = useCallback(
    (updater: (params: URLSearchParams) => void) => {
      // The URL changes immediately, before useSearchParams catches up on the next render.
      const url = new URL(window.location.href);
      updater(url.searchParams);
      if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    },
    [],
  );

  const setMember = useCallback(
    (next: MemberFilter) => {
      updateParams((params) => {
        const value = memberFilterParam(next);
        if (value) params.set(MEMBER_FILTER_PARAM, value);
        else params.delete(MEMBER_FILTER_PARAM);
      });
    },
    [updateParams],
  );

  const setDateRange = useCallback(
    (range: DateRangeValue | undefined) => {
      const nextRange = range ?? getDefaultDateRange();
      updateParams((params) => setRangeParams(params, nextRange));
    },
    [updateParams],
  );

  const setAccountKeys = useCallback(
    (keys: string[]) => {
      updateParams((params) => {
        const serialized = serializeArray(keys);
        if (serialized) params.set(PARAM_ACCOUNTS, serialized);
        else params.delete(PARAM_ACCOUNTS);
      });
    },
    [updateParams],
  );

  const setCategoryKeys = useCallback(
    (keys: string[]) => {
      updateParams((params) => {
        const serialized = serializeArray(keys);
        if (serialized) params.set(PARAM_CATEGORIES, serialized);
        else params.delete(PARAM_CATEGORIES);
      });
    },
    [updateParams],
  );

  const setMerchantKeys = useCallback(
    (keys: string[]) => {
      updateParams((params) => {
        const serialized = serializeArray(keys);
        if (serialized) params.set(PARAM_MERCHANTS, serialized);
        else params.delete(PARAM_MERCHANTS);
      });
    },
    [updateParams],
  );

  const setTagKeys = useCallback(
    (keys: string[]) => {
      updateParams((params) => {
        const serialized = serializeArray(keys);
        if (serialized) params.set(PARAM_TAGS, serialized);
        else params.delete(PARAM_TAGS);
      });
    },
    [updateParams],
  );

  const setCurrencyKey = useCallback(
    (key: string | undefined) => {
      updateParams((params) => {
        if (key) params.set(PARAM_CURRENCY, key);
        else params.delete(PARAM_CURRENCY);
      });
    },
    [updateParams],
  );

  const setIncludePending = useCallback(
    (value: boolean) => {
      updateParams((params) => {
        if (value) params.set(PARAM_PENDING, "true");
        else params.delete(PARAM_PENDING);
      });
    },
    [updateParams],
  );

  const setIncludeTransfers = useCallback(
    (value: boolean) => {
      updateParams((params) => {
        if (value) params.set(PARAM_TRANSFERS, "true");
        else params.delete(PARAM_TRANSFERS);
      });
    },
    [updateParams],
  );

  const resetFilters = useCallback(() => {
    updateParams((params) => {
      setRangeParams(params, getDefaultDateRange());
      params.delete(PARAM_ACCOUNTS);
      params.delete(PARAM_CATEGORIES);
      params.delete(PARAM_MERCHANTS);
      params.delete(PARAM_TAGS);
      params.delete(PARAM_CURRENCY);
      params.delete(PARAM_PENDING);
      params.delete(PARAM_TRANSFERS);
      params.delete(MEMBER_FILTER_PARAM);
    });
  }, [updateParams]);

  return {
    filters,
    dateRange,
    activeFilterCount,
    setDateRange,
    setAccountKeys,
    setCategoryKeys,
    setMerchantKeys,
    setTagKeys,
    setCurrencyKey,
    setIncludePending,
    setIncludeTransfers,
    member,
    setMember,
    resetFilters,
  };
}

/**
 * Preset date ranges exposed to the date picker.
 * Returns plain Date objects; callers should apply startOfDay/endOfDay
 * before persisting or sending to the API.
 */
export type DateRangePreset =
  | "thisMonth"
  | "lastMonth"
  | "last3Months"
  | "last6Months"
  | "last12Months"
  | "allTime";

/**
 * "All time": the longest range ending today that the API accepts, from the
 * start of the day `MAX_REPORT_RANGE_DAYS - 1` days ago (in the viewer's
 * calendar) to the end of today ({@link earliestReportRangeStart}).
 */
export function allTimeDateRange(now: Date = new Date()): DateRangeValue {
  const to = endOfDay(now);
  return { from: earliestReportRangeStart(to), to };
}

export function getPresetDateRange(
  preset: DateRangePreset,
  now: Date = new Date(),
): DateRangeValue {
  switch (preset) {
    case "thisMonth":
      return {
        from: startOfMonth(now),
        to: endOfMonth(now),
      };
    case "lastMonth":
      return {
        from: startOfMonth(subMonths(now, 1)),
        to: endOfMonth(subMonths(now, 1)),
      };
    case "last3Months":
      return {
        from: startOfDay(subMonths(now, 3)),
        to: endOfDay(now),
      };
    case "last6Months":
      return {
        from: startOfDay(subMonths(now, 6)),
        to: endOfDay(now),
      };
    case "last12Months":
      return {
        from: startOfDay(subMonths(now, 12)),
        to: endOfDay(now),
      };
    case "allTime":
      return allTimeDateRange(now);
    default:
      return getDefaultDateRange();
  }
}

export function detectPresetForRange(
  range: DateRangeValue,
  now: Date = new Date(),
): DateRangePreset | "custom" {
  const matchers: Array<{ preset: DateRangePreset; match: () => boolean }> = [
    {
      preset: "thisMonth",
      match: () =>
        range.from.getTime() === startOfMonth(now).getTime() &&
        range.to.getTime() === endOfMonth(now).getTime(),
    },
    {
      preset: "lastMonth",
      match: () =>
        range.from.getTime() === startOfMonth(subMonths(now, 1)).getTime() &&
        range.to.getTime() === endOfMonth(subMonths(now, 1)).getTime(),
    },
    {
      preset: "last3Months",
      match: () =>
        range.from.getTime() === startOfDay(subMonths(now, 3)).getTime() &&
        range.to.getTime() === endOfDay(now).getTime(),
    },
    {
      preset: "last6Months",
      match: () =>
        range.from.getTime() === startOfDay(subMonths(now, 6)).getTime() &&
        range.to.getTime() === endOfDay(now).getTime(),
    },
    {
      preset: "last12Months",
      match: () =>
        range.from.getTime() === startOfDay(subMonths(now, 12)).getTime() &&
        range.to.getTime() === endOfDay(now).getTime(),
    },
    {
      preset: "allTime",
      match: () => {
        const allTime = allTimeDateRange(now);
        return (
          range.from.getTime() === allTime.from.getTime() &&
          range.to.getTime() === allTime.to.getTime()
        );
      },
    },
  ];

  return matchers.find((m) => m.match())?.preset ?? "custom";
}
