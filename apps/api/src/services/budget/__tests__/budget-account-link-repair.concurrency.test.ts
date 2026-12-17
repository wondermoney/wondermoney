import { setTimeout as sleep } from 'node:timers/promises';

import { EntityManager } from "@mikro-orm/postgresql";
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { updateBudgetAccounts, updateBudgetTemplateAccounts } from '@controller/budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { repairBudgetAccountLinks } from '@service/budget/budget-account-link-repair.service';

describe.runIf(process.env['TEST_POSTGRES_URL'])('budget account repair during an account edit', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  it('waits for the account edit and keeps the selected accounts instead of restoring old links', async () => {
    const household = await seedHousehold(db.em());
    const selected = await addAccount(db.em(), household);
    const { budget } = await addBudget(db.em(), household, { lines: [
      { accounts: [household.account], amount: 100, months: [11], year: 2026 },
      { amount: 50, months: [11], year: 2026 },
    ] });
    const rows = await budgetRows(db.em(), budget.budgetKey);
    const editing = db.em();
    await editing.begin();
    await editing.execute('delete from budget_template_category_accounts where budget_template_category_budget_template_category_key in (?, ?)', rows.map((row) => row.budgetTemplateCategoryKey));
    for (const row of rows) {
      await editing.execute('insert into budget_template_category_accounts (budget_template_category_budget_template_category_key, account_account_key) values (?, ?)', [row.budgetTemplateCategoryKey, selected.accountKey]);
    }

    const em = db.em();
    const planRead = Promise.withResolvers<void>();
    const execute = em.execute.bind(em);
    vi.spyOn(em, 'execute').mockImplementation(async (...args) => {
      const result = await execute(...args);
      planRead.resolve();
      return result;
    });
    const repairing = repairBudgetAccountLinks(em, { apply: true, tenantKey: household.tenant.tenantKey });
    try {
      await planRead.promise;
      expect(await Promise.race([repairing.then(() => 'finished'), sleep(300, 'waiting')])).toBe('waiting');
    } finally {
      await editing.commit();
      await repairing;
    }
    expect((await budgetRows(db.em(), budget.budgetKey)).map((row) => row.accounts.getItems().map((account) => account.accountKey))).toEqual([[selected.accountKey], [selected.accountKey]]);
  });

  it.each(['budget', 'row'] as const)('keeps the %s account choice when an editor read the empty row before the repair started', async (scope) => {
    vi.restoreAllMocks();
    const household = await seedHousehold(db.em());
    const selected = await addAccount(db.em(), household);
    const today = new Date();
    const { budget } = await addBudget(db.em(), household, { lines: [
      { accounts: [household.account], amount: 100, months: [today.getUTCMonth() + 1], year: today.getUTCFullYear() },
      { amount: 50, months: [today.getUTCMonth() + 1], year: today.getUTCFullYear() },
    ] });
    const emptyRow = (await budgetRows(db.em(), budget.budgetKey)).find((row) => row.accounts.count() === 0);
    if (!emptyRow) throw new Error('Expected an empty budget row');
    const editing = db.em();
    DI.em = editing;
    const read = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const waitAfterRead = async (entity: unknown) => {
      if (entity === BudgetTemplateCategory || entity === BudgetTemplateCategory.name) { read.resolve(); await resume.promise; }
    };
    const find = Reflect.get(EntityManager.prototype, 'find');
    vi.spyOn(EntityManager.prototype, 'find').mockImplementation(async function (this: EntityManager, ...args) {
      const result = await find.apply(this, args);
      await waitAfterRead(args[0]);
      return result;
    });
    const findOne = Reflect.get(EntityManager.prototype, 'findOne');
    vi.spyOn(EntityManager.prototype, 'findOne').mockImplementation(async function (this: EntityManager, ...args) {
      const result = await findOne.apply(this, args);
      await waitAfterRead(args[0]);
      return result;
    });
    const req = Object.assign(mockReq({ body: { accountKeys: [selected.accountKey] }, params: { budgetKey: String(budget.budgetKey), budgetTemplateCategoryKey: String(emptyRow.budgetTemplateCategoryKey) } }), { tenant: household.tenant, user: household.appuser });
    const res = mockRes();
    const next = vi.fn();
    const edit = (scope === 'budget' ? updateBudgetAccounts : updateBudgetTemplateAccounts)(req, res, next);
    await read.promise;
    const repairing = repairBudgetAccountLinks(db.em(), { apply: true, tenantKey: household.tenant.tenantKey });
    try { await Promise.race([repairing, sleep(300)]); }
    finally { resume.resolve(); await edit; await repairing; }

    expect(next).not.toHaveBeenCalled();
    const after = await budgetRows(db.em(), budget.budgetKey);
    expect(after.find((row) => row.budgetTemplateCategoryKey === emptyRow.budgetTemplateCategoryKey)?.accounts.getItems().map((account) => account.accountKey)).toEqual([selected.accountKey]);
  });
});
