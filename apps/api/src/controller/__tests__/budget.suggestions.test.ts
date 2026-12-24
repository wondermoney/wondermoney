import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import budgetRoutes from '@route/budget';

interface SuggestionBody {
  categories: {
    average: number;
    categoryKey: number;
    categoryName: string;
    hasEnoughData: boolean;
    median: number;
    monthsWithData: number;
    suggested: null | number;
  }[];
  currencyCode: string;
  months: number;
  targetMonth: { month: number; year: number };
}

/*
 * Suggestions come from the household's own complete months of spending: the median of those
 * months rounded up to five, with refunds netted, a partial current month left out, and a
 * partner's private account invisible.
 */
describe('budget suggestions', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  afterEach(() => vi.useRealTimers());
  const on = (year: number, month: number, day = 10) => new Date(Date.UTC(year, month - 1, day, 12));

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const food = await addCategory(em, household, 'Food');
    const groceries = await addCategory(em, household, 'Groceries', food);
    const transport = await addCategory(em, household, 'Transport', food);
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account], amount: 100, category: groceries, year: 2026 },
        { accounts: [household.account], amount: 50, category: transport, year: 2026 },
      ],
    });
    return { budget, em, groceries, household, transport };
  }

  async function suggestions(household: Awaited<ReturnType<typeof seedHousehold>>, budgetKey: number, query = 'year=2026&month=11&months=3') {
    const response = await http.as(household.appuser).get(`/v1/budget/${budgetKey}/suggestions?${query}`);
    expect(response.status).toBe(200);
    return response.body as SuggestionBody;
  }

  it('suggests the median of complete months, rounded up, and ignores an outlier month', async () => {
    const { budget, em, groceries, household } = await setup();
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 8), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 9), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -1000, category: groceries, date: on(2026, 10), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey);

    const groceriesSuggestion = body.categories.find((category) => category.categoryKey === groceries.categoryKey);
    expect(groceriesSuggestion).toMatchObject({
      average: 400,
      hasEnoughData: true,
      median: 100,
      monthsWithData: 3,
      suggested: 100,
    });
    expect(body).toMatchObject({ currencyCode: 'EUR', months: 3, targetMonth: { month: 11, year: 2026 } });
  });

  it('excludes the partial current month from the window', async () => {
    const { budget, em, groceries, household } = await setup();
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 8), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 9), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 10), status: 'BOOKED' });
    // November is the month being budgeted and is still running: it must not move the suggestion.
    await addTransaction(em, household, { amount: -5000, category: groceries, date: on(2026, 11, 2), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey);

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ median: 100, suggested: 100 });
  });

  it('nets refunds against their month, and a refund-only month spent nothing', async () => {
    const { budget, em, groceries, household } = await setup();
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 8), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 9), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 10), status: 'BOOKED' });
    await addTransaction(em, household, { amount: 50, category: groceries, date: on(2026, 10, 12), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey);

    // October spent 100 net of a 50 refund: 50. Median of 100, 100, 50 is 100.
    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ average: 83.3333, median: 100, monthsWithData: 3 });
  });

  it('leaves out a partner\'s private account', async () => {
    const { budget, em, groceries, household } = await setup();
    const partner = await addPartner(em, household);
    const hidden = await addAccount(em, household, { isPrivate: true, owner: partner });
    const templates = await em.find(BudgetTemplateCategory, { budgetKey: budget }, { populate: ['accounts'] });
    for (const template of templates) template.accounts.add(hidden);
    await em.flush();
    for (const month of [8, 9, 10]) {
      await addTransaction(em, household, { account: hidden, amount: -1000, appuser: partner, category: groceries, date: on(2026, month), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, month), status: 'BOOKED' });
    }

    const body = await suggestions(household, budget.budgetKey);

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ median: 100, suggested: 100 });
  });

  describe('for the months ahead', () => {
    /** 400 in every complete month, 20 so far in the running one (November 2026), and nothing after it. */
    async function steadySpending(now = '2026-11-15T09:00:00Z') {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
      const context = await setup();
      for (const month of [5, 6, 7, 8, 9, 10]) {
        await addTransaction(context.em, context.household, { amount: -400, category: context.groceries, date: on(2026, month), status: 'BOOKED' });
      }
      await addTransaction(context.em, context.household, { amount: -20, category: context.groceries, date: on(2026, 11, 2), status: 'BOOKED' });
      return context;
    }

    it.each([
      ['the running month', 2026, 11],
      ['next month', 2026, 12],
      ['two months ahead', 2027, 1],
      ['five months ahead', 2027, 4],
      ['a past month', 2026, 9],
    ])('suggests for %s from the last three complete months before it', async (_label, year, month) => {
      const { budget, groceries, household } = await steadySpending();

      const body = await suggestions(household, budget.budgetKey, `year=${String(year)}&month=${String(month)}&months=3`);

      expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ average: 400, median: 400, monthsWithData: 3, suggested: 400 });
      expect(body.targetMonth).toEqual({ month, year });
    });

    it('takes the three months before a past month, not the latest three', async () => {
      const { budget, em, groceries, household } = await steadySpending();
      await addTransaction(em, household, { amount: -600, category: groceries, date: on(2026, 10, 12), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -600, category: groceries, date: on(2026, 9, 12), status: 'BOOKED' });

      const past = await suggestions(household, budget.budgetKey, 'year=2026&month=9&months=3');
      const ahead = await suggestions(household, budget.budgetKey, 'year=2026&month=12&months=3');

      expect(past.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ suggested: 400 });
      expect(ahead.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ suggested: 1000 });
    });
  });

  it('suggests from the open accounts only: a closed one spends nothing in the months ahead', async () => {
    const { budget, em, groceries, household } = await setup();
    const card = await addAccount(em, household, { name: 'Card' });
    const templates = await em.find(BudgetTemplateCategory, { budgetKey: budget }, { populate: ['accounts'] });
    for (const template of templates) template.accounts.add(card);
    await em.flush();
    for (const month of [8, 9, 10]) {
      await addTransaction(em, household, { account: card, amount: -1000, category: groceries, date: on(2026, month), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, month), status: 'BOOKED' });
    }
    card.closed = true;
    await em.flush();

    const body = await suggestions(household, budget.budgetKey);

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ median: 100, suggested: 100 });
  });

  it('suggests nothing from other accounts when every account the budget links is closed', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [card], amount: 100, category: groceries, year: 2026 }] });
    for (const month of [8, 9, 10]) {
      await addTransaction(em, household, { account: card, amount: -1000, category: groceries, date: on(2026, month), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, month), status: 'BOOKED' });
    }
    card.closed = true;
    await em.flush();

    const body = await suggestions(household, budget.budgetKey);

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ median: 0, monthsWithData: 0, suggested: null });
  });

  it('flags a category with too little history instead of suggesting', async () => {
    const { budget, em, groceries, household, transport } = await setup();
    for (const month of [8, 9, 10]) {
      await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, month), status: 'BOOKED' });
    }
    await addTransaction(em, household, { amount: -80, category: transport, date: on(2026, 10), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey);

    expect(body.categories.find((category) => category.categoryKey === transport.categoryKey)).toMatchObject({ hasEnoughData: false, monthsWithData: 1, suggested: null });
  });

  it('measures the months before the budget existed by their dates', async () => {
    // The budget's rows start in January 2026; November and December 2025 have none.
    const { budget, em, groceries, household } = await setup();
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2025, 11), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -120, category: groceries, date: on(2025, 12), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -90, category: groceries, date: on(2026, 1), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey, 'year=2026&month=2&months=3');

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({
      average: 103.3333,
      hasEnoughData: true,
      median: 100,
      monthsWithData: 3,
      suggested: 100,
    });
  });

  it('counts a month before the budget existed with no spending as a month that spent nothing', async () => {
    const { budget, em, groceries, household } = await setup();
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2025, 12), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: on(2026, 1), status: 'BOOKED' });

    const body = await suggestions(household, budget.budgetKey, 'year=2026&month=2&months=3');

    // November 2025 spent nothing: (0 + 100 + 100) / 3.
    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ average: 66.6667, median: 100, monthsWithData: 2 });
  });

  it('leaves out another household\'s spending in the months before the budget existed', async () => {
    const { budget, em, groceries, household } = await setup();
    const stranger = await seedHousehold(em);
    for (const [year, month] of [[2025, 11], [2025, 12], [2026, 1]] as const) {
      await addTransaction(em, household, { amount: -100, category: groceries, date: on(year, month), status: 'BOOKED' });
      // Another household's row on the very account key and category the budget links.
      await addTransaction(em, stranger, { account: household.account, amount: -5000, appuser: stranger.appuser, category: groceries, date: on(year, month), status: 'BOOKED' });
    }

    const body = await suggestions(household, budget.budgetKey, 'year=2026&month=2&months=3');

    expect(body.categories.find((category) => category.categoryKey === groceries.categoryKey)).toMatchObject({ average: 100, median: 100, suggested: 100 });
  });

  it('accepts 3, 6 or 12 complete months and rejects anything else', async () => {
    const { budget, household } = await setup();

    for (const months of [3, 6, 12]) {
      expect((await suggestions(household, budget.budgetKey, `year=2026&month=11&months=${months}`)).months).toBe(months);
    }
    for (const query of ['year=2026&month=11&months=2', 'year=2026&month=11&months=13', 'month=11', 'year=2026']) {
      const response = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/suggestions?${query}`);
      expect(response.status).toBe(400);
    }
  });

  it('returns 404 for another household\'s budget', async () => {
    const { budget } = await setup();
    const stranger = await seedHousehold(db.em());

    const response = await http.as(stranger.appuser).get(`/v1/budget/${budget.budgetKey}/suggestions?year=2026&month=11&months=3`);

    expect(response.status).toBe(404);
  });
});
