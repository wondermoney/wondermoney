import { setTimeout as sleep } from 'node:timers/promises';

import { LockMode } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Budget } from '@entity/Budget';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import budgetRoutes from '@route/budget';
import { addIncomesToBudget } from '@service/budget/budget-incomes';
import { Recurrency } from '@utils/budget';

interface IncomesBody {
  incomes: { amount: number; budgetTemplateIncomeKey: number; name: string; recurrency: string }[];
}

/*
 * `POST /v1/budget/:budgetKey/incomes` adds incomes to a budget that already exists. Each income
 * is stored as the budget wizard stores it: its monthly equivalent, beside the frequency it is paid
 * at. An income that names one of the budget's incomes (`replaceIncomeKey`) replaces that one, so a
 * recalculated salary does not count twice; one that names none is added, whatever its name. A
 * budget the caller cannot see reads as missing, and a viewer cannot change one.
 */
describe('adding incomes to an existing budget', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const year = new Date().getFullYear();

  async function budgetOf(household: Household, name = 'Home') {
    const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, name: `${name} groceries`, year }], name });
    return budget;
  }

  async function addIncome(budget: Budget, income: { amount: number; name: string; recurrency?: Recurrency }) {
    const em = db.em();
    const row = em.create(BudgetTemplateIncome, { amount: income.amount, budgetKey: budget, name: income.name, recurrency: income.recurrency ?? Recurrency.MONTHLY }, { partial: true });
    await em.flush();
    return row;
  }

  const storedIncomes = async (budgetKey: number) => {
    const rows = await db.em().fork().find(BudgetTemplateIncome, { budgetKey: { budgetKey } }, { filters: false, orderBy: { budgetTemplateIncomeKey: 'asc' } });
    return rows.map((row) => ({ amount: row.amount, name: row.name, recurrency: row.recurrency }));
  };

  const salary = { amount: 1850.5, isRecurrent: true, name: 'Net salary', recurrency: 'MONTHLY' };

  it('adds the incomes to the household\'s budget and answers with the budget\'s incomes', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    await addIncome(budget, { amount: 300, name: 'Rent from the flat' });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(200);
    expect((response.body as IncomesBody).incomes.map(({ amount, name, recurrency }) => ({ amount, name, recurrency }))).toEqual([
      { amount: 300, name: 'Rent from the flat', recurrency: 'MONTHLY' },
      { amount: 1850.5, name: 'Net salary', recurrency: 'MONTHLY' },
    ]);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([
      { amount: 300, name: 'Rent from the flat', recurrency: Recurrency.MONTHLY },
      { amount: 1850.5, name: 'Net salary', recurrency: Recurrency.MONTHLY },
    ]);
  });

  it.each(Object.values(Recurrency))('stores a %s income\'s monthly equivalent as sent, beside its frequency', async (recurrency) => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);

    // 2200.02 a year, sent as the 183.34 a month the budget adds up as income.
    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ amount: 183.34, isRecurrent: true, name: 'Allowances', recurrency }],
    });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 183.34, name: 'Allowances', recurrency }]);
  });

  it('stores a one-off income as a monthly one, as a new budget does', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ amount: 50, isRecurrent: false, name: 'Bonus' }],
    });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 50, name: 'Bonus', recurrency: Recurrency.MONTHLY }]);
  });

  it('counts the added incomes as the budget\'s monthly income in its forecast', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);

    await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [salary, { amount: 183.34, isRecurrent: true, name: 'Allowances', recurrency: 'ANNUALLY' }],
    });
    const forecast = await http.as(home.appuser).get(`/v1/budget/${budget.budgetKey}/forecast?months=3`);

    expect(forecast.status).toBe(200);
    const months = (forecast.body as { months: { income: number }[] }).months;
    expect(months.map((month) => month.income)).toEqual([2033.84, 2033.84, 2033.84]);
  });

  it('replaces the amount and frequency of the income it names, which keeps its name and key', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    // The budget wizard's default income: a salary paid 14 times a year, stored as its monthly equivalent.
    const wizardSalary = await addIncome(budget, { amount: 1750, name: 'Salary', recurrency: Recurrency.MONTHLY_14 });
    await addIncome(budget, { amount: 300, name: 'Rent from the flat' });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ ...salary, replaceIncomeKey: wizardSalary.budgetTemplateIncomeKey }],
    });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([
      { amount: 1850.5, name: 'Salary', recurrency: Recurrency.MONTHLY },
      { amount: 300, name: 'Rent from the flat', recurrency: Recurrency.MONTHLY },
    ]);
    expect((response.body as IncomesBody).incomes[0]?.budgetTemplateIncomeKey).toBe(wizardSalary.budgetTemplateIncomeKey);
  });

  it('replaces one income and adds another in one request', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    const wizardSalary = await addIncome(budget, { amount: 1750, name: 'Salário', recurrency: Recurrency.MONTHLY_14 });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [
        { ...salary, replaceIncomeKey: wizardSalary.budgetTemplateIncomeKey },
        { amount: 183.34, isRecurrent: true, name: 'Holiday and Christmas allowances', recurrency: 'ANNUALLY' },
      ],
    });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([
      { amount: 1850.5, name: 'Salário', recurrency: Recurrency.MONTHLY },
      { amount: 183.34, name: 'Holiday and Christmas allowances', recurrency: Recurrency.ANNUALLY },
    ]);
  });

  it('adds an income that names none to replace, even beside one of the same name', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    await addIncome(budget, { amount: 1500, name: 'Net salary' });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([
      { amount: 1500, name: 'Net salary', recurrency: Recurrency.MONTHLY },
      { amount: 1850.5, name: 'Net salary', recurrency: Recurrency.MONTHLY },
    ]);
  });

  it('answers 400 for an income of another of the household\'s budgets and changes neither budget', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    const other = await budgetOf(home, 'Holidays');
    const otherSalary = await addIncome(other, { amount: 1500, name: 'Salary' });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ amount: 10, isRecurrent: false, name: 'Bonus' }, { ...salary, replaceIncomeKey: otherSalary.budgetTemplateIncomeKey }],
    });

    expect(response.status).toBe(400);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([]);
    await expect(storedIncomes(other.budgetKey)).resolves.toEqual([{ amount: 1500, name: 'Salary', recurrency: Recurrency.MONTHLY }]);
  });

  it('answers 400 for an income of another household\'s budget, as for one that does not exist, and leaves it as it was', async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const budget = await budgetOf(ours);
    const theirSalary = await addIncome(await budgetOf(theirs, 'Theirs'), { amount: 900, name: 'Their salary' });

    const named = await http.as(ours.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ ...salary, replaceIncomeKey: theirSalary.budgetTemplateIncomeKey }],
    });
    const missing = await http.as(ours.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
      incomes: [{ ...salary, replaceIncomeKey: theirSalary.budgetTemplateIncomeKey + 1000 }],
    });

    expect(named.status).toBe(400);
    expect(named.body).toEqual(missing.body);
    expect(JSON.stringify(named.body)).not.toContain('Their salary');
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([]);
    const stored = await db.em().fork().findOneOrFail(BudgetTemplateIncome, { budgetTemplateIncomeKey: theirSalary.budgetTemplateIncomeKey }, { filters: false });
    expect({ amount: stored.amount, name: stored.name }).toEqual({ amount: 900, name: 'Their salary' });
  });

  it('lets a member add incomes to a household budget', async () => {
    const home = await seedHousehold(db.em());
    const member = await addPartner(db.em(), home);
    const budget = await budgetOf(home);

    const response = await http.as(member).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 1850.5, name: 'Net salary', recurrency: Recurrency.MONTHLY }]);
  });

  it('refuses a viewer and leaves the budget\'s incomes as they were', async () => {
    const home = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), home, { role: HouseholdRole.VIEWER });
    const budget = await budgetOf(home);
    await addIncome(budget, { amount: 1500, name: 'Net salary' });

    const response = await http.as(viewer).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(403);
    expect((response.body as { code?: string }).code).toBe('household_read_only');
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 1500, name: 'Net salary', recurrency: Recurrency.MONTHLY }]);
  });

  it('answers 404 for another household\'s budget and adds nothing to it', async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const theirBudget = await budgetOf(theirs, 'Theirs');
    await addIncome(theirBudget, { amount: 900, name: 'Net salary' });

    const response = await http.as(ours.appuser).post(`/v1/budget/${theirBudget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain('Theirs');
    await expect(storedIncomes(theirBudget.budgetKey)).resolves.toEqual([{ amount: 900, name: 'Net salary', recurrency: Recurrency.MONTHLY }]);
  });

  it('answers 404 for another member\'s personal budget, the household owner included', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const member = await addPartner(em, home);
    const { budget: personal } = await addBudget(em, home, { lines: [{ amount: 100, name: 'Mine groceries', year }], name: 'Mine' });
    personal.appuserKey = member;
    personal.ownerAppuserKey = member;
    await em.flush();

    const response = await http.as(home.appuser).post(`/v1/budget/${personal.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(404);
    await expect(storedIncomes(personal.budgetKey)).resolves.toEqual([]);
    expect((await http.as(member).post(`/v1/budget/${personal.budgetKey}/incomes`).send({ incomes: [salary] })).status).toBe(200);
  });

  it('answers 404 for a deleted budget', async () => {
    const home = await seedHousehold(db.em());
    const { budget } = await addBudget(db.em(), home, { deleted: true, lines: [{ amount: 100, name: 'Old groceries', year }] });

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });

    expect(response.status).toBe(404);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([]);
  });

  it.each([
    ['no incomes', { incomes: [] }],
    ['a missing incomes list', {}],
    ['a negative amount', { incomes: [{ ...salary, amount: -1 }] }],
    ['a zero amount', { incomes: [{ ...salary, amount: 0 }] }],
    ['an amount with more than 2 decimals', { incomes: [{ ...salary, amount: 1850.505 }] }],
    ['an amount over the budget cap', { incomes: [{ ...salary, amount: 1_000_000_000 }] }],
    ['an empty name', { incomes: [{ ...salary, name: '   ' }] }],
    ['a name over 100 characters', { incomes: [{ ...salary, name: 'x'.repeat(101) }] }],
    ['a recurring income without a frequency', { incomes: [{ amount: 10, isRecurrent: true, name: 'Net salary' }] }],
    ['an unknown frequency', { incomes: [{ ...salary, recurrency: 'WEEKLY' }] }],
    ['two incomes replacing the same one', { incomes: [{ ...salary, replaceIncomeKey: 1 }, { ...salary, name: 'Allowances', replaceIncomeKey: 1 }] }],
    ['an income key that is not a positive whole number', { incomes: [{ ...salary, replaceIncomeKey: 1.5 }] }],
  ])('answers 400 for %s and stores nothing', async (_case, body) => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send(body);

    expect(response.status).toBe(400);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([]);
  });

  it.each([0.01, 0.07, 183.34, 1850.5, 999_999_999])('accepts %s, a positive amount with at most 2 decimals', async (amount) => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);

    const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ ...salary, amount }] });

    expect(response.status).toBe(200);
    await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount, name: 'Net salary', recurrency: Recurrency.MONTHLY }]);
  });

  describe('in the budget\'s currency', () => {
    async function householdIn(code: string) {
      const em = db.em();
      const home = await seedHousehold(em);
      home.currency = await currencyFor(em, code);
      home.appuser.currencyKey = home.currency;
      await em.flush();
      return home;
    }

    it.each([
      // A third of a payment a year has no end: what is kept is what the budget adds up.
      ['EUR', 183.33],
      ['JPY', 183.33],
      ['KWD', 183.333],
    ])('keeps a new budget\'s %s income to the decimals the currency has, two at least', async (code, amount) => {
      const home = await householdIn(code);

      const created = await http.as(home.appuser).post('/v1/budget').send({
        incomes: [{ amount: 2200 / 12, isRecurrent: true, name: 'Allowances', recurrency: 'ANNUALLY' }],
      });

      expect(created.status).toBe(201);
      await expect(storedIncomes((created.body as { budgetKey: number }).budgetKey)).resolves.toEqual([{ amount, name: 'Allowances', recurrency: Recurrency.ANNUALLY }]);
    });

    it('rounds half a cent up, as the euro column always has', async () => {
      const home = await householdIn('EUR');

      const created = await http.as(home.appuser).post('/v1/budget').send({ incomes: [1.005, 2.665, 10.075].map((amount) => ({ amount, isRecurrent: false, name: 'Bonus' })) });

      const stored = await storedIncomes((created.body as { budgetKey: number }).budgetKey);
      expect(stored.map(({ amount }) => amount)).toEqual([1.01, 2.67, 10.08]);
    });

    it('adds a dinar income with its third decimal and counts it in the forecast', async () => {
      const home = await householdIn('KWD');
      const budget = await budgetOf(home);

      const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ ...salary, amount: 1850.505 }] });
      const forecast = await http.as(home.appuser).get(`/v1/budget/${budget.budgetKey}/forecast?months=3`);

      expect(response.status).toBe(200);
      expect((response.body as IncomesBody).incomes.map(({ amount }) => amount)).toEqual([1850.505]);
      await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 1850.505, name: 'Net salary', recurrency: Recurrency.MONTHLY }]);
      expect((forecast.body as { months: { income: number }[] }).months.map(({ income }) => income)).toEqual([1850.505, 1850.505, 1850.505]);
    });

    it.each([['JPY', 183.335], ['EUR', 183.335], ['KWD', 183.3335]])('refuses an added %s income of %s, finer than the budget keeps', async (code, amount) => {
      const home = await householdIn(code);
      const budget = await budgetOf(home);
      const kept = await addIncome(budget, { amount: 100, name: 'Salary' });

      const response = await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({
        incomes: [{ ...salary, replaceIncomeKey: kept.budgetTemplateIncomeKey }, { ...salary, amount }],
      });

      expect(response.status).toBe(400);
      await expect(storedIncomes(budget.budgetKey)).resolves.toEqual([{ amount: 100, name: 'Salary', recurrency: Recurrency.MONTHLY }]);
    });
  });

  it('lists a budget\'s incomes oldest first, the order the calculator review offers them to replace', async () => {
    const home = await seedHousehold(db.em());
    const budget = await budgetOf(home);
    const first = await addIncome(budget, { amount: 1500, name: 'Net salary' });
    const second = await addIncome(budget, { amount: 1600, name: 'Bonus' });
    // A changed row moves to the end of the table, where an unordered read would find it last.
    const em = db.em();
    const stored = await em.findOneOrFail(BudgetTemplateIncome, { budgetTemplateIncomeKey: first.budgetTemplateIncomeKey }, { filters: false });
    stored.amount = 1550;
    await em.flush();

    const full = await http.as(home.appuser).get('/v1/budget/full');

    expect(full.status).toBe(200);
    const listed = (full.body as { budgets: { budgetKey: number; incomes: { amount: number; budgetTemplateIncomeKey: number }[] }[] }).budgets
      .find((entry) => entry.budgetKey === budget.budgetKey)?.incomes;
    expect(listed?.map((income) => income.budgetTemplateIncomeKey)).toEqual([first.budgetTemplateIncomeKey, second.budgetTemplateIncomeKey]);
  });

  it('answers 400 for a budget key that is not a number', async () => {
    const home = await seedHousehold(db.em());

    const response = await http.as(home.appuser).post('/v1/budget/abc/incomes').send({ incomes: [salary] });

    expect(response.status).toBe(400);
  });
});

