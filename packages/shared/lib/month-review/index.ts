type Filters = {
  fromDate?: string;
  toDate?: string;
  timezone?: string;
  includePending?: boolean;
  includeTransfers?: boolean;
  currencyKey?: string;
  memberKeys?: readonly string[];
  accountKeys?: readonly string[];
  categoryKeys?: readonly string[];
  merchantKeys?: readonly string[];
  tagKeys?: readonly string[];
};

type Cashflow = {
  data: readonly { month: string; income: number; expenses: number }[];
  filters: Filters;
  completeness?: { currencyCode: string; isComplete?: boolean; unconvertedTransactions?: number };
};

// An older server may ignore a filter. Don't promote a broader total under the selected scope.
function matches(filters: Filters, echo: Filters) {
  return filters.timezone === echo.timezone && filters.fromDate === echo.fromDate && filters.toDate === echo.toDate
    && filters.currencyKey === echo.currencyKey && !echo.includeTransfers && !echo.includePending
    && (['memberKeys', 'accountKeys', 'categoryKeys', 'merchantKeys', 'tagKeys'] as const)
      .every((key) => (filters[key] ?? []).join(',') === (echo[key] ?? []).join(','));
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Use the same cash flow response for both months. Completeness covers the entire request,
 * so a missing rate anywhere means we can't tell which month is safe to show.
 */
export function monthReview(report: Cashflow, filters: Filters, now = new Date()) {
  const { completeness } = report;
  if (completeness?.isComplete !== true || completeness.unconvertedTransactions !== 0 || !/^[A-Z]{3}$/.test(completeness.currencyCode)
    || filters.includePending || filters.includeTransfers || !filters.timezone || !report.filters || !matches(filters, report.filters)) return null;

  // Both clients select whole local days and send the device zone. Don't mix calendars after travel.
  if (filters.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  const start = Date.parse(filters.fromDate ?? '');
  const end = Date.parse(filters.toDate ?? '');
  if (!(start <= from.getTime() && end >= to.getTime())) return null;
  if (start === from.getTime() && end === to.getTime()) return null; // Already viewing this month.

  // The API encodes the calendar label at UTC midnight, not the instant the month began.
  const period = monthKey(from);
  const month = report.data.find((row) => row.month.slice(0, 7) === period);
  if (!month || !Number.isFinite(month.income) || !Number.isFinite(month.expenses) || (!month.income && !month.expenses)) return null;

  const prior = new Date(from.getFullYear(), from.getMonth() - 1, 1);
  const priorKey = monthKey(prior);
  const baseline = start <= prior.getTime() ? report.data.find((row) => row.month.slice(0, 7) === priorKey) : undefined;
  let change: 'higher' | 'lower' | 'same' | null = null;
  if (baseline && Number.isFinite(baseline.expenses)) {
    change = month.expenses < baseline.expenses ? 'lower' : month.expenses > baseline.expenses ? 'higher' : 'same';
  }
  return { from, to, prior, period, change, currency: completeness.currencyCode, income: month.income, expenses: month.expenses } as const;
}

export type MonthReview = NonNullable<ReturnType<typeof monthReview>>;

/** Like the first spending insight, scope local state to the signed-in member and household owner.
 * The only action here is reading a report, which household viewers can do too. */
export function monthReviewKey(household: {
  members: readonly { appuserKey: number; role: string }[];
  viewerAppuserKey: number | null;
} | undefined, period: string) {
  const viewer = household?.members.find((member) => member.appuserKey === household.viewerAppuserKey);
  const owner = household?.members.find((member) => member.role === 'owner');
  if (!owner || !viewer || !['owner', 'admin', 'member', 'viewer'].includes(viewer.role)) return null;
  return `month-review.${owner.appuserKey}.${viewer.appuserKey}.${period}`;
}

type Household = Parameters<typeof monthReviewKey>[0];

/** Local only. Unlike a dismissal, an in-flight visit cannot survive a role change. */
export function monthReviewScope(household: Household) {
  const role = household?.members.find(member => member.appuserKey === household.viewerAppuserKey)?.role;
  return role && monthReviewKey(household, role);
}

export type MonthlyResult = Cashflow | 'waiting' | null;
type Action = 'shown' | 'clicked' | 'dismissed' | 'completed';

/** One Reports screen. Never persist or send the membership, filters, month or currency. */
export function monthReviewVisit(send: (action: Action) => void) {
  let shown: string | null = null;
  let selected = false;
  let target: { scope: string; filters: Filters; currency: string; period: string; at: number } | null = null;
  function show(scope: string, review: MonthReview) {
    const key = scope + '.' + review.period;
    if (shown === key) return;
    shown = key;
    selected = false;
    send('shown');
  }
  function leave() {
    target = null;
    shown = null;
  }
  return {
    show,
    leave,
    select(action: 'clicked' | 'dismissed', scope: string, review: MonthReview, filters: Filters) {
      // A press can precede the first intersection callback.
      show(scope, review);
      if (selected) return;
      selected = true;
      send(action);
      target = action === 'clicked' ? {
        scope, currency: review.currency, period: review.period, at: Date.now(),
        filters: { ...filters, fromDate: review.from.toISOString(), toDate: review.to.toISOString() },
      } : null;
    },
    observe(scope: string | null, filters: Filters, result: MonthlyResult, visible: boolean) {
      if (!scope) return leave();
      if (!target) return;
      const elapsed = Date.now() - target.at;
      if (target.scope !== scope || elapsed < 0 || elapsed >= 15 * 60_000 || !matches(target.filters, filters)
        || filters.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone || result === null) return leave();
      if (result === 'waiting') return;
      const row = result.data[0];
      if (!result.filters || !matches(target.filters, result.filters)
        || result.completeness?.currencyCode !== target.currency || !result.completeness.isComplete
        || result.completeness.unconvertedTransactions !== 0 || result.data.length !== 1
        || !row || row.month.slice(0, 7) !== target.period || !Number.isFinite(row.income) || !Number.isFinite(row.expenses)
        || (!row.income && !row.expenses)) return leave();
      if (!visible) return;
      leave();
      send('completed');
    },
  };
}
