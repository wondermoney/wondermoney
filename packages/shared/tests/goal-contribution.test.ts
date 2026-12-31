import { contributionKey, goalContribution, stillCurrent } from '../lib/goal-contribution';
import { describe, expect, it } from 'vitest';

const summary = {
  status: 'behind', requiredMonthlyContribution: 100, monthlyShortfall: 39.99,
  assignedThisMonth: 60.01, remainingToTarget: 400, availableAmount: 600, progressPercentage: 60,
};
const goal = {
  goalKey: 3, priority: 1, type: 'save_up', status: 'active', name: 'Reserve', currencyCode: 'EUR',
  targetAmount: 1000, summary,
};
const capacity = { availableToAssign: 500, isComplete: true, unconvertedAccounts: 0 };
const offer = (goals = [goal], available = capacity, currency = 'EUR') =>
  goalContribution(goals, available, currency);

describe('monthly contribution', () => {
  it('uses the server shortfall once for partial funding, including a deadline in its last month', () => {
    expect(offer()?.amount).toBe(39.99);
    expect(offer([{ ...goal, summary: { ...summary, requiredMonthlyContribution: 460.01, monthlyShortfall: 400 } }])?.amount).toBe(400);
    expect(offer([{ ...goal, summary: { ...summary, remainingToTarget: 8, availableAmount: 992 } }])?.amount).toBe(8);
    expect(offer([goal], { ...capacity, availableToAssign: 7.2599 })?.amount).toBe(7.25);
  });

  it('uses descending priority and keeps API order for ties', () => {
    const high = { ...goal, goalKey: 5, priority: 2 };
    expect(offer([goal, high, { ...high, goalKey: 6 }])?.goalKey).toBe(5);
    expect(offer([{ ...high, type: 'debt_paydown' }, goal])?.goalKey).toBe(3);
  });

  it('rounds what is needed up and what there is down, at the currency precision', () => {
    expect(offer([{ ...goal, summary: { ...summary, monthlyShortfall: 1.2 - 1.1 } }])?.amount).toBe(0.1);
    expect(offer([{ ...goal, currencyCode: 'JPY' }], capacity, 'JPY')?.amount).toBe(40);
    expect(offer([{ ...goal, currencyCode: 'KWD' }], { ...capacity, availableToAssign: 1.2349 }, 'KWD')?.amount).toBe(1.234);
    expect(offer([goal], { ...capacity, availableToAssign: 0.0099 })).toBeNull();
  });

  it.each([
    ['EUR', { available: 3503.16, remaining: 8000.13, monthly: 4000.99 }],
    ['JPY', { available: 3503, remaining: 8001, monthly: 4001 }],
    ['KWD', { available: 3503.166, remaining: 8000.124, monthly: 4000.988 }],
  ])('shows no figure past the decimals of %s and offers the lowest one shown', (currency, shown) => {
    const result = offer([{ ...goal, currencyCode: currency, targetAmount: 9000, summary: { ...summary, remainingToTarget: 8000.1234, monthlyShortfall: 4000.9876 } }], { ...capacity, availableToAssign: 3503.1668 }, currency);
    expect(result).toMatchObject({ ...shown, amount: shown.available });
  });

  it('keeps a review current when only a fraction of a cent of the converted balance moved', () => {
    const before = offer([goal], { ...capacity, availableToAssign: 20.1648 })!;
    expect(stillCurrent(before, offer([goal], { ...capacity, availableToAssign: 20.1612 }))).toBe(true);
    expect(stillCurrent(before, offer([goal], { ...capacity, availableToAssign: 20.1599 }))).toBe(false);
  });

  it('skips inactive, invalid, complete and foreign-currency goals and incomplete balances', () => {
    for (const status of ['completed', 'paused', 'archived', 'unknown']) expect(offer([{ ...goal, status }])).toBeNull();
    for (const patch of [{ type: 'debt_paydown' }, { type: undefined }, { priority: undefined }, { currencyCode: 'USD' }, { summary: undefined }]) {
      expect(goalContribution([{ ...goal, ...patch }], capacity, 'EUR')).toBeNull();
    }
    // A debt its payment never pays off is behind with nothing missing this month.
    expect(goalContribution([{ ...goal, type: 'debt_paydown', summary: { ...summary, monthlyShortfall: null, requiredMonthlyContribution: null } }], capacity, 'EUR')).toBeNull();
    for (const patch of [{ status: 'funded' }, { monthlyShortfall: null }, { requiredMonthlyContribution: null },
      { assignedThisMonth: NaN }, { progressPercentage: 100 }, { monthlyShortfall: 0 }, { remainingToTarget: 0 }]) {
      expect(goalContribution([{ ...goal, summary: { ...summary, ...patch } }], capacity, 'EUR')).toBeNull();
    }
    for (const patch of [{ isComplete: false }, { isComplete: undefined }, { unconvertedAccounts: 1 }, { availableToAssign: Infinity }, { availableToAssign: 0 }]) {
      expect(goalContribution([goal], { ...capacity, ...patch }, 'EUR')).toBeNull();
    }
  });

  it('never applies an earlier review to another goal, changed balance or changed monthly need', () => {
    const before = offer()!;
    expect(stillCurrent(before, offer())).toBe(true);
    expect(stillCurrent(before, null)).toBe(false);
    expect(stillCurrent(before, offer([{ ...goal, goalKey: 4 }]))).toBe(false);
    expect(stillCurrent(before, offer([goal], { ...capacity, availableToAssign: 35 }))).toBe(false);
    expect(stillCurrent(before, offer([{ ...goal, summary: { ...summary, monthlyShortfall: 12 } }]))).toBe(false);
  });

  it('partitions by the opaque account and household scope and the API’s UTC month, requiring current write access', () => {
    const profile = { demo: false, reviewScope: 'a'.repeat(64) };
    const household = { viewerAppuserKey: 1, members: [{ appuserKey: 1, role: 'owner' }] };
    const now = new Date('2026-12-31T23:59:59Z');
    const key = contributionKey(profile, household, now);
    expect(key).toBeTruthy();
    expect(key).not.toEqual(contributionKey(profile, household, new Date('2027-01-01T00:00:00Z')));
    expect(key).not.toEqual(contributionKey({ ...profile, reviewScope: 'b'.repeat(64) }, household, now));
    expect(contributionKey({ demo: false }, household, now)).toBeNull();
    expect(contributionKey({ ...profile, demo: true }, household, now)).toBeNull();
    for (const role of ['owner', 'member', 'admin', 'viewer', 'unknown']) {
      expect(Boolean(contributionKey(profile, { ...household, members: [{ appuserKey: 1, role }] }, now))).toBe(['owner', 'member', 'admin'].includes(role));
    }
  });
});
