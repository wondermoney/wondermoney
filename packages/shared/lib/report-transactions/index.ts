import { UNCATEGORIZED } from '../first-spending';

/**
 * The transactions behind a report's figure, for the web and mobile apps: which rows each report
 * counted, how a link to them travels, and how the transaction list reads it back.
 *
 * Every report counts a scope of transactions (the API's `reportScope`): posted only unless pending
 * is switched on, no transfers between own accounts unless switched on, and only the category lines
 * that count as spending. The list endpoint takes the same options
 * (`GET /v1/account/transaction`: `statuses`, `excludeTransfers`, `excludeNonSpending`,
 * `direction`), so a report total links to a list of exactly its rows, and the list's summed
 * amount is the report's total. The API mirrors this mapping in `listFiltersForReport`.
 */

/**
 * IANA zone identifiers: `UTC`, `Europe/Lisbon`,
 * `America/Argentina/Buenos_Aires`, `Etc/GMT+1`.
 *
 * Deliberately excludes the offset form (`+01:00`) that ECMA-402 also permits
 * from `resolvedOptions()` on some runtimes. An offset is not a calendar — it
 * cannot express a DST transition inside the reporting period — and the API's
 * Lisbon default is a better answer than a fixed offset or a 400.
 */
const IANA_ZONE_NAME = /^[A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_+-]+)*$/;

/**
 * The calendar the API reads a report in when no `timezone` is sent, and every home insight in.
 * A link to a figure's transactions names it, so the list counts the days the figure did.
 */
export const REPORT_DEFAULT_TIME_ZONE = 'Europe/Lisbon';

/** True when `value` is an IANA name this runtime's `Intl` can resolve. */
export function isSupportedTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Narrows an ambient time-zone reading to something the reports API will accept.
 *
 * @param value - Whatever the runtime offered; no assumption is made about it
 * @returns The IANA name to send, or `undefined` to send no `timezone` at all
 */
export function toReportTimeZone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!IANA_ZONE_NAME.test(trimmed)) return undefined;
  return isSupportedTimeZone(trimmed) ? trimmed : undefined;
}

/** The instant `date`'s UTC wall-clock time happens at in `timezone`. */
function instantIn(timezone: string, date: Date): number {
  const wallClock = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
    minute: 'numeric',
    month: 'numeric',
    second: 'numeric',
    timeZone: timezone,
    year: 'numeric',
  });
  const offsetAt = (instant: number) => {
    const parts = wallClock.formatToParts(instant);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((candidate) => candidate.type === type)?.value);
    return (
      Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - instant
    );
  };
  // The offset is the one in force at the answer, which a clock change can make another than the
  // first guess's.
  const guess = date.getTime() - offsetAt(date.getTime());
  const answer = date.getTime() - offsetAt(guess);
  // Where the clocks skip that time neither offset gives it: the later one is the first after it.
  return offsetAt(answer) === offsetAt(guess) ? answer : Math.max(guess, answer);
}

/**
 * The whole days a `YYYY-MM` month covers on `timezone`'s calendar, as the transaction list wants
 * them: the calendar the report's month was read in, which is not always the viewer's.
 */
export function monthKeyDateRange(monthKey: string, timezone: string): { fromDate: string; toDate: string } {
  const [year, month] = monthKey.split('-').map(Number) as [number, number];
  const start = (monthIndex: number) => instantIn(timezone, new Date(Date.UTC(year, monthIndex, 1)));
  return {
    fromDate: new Date(start(month - 1)).toISOString(),
    toDate: new Date(start(month) - 1).toISOString(),
  };
}

/** The filters a report was read with, as either app keeps them. */
export type ReportScopeFilters = Readonly<{
  fromDate?: string;
  toDate?: string;
  accountKeys?: readonly string[];
  categoryKeys?: readonly string[];
  merchantKeys?: readonly string[];
  tagKeys?: readonly string[];
  memberKeys?: readonly string[];
  currencyKey?: string;
  includePending?: boolean;
  includeTransfers?: boolean;
  timezone?: string;
}>;

/** The rows behind a report total, as the transaction list asks the API for them. */
export interface TransactionReportScope {
  fromDate: string;
  toDate: string;
  /**
   * The calendar the figure's days are on: a bank booking has a date and no time, so which days the
   * instants cover depends on it. Absent, the viewer's.
   */
  timezone?: string;
  /** Empty: every status but expired, rows with none included. */
  statuses: ('BOOKED' | 'PENDING')[];
  excludeTransfers: boolean;
  excludeNonSpending: boolean;
  /** Money out only for a spending total, money in only for an income total. */
  direction?: 'in' | 'out';
  accountKeys: string[];
  categoryKeys: string[];
  tagKeys: string[];
  merchantKeys: string[];
  /** The report's currency filter: rows stored in this member currency. */
  memberCurrency?: string;
  /**
   * The report's member filter. It travels as the transaction list's own member filter
   * ({@link REPORT_MEMBER_PARAM}), not as part of the scope: the list reads it from there and its
   * member control shows it.
   */
  memberKeys?: string[];
}

