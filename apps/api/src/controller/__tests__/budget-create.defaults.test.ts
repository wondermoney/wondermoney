import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { CategorySeeder } from '@app/database/seeders/CategorySeeder';
import { SubCategorySeeder } from '@app/database/seeders/SubcategorySeeder';
import budgetRoutes from '@route/budget';
import type { BudgetSpendingCategory } from '@service/budget/spending';

describe('the budget wizard defaults', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  it('keeps the full one-time payment in the opening month without treating it as a salary', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const context = {};
    await new CategorySeeder().run(em, context);
    await new SubCategorySeeder().run(em, context);
    await em.flush();

    const api = http.as(home.appuser);
    const created = await api.post('/v1/budget').send({
      incomes: [{ amount: 1200, isRecurrent: false, name: 'Refund', recurrency: 'ONE_TIME' }],
    }).expect(201);
    const { budgetKey } = created.body as { budgetKey: number };
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth() + 1;
    const current = await api.get(`/v1/budget/${budgetKey}/${year}/${month}`).expect(200);
    expect(current.body).toMatchObject({ budget: { incomes: [{ amount: 1200, oneTimeMonth: year * 100 + month }] } });
    const other = await api.get(`/v1/budget/${budgetKey}/${year}/${month === 1 ? 2 : 1}`).expect(200);
    expect(other.body).toMatchObject({ budget: { incomes: [] } });
    const { categories } = (other.body as { budget: { categories: BudgetSpendingCategory[] } }).budget;
    expect(categories.find((row) => row.child_category_name === 'RENT_MORTGAGE')?.category_budgeted_amount).toBe(25);
  });

  it('stores each amount per occurrence, leaving the monthly conversion to the reader', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const context = {};
    await new CategorySeeder().run(em, context);
    await new SubCategorySeeder().run(em, context);
    await em.flush();

    const api = http.as(home.appuser);
    const created = await api.post('/v1/budget').send({
      incomes: [{ amount: 2000, isRecurrent: true, name: 'Salary', recurrency: 'MONTHLY' }],
    }).expect(201);
    const { budgetKey } = created.body as { budgetKey: number };
    const month = await api.get(`/v1/budget/${budgetKey}/${new Date().getFullYear()}/1`).expect(200);
    const { budget } = month.body as { budget: { categories: BudgetSpendingCategory[] } };
    const plan = Object.fromEntries(budget.categories.map((row) => [
      row.child_category_name, [row.category_budgeted_amount, row.category_recurrency],
    ]));
    expect(plan).toMatchObject({
      GIFTS: [1000, 'ANNUALLY'],
      RENT_MORTGAGE: [500, 'MONTHLY'],
      TRAVEL: [2000, 'ANNUALLY'],
      VEHICLE_INSURANCE: [600, 'ANNUALLY'],
      VEHICLE_MAINTENANCE: [400, 'ANNUALLY'],
    });
  });
});
