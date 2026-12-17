import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Budget } from '@entity/Budget';
import budgetRoutes from '@route/budget';

/*
 * Budget alerts need every row of a budget month to link its accounts (`budget_account_unavailable`
 * in `tenant-budget-eligibility.ts`), so one row's accounts can't be set to none while the other
 * rows of its month link some. A month whose rows link none is a budget without accounts, and may
 * stay one.
 */
describe('setting one budget row\'s accounts', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  async function setup(input: { linked: boolean }) {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const accounts = input.linked ? [household.account, card] : undefined;
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts, amount: 100, category: await addCategory(em, household, 'Groceries'), months: [3, 4], year: 2025 },
        { accounts, amount: 50, category: await addCategory(em, household, 'Fuel'), months: [3, 4], year: 2025 },
      ],
    });
    return { budget, card, household };
  }

  async function linked(budget: Budget) {
    const rows = await budgetRows(db.em().fork(), budget.budgetKey);
    return rows.map((row) => ({ accountKeys: row.accounts.getItems().map((account) => account.accountKey).sort((a, b) => a - b), key: row.budgetTemplateCategoryKey, month: row.month }));
  }

  const setRow = (household: Household, budget: Budget, budgetTemplateCategoryKey: number, accountKeys: number[]) =>
    http.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/${budgetTemplateCategoryKey}`).send({ accountKeys });

  it('refuses to leave a row without accounts while the other rows of its month link some', async () => {
    const { budget, household } = await setup({ linked: true });
    const before = await linked(budget);
    const march = before.find((row) => row.month === 3)!;

    const response = await setRow(household, budget, march.key, []);

    expect(response.status).toBe(400);
    expect((response.body as { message: string }).message).toMatch(/account/i);
    expect(await linked(budget)).toEqual(before);
  });

  it('still changes a row to other accounts', async () => {
    const { budget, card, household } = await setup({ linked: true });
    const march = (await linked(budget)).find((row) => row.month === 3)!;

    const response = await setRow(household, budget, march.key, [card.accountKey]);

    expect(response.status).toBe(200);
    expect((await linked(budget)).find((row) => row.key === march.key)?.accountKeys).toEqual([card.accountKey]);
  });

  it('lets a row of a month whose rows link no account stay without accounts', async () => {
    const { budget, household } = await setup({ linked: false });
    const march = (await linked(budget)).find((row) => row.month === 3)!;

    expect((await setRow(household, budget, march.key, [])).status).toBe(200);
  });

  it('reads only the budget\'s own month: another household\'s linked rows of that month count for nothing and stay as they were', async () => {
    const own = await setup({ linked: false });
    const other = await setup({ linked: true });
    const otherBefore = await linked(other.budget);
    const march = (await linked(own.budget)).find((row) => row.month === 3)!;

    expect((await setRow(own.household, own.budget, march.key, [])).status).toBe(200);
    expect((await setRow(own.household, other.budget, otherBefore[0]!.key, [])).status).toBe(404);
    expect(await linked(other.budget)).toEqual(otherBefore);
  });
});
