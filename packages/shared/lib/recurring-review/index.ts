type ReviewItem = {
  status: string;
  confidenceScore: number;
};

export function needsRecurringReview(item: ReviewItem): boolean {
  return item.status === 'candidate' && item.confidenceScore < 90;
}

/** Household responses identify the viewer and the one owner, without a tenant id. */
export function recurringReviewScope(household?: {
  viewerAppuserKey: number | null;
  members: readonly { appuserKey: number; role: string }[];
}): string | null {
  if (!household?.viewerAppuserKey) return null;
  const viewer = household.members.find((member) => member.appuserKey === household.viewerAppuserKey);
  const owner = household.members.find((member) => member.role === 'owner');
  if (!owner || !viewer || !['owner', 'admin', 'member'].includes(viewer.role)) return null;
  return `recurring-review.${owner.appuserKey}.${viewer.appuserKey}`;
}

/** The summary count includes accounts the person can see but cannot edit. */
export function hasReviewableExpense(
  items: readonly (ReviewItem & {
    recurringSeriesKey: number;
    source: string;
    type: string;
    accountKey?: { accountKey: number } | null;
  })[],
  accounts: readonly { accountKey: number; myAccess: string; closed?: boolean }[],
): boolean {
  const writable = new Set(accounts
    .filter((account) => !account.closed && (account.myAccess === 'owner' || account.myAccess === 'write'))
    .map((account) => account.accountKey));
  return items.some((item) =>
    needsRecurringReview(item)
    && Number.isSafeInteger(item.recurringSeriesKey) && item.recurringSeriesKey > 0
    && item.source === 'detected'
    && (item.type === 'bill' || item.type === 'subscription')
    && item.accountKey != null && writable.has(item.accountKey.accountKey));
}

export type ChargeChange = {
  /** Opaque to the clients. The server scopes this to the reader, household, account, series and payment. */
  id: string;
  currency: string;
  previous: { date: string; amount: number };
  latest: { date: string; amount: number };
};

/** Read-only inspection is also available to viewers. Only trust a currently visible, open account. */
export function chargeReviews<T extends {
  status: string;
  accountKey?: { accountKey: number } | null;
  chargeChange?: ChargeChange;
}>(items: readonly T[], accounts: readonly { accountKey: number; accountName: string | null; closed?: boolean; myAccess: string }[]) {
  const visible = new Map(accounts.filter((account) => !account.closed && ['owner', 'write', 'read'].includes(account.myAccess))
    .map((account) => [account.accountKey, account]));
  const seen = new Set<string>();
  return items.flatMap((item) => {
    const account = item.accountKey && visible.get(item.accountKey.accountKey);
    const change = item.chargeChange;
    if (!account || item.status !== 'confirmed' || !change || seen.has(change.id)
      || !/^[a-f0-9]{64}$/.test(change.id) || !/^[A-Z]{3}$/.test(change.currency)
      || !(Date.parse(change.latest?.date) > Date.parse(change.previous?.date))
      || ![change.latest.amount, change.previous.amount].every((value) => Number.isFinite(value) && value > 0)) return [];
    seen.add(change.id);
    return [{ accountName: account.accountName, change, item }];
  }).sort((a, b) => Date.parse(b.change.latest.date) - Date.parse(a.change.latest.date) || a.change.id.localeCompare(b.change.id));
}
