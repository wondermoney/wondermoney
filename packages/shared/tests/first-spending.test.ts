import { describe, expect, it } from 'vitest';

import { firstSpendingMonth, firstSpendingObservation, spendingIdentity } from '../lib/first-spending';

const completeness = { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 };
const month = { date: '2026-03-01T00:00:00.000Z', expenses: 10 };
const today = new Date(2026, 2, 20, 23, 59, 59, 999);
const data = { cashflow: [month], completeness };

describe('first spending', () => {
  it('uses the single month with spending, including one expense and older imports, through today', () => {
    const earlier = { date: '2026-02-01T00:00:00.000Z', expenses: 0 };
    const period = firstSpendingMonth({ ...data, cashflow: [earlier, month] }, today);
    expect(period).toEqual({ fromDate: new Date(2026, 2, 1), toDate: today, currency: 'EUR' });
    expect(firstSpendingMonth(data, new Date(2026, 5, 1))?.toDate).toEqual(new Date(2026, 2, 31, 23, 59, 59, 999));
    expect(firstSpendingMonth({ ...data, cashflow: [month, { ...earlier, expenses: 1 }] }, today)).toBeNull();
  });

  it('skips empty, income, transfer or fully refunded months and unknown or partial sums', () => {
    for (const expenses of [undefined, null, 0, -1, NaN]) {
      expect(firstSpendingMonth({ ...data, cashflow: [{ ...month, expenses }] }, today)).toBeNull();
    }
    expect(firstSpendingMonth({ ...data, cashflow: [] }, today)).toBeNull();
    expect(firstSpendingMonth({ ...data, completeness: undefined }, today)).toBeNull();
    expect(firstSpendingMonth({ ...data, completeness: { ...completeness, isComplete: false } }, today)).toBeNull();
  });

  it('takes the leading category and detects missing categories even below it without summing rows', () => {
    const top = { categoryKey: 3, amount: 8 };
    const missing = { categoryKey: -1, amount: 2 };
    const rows = { categorySpending: [top, missing], totalSpending: 10, completeness };
    expect(firstSpendingObservation(rows, 'EUR')).toEqual({ top, review: true });
    expect(firstSpendingObservation({ ...rows, categorySpending: [missing] }, 'EUR')).toEqual({ top: missing, review: true });
    expect(firstSpendingObservation({ ...rows, categorySpending: [top, { ...missing, amount: 0 }] }, 'EUR')?.review).toBe(false);
    expect(firstSpendingObservation(rows, 'USD')).toBeNull();
    expect(firstSpendingObservation({ ...rows, completeness: { ...completeness, unconvertedTransactions: 1 } }, 'EUR')).toBeNull();
    expect(firstSpendingObservation({ ...rows, totalSpending: 0 }, 'EUR')).toBeNull();
  });

  it('separates dismissals by viewer and household, and fails closed before membership resolves', () => {
    const owner = { appuserKey: 1, role: 'owner' };
    const member = { appuserKey: 2, role: 'member' };
    const members = [owner, member];
    expect(spendingIdentity({ members, viewerAppuserKey: 1 })?.key).not.toBe(spendingIdentity({ members, viewerAppuserKey: 2 })?.key);
    expect(spendingIdentity({ members: [{ ...owner, appuserKey: 4 }, member], viewerAppuserKey: 2 })?.key).not.toBe(spendingIdentity({ members, viewerAppuserKey: 2 })?.key);
    expect(spendingIdentity({ members: [owner, { ...member, role: 'viewer' }], viewerAppuserKey: 2 })?.canReview).toBe(false);
    expect(spendingIdentity({ members, viewerAppuserKey: null })).toBeNull();
  });
});
