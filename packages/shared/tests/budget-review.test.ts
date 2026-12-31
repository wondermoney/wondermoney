import { describe, expect, it } from 'vitest';

import { budgetReview, previewBudgetEdit } from '../lib/budget-recurrence';

const member = { appuserKey: 3, role: 'member' };
const household = { viewerAppuserKey: 3, members: [{ appuserKey: 1, role: 'owner' }, member] };
const line = { id: 8, budgeted: 100, spent: 125, rolledOver: 20, rolloverEnabled: true };
const month = {
  household, budgetId: 7, year: 2027, month: 1,
  period: { firstDay: '2026-12-25', lastDay: '2027-01-24' },
  accountKeys: [4, 5], currency: 'EUR', complete: true, lines: [line],
};
const today = new Date('2026-12-25T00:00:00Z');

describe('the budget month review', () => {
  it('uses the inclusive budget dates and actual spending after carry, including zero targets', () => {
    expect(budgetReview(month, new Date('2026-12-24T23:59:59Z'))).toBeNull();
    expect(budgetReview(month, new Date('2027-01-24T23:59:59Z'))?.over).toBe(5);
    expect(budgetReview(month, new Date('2027-01-25T00:00:00Z'))).toBeNull();
    expect(budgetReview({ ...month, month: 12 }, today)).toBeNull();
    const zero = { ...line, id: 9, budgeted: 0, spent: 12, rolledOver: 0 };
    expect(budgetReview({ ...month, lines: [line, zero] }, today)).toMatchObject({ line: zero, over: 12 });
    expect(budgetReview({ ...month, lines: [{ ...line, rolledOver: -10 }] }, today)?.over).toBe(35);
  });

  it.each([0, -5, 120, 120.001, 110, NaN])('skips refunded, equal, sub-cent, under or missing spending (%s)', spent => {
    expect(budgetReview({ ...month, lines: [{ ...line, spent }] }, today)).toBeNull();
  });

  it('does not present a prior deficit alone, a partial month or an unscoped ledger', () => {
    expect(budgetReview({ ...month, lines: [{ ...line, spent: 0, rolledOver: -150 }] }, today)).toBeNull();
    expect(budgetReview({ ...month, complete: false }, today)).toBeNull();
    expect(budgetReview({ ...month, lines: [{ ...line, rolloverIncomplete: true }] }, today)).toBeNull();
    expect(budgetReview({ ...month, accountKeys: [] }, today)).toBeNull();
    expect(budgetReview({ ...month, household: undefined }, today)).toBeNull();
    expect(budgetReview({ ...month, period: null }, today)).toBeNull();
  });

  it('keeps the same local dismissal through role changes, separate across people, budgets and households', () => {
    const review = budgetReview(month, today)!;
    expect(review.canEdit).toBe(true);
    const viewer = { ...household, members: [household.members[0]!, { ...member, role: 'viewer' }] };
    expect(budgetReview({ ...month, household: viewer }, today)).toMatchObject({ canEdit: false, key: review.key });
    expect(budgetReview({ ...month, household: { ...household, viewerAppuserKey: 1 } }, today)?.key).not.toBe(review.key);
    expect(budgetReview({ ...month, household: { ...household, members: [{ appuserKey: 2, role: 'owner' }, member] } }, today)?.key).not.toBe(review.key);
    expect(budgetReview({ ...month, budgetId: 6 }, today)?.key).not.toBe(review.key);
  });
});

describe('reviewing a draft monthly equivalent', () => {
  const plan = { ...line, expiresAt: 0, currency: 'EUR', totalPlanned: 300, incomes: [{ amount: 305 }], goals: 0 };
  it('changes only the category plan, keeping spending and carry out of the income comparison', () => {
    expect(previewBudgetEdit(plan, 115, true)).toEqual({ remaining: 10, total: 315, gap: 10 });
    expect(previewBudgetEdit(plan, 115, false)).toEqual({ remaining: -10, total: 315, gap: 10 });
    expect(previewBudgetEdit({ ...plan, incomes: [] }, 105, true)).toEqual({ remaining: 0, total: 305, gap: null });
    expect(previewBudgetEdit({ ...plan, rolloverEnabled: false }, 110, true)?.remaining).toBeNull();
    expect(previewBudgetEdit(plan, 0, true)).toBeNull();
  });
  it('compares what the edit leaves with the income after what goals take', () => {
    expect(previewBudgetEdit({ ...plan, goals: 50 }, 115, true)).toEqual({ remaining: 10, total: 315, gap: 60 });
    expect(previewBudgetEdit({ ...plan, incomes: [{ amount: 400 }], goals: 50 }, 115, true)?.gap).toBeNull();
  });
});
