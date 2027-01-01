import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { Budget } from '@entity/Budget';
import { upsertDemoHouseholdCore } from '@service/demo-data/demo-household-core';

/* The store-review account is seeded again over what a reviewer changed, budgets included. */
describe('restoring the sample budget beside a reviewer\'s own', () => {
  const db = useTestDatabase();

  it('leaves the goals with the budget that counts them, even when the sample one counted them before it was deleted', async () => {
    const setup = db.em();
    const review = await seedHousehold(setup);
    await currencyFor(setup, 'USD');
    setup.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'activo', name: 'Banco ActivoBank' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'revolut', name: 'Revolut' }, { partial: true });
    await setup.flush();
    const seed = () => db.em().transactional(async (em) => upsertDemoHouseholdCore(em, review.appuser, review.tenant));
    await seed();
    const sample = await db.em().findOneOrFail(Budget, { tenantKey: review.tenant });
    const budgets = async () => (await db.em().find(Budget, { deletedAt: null, tenantKey: review.tenant }, { orderBy: { budgetKey: 'asc' } })).map(({ budgetKey, countsGoals }) => ({ budgetKey, countsGoals }));
    expect(await budgets()).toEqual([{ budgetKey: sample.budgetKey, countsGoals: false }]);

    const { budget: own } = await addBudget(db.em(), review, { lines: [] });
    await db.em().nativeUpdate(Budget, { budgetKey: sample.budgetKey }, { countsGoals: true, deletedAt: new Date() });
    await seed();

    const restored = [{ budgetKey: sample.budgetKey, countsGoals: false }, { budgetKey: own.budgetKey, countsGoals: true }];
    expect(await budgets()).toEqual(restored);
    await seed();
    expect(await budgets()).toEqual(restored);
  });
});
