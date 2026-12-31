import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Goal } from '@entity/Goal';
import { GoalActivity } from '@entity/GoalActivity';
import goalRoutes from '@route/goal';

/*
 * A goal keeps the currency it was created in, whatever the main currency of the person who opens it:
 * they changed theirs, or another member of the household created it. Money goes in and out in the
 * goal's currency, and what is available is every open account converted into it at the latest rate.
 */
describe('a goal in another currency than the reader\'s', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/goals', goalRoutes);

  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

  /** Published like the feed does: each direction is its own rounded rate. */
  async function addRate(from: string, to: string, rate: number, date = daysAgo(2)) {
    const em = db.em();
    em.create(ExchangeRate, { date, fromCurrency: await currencyFor(em, from), rate, toCurrency: await currencyFor(em, to) }, { partial: true });
    await em.flush();
  }

  /** Someone with 1,000 in the bank in `code`. Their goals so far are in the currency they had then. */
  async function someoneWith(code: string): Promise<Household> {
    const em = db.em();
    const household = await seedHousehold(em);
    household.account.currencyKey = await currencyFor(em, code);
    household.appuser.currencyKey = household.account.currencyKey;
    await em.flush();
    return household;
  }

  async function changeMainCurrency(person: Appuser, code: string) {
    const em = db.em();
    await em.getConnection().execute('update "appuser" set "currency_key" = ? where "appuser_key" = ?', [(await currencyFor(em, code)).currencyKey, person.appuserKey]);
  }

  function as(person: Appuser) {
    const api = http.as(person);
    return {
      archive: (goalKey: number) => api.delete(`/v1/goals/${goalKey}`),
      assign: (goalKey: number, amount: number, currency?: string) => api.post(`/v1/goals/${goalKey}/assign`).send({ amount, currency }),
      available: async (currency?: string) => (await api.get(`/v1/goals/available-to-assign${currency ? `?currency=${currency}` : ''}`).expect(200)).body as { availableToAssign: number; currency: string; exchangeRateMissing: boolean; isComplete: boolean },
      create: async (name = 'Trip') => ((await api.post('/v1/goals').send({ name, targetAmount: 1_000_000 }).expect(201)).body as { goal: { goalKey: number } }).goal.goalKey,
      moveOut: (goalKey: number, amount: number, currency?: string) => api.post(`/v1/goals/${goalKey}/move-out`).send({ amount, currency }),
      read: async (goalKey: number) => (await api.get(`/v1/goals/${goalKey}`).expect(200)).body as { goal: { currencyCode: string; status: string }; summary: { availableAmount: number } },
    };
  }

  it('is emptied and archived in its own currency after the main currency changed', async () => {
    await addRate('EUR', 'USD', 1.25);
    await addRate('USD', 'EUR', 0.8);
    const { appuser } = await someoneWith('EUR');
    const me = as(appuser);
    const goalKey = await me.create();
    await me.assign(goalKey, 300).expect(200);

    await changeMainCurrency(appuser, 'USD');
    // 700 EUR at 1.25; the goal still holds 300 EUR, not 300 USD.
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 875, isComplete: true });
    await me.archive(goalKey).expect(400);

    await me.moveOut(goalKey, 300.01).expect(400);
    const emptied = await me.moveOut(goalKey, 300).expect(200);
    expect(emptied.body).toMatchObject({ goal: { currencyCode: 'EUR' }, summary: { availableAmount: 0 } });
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1250, isComplete: true });

    await me.archive(goalKey).expect(200);
    await expect(me.read(goalKey)).resolves.toMatchObject({ goal: { currencyCode: 'EUR', status: 'archived' } });
    const amounts = await db.em().find(GoalActivity, { amount: { $ne: null }, goalKey: { goalKey } }, { filters: false, orderBy: { goalActivityKey: 'asc' }, populate: ['currencyKey'] });
    expect(amounts.map(({ amount, currencyKey, type }) => [type, amount, currencyKey?.code])).toEqual([['assigned', 300, 'EUR'], ['moved_out', 300, 'EUR']]);
  });

  it.each([
    // 1,000 USD in the bank. `inGoal` is what that is worth in the goal's currency, `unit` its smallest amount.
    { back: 1.12, code: 'EUR', inGoal: 892.85, rate: 1 / 1.12, unit: 0.01 },
    { back: 1 / 156.37, code: 'JPY', inGoal: 156_370, rate: 156.37, unit: 1 },
    { back: 1 / 0.307123, code: 'KWD', inGoal: 307.123, rate: 0.307123, unit: 0.001 },
  ])('takes and gives back exactly what is available in $code', async ({ back, code, inGoal, rate, unit }) => {
    await addRate('USD', code, rate);
    await addRate(code, 'USD', back);
    const { appuser } = await someoneWith('USD');
    const me = as(appuser);
    await changeMainCurrency(appuser, code);
    const goalKey = await me.create();
    await changeMainCurrency(appuser, 'USD');
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1000 });
    const before = await me.available(code);
    expect(before).toMatchObject({ availableToAssign: inGoal, isComplete: true });

    const refused = await me.assign(goalKey, Number((inGoal + unit).toFixed(3))).expect(400);
    expect(refused.body).toMatchObject({ code: 'goal_amount_not_available' });
    const assigned = await me.assign(goalKey, inGoal).expect(200);
    expect(assigned.body).toMatchObject({ goal: { currencyCode: code }, summary: { assignedThisMonth: inGoal, availableAmount: inGoal } });
    // What rounding down left behind is less than one unit of the goal's currency.
    expect((await me.available(code)).availableToAssign).toBeLessThan(unit);

    await me.moveOut(goalKey, inGoal).expect(200);
    await expect(me.available(code)).resolves.toEqual(before);
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1000 });
    await me.archive(goalKey).expect(200);
  });

  it('is worth what today\'s rate says while money is in it, and leaves no gain or loss behind', async () => {
    await addRate('EUR', 'USD', 1.1);
    await addRate('USD', 'EUR', 1 / 1.1);
    const { appuser } = await someoneWith('USD');
    const me = as(appuser);
    await changeMainCurrency(appuser, 'EUR');
    const goalKey = await me.create();
    await changeMainCurrency(appuser, 'USD');
    await me.assign(goalKey, 100).expect(200);
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 890 });

    await addRate('EUR', 'USD', 1.2, daysAgo(1));
    await addRate('USD', 'EUR', 1 / 1.2, daysAgo(1));
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 880 });

    await me.moveOut(goalKey, 100).expect(200);
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1000 });
  });

  it('can be emptied and archived with no exchange rate, and says why it takes no money', async () => {
    const { appuser } = await someoneWith('KWD');
    const me = as(appuser);
    const goalKey = await me.create();
    await me.assign(goalKey, 12.345).expect(200);
    const em = db.em();
    // The money moved to a dollar account since, and nothing converts dollars into dinars.
    await em.getConnection().execute('update "account" set "currency_key" = ?', [(await currencyFor(em, 'USD')).currencyKey]);
    await changeMainCurrency(appuser, 'USD');
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 0, exchangeRateMissing: true, isComplete: false });
    await expect(me.available('KWD')).resolves.toMatchObject({ availableToAssign: 0, exchangeRateMissing: true, isComplete: false, unconvertedAccounts: 1 });

    const refused = await me.assign(goalKey, 0.001).expect(400);
    expect(refused.body).toMatchObject({ code: 'goal_exchange_rate_missing' });
    await expect(me.read(goalKey)).resolves.toMatchObject({ summary: { availableAmount: 12.345 } });

    await me.moveOut(goalKey, 12.345).expect(200);
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1000, isComplete: true });
    await me.archive(goalKey).expect(200);
  });

  it('does not blame an exchange rate for an account that has no balance yet', async () => {
    const household = await someoneWith('EUR');
    const em = db.em();
    const waiting = await addAccount(em, household, { balance: 0, currency: household.currency, name: 'New', owner: household.appuser });
    await em.getConnection().execute('update "account" set "balance" = null, "appuser_currency_balance" = null where "account_key" = ?', [waiting.accountKey]);
    const me = as(household.appuser);
    const goalKey = await me.create();
    for (const currency of [undefined, 'EUR']) await expect(me.available(currency)).resolves.toMatchObject({ availableToAssign: 1000, currency: 'EUR', exchangeRateMissing: false, isComplete: false, unconvertedAccounts: 1 });

    const refused = await me.assign(goalKey, 1000.01).expect(400);
    expect(refused.body).toMatchObject({ code: 'goal_amount_not_available' });
    await me.assign(goalKey, 1000).expect(200);
  });

  it('takes no money that no exchange rate could count in the main currency', async () => {
    // Only dollars to dinars, as a household that enters its own rates may have it.
    await addRate('USD', 'KWD', 0.307123);
    const { appuser } = await someoneWith('USD');
    const me = as(appuser);
    await changeMainCurrency(appuser, 'KWD');
    const goalKey = await me.create();
    await changeMainCurrency(appuser, 'USD');

    await expect(me.available('KWD')).resolves.toMatchObject({ availableToAssign: 0, exchangeRateMissing: true });
    const refused = await me.assign(goalKey, 10).expect(400);
    expect(refused.body).toMatchObject({ code: 'goal_exchange_rate_missing' });
    await expect(me.available()).resolves.toMatchObject({ availableToAssign: 1000, currency: 'USD', exchangeRateMissing: false, isComplete: true });

    await addRate('KWD', 'USD', 1 / 0.307123);
    await expect(me.available('KWD')).resolves.toMatchObject({ availableToAssign: 307.123, currency: 'KWD', exchangeRateMissing: false });
    await me.assign(goalKey, 10).expect(200);
  });

  it('takes the currency an amount is in, and refuses any but the goal\'s', async () => {
    await addRate('EUR', 'USD', 1.25);
    await addRate('USD', 'EUR', 0.8);
    const { appuser } = await someoneWith('EUR');
    const me = as(appuser);
    const goalKey = await me.create();
    await changeMainCurrency(appuser, 'USD');

    await me.assign(goalKey, 100, 'EUR').expect(200);
    for (const currency of ['USD', 'eur', '']) {
      await me.assign(goalKey, 1, currency).expect(400);
      await me.moveOut(goalKey, 1, currency).expect(400);
    }
    await expect(me.read(goalKey)).resolves.toMatchObject({ summary: { availableAmount: 100 } });
    // An app that names no currency means the goal's.
    await me.moveOut(goalKey, 40).expect(200);
    await me.moveOut(goalKey, 60, 'EUR').expect(200);
    await expect(me.read(goalKey)).resolves.toMatchObject({ summary: { availableAmount: 0 } });
  });

  it('follows the household\'s rules: members move its money, viewers and other households do not', async () => {
    await addRate('EUR', 'USD', 1.25);
    await addRate('USD', 'EUR', 0.8);
    const household = await someoneWith('EUR');
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    const member = await addPartner(em, household, { currency: usd });
    const viewer = await addPartner(em, household, { currency: usd, role: HouseholdRole.VIEWER });
    const stranger = await someoneWith('USD');
    // Only its owner may know about it, in whichever currency the pool is read.
    await addAccount(em, household, { balance: 5000, currency: household.currency, isPrivate: true, name: 'Private', owner: household.appuser });
    const goalKey = await as(household.appuser).create();

    await expect(as(household.appuser).available('EUR')).resolves.toMatchObject({ availableToAssign: 6000 });
    await expect(as(member).available('EUR')).resolves.toMatchObject({ availableToAssign: 1000 });
    await as(member).assign(goalKey, 1000.01).expect(400);
    await as(member).assign(goalKey, 200).expect(200);
    await as(member).moveOut(goalKey, 50).expect(200);

    const readOnly = [await as(viewer).assign(goalKey, 1), await as(viewer).moveOut(goalKey, 1), await as(viewer).archive(goalKey)];
    expect(readOnly.map(({ body, status }) => [status, (body as { code: string }).code])).toEqual(Array.from({ length: 3 }, () => [403, 'household_read_only']));
    await as(stranger.appuser).assign(goalKey, 1).expect(404);
    await as(stranger.appuser).moveOut(goalKey, 1).expect(404);
    // Other households' accounts and goals never count.
    await expect(as(stranger.appuser).available('EUR')).resolves.toMatchObject({ availableToAssign: 800 });
    await expect(as(member).read(goalKey)).resolves.toMatchObject({ summary: { availableAmount: 150 } });
    await expect(em.fork().count(Goal, { archivedAt: { $ne: null } }, { filters: false })).resolves.toBe(0);
  });

  it('refuses a currency that is not a code', async () => {
    const { appuser } = await someoneWith('EUR');
    const { status } = await http.as(appuser).get('/v1/goals/available-to-assign?currency=euro');
    expect(status).toBe(400);
  });
});