/*
 * `PATCH` and `DELETE /v1/budget/:budgetKey/incomes/:incomeKey` correct a budget's income after it is
 * created. Scoping is the same as for adding one, so each case tries both.
 */
describe('changing and deleting a budget\'s income', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const year = new Date().getFullYear();
  const corrected = { amount: 1750, isRecurrent: true, name: 'Net salary', recurrency: 'MONTHLY_14' };

  async function budgetWithSalary(household: Household, name = 'Home', personalTo?: Household['appuser']) {
    const em = db.em();
    const { budget } = await addBudget(em, household, { lines: [{ amount: 100, name: `${name} groceries`, year }], name });
    if (personalTo) {
      budget.appuserKey = personalTo;
      budget.ownerAppuserKey = personalTo;
    }
    const income = em.create(BudgetTemplateIncome, { amount: 5000, budgetKey: budget, name: 'Salary', recurrency: Recurrency.MONTHLY }, { partial: true });
    await em.flush();
    return { budget, income, path: `/v1/budget/${budget.budgetKey}/incomes/${income.budgetTemplateIncomeKey}` };
  }

  const stored = async (budget: Budget) => {
    const rows = await db.em().fork().find(BudgetTemplateIncome, { budgetKey: { budgetKey: budget.budgetKey } }, { filters: false, orderBy: { budgetTemplateIncomeKey: 'asc' } });
    return rows.map(({ amount, name, recurrency }) => ({ amount, name, recurrency }));
  };
  const untouched = [{ amount: 5000, name: 'Salary', recurrency: Recurrency.MONTHLY }];

  it('changes the name, amount and frequency, which the forecast then counts', async () => {
    const home = await seedHousehold(db.em());
    const { budget, income, path } = await budgetWithSalary(home);

    const response = await http.as(home.appuser).patch(path).send(corrected);
    const forecast = await http.as(home.appuser).get(`/v1/budget/${budget.budgetKey}/forecast?months=3`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ incomes: [{ amount: 1750, budgetTemplateIncomeKey: income.budgetTemplateIncomeKey, name: 'Net salary', recurrency: 'MONTHLY_14' }] });
    await expect(stored(budget)).resolves.toEqual([{ amount: 1750, name: 'Net salary', recurrency: Recurrency.MONTHLY_14 }]);
    expect((forecast.body as { months: { income: number }[] }).months.map((month) => month.income)).toEqual([1750, 1750, 1750]);
  });

  it.each([
    ['name', { name: 'Net salary' }, { name: 'Net salary' }],
    ['amount', { amount: 1750 }, { amount: 1750 }],
    ['frequency', { isRecurrent: true, recurrency: 'ANNUALLY' }, { recurrency: Recurrency.ANNUALLY }],
    ['frequency alone', { recurrency: 'ANNUALLY' }, { recurrency: Recurrency.ANNUALLY }],
    ['amount and frequency', { amount: 1750, isRecurrent: true, recurrency: 'ANNUALLY' }, { amount: 1750, recurrency: Recurrency.ANNUALLY }],
    ['frequency to once', { isRecurrent: false }, { recurrency: Recurrency.MONTHLY }],
  ])('changes only the %s when nothing else is sent', async (_case, body, changed) => {
    const home = await seedHousehold(db.em());
    const { budget, income, path } = await budgetWithSalary(home);
    await db.em().nativeUpdate(BudgetTemplateIncome, { budgetTemplateIncomeKey: income.budgetTemplateIncomeKey }, { recurrency: Recurrency.QUARTERLY }, { filters: false });

    const response = await http.as(home.appuser).patch(path).send(body);

    expect(response.status).toBe(200);
    await expect(stored(budget)).resolves.toEqual([{ amount: 5000, name: 'Salary', recurrency: Recurrency.QUARTERLY, ...changed }]);
  });

  it('keeps the incomes in order on the month and year after one is changed', async () => {
    const home = await seedHousehold(db.em());
    const { budget, path } = await budgetWithSalary(home);
    await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ amount: 300, isRecurrent: false, name: 'Rent' }] });
    await http.as(home.appuser).patch(path).send(corrected);

    for (const period of [`${year}/1`, `${year}`, `${year}/until/1`]) {
      const response = await http.as(home.appuser).get(`/v1/budget/${budget.budgetKey}/${period}`);
      expect((response.body as { budget: IncomesBody }).budget.incomes.map(({ name }) => name)).toEqual(['Net salary', 'Rent']);
    }
  });

  it('deletes the income and keeps the budget\'s others', async () => {
    const home = await seedHousehold(db.em());
    const { budget, path } = await budgetWithSalary(home);
    await http.as(home.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ amount: 300, isRecurrent: false, name: 'Rent' }] });

    const response = await http.as(home.appuser).delete(path);

    expect(response.status).toBe(200);
    expect((response.body as IncomesBody).incomes.map(({ name }) => name)).toEqual(['Rent']);
    await expect(stored(budget)).resolves.toEqual([{ amount: 300, name: 'Rent', recurrency: Recurrency.MONTHLY }]);
  });

  it('answers 404 for an income of another budget, as for one that does not exist', async () => {
    const home = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const ours = await budgetWithSalary(home);
    const others = [await budgetWithSalary(home, 'Holidays'), await budgetWithSalary(theirs, 'Theirs')];

    for (const { budget, income } of others) {
      const path = `/v1/budget/${ours.budget.budgetKey}/incomes/${income.budgetTemplateIncomeKey}`;
      expect((await http.as(home.appuser).patch(path).send(corrected)).status).toBe(404);
      expect((await http.as(home.appuser).patch(path).send({ name: 'Net salary' })).status).toBe(404);
      expect((await http.as(home.appuser).delete(path)).status).toBe(404);
      await expect(stored(budget)).resolves.toEqual(untouched);
    }
    expect((await http.as(home.appuser).delete(`/v1/budget/${ours.budget.budgetKey}/incomes/999999`)).status).toBe(404);
    await expect(stored(ours.budget)).resolves.toEqual(untouched);
  });

  it('answers 404 for another household\'s budget and for another member\'s personal one', async () => {
    const home = await seedHousehold(db.em());
    const theirs = await budgetWithSalary(await seedHousehold(db.em()), 'Theirs');
    const member = await addPartner(db.em(), home);
    const personal = await budgetWithSalary(home, 'Mine', member);

    for (const { budget, path } of [theirs, personal]) {
      expect((await http.as(home.appuser).patch(path).send(corrected)).status).toBe(404);
      expect((await http.as(home.appuser).patch(path).send({ amount: 1750 })).status).toBe(404);
      expect((await http.as(home.appuser).delete(path)).status).toBe(404);
      await expect(stored(budget)).resolves.toEqual(untouched);
    }
  });

  it('refuses a viewer', async () => {
    const home = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), home, { role: HouseholdRole.VIEWER });
    const { budget, path } = await budgetWithSalary(home);

    expect((await http.as(viewer).patch(path).send(corrected)).status).toBe(403);
    expect((await http.as(viewer).patch(path).send({ name: 'Net salary' })).status).toBe(403);
    expect((await http.as(viewer).delete(path)).status).toBe(403);
    await expect(stored(budget)).resolves.toEqual(untouched);
  });

  it.each([
    ['a zero amount', { ...corrected, amount: 0 }],
    ['an amount finer than the budget keeps', { ...corrected, amount: 1750.005 }],
    ['an empty name', { ...corrected, name: ' ' }],
    ['a recurring income without a frequency', { amount: 10, isRecurrent: true, name: 'Salary' }],
    ['only a zero amount', { amount: 0 }],
    ['only an amount finer than the budget keeps', { amount: 1750.005 }],
    ['only that it recurs, without a frequency', { isRecurrent: true }],
    ['only a frequency there is not', { recurrency: 'WEEKLY' }],
    ['nothing to change', {}],
    ['only a field an income does not have', { currency: 'USD' }],
  ])('answers 400 for %s and changes nothing', async (_case, body) => {
    const home = await seedHousehold(db.em());
    const { budget, path } = await budgetWithSalary(home);

    expect((await http.as(home.appuser).patch(path).send(body)).status).toBe(400);
    await expect(stored(budget)).resolves.toEqual(untouched);
  });
});

