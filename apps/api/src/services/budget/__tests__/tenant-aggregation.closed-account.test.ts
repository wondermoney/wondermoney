import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

/*
 * Budget alerts and emails read a month the way the budget page does: a card closed during the
 * month still counts for what it spent in it, and for what last month carried in.
 */
describe('budget alerts for a month that links an account closed since', () => {
  const db = useTestDatabase();

  it('measures the month the same before and after the card is closed', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const food = await addCategory(em, household, 'Food');
    const groceries = await addCategory(em, household, 'Groceries', food);
    food.appuserKey = household.appuser;
    groceries.appuserKey = household.appuser;
    await em.flush();
    await addBudget(em, household, { lines: [{ accounts: [household.account, card], amount: 100, category: groceries, months: [6, 7], rolloverEnabled: true, year: 2026 }] });
    await addTransaction(em, household, { account: card, amount: -70, category: groceries, date: new Date('2026-06-10T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { account: card, amount: -60, category: groceries, date: new Date('2026-07-03T12:00:00Z'), status: 'BOOKED' });
    const remaining = () => new TenantFinancialAggregationService(new MikroOrmTenantAggregationRepository(db.em()))
      .aggregateBudgetRemaining({ appuserKey: household.appuser.appuserKey, scheduledFor: '2026-07-20T08:00:00Z', tenantKey: household.tenant.tenantKey });
    const before = await remaining();

    card.closed = true;
    await em.flush();
    const after = await remaining();

    expect(before).toMatchObject({ facts: { remaining: '70', spent: '60', totalBudgeted: '130' }, status: 'ok' });
    expect(after).toEqual(before);
  });
});
