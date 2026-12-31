import { roundDownToCurrency, roundUpToCurrency } from '../budget-recurrence';

type Goal = {
  goalKey: number;
  name: string;
  type?: string;
  status: string;
  priority?: number;
  currencyCode?: string;
  targetAmount: number;
  summary?: {
    assignedThisMonth: number;
    availableAmount: number;
    monthlyShortfall: number | null;
    progressPercentage: number;
    remainingToTarget: number;
    requiredMonthlyContribution: number | null;
    status: string;
  };
};

/**
 * In the currency's decimals: what the goal needs rounded up, so that `amount` meets it, and what is
 * available rounded down, so that `amount`, the lowest of the three, is never more than there is.
 */
export type Contribution = {
  goalKey: number;
  name: string;
  currencyCode: string;
  amount: number;
  monthly: number;
  remaining: number;
  available: number;
};

// The profile supplies an opaque person + tenant scope only to writers. Also
// check the current membership in case the profile predates a role change.
export function contributionKey(
  profile: { demo?: boolean; reviewScope?: string } | undefined,
  household: { viewerAppuserKey: number | null; members: readonly { appuserKey: number; role: string }[] } | undefined,
  now = new Date(),
): string | null {
  if (!household?.viewerAppuserKey || !Array.isArray(household.members)) return null;
  const role = household.members.find(member => member.appuserKey === household.viewerAppuserKey)?.role;
  if (profile?.demo !== false || !profile.reviewScope || !/^[a-zA-Z0-9._-]+$/.test(profile.reviewScope) || !role || !['owner', 'admin', 'member'].includes(role)) return null;
  return `goal-contribution.${profile.reviewScope}.${now.toISOString().slice(0, 7)}`;
}

const valid = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 10000;

/** The API has already counted this month's assignments, including for deadline goals. */
export function goalContribution(
  goals: readonly Goal[],
  capacity: { availableToAssign: number; isComplete?: boolean; unconvertedAccounts?: number } | undefined,
  currency: string | undefined,
): Contribution | null {
  if (!currency || !/^[A-Z]{3}$/.test(currency) || capacity?.isComplete !== true || capacity.unconvertedAccounts !== 0) return null;
  if (!valid(capacity.availableToAssign)) return null;
  // A pool converted from other currencies has more decimals than this one.
  const available = roundDownToCurrency(capacity.availableToAssign, currency);
  if (!available) return null;
  let result: Contribution | null = null;
  let priority = -1;
  for (const goal of goals) {
    const { summary, goalKey, name } = goal;
    if (goal.type !== 'save_up' || goal.status !== 'active' || goal.currencyCode !== currency ||
        !Number.isSafeInteger(goalKey) || goalKey <= 0 || typeof name !== 'string' || !name.trim() ||
        goal.priority === undefined || ![0, 1, 2].includes(goal.priority) || goal.priority <= priority ||
        summary?.status !== 'behind' || !valid(goal.targetAmount) ||
        !valid(summary.availableAmount) || summary.availableAmount >= goal.targetAmount ||
        !valid(summary.progressPercentage) || summary.progressPercentage >= 100 ||
        !valid(summary.assignedThisMonth) || !valid(summary.requiredMonthlyContribution) || !summary.requiredMonthlyContribution ||
        !valid(summary.monthlyShortfall) || !valid(summary.remainingToTarget)) continue;

    const monthly = roundUpToCurrency(summary.monthlyShortfall, currency);
    const remaining = roundUpToCurrency(summary.remainingToTarget, currency);
    const amount = Math.min(monthly, remaining, available);
    if (amount <= 0) continue;
    result = { goalKey, name, currencyCode: currency, amount, monthly, remaining, available };
    priority = goal.priority;
  }
  return result;
}

export function stillCurrent(before: Contribution, after: Contribution | null): boolean {
  return after !== null && before.goalKey === after.goalKey && before.name === after.name &&
    before.currencyCode === after.currencyCode && before.monthly === after.monthly &&
    before.remaining === after.remaining && before.available === after.available;
}
