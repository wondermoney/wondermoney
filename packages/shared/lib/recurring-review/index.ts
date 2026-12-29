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
