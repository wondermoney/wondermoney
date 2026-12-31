/** Shared wire contract for the optional spending journey. Dates are Lisbon calendar days. */
export type AnswerAction = 'seen' | 'close' | 'snooze' | 'resume' | 'disable' | 'enable';
export type AnswerCommand = { action: AnswerAction; revision: string; month?: string };
export type AnswerRecord = {
  revision: number;
  disabled?: boolean;
  snoozeUntil?: string;
  seen?: { at: string; from: string; to: string };
  closedAt?: string;
};

export type AnswerCategory = { key: string; name: string; system: boolean; amount: number; count: number };
export type AnswerPayment = { name: string | null; date: string; amount: number };
export type AnswerSummary = {
  account: string | null;
  categories: AnswerCategory[];
  count: number;
  currency: string;
  from: string;
  to: string;
  total: number;
  payments?: AnswerPayment[];
};
export type AnswerState = 'waiting' | 'updating' | 'incomplete' | 'ready' | 'answered' | 'paused' | 'closed' | 'disabled';
export type HomeProgress = { state: AnswerState; revision: string; summary?: AnswerSummary };

/** A visit to Home earns nothing. A revealed report can be cleared from another device. */
export function answerTransition(record: AnswerRecord, state: AnswerState, command: AnswerAction, now: Date, summary?: AnswerSummary): AnswerRecord | null {
  const next = { ...record, revision: record.revision + 1 };
  switch (command) {
    case 'seen':
      if (state !== 'ready' || !summary) return null;
      next.seen = { at: now.toISOString(), from: summary.from, to: summary.to };
      // Later put off seeing the report. Seen from Reports, there is nothing left to resume.
      delete next.snoozeUntil;
      break;
    case 'close':
      if (state !== 'answered') return null;
      next.closedAt = now.toISOString();
      break;
    case 'snooze':
      if (state !== 'ready' && state !== 'waiting') return null;
      next.snoozeUntil = new Date(now.getTime() + 14 * 86400000).toISOString();
      break;
    case 'resume':
      if (state !== 'paused') return null;
      delete next.snoozeUntil;
      break;
    case 'disable':
      if (state === 'disabled') return null;
      next.disabled = true;
      break;
    case 'enable':
      if (state !== 'disabled') return null;
      delete next.disabled;
      break;
  }
  return next;
}

/** Whether Home's spending card stands there with its steps, not put away, finished or replaced by a link. */
export function showsAnswerSteps(state?: AnswerState) {
  return !!state && state !== 'paused' && state !== 'closed' && state !== 'disabled';
}

export function answerDates(locale: string, from: string, to: string) {
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return from === to ? format.format(new Date(from)) : format.format(new Date(from)) + ' – ' + format.format(new Date(to));
}

/** Both surfaces rank the same rows and scale the bar to its share of total spending. */
export function answerRows(summary: AnswerSummary, expanded: boolean) {
  return summary.categories.slice(0, expanded ? undefined : 3).map(category => ({
    ...category,
    percent: Math.min(100, 100 * category.amount / summary.total),
  }));
}

export type AnswerReport = { month: string; through: string; total: number; currency: string };

type ReportSelection = {
  fromDate: string;
  toDate: string;
  accountKeys?: readonly string[];
  categoryKeys?: readonly string[];
  merchantKeys?: readonly string[];
  tagKeys?: readonly string[];
  memberKeys?: readonly string[];
  currencyKey?: string;
  includePending?: boolean;
  includeTransfers?: boolean;
};

/** Reports selects whole days in the viewer's calendar. Only an unfiltered month
 * can match Home, and the server still computes that month in Lisbon. */
export function answerReport(filters: ReportSelection, total: number, currency?: string | null, complete?: boolean): AnswerReport | undefined {
  if (!complete || !currency || !(total > 0) || filters.includePending || filters.includeTransfers || filters.currencyKey ||
    filters.accountKeys?.length || filters.memberKeys?.length || filters.categoryKeys?.length || filters.merchantKeys?.length || filters.tagKeys?.length) return;
  const from = new Date(filters.fromDate);
  const to = new Date(filters.toDate);
  if (from.getDate() !== 1 || from.getFullYear() !== to.getFullYear() || from.getMonth() !== to.getMonth()) return;
  const month = String(from.getFullYear()) + '-' + String(from.getMonth() + 1).padStart(2, '0');
  return { month, through: month + '-' + String(to.getDate()).padStart(2, '0'), total, currency };
}

export function matchesAnswer(report: AnswerReport, summary: AnswerSummary) {
  return summary.from === report.month + '-01' && summary.to <= report.through &&
    report.total === summary.total && report.currency === summary.currency;
}

/** One review covers the seven Lisbon calendar days ending on a Sunday. */
export type WeekStatus = 'ready' | 'finished' | 'skipped';
export type WeekAction = 'finish' | 'skip' | 'reopen';
export type WeekCommand = { action: WeekAction; revision: string };
export type WeekEntry = {
  ref: string;
  from: string;
  to: string;
  revision: string;
  status: WeekStatus;
};
export type WeekOverview = {
  started: boolean;
  month: string;
  completed: number;
  current?: WeekEntry;
  /**
   * The current week while the member keeps reviews off Home. `started` is then false and `current`
   * absent: apps up to 1.48.0 show whatever `current` holds on Home and know nothing of this field.
   */
  reportsCurrent?: WeekEntry;
  history: WeekEntry[];
  before?: string;
};
export type WeekDetail = {
  entry: WeekEntry;
  summary?: AnswerSummary;
  comparison?: { from: string; to: string; difference: number };
};

export function reviewMonth(locale: string, month: string) {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01'));
}

/** The overview Reports and a tapped reminder read: the current week is there whatever Home shows. */
export function reportsOverview(overview: WeekOverview): WeekOverview {
  return overview.current ? overview : { ...overview, current: overview.reportsCurrent };
}

/** History pages contain decisions. Reopening removes a skip until a new decision is made. */
export function reviewHistory(pages: readonly WeekOverview[]) {
  const unique = new Map<string, WeekEntry>();
  for (const page of pages) for (const entry of page.history) {
    if (!unique.has(entry.ref)) unique.set(entry.ref, entry);
  }
  return [...unique.values()];
}

/** Only show Mondays with a decision or a live offer. An inactive week is not a miss. */
export function reviewMondays(overview: WeekOverview, locale: string) {
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weeks = overview.history.filter(entry => entry.ref !== overview.current?.ref);
  if (overview.current) weeks.unshift(overview.current);
  return weeks.reverse().flatMap(entry => {
    const monday = new Date(entry.from);
    monday.setUTCDate(monday.getUTCDate() + 7);
    return monday.toISOString().startsWith(overview.month)
      ? [{ ref: entry.ref, label: format.format(monday), status: entry.status }] : [];
  });
}