/** The scope of a report with these filters; `null` without a date range (the API would pick one). */
export function reportTransactionScope(
  filters: ReportScopeFilters,
  direction?: 'in' | 'out',
): TransactionReportScope | null {
  if (!filters.fromDate || !filters.toDate) return null;
  return {
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    // A report sent without a time zone was counted in the API's default one.
    timezone: filters.timezone ?? REPORT_DEFAULT_TIME_ZONE,
    statuses: filters.includePending ? ['BOOKED', 'PENDING'] : ['BOOKED'],
    excludeTransfers: !filters.includeTransfers,
    excludeNonSpending: true,
    direction,
    accountKeys: [...(filters.accountKeys ?? [])],
    categoryKeys: [...(filters.categoryKeys ?? [])],
    tagKeys: [...(filters.tagKeys ?? [])],
    merchantKeys: [...(filters.merchantKeys ?? [])],
    memberCurrency: filters.currencyKey,
    ...(filters.memberKeys?.length ? { memberKeys: [...filters.memberKeys] } : {}),
  };
}

const KEY = /^[1-9]\d*$/;

/**
 * One category's spending in one of the months the month comparison sets side by side: that whole
 * month, whatever the page's own period. `null` for spending without a category, which has no key
 * to ask the list for.
 */
export function monthComparisonScope(
  filters: ReportScopeFilters,
  { categoryKey, month }: Readonly<{ categoryKey: string; month: string }>,
): TransactionReportScope | null {
  if (!KEY.test(categoryKey)) return null;
  return reportTransactionScope(
    {
      ...filters,
      ...monthKeyDateRange(month, filters.timezone ?? REPORT_DEFAULT_TIME_ZONE),
      categoryKeys: [categoryKey],
    },
    'out',
  );
}

type CategoryTree = readonly Readonly<{
  categoryKey: number | string;
  childCategory?: readonly Readonly<{ categoryKey: number | string }>[] | null;
}>[];

/**
 * Every subcategory by its parent, from the report's rows and the household's categories: one whose
 * refunds outweigh its spending lowers the parent's total but has no row of its own.
 */
export function subcategoryKeys(
  rows: readonly Readonly<{ categoryKey: string; parentKey: null | string }>[],
  categories: CategoryTree,
): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, Set<string>>();
  const add = (parentKey: string, key: string) => {
    map.set(parentKey, (map.get(parentKey) ?? new Set<string>()).add(key));
  };
  for (const row of rows) {
    if (row.parentKey !== null) add(row.parentKey, row.categoryKey);
  }
  for (const category of categories) {
    for (const child of category.childCategory ?? []) add(String(category.categoryKey), String(child.categoryKey));
  }
  return map;
}

/**
 * One category's spending in Spending vs normal. Only the filters the API applies to the figure
 * (`spendingVsNormal.service.ts`), named one by one: it ignores the merchant, currency, pending
 * and transfer ones, counting a row of any status but expired and never a transfer. The figure is
 * net of refunds, so the list is not limited to money out, and it stops at `readAt`, the moment the
 * current month was read. A top-level figure adds up its subcategories, so the list asks for theirs
 * too. `null` when the category filter leaves no category of the figure to ask for.
 */
export function spendingVsNormalScope(
  filters: ReportScopeFilters,
  { categoryKey, children, month, readAt }: Readonly<{
    categoryKey: string;
    children: ReadonlyMap<string, ReadonlySet<string>>;
    month: string;
    readAt?: string;
  }>,
): TransactionReportScope | null {
  const { fromDate, toDate } = monthKeyDateRange(month, filters.timezone ?? REPORT_DEFAULT_TIME_ZONE);
  const counted = [categoryKey, ...(children.get(categoryKey) ?? [])].filter(
    (key) => !filters.categoryKeys?.length || filters.categoryKeys.includes(key),
  );
  if (counted.length === 0) return null;
  const scope = reportTransactionScope({
    accountKeys: filters.accountKeys,
    categoryKeys: counted,
    fromDate,
    includeTransfers: false,
    memberKeys: filters.memberKeys,
    tagKeys: filters.tagKeys,
    timezone: filters.timezone,
    toDate: readAt && Date.parse(readAt) < Date.parse(toDate) ? readAt : toDate,
  });
  return scope && { ...scope, statuses: [] };
}

/** The transaction list's own member filter, which a scope's `memberKeys` travels in. */
export const REPORT_MEMBER_PARAM = 'member';

