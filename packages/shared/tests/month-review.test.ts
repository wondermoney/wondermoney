import { describe, expect, it } from 'vitest';

import { monthReview, monthReviewKey } from '../lib/month-review';

const december = { month: '2026-12-01T00:00:00.000Z', income: 100, expenses: 80 };
const november = { ...december, month: '2026-11-01T00:00:00.000Z', expenses: 85 };
const filters = {
  fromDate: new Date(2026, 9, 15).toISOString(),
  toDate: new Date(2027, 0, 15).toISOString(),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  memberKeys: ['shared'],
  accountKeys: ['2'],
};
const completeness = { currencyCode: 'GBP', isComplete: true, unconvertedTransactions: 0 };
const response = { data: [november, december], filters, completeness };
const now = new Date(2027, 0, 1, 0, 15);

describe('previous month in Reports', () => {
  it('reads UTC bucket names against local calendar boundaries, ignoring the current month', () => {
    const review = monthReview({ ...response, data: [...response.data, { ...december, month: '2027-01-01T00:00:00.000Z' }] }, filters, now);
    expect(review).toMatchObject({
      period: '2026-12', from: new Date(2026, 11, 1), to: new Date(2026, 11, 31, 23, 59, 59, 999),
      currency: 'GBP', income: 100, expenses: 80, change: 'lower',
    });
    for (const [expenses, change] of [[80, 'same'], [0, 'higher']] as const) {
      expect(monthReview({ ...response, data: [{ ...november, expenses }, december] }, filters, now)?.change).toBe(change);
    }
  });

  it('keeps the first measured month without comparing a gap or a clipped prior period', () => {
    const partial = { ...filters, fromDate: new Date(2026, 10, 1, 1).toISOString() };
    expect(monthReview({ ...response, filters: partial }, partial, now)?.change).toBeNull();
    expect(monthReview({ ...response, data: [december] }, filters, now)?.change).toBeNull();
    expect(monthReview({ ...response, data: [{ ...november, month: '2026-10' }, december] }, filters, now)?.change).toBeNull();
  });

  it('skips missing activity, incomplete conversions, uncertain scope and incompatible switches', () => {
    for (const data of [[], [november], [{ ...december, income: 0, expenses: 0 }]]) {
      expect(monthReview({ ...response, data }, filters, now)).toBeNull();
    }
    for (const value of [undefined, { ...completeness, isComplete: false }, { ...completeness, currencyCode: '' }, { ...completeness, unconvertedTransactions: 1 }]) {
      expect(monthReview({ ...response, completeness: value }, filters, now)).toBeNull();
    }
    for (const patch of [{ accountKeys: [] }, { memberKeys: ['3'] }, { currencyKey: 'USD' }, { timezone: undefined }, { tagKeys: ['5'] }]) {
      expect(monthReview({ ...response, filters: { ...filters, ...patch } }, filters, now)).toBeNull();
    }
    for (const patch of [
      { includePending: true }, { includeTransfers: true }, { timezone: undefined },
      { fromDate: new Date(2026, 11, 2).toISOString() }, { toDate: new Date(2026, 11, 31).toISOString() },
      { fromDate: new Date(2026, 11, 1).toISOString(), toDate: new Date(2026, 11, 31, 23, 59, 59, 999).toISOString() },
    ]) {
      const changed = { ...filters, ...patch };
      expect(monthReview({ ...response, filters: changed }, changed, now)).toBeNull();
    }
  });

  it('allows a read-only report, separates accounts, households and periods and stops on lost membership', () => {
    const owner = { appuserKey: 3, role: 'owner' };
    const viewer = { appuserKey: 5, role: 'viewer' };
    const household = { members: [owner, viewer], viewerAppuserKey: 5 };
    const key = monthReviewKey(household, '2026-12');
    expect(key).toBeTruthy();
    expect(monthReviewKey({ ...household, members: [owner, { ...viewer, role: 'admin' }] }, '2026-12')).toBe(key);
    expect(monthReviewKey({ ...household, members: [owner] }, '2026-12')).toBeNull();
    expect(monthReviewKey({ ...household, viewerAppuserKey: 3 }, '2026-12')).not.toBe(key);
    expect(monthReviewKey({ ...household, members: [{ ...owner, appuserKey: 7 }, viewer] }, '2026-12')).not.toBe(key);
    expect(monthReviewKey(household, '2027-01')).not.toBe(key);
  });
});
