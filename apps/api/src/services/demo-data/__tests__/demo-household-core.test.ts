import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { Budget } from '@entity/Budget';
import { upsertDemoHouseholdCore } from '@service/demo-data/demo-household-core';
import { lockTenant } from '@service/household/household-membership.service';
import { lockAccounts } from '@service/transaction/transaction-lock';

const TEST_POSTGRES_URL = process.env['TEST_POSTGRES_URL'];

/* The store-review account is seeded again over what a reviewer changed, budgets included. */
describe('restoring the sample budget beside a reviewer\'s own', () => {
  const db = useTestDatabase({ postgresUrl: TEST_POSTGRES_URL });

  async function reviewHousehold() {
    const setup = db.em();
    const review = await seedHousehold(setup);
    await currencyFor(setup, 'USD');
    setup.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'activo', name: 'Banco ActivoBank' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'revolut', name: 'Revolut' }, { partial: true });
    await setup.flush();
    const seed = () => db.em().transactional(async (em) => upsertDemoHouseholdCore(em, review.appuser, review.tenant));
    await seed();
    return { review, seed };
  }

  it('leaves the goals with the budget that counts them, even when the sample one counted them before it was deleted', async () => {
    const { review, seed } = await reviewHousehold();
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

  it.runIf(TEST_POSTGRES_URL)('does not wait for a member change, which locks the household and then its accounts', async () => {
    const { review, seed } = await reviewHousehold();
    await db.em().nativeUpdate(Budget, { tenantKey: review.tenant }, { deletedAt: new Date() });
    const accounts = (await db.em().find(Account, { tenantKey: review.tenant })).map((account) => account.accountKey);

    await db.em().transactional(async (em) => {
      await lockTenant(em, review.tenant.tenantKey);
      await seed();
      await lockAccounts(em, review.tenant.tenantKey, accounts);
    });

    expect(await db.em().count(Budget, { deletedAt: null, tenantKey: review.tenant })).toBe(1);
  });
});