/** A scope as the transaction list's parameters, under the API's own names. */
export function transactionReportScopeParams(scope: TransactionReportScope): Record<string, string> {
  const params: Record<string, string> = { fromDate: scope.fromDate, toDate: scope.toDate };
  if (scope.timezone) params.timezone = scope.timezone;
  if (scope.excludeTransfers) params.excludeTransfers = 'true';
  if (scope.excludeNonSpending) params.excludeNonSpending = 'true';
  if (scope.direction) params.direction = scope.direction;
  const list = (name: string, values: readonly string[]) => {
    if (values.length > 0) params[name] = values.join(',');
  };
  list('statuses', scope.statuses);
  list('accountKeys', scope.accountKeys);
  list('categoryKeys', scope.categoryKeys);
  list('tagKeys', scope.tagKeys);
  list('merchantKeys', scope.merchantKeys);
  if (scope.memberCurrency) params.memberCurrency = scope.memberCurrency;
  const member = scope.memberKeys?.[0];
  if (member) params[REPORT_MEMBER_PARAM] = member;
  return params;
}

export type ScopeSearchParams = Readonly<Record<string, string | string[] | undefined>>;

function first(params: ScopeSearchParams, name: string): string | undefined {
  const value = params[name];
  return Array.isArray(value) ? value[0] : value;
}

function keys(params: ScopeSearchParams, name: string): string[] {
  const parsed = (first(params, name) ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => KEY.test(part) && Number.isSafeInteger(Number(part)));
  return [...new Set(parsed)];
}

const SCOPE_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

/** A day or an instant with its offset, on a day the calendar has. */
function scopeDate(value: string | undefined): string | undefined {
  const match = value === undefined ? null : SCOPE_DATE.exec(value);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1, 4).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : undefined;
}

/**
 * The scope a link to the transaction list carries, or `null` when it carries none (an ordinary
 * visit) or not a usable one. Unknown values are dropped rather than guessed at.
 */
export function parseTransactionReportScope(params: ScopeSearchParams): TransactionReportScope | null {
  const fromDate = scopeDate(first(params, 'fromDate'));
  const toDate = scopeDate(first(params, 'toDate'));
  const statusParam = first(params, 'statuses');
  const excludeNonSpending = first(params, 'excludeNonSpending') === 'true';
  const statuses = (statusParam ?? '')
    .split(',')
    .filter((status): status is 'BOOKED' | 'PENDING' => status === 'BOOKED' || status === 'PENDING');
  if (!fromDate || !toDate || Date.parse(fromDate) > Date.parse(toDate)) return null;
  // A link that names no status is a report's by its other options; one whose statuses are all
  // unknown is not usable.
  if (statuses.length === 0 && (statusParam !== undefined || !excludeNonSpending)) return null;
  const timezone = toReportTimeZone(first(params, 'timezone'));
  const direction = first(params, 'direction');
  const memberCurrency = first(params, 'memberCurrency');
  return {
    fromDate,
    toDate,
    ...(timezone ? { timezone } : {}),
    statuses: [...new Set(statuses)],
    excludeTransfers: first(params, 'excludeTransfers') === 'true',
    excludeNonSpending,
    direction: direction === 'in' || direction === 'out' ? direction : undefined,
    accountKeys: keys(params, 'accountKeys'),
    categoryKeys: first(params, 'categoryKeys') === UNCATEGORIZED ? [UNCATEGORIZED] : keys(params, 'categoryKeys'),
    tagKeys: keys(params, 'tagKeys'),
    merchantKeys: keys(params, 'merchantKeys'),
    memberCurrency: memberCurrency && /^[A-Z]{3}$/.test(memberCurrency) ? memberCurrency : undefined,
  };
}

/** How far a category's month is from its own three-month normal; `none` has nothing to compare with. */
export type SpendingVsNormalTone = 'below' | 'near' | 'above' | 'wellAbove' | 'none';

/** The ratio bands, as the ratio to normal (`total / normal`). `near` is within ±15% of normal. */
export const SPENDING_VS_NORMAL_BANDS = {
  /** At or below this ratio the category is below normal. */
  below: 0.85,
  /** Above this ratio the category is above normal. */
  above: 1.15,
  /** Above this ratio the category is well above normal. */
  wellAbove: 1.5,
} as const;

export function spendingVsNormalTone(ratio: number | null): SpendingVsNormalTone {
  if (ratio === null) return 'none';
  if (ratio <= SPENDING_VS_NORMAL_BANDS.below) return 'below';
  if (ratio <= SPENDING_VS_NORMAL_BANDS.above) return 'near';
  if (ratio <= SPENDING_VS_NORMAL_BANDS.wellAbove) return 'above';
  return 'wellAbove';
}
