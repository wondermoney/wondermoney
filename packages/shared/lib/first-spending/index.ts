type Completeness = { currencyCode: string; isComplete?: boolean; unconvertedTransactions?: number };

function complete(value?: Completeness): value is Completeness {
  return value?.isComplete === true && value.unconvertedTransactions === 0 && /^[A-Z]{3}$/.test(value.currencyCode);
}

/**
 * Cash flow already applies visibility, transfers, reimbursements and conversion.
 * Its UTC month labels name calendar months in the viewer's time zone.
 */
export function firstSpendingMonth(data: {
  cashflow: readonly { date: string; expenses?: number | null }[];
  completeness?: Completeness;
} | undefined, through: Date) {
  if (!data || !complete(data.completeness)) return null;
  const months = data.cashflow.filter(({ expenses }) => expenses != null && Number.isFinite(expenses) && expenses > 0);
  const only = months[0];
  if (!only || months.length !== 1) return null;
  const label = new Date(only.date);
  const fromDate = new Date(label.getUTCFullYear(), label.getUTCMonth(), 1);
  if (!Number.isFinite(fromDate.getTime()) || fromDate > through) return null;
  const end = new Date(label.getUTCFullYear(), label.getUTCMonth() + 1, 0, 23, 59, 59, 999);
  return { fromDate, toDate: end < through ? end : through, currency: data.completeness.currencyCode };
}

export const UNCATEGORIZED = '__uncategorized__';
export const CATEGORY_LIMIT = 500;

export function firstSpendingObservation<Row extends { amount: number; categoryKey: number }>(data: {
  categorySpending: readonly Row[];
  completeness?: Completeness;
  totalSpending?: number;
} | undefined, currency: string) {
  if (!data || !complete(data.completeness) || data.completeness.currencyCode !== currency || !(data.totalSpending && data.totalSpending > 0)) return null;
  // The endpoint ranks top-level categories by spend. A fully reimbursed line may remain at zero.
  const top = data.categorySpending[0];
  if (!top || !Number.isFinite(top.amount) || top.amount <= 0) return null;
  return { top, review: data.categorySpending.some((row) => row.categoryKey === -1 && row.amount > 0) };
}

/** The household response identifies its one owner and the signed-in member. Local storage only. */
export function spendingIdentity(household?: {
  members: readonly { appuserKey: number; role: string }[];
  viewerAppuserKey: number | null;
}) {
  const viewer = household?.members.find((member) => member.appuserKey === household.viewerAppuserKey);
  const owner = household?.members.find((member) => member.role === 'owner');
  if (!viewer || !owner) return null;
  return {
    key: `first-spending.${owner.appuserKey}.${viewer.appuserKey}`,
    canReview: ['owner', 'admin', 'member'].includes(viewer.role),
  };
}
