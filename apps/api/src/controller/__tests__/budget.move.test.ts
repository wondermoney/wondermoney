import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import budgetRoutes from '@route/budget';
import { Recurrency } from '@utils/budget';

describe('moving a monthly category plan', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  async function setup(options: { annual?: 'source' | 'target'; carry?: boolean; currency?: string; overspent?: number; startDay?: number; } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    if (options.currency) household.currency = await currencyFor(em, options.currency);
    const food = await addCategory(em, household, 'Food');
    const source = await addCategory(em, household, 'Dining', food);
    const target = await addCategory(em, household, 'Groceries', food);
    const spent = options.overspent ?? 130;
    const line = { accounts: [household.account], months: [7, 8], rolloverEnabled: true, year: 2025 };
    const { budget } = await addBudget(em, household, {
      lines: [
        ...(options.carry ? [{ ...line, amount: 90, category: source, months: [6] }] : []),
        { ...line, amount: 60, category: source, recurrency: options.annual === 'source' ? Recurrency.ANNUALLY : Recurrency.MONTHLY },
        { ...line, amount: 100, category: target, recurrency: options.annual === 'target' ? Recurrency.ANNUALLY : Recurrency.MONTHLY },
      ],
      periodStartDay: options.startDay,
    });
    const date = new Date(options.startDay ? '2025-06-26T12:00Z' : '2025-07-10T12:00Z');
    await addTransaction(em, household, { amount: -20, category: source, date, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -spent, category: target, date, status: 'BOOKED' });
    const path = `/v1/budget/${budget.budgetKey}/2025/7`;
    const body = {
      amount: 30, currencyCode: household.currency.code, periodStartDay: budget.periodStartDay,
      source: { categoryKey: source.categoryKey, planned: 60, rolledOver: options.carry ? 90 : 0, spent: 20 },
      target: { categoryKey: target.categoryKey, planned: 100, rolledOver: 0, spent },
    };
    const move = (patch: Partial<typeof body> = {}, user = household.appuser) => http.as(user).post(`${path}/move`).send({ ...body, ...patch });
    const plans = async () => (await budgetRows(db.em(), budget.budgetKey)).filter(row => row.month === 7).map(row => Number(row.amountBudgeted));
    return { body, budget, date, em, household, move, path, plans, source, target };
  }

  it('covers an overspend in a shifted month and carries only the new remainders into August', async () => {
    const { household, move, path, plans } = await setup({ startDay: 25 });
    await move().expect(200);
    expect(await plans()).toEqual([30, 130]);
    const august = await http.as(household.appuser).get(path.replace(/7$/, '8')).expect(200);
    expect(august.body.budget.categories).toEqual(expect.arrayContaining([
      expect.objectContaining({ category_budgeted_amount: 60, category_rolled_over: 10, child_category_name: 'Dining' }),
      expect.objectContaining({ category_budgeted_amount: 100, category_rolled_over: 0, child_category_name: 'Groceries' }),
    ]));
  });

  it('limits the move to money left and rejects the same category and a category outside this budget', async () => {
    const { body, em, household, move, plans } = await setup();
    await move({ amount: 40.01 }).expect(400);
    await move({ amount: 0 }).expect(400);
    await move({ target: body.source }).expect(400);
    const other = await addCategory(em, household, 'Outside');
    await move({ source: { ...body.source, categoryKey: other.categoryKey } }).expect(404);
    expect(await plans()).toEqual([60, 100]);
  });

  it('leaves the budget of another household alone', async () => {
    const { move, plans } = await setup();
    const outsider = await seedHousehold(db.em());
    await move({}, outsider.appuser).expect(404);
    expect(await plans()).toEqual([60, 100]);
  });

  it('can lower a plan to zero but cannot spend the source rollover', async () => {
    const { move, plans } = await setup({ carry: true });
    await move({ amount: 61 }).expect(400);
    await move({ amount: 60 }).expect(200);
    expect(await plans()).toEqual([0, 160]);
  });

  it('counts an adjustment in what is left, never moves it, and refuses a snapshot without it', async () => {
    const { body, budget, em, move, plans, source } = await setup();
    const july = (await budgetRows(em, budget.budgetKey)).find(row => row.month === 7 && row.categoryKey.categoryKey === source.categoryKey)!;
    july.adjustment = 40;
    await em.flush();
    await move().expect(409);
    const adjusted = { ...body.source, adjustment: 40 };
    await move({ amount: 61, source: adjusted }).expect(400);
    await move({ amount: 60, source: adjusted }).expect(200);
    expect(await plans()).toEqual([0, 160]);
    expect((await budgetRows(db.em(), budget.budgetKey)).filter(row => row.adjustment != null).map(row => Number(row.adjustment))).toEqual([40]);
  });

  it.each(['source', 'target'] as const)('rejects a yearly %s', async annual => {
    const { move, plans } = await setup({ annual });
    await move().expect(400);
    expect(await plans()).toEqual([60, 100]);
  });

  it('accepts only whole yen', async () => {
    const { move, plans } = await setup({ currency: 'JPY' });
    await move({ amount: 10.1 }).expect(400);
    await move({ amount: 10 }).expect(200);
    expect(await plans()).toEqual([50, 110]);
  });

  it.each([[100.5, 200, [59, 101]], [100.49, 400, [60, 100]]])('counts %s JPY spent of 100 as over plan the way the clients do', async (overspent, status, expected) => {
    const { move, plans } = await setup({ currency: 'JPY', overspent });
    await move({ amount: 1 }).expect(status);
    expect(await plans()).toEqual(expected);
  });

  it('rejects even a still affordable move after a new payment', async () => {
    const { date, em, household, move, plans, source } = await setup();
    await addTransaction(em, household, { amount: -1, category: source, date, status: 'BOOKED' });
    await move().expect(409);
    expect(await plans()).toEqual([60, 100]);
  });

  it('refuses incomplete spending even when both visible amounts are unchanged', async () => {
    const { budget, date, em, household, move, plans, source } = await setup();
    const currency = await currencyFor(em, 'USD');
    const partner = await addPartner(em, household, { currency });
    const account = await addAccount(em, household, { currency, owner: partner });
    for (const template of await budgetRows(em, budget.budgetKey)) template.accounts.add(account);
    await em.flush();
    // There is no exchange rate for this payment. The known amount still matches the draft.
    await addTransaction(em, household, { account, amount: -1, appuser: partner, category: source, currency, date, status: 'BOOKED' });
    await move().expect(409);
    expect(await plans()).toEqual([60, 100]);
  });

  it('rejects viewers and does not reveal the budget to another household', async () => {
    const { em, household, move, plans } = await setup();
    const viewer = await addPartner(em, household, { role: HouseholdRole.VIEWER });
    await move({}, viewer).expect(403);
    const other = await seedHousehold(em);
    await move({}, other.appuser).expect(404);
    expect(await plans()).toEqual([60, 100]);
  });

  it.skipIf(!process.env['TEST_POSTGRES_URL'])('only accepts one of two simultaneous moves against the same snapshot', async () => {
    const { move, plans } = await setup();
    const results = await Promise.all([move({ amount: 10 }), move({ amount: 10 })]);
    expect(results.map(response => response.status).sort()).toEqual([200, 409]);
    expect(await plans()).toEqual([50, 110]);
  });
});
