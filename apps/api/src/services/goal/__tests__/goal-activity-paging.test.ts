import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { GoalActivity } from '@entity/GoalActivity';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { GoalService } from '../goal.service';

/*
 * Clients page a goal's activity by offset until they hold `total` entries. Entries recorded at
 * the same instant must still come in one fixed order, or a page can repeat one entry and skip
 * another.
 */
describe('goal activity paging', () => {
  const db = useTestDatabase();

  it('reaches every entry exactly once when entries share a timestamp', async () => {
    const household = await seedHousehold(db.em());
    const context = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const goal = await new GoalService(db.em()).createGoal({ ...context, currencyKey: household.currency.currencyKey, name: 'Holiday', targetAmount: 1000 });
    for (let index = 0; index < 29; index += 1) {
      await new GoalService(db.em()).assignMoneyToGoal({ ...context, amount: 10 + index, currencyKey: household.currency.currencyKey, goalKey: goal.goalKey });
    }
    await db.em().nativeUpdate(GoalActivity, { goalKey: { goalKey: goal.goalKey } }, { occurredAt: new Date('2026-10-01T12:00:00Z') });

    const seen: number[] = [];
    let total = Number.POSITIVE_INFINITY;
    for (let offset = 0; offset < total; offset += 4) {
      const page = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey: goal.goalKey, limit: 4, offset });
      total = page.total;
      seen.push(...page.activities.map((activity) => activity.goalActivityKey));
    }

    expect(total).toBe(30);
    expect(seen).toHaveLength(30);
    expect(new Set(seen).size).toBe(30);
    // Newest first: among equal timestamps, the entry recorded last comes first.
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });
});
