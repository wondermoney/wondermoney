import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AssistantProposalKind, AssistantProposalSource } from '@entity/AssistantProposal';
import { Category } from '@entity/Category';
import accountRoutes from '@route/account';
import assistantRoutes from '@route/assistant';
import budgetRoutes from '@route/budget';
import reportRoutes from '@route/reports';
import { createProposal } from '@service/assistant-proposal/assistant-proposal.service';
import { InsightsService } from '@service/insights/insights.service';

/*
 * A household may name a category of its own like a built-in one ("FOOD"). Answers that carry only
 * a category's name say which kind it is, so a client translates the built-in one and leaves the
 * person's own as they wrote it.
 */
describe('answers that name a category say whether it is built in', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const budgets = tenantHttp('/v1/budget', budgetRoutes);
  const reports = tenantHttp('/v1/reports', reportRoutes);
  const assistant = tenantHttp('/v1/assistant', assistantRoutes);
  const account = tenantHttp('/v1/account', accountRoutes);
  const on = (month: number, day = 5) => new Date(Date.UTC(2026, month - 1, day, 12));

  async function builtIn(name: string, parentCategory?: Category) {
    const em = db.em();
    const category = em.create(Category, { bgColor: '#000', isSystemCategory: true, name, parentCategory, textColor: '#fff' }, { partial: true });
    await em.flush();
    return category;
  }

  /** The same two names twice: the built-in pair and the household's own. */
  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const systemFood = await builtIn('FOOD');
    const systemGroceries = await builtIn('GROCERIES', systemFood);
    const ownFood = await addCategory(em, household, 'FOOD');
    const ownGroceries = await addCategory(em, household, 'GROCERIES', ownFood);
    return { em, household, ownFood, ownGroceries, systemFood, systemGroceries };
  }

  const spend = (household: Household, category: Category | undefined, month: number, amount: number, day?: number) =>
    addTransaction(db.em(), household, { amount, category, date: on(month, day), status: 'BOOKED' });

  it('in the budget suggestions', async () => {
    const { em, household, ownGroceries, systemGroceries } = await setup();
    const { budget } = await addBudget(em, household, {
      lines: [systemGroceries, ownGroceries].map((category) => ({ accounts: [household.account], amount: 100, category, year: 2026 })),
    });

    const { body } = await budgets.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/suggestions?year=2026&month=11&months=3`).expect(200);

    const rows = body.categories as { categoryKey: number; isSystemCategory?: boolean }[];
    const kindOf = (category: Category) => rows.find((row) => row.categoryKey === category.categoryKey)?.isSystemCategory;
    expect({ builtIn: kindOf(systemGroceries), own: kindOf(ownGroceries) }).toEqual({ builtIn: true, own: false });
  });

  it('in the insights, for the category and its main one', async () => {
    const { em, household, ownFood, ownGroceries, systemFood, systemGroceries } = await setup();
    await addBudget(em, household, {
      lines: [systemGroceries, ownGroceries].map((category) => ({ accounts: [household.account], amount: 100, category, year: 2026 })),
    });
    for (const category of [systemGroceries, ownGroceries]) {
      for (const month of [8, 9, 10]) await spend(household, category, month, -100);
      await spend(household, category, 11, -200);
    }

    const { insights } = await new InsightsService().getInsights({ appuserKey: household.appuser.appuserKey, currency: 'EUR', now: on(11, 12), tenantKey: household.tenant.tenantKey });

    const kinds = Object.fromEntries(insights.map(({ facts, type }) => [`${type}:${facts.categoryKey}`, [facts.isSystemCategory, 'parentIsSystemCategory' in facts ? facts.parentIsSystemCategory : undefined]]));
    expect(kinds).toEqual({
      [`budget_pace:${ownGroceries.categoryKey}`]: [false, false],
      [`budget_pace:${systemGroceries.categoryKey}`]: [true, true],
      [`spending_vs_normal:${ownFood.categoryKey}`]: [false, undefined],
      [`spending_vs_normal:${systemFood.categoryKey}`]: [true, undefined],
    });
  });

  it('in the money flow report, on its categories only', async () => {
    const { household, ownGroceries, systemGroceries } = await setup();
    await spend(household, ownGroceries, 7, 500);
    await spend(household, ownGroceries, 7, -20);
    await spend(household, systemGroceries, 7, -30);
    await spend(household, undefined, 7, -40);

    const query = 'fromDate=2026-07-01T00:00:00Z&toDate=2026-07-31T23:59:59Z';
    const { body } = await reports.as(household.appuser).get(`/v1/reports/sankey?${query}`).expect(200);

    const kinds = Object.fromEntries(body.data.nodes.map((node: { id: string; isSystemCategory?: boolean }) => [node.id, node.isSystemCategory]));
    expect(kinds).toEqual({
      [`account-${household.account.accountKey}`]: undefined,
      [`expense-${ownGroceries.categoryKey}`]: false,
      [`expense-${systemGroceries.categoryKey}`]: true,
      [`income-${ownGroceries.categoryKey}`]: false,
      'expense-uncategorized': undefined,
    });
    // The file is the same as before.
    const csv = await reports.as(household.appuser).get(`/v1/reports/sankey.csv?${query}`).expect(200);
    expect(csv.text).toContain('id,label,kind,color,value\n');
  });

  it('in the assistant\'s proposals, for the current and the proposed category', async () => {
    const { em, household, ownGroceries, systemGroceries } = await setup();
    const rows = [await spend(household, systemGroceries, 7, -20), await spend(household, undefined, 7, -30)];
    setTenantContext(em, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
    await createProposal(em, { appuser: household.appuser, tenant: household.tenant }, { source: AssistantProposalSource.ASSISTANT }, {
      kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS,
      payload: { categoryId: ownGroceries.categoryKey, transactionIds: rows.map((row) => row.transactionKey) },
    });

    const { body } = await assistant.as(household.appuser).get('/v1/assistant/proposals').expect(200);

    expect(body.proposals[0].changes).toEqual([
      expect.objectContaining({ after: 'GROCERIES', afterIsSystemCategory: false, before: 'GROCERIES', beforeIsSystemCategory: true }),
      expect.objectContaining({ after: 'GROCERIES', afterIsSystemCategory: false, before: null }),
    ]);
    expect(body.proposals[0].changes[1]).not.toHaveProperty('beforeIsSystemCategory');
  });

  it.each([['own', false], ['built-in', true]] as const)('in the rule suggested for an %s category', async (_kind, isSystemCategory) => {
    const { em, household, ownGroceries, systemGroceries } = await setup();
    const category = isSystemCategory ? systemGroceries : ownGroceries;
    const merchant = await addMerchant(em, household, 'Corner shop');
    const rows = [];
    for (const city of ['LISBOA', 'PORTO', 'BRAGA']) {
      const row = await addTransaction(em, household, { amount: -20, date: on(7), merchant, status: 'BOOKED' });
      row.description = `COMPRA 1192 SHOP ${city}`;
      rows.push(row);
    }
    await em.flush();

    const { body } = await account.as(household.appuser).patch('/v1/account/transaction').send({ categoryId: String(category.categoryKey), transactionIds: rows.map((row) => row.transactionKey) }).expect(200);

    expect(body.ruleSuggestion.category).toEqual({ categoryKey: category.categoryKey, isSystemCategory, name: 'GROCERIES' });
  });
});
