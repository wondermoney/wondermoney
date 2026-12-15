import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/budget/budget-incomes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/budget/budget-incomes')>();
  return { ...actual, newBudgetIncome: vi.fn(actual.newBudgetIncome) };
});

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Budget } from '@entity/Budget';
import budgetRoutes from '@route/budget';
import { newBudgetIncome } from '@service/budget/budget-incomes';

describe('creating a budget', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  it('leaves no partial budget when its initial income cannot be built', async () => {
    const household = await seedHousehold(db.em());
    const api = http.as(household.appuser);
    const create = () => api.post('/v1/budget').send({ dependentsNum: 0, houseHoldSize: 1, incomes: [{ amount: 2000, isRecurrent: true, name: 'Salary', recurrency: 'MONTHLY' }] });
    vi.mocked(newBudgetIncome).mockImplementationOnce(() => { throw new Error('Income initialization failed'); });

    await create().expect(500);
    expect(await db.em().count(Budget, { tenantKey: household.tenant })).toBe(0);

    await create().expect(201);
    expect(await db.em().count(Budget, { tenantKey: household.tenant })).toBe(1);
  });
});
