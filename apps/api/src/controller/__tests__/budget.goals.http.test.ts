import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { leftToPlan } from '@wondermoney/shared';

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { Budget } from '@entity/Budget';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import budgetRoutes from '@route/budget';
import goalRoutes from '@route/goal';
import { chooseGoalCounting } from '@service/budget/budget-goals.service';
import { Recurrency } from '@utils/budget';

interface Contributions { amount: number; unconvertedCurrencies: string[]; unconvertedGoals: number }
interface ForecastBody { completeness: { isComplete: boolean; unconvertedCurrencies: string[] }; months: { complete: boolean; expectedSpend: number; goals: number; month: number; net: number }[] }

const TEST_POSTGRES_URL = process.env['TEST_POSTGRES_URL'];

/*
 * One household budget at most takes the planned contributions to the household's active savings goals
 * off its Left to plan: the only one, or the one chosen. The month and the forecast give the same
 * figure, for the running month and later ones; past months have none.
 */
describe('goals in a budget', () => {
  const db = useTestDatabase({ postgresUrl: TEST_POSTGRES_URL });
  useRequestContextEm(db);
  const budgets = tenantHttp('/v1/budget', budgetRoutes);
  const goals = tenantHttp('/v1/goals', goalRoutes);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function newBudget(household: Household, input: { deleted?: boolean; owner?: Appuser; periodStartDay?: number } = {}) {
    const em = db.em();
    const group = await addCategory(em, household, 'Food');
    const category = await addCategory(em, household, 'Groceries', group);
    const { budget } = await addBudget(em, household, { deleted: input.deleted, lines: [{ amount: 300, category, year: 2026 }], periodStartDay: input.periodStartDay });
    em.create(BudgetTemplateIncome, { amount: 2000, budgetKey: budget, name: 'Salary', recurrency: Recurrency.MONTHLY }, { partial: true });
    if (input.owner) budget.ownerAppuserKey = input.owner;
    await em.flush();
    return budget;
  }

  async function newGoal(household: Household, input: Partial<Pick<Goal, 'deletedAt' | 'monthlyContributionTarget' | 'status' | 'targetAmount' | 'targetDate' | 'type'>> & { code?: string; held?: [amount: number, date: string][] } = {}) {
    const em = db.em();
    const { code = 'EUR', held = [], ...fields } = input;
    const currencyKey = await currencyFor(em, code);
    const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey, name: 'Goal', targetAmount: 10_000, tenantKey: household.tenant, ...fields }, { partial: true });
    for (const [amount, date] of held) em.create(GoalActivity, { amount, appuserKey: household.appuser, currencyKey, goalKey: goal, occurredAt: new Date(date), tenantKey: household.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
    await em.flush();
    return goal;
  }

  const month = async (person: Appuser, budget: Budget, path = '2026/11') =>
    ((await budgets.as(person).get(`/v1/budget/${budget.budgetKey}/${path}`).expect(200)).body as { budget: { goalContributions: Contributions | null } }).budget.goalContributions;
  const forecast = async (person: Appuser, budget: Budget) => (await budgets.as(person).get(`/v1/budget/${budget.budgetKey}/forecast?months=3`).expect(200)).body as ForecastBody;
  const setting = async (person: Appuser, budget: Budget) => {
    const { countsGoals, countsGoalsAutomatically } = ((await budgets.as(person).get(`/v1/budget/${budget.budgetKey}`).expect(200)).body as { budget: { countsGoals: boolean; countsGoalsAutomatically: boolean } }).budget;
    return { countsGoals, countsGoalsAutomatically };
  };
  const choose = (person: Appuser, budget: Budget, countsGoals = true) => budgets.as(person).patch(`/v1/budget/${budget.budgetKey}`).send({ countsGoals });
  const create = async (person: Appuser, visibility?: 'household' | 'personal') =>
    ((await budgets.as(person).post('/v1/budget').send({ houseHoldSize: 1, visibility }).expect(201)).body as { budgetKey: number }).budgetKey;
  const chosen = async () => (await db.em().find(Budget, { countsGoals: true, deletedAt: null }, { filters: false })).map((budget) => budget.budgetKey);

  describe('which budget counts them', () => {
    it('is the only household budget, whatever personal or deleted ones there are', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const shared = await newBudget(household);
      const personal = await newBudget(household, { owner: household.appuser });
      await newBudget(household, { owner: partner });
      await newBudget(household, { deleted: true });
      await newGoal(household, { monthlyContributionTarget: 250 });

      expect(await month(household.appuser, shared)).toEqual({ amount: 250, unconvertedCurrencies: [], unconvertedGoals: 0 });
      expect(await month(household.appuser, personal)).toBeNull();
      expect(await setting(partner, shared)).toEqual({ countsGoals: true, countsGoalsAutomatically: true });
      expect(await setting(household.appuser, personal)).toEqual({ countsGoals: false, countsGoalsAutomatically: false });
    });

    it('stays the first one when a second household budget is added, until the choice is moved', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const home = await newBudget(household);
      await newGoal(household, { monthlyContributionTarget: 250 });
      const me = household.appuser;
      // What the new budget is given to plan.
      const em = db.em();
      (await addCategory(em, household, 'Rent', await addCategory(em, household, 'Housing'))).isDefaultBudgetCategory = true;
      await em.flush();
      const before = [await month(me, home), await forecast(me, home)];
      expect(before[0]).toMatchObject({ amount: 250 });

      const second = await db.em().findOneOrFail(Budget, { budgetKey: await create(partner) });

      expect([await month(me, home), await forecast(me, home)]).toEqual(before);
      expect(await setting(me, home)).toEqual({ countsGoals: true, countsGoalsAutomatically: false });
      expect(await month(me, second)).toBeNull();
      expect(await setting(me, second)).toEqual({ countsGoals: false, countsGoalsAutomatically: false });

      await choose(me, second).expect(200);
      expect([await month(me, home), await month(me, second)]).toEqual([null, expect.objectContaining({ amount: 250 })]);
      await budgets.as(me).delete(`/v1/budget/${second.budgetKey}`).expect(200);
      expect(await setting(me, home)).toEqual({ countsGoals: true, countsGoalsAutomatically: true });
    });

    it('is not changed by a personal budget, a third household one or another household\'s', async () => {
      const [household, elsewhere] = [await seedHousehold(db.em()), await seedHousehold(db.em())];
      const me = household.appuser;
      await create(me, 'personal');
      const home = await newBudget(household);
      const foreign = await newBudget(elsewhere);
      await create(me, 'personal');
      expect(await chosen()).toEqual([]);
      expect(await setting(me, home)).toEqual({ countsGoals: true, countsGoalsAutomatically: true });

      await create(me);
      expect(await chosen()).toEqual([home.budgetKey]);
      await create(me);
      expect(await chosen()).toEqual([home.budgetKey]);
      expect(await setting(elsewhere.appuser, foreign)).toEqual({ countsGoals: true, countsGoalsAutomatically: true });
    });

    it('stays none when another is added to several with none chosen', async () => {
      const household = await seedHousehold(db.em());
      const [home, holidays] = [await newBudget(household), await newBudget(household)];
      await newGoal(household, { monthlyContributionTarget: 250 });
      const me = household.appuser;

      await create(me);

      expect(await chosen()).toEqual([]);
      expect([await month(me, home), await month(me, holidays)]).toEqual([null, null]);
    });

    it('stays none when another is added after the choice was turned off', async () => {
      const household = await seedHousehold(db.em());
      const home = await newBudget(household);
      await newGoal(household, { monthlyContributionTarget: 250 });
      const me = household.appuser;
      await create(me);
      expect(await chosen()).toEqual([home.budgetKey]);
      await choose(me, home, false).expect(200);

      await create(me);

      expect(await chosen()).toEqual([]);
      expect(await month(me, home)).toBeNull();
    });

    it('is none of several until one is chosen, and choosing another moves the choice', async () => {
      const household = await seedHousehold(db.em());
      const [home, holidays] = [await newBudget(household), await newBudget(household)];
      await newGoal(household, { monthlyContributionTarget: 250 });
      const me = household.appuser;
      expect([await month(me, home), await month(me, holidays)]).toEqual([null, null]);

      await choose(me, home).expect(200);
      expect(await month(me, home)).toMatchObject({ amount: 250 });
      expect(await month(me, holidays)).toBeNull();
      expect(await setting(me, home)).toEqual({ countsGoals: true, countsGoalsAutomatically: false });

      await choose(me, holidays).expect(200);
      expect([await month(me, home), await month(me, holidays)]).toEqual([null, expect.objectContaining({ amount: 250 })]);
      const full = (await budgets.as(me).get('/v1/budget/full').expect(200)).body as { budgets: { budgetKey: number; countsGoals: boolean }[] };
      expect(full.budgets.filter((budget) => budget.countsGoals).map((budget) => budget.budgetKey)).toEqual([holidays.budgetKey]);

      await choose(me, holidays, false).expect(200);
      expect(await chosen()).toEqual([]);
      expect(await month(me, holidays)).toBeNull();
    });

    it('is none after the chosen one of three is deleted, and the last one once it is alone', async () => {
      const household = await seedHousehold(db.em());
      const [first, second, third] = [await newBudget(household), await newBudget(household), await newBudget(household)];
      await newGoal(household, { monthlyContributionTarget: 250 });
      const me = household.appuser;
      await choose(me, first).expect(200);
      await budgets.as(me).delete(`/v1/budget/${first.budgetKey}`).expect(200);
      expect([await month(me, second), await month(me, third)]).toEqual([null, null]);

      await budgets.as(me).delete(`/v1/budget/${second.budgetKey}`).expect(200);
      expect(await month(me, third)).toMatchObject({ amount: 250 });
    });

    it('is never a personal budget, and changing another setting leaves the choice alone', async () => {
      const household = await seedHousehold(db.em());
      const [home, personal] = [await newBudget(household), await newBudget(household, { owner: household.appuser })];
      await newBudget(household);
      await choose(household.appuser, home).expect(200);

      await choose(household.appuser, personal).expect(400);
      await budgets.as(household.appuser).patch(`/v1/budget/${home.budgetKey}`).send({ name: 'Renamed' }).expect(200);

      expect(await chosen()).toEqual([home.budgetKey]);
      expect(await db.em().fork().findOneOrFail(Budget, { budgetKey: home.budgetKey })).toMatchObject({ name: 'Renamed' });
    });

    it('is each household\'s own affair', async () => {
      const [mine, theirs] = [await seedHousehold(db.em()), await seedHousehold(db.em())];
      const [home, other, foreign] = [await newBudget(mine), await newBudget(mine), await newBudget(theirs)];
      await newBudget(theirs);
      await newGoal(theirs, { monthlyContributionTarget: 999 });
      await choose(theirs.appuser, foreign).expect(200);
      await choose(mine.appuser, home).expect(200);

      await choose(mine.appuser, foreign, false).expect(404);
      await choose(mine.appuser, other).expect(200);

      expect((await chosen()).sort((a, b) => a - b)).toEqual([other.budgetKey, foreign.budgetKey].sort((a, b) => a - b));
      expect(await month(mine.appuser, other)).toEqual({ amount: 0, unconvertedCurrencies: [], unconvertedGoals: 0 });
    });

    it.runIf(TEST_POSTGRES_URL)('is one budget when two members add one at once, be they the first ones or not', async () => {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const addTwo = () => Promise.all([create(household.appuser), create(partner)]);

      const added = await addTwo();
      const [first] = await chosen();
      expect(added).toContain(first);
      await addTwo();
      expect(await chosen()).toEqual([first]);
    });

    it.runIf(TEST_POSTGRES_URL)('is one budget when two members choose at once: the later choice waits for the first and stands', async () => {
      const household = await seedHousehold(db.em());
      const [home, holidays] = [await newBudget(household), await newBudget(household)];
      const written = Promise.withResolvers<void>();
      const canCommit = Promise.withResolvers<void>();
      const first = db.em().transactional(async (em) => {
        await chooseGoalCounting(em, await em.findOneOrFail(Budget, { budgetKey: home.budgetKey }), true);
        written.resolve();
        await canCommit.promise;
      });
      await Promise.race([written.promise, first]);
      let answered = false;
      const second = choose(household.appuser, holidays).then((response) => {
        answered = true;
        return response.status;
      });
      try {
        await vi.waitFor(async () => {
          const [row] = await db.em().getConnection().execute<{ waiting: boolean }[]>(
            `select exists (select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%pg_advisory_xact_lock%') as waiting`,
          );
          expect(row?.waiting).toBe(true);
        });
        expect(answered).toBe(false);
      } finally {
        canCommit.resolve();
      }
      await first;

      expect(await second).toBe(200);
      expect(await chosen()).toEqual([holidays.budgetKey]);
    });
  });

  describe('what they take', () => {
    it('is each active savings goal\'s monthly target or what its deadline requires, and nothing for any other goal', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household);
      await newGoal(household, { monthlyContributionTarget: 100 });
      await newGoal(household, { targetAmount: 600, targetDate: new Date('2027-02-15T00:00:00Z') });
      await newGoal(household);
      for (const status of [GoalStatus.PAUSED, GoalStatus.COMPLETED, GoalStatus.ARCHIVED]) await newGoal(household, { monthlyContributionTarget: 1000, status });
      await newGoal(household, { monthlyContributionTarget: 1000, type: GoalType.DEBT_PAYDOWN });
      await newGoal(household, { deletedAt: new Date(), monthlyContributionTarget: 1000 });
      const elsewhere = await seedHousehold(db.em());
      await newGoal(elsewhere, { monthlyContributionTarget: 1000 });

      expect(await month(household.appuser, budget)).toEqual({ amount: 300, unconvertedCurrencies: [], unconvertedGoals: 0 });
    });

    it('stays the same when existing savings are assigned, and is the contribution the goal shows', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household);
      const goal = await newGoal(household, { held: [[100, '2026-10-20T12:00:00Z']], targetAmount: 700, targetDate: new Date('2027-02-15T00:00:00Z') });
      const me = household.appuser;
      expect(await month(me, budget)).toMatchObject({ amount: 200 });

      await goals.as(me).post(`/v1/goals/${goal.goalKey}/assign`).send({ amount: 600 }).expect(200);

      expect(await month(me, budget)).toMatchObject({ amount: 200 });
      const { summary } = (await goals.as(me).get(`/v1/goals/${goal.goalKey}`).expect(200)).body as { summary: { requiredMonthlyContribution: number } };
      expect(summary.requiredMonthlyContribution).toBe(200);
      // It holds its target now, so the next month has nothing left to plan for it.
      expect(await month(me, budget, '2026/12')).toMatchObject({ amount: 0 });
    });

    it('is the same in the forecast, which has nothing for a goal once it is reached or its deadline has passed', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household);
      await newGoal(household, { monthlyContributionTarget: 400, targetAmount: 600 });
      await newGoal(household, { monthlyContributionTarget: 50, targetDate: new Date('2026-12-20T00:00:00Z') });
      const me = household.appuser;

      const { completeness, months } = await forecast(me, budget);

      expect(months.map(({ expectedSpend, goals: amount, net }) => ({ amount, expectedSpend, net }))).toEqual([
        { amount: 450, expectedSpend: 300, net: 1250 },
        { amount: 250, expectedSpend: 300, net: 1450 },
        { amount: 0, expectedSpend: 300, net: 1700 },
      ]);
      expect(completeness.isComplete).toBe(true);
      const shown = [await month(me, budget), await month(me, budget, '2026/12'), await month(me, budget, '2027/1')];
      expect(shown.map((value) => value?.amount)).toEqual([450, 250, 0]);
    });

    it('stay the same, as does what is left to plan, when money moves between two categories', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const group = await addCategory(em, household, 'Food');
      const [dining, groceries] = [await addCategory(em, household, 'Dining', group), await addCategory(em, household, 'Groceries', group)];
      const line = { accounts: [household.account], year: 2026 };
      const { budget } = await addBudget(em, household, { lines: [{ ...line, amount: 500, category: dining }, { ...line, amount: 300, category: groceries }] });
      em.create(BudgetTemplateIncome, { amount: 1000, budgetKey: budget, name: 'Salary', recurrency: Recurrency.MONTHLY }, { partial: true });
      await addTransaction(em, household, { amount: -340, category: groceries, date: new Date('2026-11-05T12:00:00Z'), status: 'BOOKED' });
      await newGoal(household, { monthlyContributionTarget: 150 });
      const path = `/v1/budget/${budget.budgetKey}/2026/11`;
      const read = async () => {
        const { budget: shown } = (await budgets.as(household.appuser).get(path).expect(200)).body as { budget: { categories: { category_budgeted_amount: number; child_category_name: null | string }[]; goalContributions: Contributions; incomes: { amount: number }[] } };
        const plans = shown.categories.filter((row) => row.child_category_name !== null).map((row) => row.category_budgeted_amount);
        return { goals: shown.goalContributions.amount, left: leftToPlan(shown.incomes, plans.reduce((sum, plan) => sum + plan, 0), 'EUR', shown.goalContributions.amount), plans: plans.sort((a, b) => a - b) };
      };
      expect(await read()).toEqual({ goals: 150, left: 50, plans: [300, 500] });

      await budgets.as(household.appuser).post(`${path}/move`).send({
        amount: 40, currencyCode: 'EUR', periodStartDay: 1,
        source: { categoryKey: dining.categoryKey, planned: 500, rolledOver: 0, spent: 0 },
        target: { categoryKey: groceries.categoryKey, planned: 300, rolledOver: 0, spent: 340 },
      }).expect(200);

      expect(await read()).toEqual({ goals: 150, left: 50, plans: [340, 460] });
    });

    it('leaves past months as they were', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household);
      await newGoal(household, { monthlyContributionTarget: 100 });

      expect(await month(household.appuser, budget, '2026/10')).toBeNull();
    });

    it('goes by the budget\'s own months when they start later in the calendar one', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household, { periodStartDay: 25 });
      // 28 November is in the budget's December, which began on 25 November.
      vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
      await newGoal(household, { held: [[100, '2026-11-24T12:00:00Z'], [300, '2026-11-26T12:00:00Z']], targetAmount: 700, targetDate: new Date('2027-02-15T00:00:00Z') });

      expect(await month(household.appuser, budget, '2026/11')).toBeNull();
      expect(await month(household.appuser, budget, '2026/12')).toMatchObject({ amount: 300 });
      vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
      expect(await month(household.appuser, budget, '2026/12')).toMatchObject({ amount: 300 });
    });

    it('converts a goal in another currency at the latest rate, and leaves out and names one no rate reaches', async () => {
      const household = await seedHousehold(db.em());
      const budget = await newBudget(household);
      const em = db.em();
      const [usd, eur] = [await currencyFor(em, 'USD'), await currencyFor(em, 'EUR')];
      for (const [date, rate] of [['2026-10-01', 0.5], ['2026-11-08', 0.8]] as const) em.create(ExchangeRate, { date: new Date(`${date}T00:00:00Z`), fromCurrency: usd, rate, toCurrency: eur }, { partial: true });
      await em.flush();
      await newGoal(household, { monthlyContributionTarget: 100 });
      await newGoal(household, { code: 'USD', monthlyContributionTarget: 100 });
      expect(await month(household.appuser, budget)).toEqual({ amount: 180, unconvertedCurrencies: [], unconvertedGoals: 0 });

      await newGoal(household, { code: 'CHF', monthlyContributionTarget: 100 });
      await newGoal(household, { code: 'CHF' });

      expect(await month(household.appuser, budget)).toEqual({ amount: 180, unconvertedCurrencies: ['CHF'], unconvertedGoals: 1 });
      const { completeness, months } = await forecast(household.appuser, budget);
      expect(completeness).toMatchObject({ isComplete: false, unconvertedCurrencies: ['CHF'] });
      expect(months[0]).toMatchObject({ complete: false, goals: 180 });
    });
  });
});
