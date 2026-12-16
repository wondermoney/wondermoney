import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import budgetRoutes from '@route/budget';

/*
 * Removing a category from a budget removes it from this budget month on. The months before keep
 * what was planned and spent, unless the caller asks for those to go too
 * (`deletePreviousMonths=true`). Web and mobile send `deletePreviousMonths=false`.
 */
describe('removing a category from a budget', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const year = new Date().getFullYear();

  async function setUp() {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    // Last year's months are always before today's, whatever the date the test runs on.
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account], amount: 100, category: groceries, year: year - 1 },
        { accounts: [household.account], amount: 100, category: groceries, year },
      ],
    });
    return { budget, groceries, household };
  }

  const yearsLeft = async (budgetKey: number) => (await budgetRows(db.em().fork(), budgetKey)).map((row) => row.year);

  it.each([['?deletePreviousMonths=false'], ['?deletePreviousMonths=0'], ['']])('keeps the months before this one (%s)', async (query) => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}${query}`).expect(200);

    const left = await yearsLeft(budget.budgetKey);
    expect(left.filter((rowYear) => rowYear === year - 1)).toHaveLength(12);
    expect(left.filter((rowYear) => rowYear === year).length).toBeLessThan(12);
  });

  it('removes every month when asked to', async () => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=true`).expect(200);

    expect(await yearsLeft(budget.budgetKey)).toEqual([]);
  });

  it('refuses a value that is not a switch', async () => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=maybe`).expect(400);

    expect(await yearsLeft(budget.budgetKey)).toHaveLength(24);
  });
});

/*
 * A category removed from this budget month on can be added back: its months from this one on are
 * stored again, and the months before keep what they had. Only a category the budget still plans
 * from this month on is refused.
 */
describe('adding a removed category back to a budget', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  const today = (iso: string) => vi.setSystemTime(new Date(iso));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    today('2026-07-20T12:00:00Z');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setUp(periodStartDay = 1) {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    const rent = await addCategory(em, household, 'Rent', await addCategory(em, household, 'Home'));
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account], amount: 100, category: groceries, year: 2026 },
        { accounts: [household.account], amount: 900, category: rent, year: 2026 },
      ],
      periodStartDay,
    });
    return { budget, groceries, household, rent };
  }

  const groceryMonths = async (budgetKey: number, categoryKey: number) =>
    (await budgetRows(db.em().fork(), budgetKey)).filter((row) => row.categoryKey.categoryKey === categoryKey);

  it('stores the months from this one on again and keeps the months before as they were', async () => {
    const { budget, groceries, household } = await setUp();
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=false`).expect(200);

    const response = await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey });

    expect(response.status).toBe(201);
    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.map((row) => [row.year, row.month, Number(row.amountBudgeted)])).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((month) => [2026, month, 100]),
      ...[7, 8, 9, 10, 11, 12].map((month) => [2026, month, 80]),
    ]);
    expect(rows.every((row) => row.accounts.getItems().map((account) => account.accountKey).join() === String(household.account.accountKey))).toBe(true);
  });

  it('adds it back to next year too once next year exists', async () => {
    const { budget, groceries, household } = await setUp();
    today('2026-12-10T12:00:00Z');
    await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/2027/1`).expect(200);
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=false`).expect(200);

    await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey }).expect(201);

    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.filter((row) => row.year === 2026).map((row) => Number(row.amountBudgeted))).toEqual([...Array(11).fill(100), 80]);
    expect(rows.filter((row) => row.year === 2027).map((row) => Number(row.amountBudgeted))).toEqual(Array(12).fill(80));
  });

  it('reads this month from the budget\'s start day', async () => {
    // On 26 July a budget whose months start on the 25th is in August: July keeps its row.
    const { budget, groceries, household } = await setUp(25);
    today('2026-07-26T12:00:00Z');
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=false`).expect(200);

    await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey }).expect(201);

    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.map((row) => [row.month, Number(row.amountBudgeted)])).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7].map((month) => [month, 100]),
      ...[8, 9, 10, 11, 12].map((month) => [month, 80]),
    ]);
  });

  it('starts a year the budget has not reached yet from December, keeping its other categories', async () => {
    const { budget, groceries, household, rent } = await setUp();
    today('2027-01-02T09:00:00Z');
    const gifts = await addCategory(db.em(), household, 'Gifts', await addCategory(db.em(), household, 'Occasions'));

    await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 40, categoryKey: gifts.categoryKey }).expect(201);

    const rows = await budgetRows(db.em().fork(), budget.budgetKey, { year: 2027 });
    const months = (categoryKey: number) => rows.filter((row) => row.categoryKey.categoryKey === categoryKey).length;
    expect([groceries, rent, gifts].map((category) => months(category.categoryKey))).toEqual([12, 12, 12]);
  });

  it.each([
    ['on 2 January', '2027-01-02T09:00:00Z', 1],
    ['on 26 December with months starting on the 25th', '2026-12-26T09:00:00Z', 25],
  ])('refuses a category December carries into a year not started yet (%s), and changes nothing', async (_when, iso, periodStartDay) => {
    const { budget, groceries, household } = await setUp(periodStartDay);
    today(iso);

    const response = await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey });

    expect(response.status).toBe(400);
    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.filter((row) => row.year === 2026).map((row) => Number(row.amountBudgeted))).toEqual(Array(12).fill(100));
    expect(rows.filter((row) => Number(row.amountBudgeted) === 80)).toEqual([]);
  });

  it('leaves the months between its removal and this month empty', async () => {
    // Removed from March on; added back in July: March to June stay as they were, without a plan.
    const { budget, groceries, household } = await setUp();
    today('2026-03-10T12:00:00Z');
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=false`).expect(200);
    today('2026-07-20T12:00:00Z');

    await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey }).expect(201);

    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.map((row) => [row.month, Number(row.amountBudgeted)])).toEqual([
      [1, 100], [2, 100],
      ...[7, 8, 9, 10, 11, 12].map((month) => [month, 80]),
    ]);
  });

  it('adds a category new to this year to all of its months', async () => {
    const { budget, groceries, household } = await setUp();
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=true`).expect(200);

    await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey }).expect(201);

    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.map((row) => Number(row.amountBudgeted))).toEqual(Array(12).fill(80));
  });

  it('refuses a category the budget still plans from this month on, and changes nothing', async () => {
    const { budget, groceries, household } = await setUp();

    const response = await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey });

    expect(response.status).toBe(400);
    const rows = await groceryMonths(budget.budgetKey, groceries.categoryKey);
    expect(rows.map((row) => Number(row.amountBudgeted))).toEqual(Array(12).fill(100));
  });

  it('refuses a category removed only from a later month', async () => {
    const { budget, groceries, household } = await setUp();
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/2026/12/${groceries.categoryKey}`).expect(200);

    const response = await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey });

    expect(response.status).toBe(400);
    expect(await groceryMonths(budget.budgetKey, groceries.categoryKey)).toHaveLength(11);
  });

  it('answers 404 for another household\'s budget and adds nothing to it', async () => {
    const { budget, groceries, household } = await setUp();
    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=false`).expect(200);
    const stranger = await seedHousehold(db.em());

    const response = await http.as(stranger.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 80, categoryKey: groceries.categoryKey });

    expect(response.status).toBe(404);
    expect(await groceryMonths(budget.budgetKey, groceries.categoryKey)).toHaveLength(6);
  });
});