/*
 * A save that waits for the budget while it is being deleted adds nothing to it: the budget row is
 * locked while its incomes change, so the save waits for the deletion and then finds no budget.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('adding an income while the budget is being deleted', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  it('waits for the deletion and adds nothing to the deleted budget', async () => {
    const home = await seedHousehold(db.em());
    const { budget } = await addBudget(db.em(), home, { lines: [{ amount: 100, name: 'Groceries', year: new Date().getFullYear() }] });

    // The deletion holds the budget row and has marked it deleted, not yet committed.
    const deleting = db.em();
    await deleting.begin();
    const held = await deleting.findOneOrFail(Budget, { budgetKey: budget.budgetKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    held.deletedAt = new Date();
    await deleting.flush();

    const adding = addIncomesToBudget(db.em(), {
      budgetKey: budget.budgetKey,
      incomes: [{ amount: 1850.5, isRecurrent: true, name: 'Net salary', recurrency: Recurrency.MONTHLY }],
      tenant: home.tenant,
    });
    await sleep(300);
    await deleting.commit();

    await expect(adding).resolves.toBeNull();
    const rows = await db.em().find(BudgetTemplateIncome, { budgetKey: { budgetKey: budget.budgetKey } }, { filters: false });
    expect(rows).toEqual([]);
  });
});

/*
 * Two people change different things about one income at the same moment. Both saves wait for the
 * budget's lock, and each then changes only what it was sent, so both changes stay.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('two people changing one income at once', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const http = tenantHttp('/v1/budget', budgetRoutes);

  it('keeps the new name of one and the new amount of the other', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    const { budget } = await addBudget(em, home, { lines: [], name: 'Home' });
    const income = em.create(BudgetTemplateIncome, { amount: 5000, budgetKey: budget, name: 'Salary', recurrency: Recurrency.MONTHLY }, { partial: true });
    await em.flush();
    const path = `/v1/budget/${budget.budgetKey}/incomes/${income.budgetTemplateIncomeKey}`;

    const holding = em.fork();
    await holding.begin();
    await holding.findOneOrFail(Budget, { budgetKey: budget.budgetKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    const saves = Promise.all([
      http.as(home.appuser).patch(path).send({ name: 'Net salary' }),
      http.as(partner).patch(path).send({ amount: 1750, isRecurrent: true, recurrency: 'MONTHLY_14' }),
    ]);
    await sleep(200);
    await holding.commit();

    expect((await saves).map(({ status }) => status)).toEqual([200, 200]);
    const stored = await em.fork().findOneOrFail(BudgetTemplateIncome, { budgetTemplateIncomeKey: income.budgetTemplateIncomeKey }, { filters: false });
    expect(stored).toMatchObject({ amount: 1750, name: 'Net salary', recurrency: Recurrency.MONTHLY_14 });
  });
});
