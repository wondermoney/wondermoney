import { EntityManager } from '@mikro-orm/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import type { Category } from '@entity/Category';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import accountRoutes from '@route/account';
import budgetRoutes from '@route/budget';
import recurringRoutes from '@route/recurring';
import { computeMonthlyRecurringChanges } from '@service/budget/monthly-story-recurring-changes';
import { detectRecurringCandidatesForTenant } from '@service/recurring/recurring-detection.service';
import { loadRecurringSchedule } from '@service/recurring/recurring-schedule.service';
import { RecurringCadence, RecurringSeriesStatus } from '@service/recurring/recurring-types';

const db = useTestDatabase();
useRequestContextEm(db);

const recurringHttp = tenantHttp('/v1/recurring', recurringRoutes);
const accountHttp = tenantHttp('/v1/account', accountRoutes);
const budgetHttp = tenantHttp('/v1/budget', budgetRoutes);

/** A UTC midnight `days` from today. */
function daysFromToday(days: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
}
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/*
 * Deleting an account keeps its rows, its recurring payments included, so that an account that
 * comes back finds them as they were. Until then nothing shows or counts them.
 */
describe('the recurring payments of a deleted account', () => {
  /** A bill paid once and next due in ten days. Its name is on no other record. */
  async function addSeries(household: Household, displayName: string, input: { account?: Account; category?: Category; status?: RecurringSeriesStatus } = {}) {
    const em = db.em();
    const paidOn = daysFromToday(-20);
    const payment: Transaction | undefined = input.account && await addTransaction(em, household, { account: input.account, amount: -30, date: paidOn, status: 'BOOKED' });
    const series = em.create(RecurringSeries, {
      accountKey: input.account,
      cadence: RecurringCadence.monthly,
      categoryKey: input.category,
      currencyKey: household.currency,
      displayName,
      expectedAmount: 30,
      firstSeenAt: paidOn,
      lastSeenAt: paidOn,
      nextExpectedAt: daysFromToday(10),
      normalizedMerchantKey: displayName.toLowerCase(),
      status: input.status ?? RecurringSeriesStatus.confirmed,
      tenantKey: household.tenant,
    }, { partial: true });
    // One the detector linked, when there is a charge, and one entered by hand, which counts whatever its account.
    for (const transactionKey of payment ? [payment, undefined] : [undefined]) {
      em.create(RecurringOccurrence, { amount: 30, currencyKey: household.currency, occurrenceDate: paidOn, recurringSeriesKey: series, transactionKey }, { partial: true });
    }
    await em.flush();
    return series;
  }

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    const category = await addCategory(em, household, 'Fitness', await addCategory(em, household, 'Health'));
    const doomed = await addAccount(em, household, { balance: 500 });
    const thisYear = new Date().getUTCFullYear();
    const lines = [thisYear, thisYear + 1].map((year) => ({ accounts: [household.account, doomed], amount: 100, category, year }));
    const { budget } = await addBudget(em, household, { lines });
    const gym = await addSeries(household, 'Doomed gym', { account: doomed, category });
    const paused = await addSeries(household, 'Doomed magazine', { account: doomed, category, status: RecurringSeriesStatus.paused });
    await addSeries(household, 'Kept phone', { account: household.account, category });
    const insurance = await addSeries(household, 'Accountless insurance');
    return { budgetKey: budget.budgetKey, doomed, gym, household, insurance, paused };
  }

  type Seeded = Awaited<ReturnType<typeof seed>>;

  /** The names each reader shows `user`, sorted, and the summary's monthly total. */
  async function shown({ budgetKey, household }: Seeded, user: Appuser = household.appuser) {
    const range = { from: daysFromToday(-30), to: daysFromToday(30) };
    const tenantKey = household.tenant.tenantKey;
    const get = async (http: typeof recurringHttp, path: string) => {
      const response = await http.as(user).get(path);
      expect({ path, status: response.status }).toEqual({ path, status: 200 });
      return JSON.stringify(response.body);
    };
    const names = (text: string) => ['Accountless insurance', 'Doomed gym', 'Doomed magazine', 'Kept phone'].filter((name) => text.includes(name));
    const summary = await recurringHttp.as(user).get('/v1/recurring/summary');
    // The calendar feed and the assistant read the schedule with the tenant filter armed as here.
    const armed = db.em();
    setTenantContext(armed, { appuserKey: user.appuserKey, tenantKey });
    return {
      balanceForecast: names(await get(accountHttp, '/v1/account/forecast?days=30')),
      budgetForecast: names(await get(budgetHttp, `/v1/budget/${budgetKey}/forecast?months=3`)),
      calendar: names(await get(recurringHttp, `/v1/recurring/occurrences?from=${isoDay(range.from)}&to=${isoDay(range.to)}`)),
      list: names(await get(recurringHttp, '/v1/recurring')),
      monthlyTotal: (summary.body as { monthlyTotal: number }).monthlyTotal,
      schedule: names(JSON.stringify(await loadRecurringSchedule({ em: armed, tenantKey, ...range }))),
      // The worker builds the story with no tenant filter.
      story: names(JSON.stringify(await computeMonthlyRecurringChanges(db.em(), tenantKey, user.appuserKey, { end: range.to, start: range.from }))),
      transactions: names(await get(accountHttp, '/v1/account/transaction')),
    };
  }

  const EVERYTHING = {
    balanceForecast: ['Accountless insurance', 'Doomed gym', 'Kept phone'],
    budgetForecast: ['Doomed gym', 'Kept phone'],
    calendar: ['Accountless insurance', 'Doomed gym', 'Kept phone'],
    list: ['Accountless insurance', 'Doomed gym', 'Doomed magazine', 'Kept phone'],
    monthlyTotal: 90,
    schedule: ['Accountless insurance', 'Doomed gym', 'Kept phone'],
    story: ['Accountless insurance', 'Doomed gym', 'Kept phone'],
    transactions: ['Doomed gym', 'Doomed magazine', 'Kept phone'],
  };
  const WITHOUT_THE_ACCOUNT = {
    balanceForecast: ['Accountless insurance', 'Kept phone'],
    budgetForecast: ['Kept phone'],
    calendar: ['Accountless insurance', 'Kept phone'],
    list: ['Accountless insurance', 'Kept phone'],
    monthlyTotal: 60,
    schedule: ['Accountless insurance', 'Kept phone'],
    story: ['Accountless insurance', 'Kept phone'],
    transactions: ['Kept phone'],
  };

  it('are gone from every reader once it is deleted, and back with their status when it is restored', async () => {
    const seeded = await seed();
    const { doomed, gym, household, paused } = seeded;
    expect(await shown(seeded)).toEqual(EVERYTHING);

    expect((await accountHttp.as(household.appuser).delete(`/v1/account/${doomed.accountKey}`)).status).toBe(200);
    expect(await shown(seeded)).toEqual(WITHOUT_THE_ACCOUNT);

    // A bank connected again undeletes the account's own row.
    await db.em().nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: null });
    expect(await shown(seeded)).toEqual(EVERYTHING);
    const list = (await recurringHttp.as(household.appuser).get('/v1/recurring')).body as { items: { recurringSeriesKey: number; status: string }[] };
    const statusOf = new Map(list.items.map((item) => [item.recurringSeriesKey, item.status]));
    expect([statusOf.get(gym.recurringSeriesKey), statusOf.get(paused.recurringSeriesKey)]).toEqual(['confirmed', 'paused']);
  });

  it('are "not found" to a change, not an account the person cannot place', async () => {
    const { doomed, gym, household } = await seed();
    await db.em().nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: new Date() });
    const path = `/v1/recurring/${gym.recurringSeriesKey}`;
    const http = recurringHttp.as(household.appuser);

    for (const response of [await http.post(`${path}/confirm`), await http.post(`${path}/dismiss`), await http.patch(path).send({ status: 'paused' })]) {
      expect(response.status).toBe(404);
      expect(JSON.stringify(response.body)).toContain('Recurring payment not found');
    }
  });

  it('leave those with no account as they were: shown, confirmed, dismissed and edited', async () => {
    const { doomed, household, insurance } = await seed();
    await db.em().nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: new Date() });
    const path = `/v1/recurring/${insurance.recurringSeriesKey}`;
    const http = recurringHttp.as(household.appuser);
    const stored = () => db.em().findOneOrFail(RecurringSeries, { recurringSeriesKey: insurance.recurringSeriesKey });

    expect((await http.post(`${path}/dismiss`)).status).toBe(200);
    expect(await stored()).toMatchObject({ status: 'dismissed' });
    expect((await http.post(`${path}/confirm`)).status).toBe(200);
    expect(await stored()).toMatchObject({ status: 'confirmed' });
    expect((await http.patch(path).send({ expectedAmount: 45 })).status).toBe(200);
    expect(await stored()).toMatchObject({ expectedAmount: 45 });
  });

  it('keep a private account\'s to those who see it, before and after another account goes', async () => {
    const seeded = await seed();
    const { doomed, household } = seeded;
    const em = db.em();
    const partner = await addPartner(em, household);
    const neighbour = await seedHousehold(em);
    await addSeries(neighbour, 'Kept phone', { account: neighbour.account });
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { isPrivate: true });
    const seen = async (user: Appuser) => ((await recurringHttp.as(user).get('/v1/recurring')).body as { items: { displayName: string }[] }).items.map((item) => item.displayName).sort();

    expect(await seen(partner)).toEqual(['Accountless insurance', 'Doomed gym', 'Doomed magazine']);
    await em.nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: new Date() });
    expect(await seen(partner)).toEqual(['Accountless insurance']);
    expect(await seen(household.appuser)).toEqual(['Accountless insurance', 'Kept phone']);
    expect(await seen(neighbour.appuser)).toEqual(['Kept phone']);
  });

  describe('and detection', () => {
    /** Three monthly charges of one merchant on `account`, the last one 35 days ago. */
    async function addCharges(household: Household, account: Account | undefined, name: string) {
      const em = db.em();
      const merchant = await addMerchant(em, household, name);
      const charges: Transaction[] = [];
      for (const days of [-95, -65, -35]) charges.push(await addTransaction(em, household, { account, amount: -12, date: daysFromToday(days), merchant, status: 'BOOKED' }));
      return charges;
    }
    const found = async () => (await db.em().find(RecurringSeries, {}, { filters: false, orderBy: { displayName: 'asc' } })).map((series) => series.displayName);

    it('finds none on it, and still finds those of a live account and of charges with no account', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const doomed = await addAccount(em, household);
      await addCharges(household, doomed, 'Deleted stream');
      await addCharges(household, household.account, 'Live stream');
      const loose = await addCharges(household, household.account, 'Loose stream');
      for (const charge of loose) charge.accountKey = undefined;
      doomed.deletedAt = new Date();
      await em.flush();

      await expect(detectRecurringCandidatesForTenant(household.tenant.tenantKey)).resolves.toEqual({ created: 2, skipped: 0, updated: 0 });
      expect(await found()).toEqual(['Live stream', 'Loose stream']);
    });

    it('takes up the same series when the account is back, never a second one', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const doomed = await addAccount(em, household);
      await addCharges(household, doomed, 'Deleted stream');
      const { tenantKey } = household.tenant;
      await detectRecurringCandidatesForTenant(tenantKey);
      await em.nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: new Date() });
      await expect(detectRecurringCandidatesForTenant(tenantKey)).resolves.toEqual({ created: 0, skipped: 0, updated: 0 });
      await em.nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: null });
      await expect(detectRecurringCandidatesForTenant(tenantKey)).resolves.toEqual({ created: 0, skipped: 0, updated: 1 });
      expect(await found()).toEqual(['Deleted stream']);
    });

    it('makes no second series when the account is deleted while it runs', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const doomed = await addAccount(em, household);
      await addCharges(household, doomed, 'Deleted stream');
      const { tenantKey } = household.tenant;
      await detectRecurringCandidatesForTenant(tenantKey);

      // The account goes right after detection has read its charges. On detection's own connection: the
      // test database has no other one free, and later reads see a committed deletion the same way.
      const find = Reflect.get(EntityManager.prototype, 'find') as (this: EntityManager, ...args: unknown[]) => Promise<never[]>;
      const spy = vi.spyOn(EntityManager.prototype, 'find').mockImplementation(async function (this: EntityManager, ...args: unknown[]) {
        const rows = await find.apply(this, args);
        if (args[0] === Transaction) await this.nativeUpdate(Account, { accountKey: doomed.accountKey }, { deletedAt: new Date() });
        return rows;
      });
      try {
        await expect(detectRecurringCandidatesForTenant(tenantKey)).resolves.toEqual({ created: 0, skipped: 0, updated: 1 });
      } finally {
        spy.mockRestore();
      }
      expect((await db.em().findOneOrFail(Account, { accountKey: doomed.accountKey }, { filters: false })).deletedAt).toBeTruthy();
      expect(await found()).toEqual(['Deleted stream']);
    });

    it('keeps the bill of a live account\'s transaction through an edit of it, and links the next one', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const latestKey = (await addCharges(household, household.account, 'Live stream')).at(-1)?.transactionKey;
      await detectRecurringCandidatesForTenant(household.tenant.tenantKey);
      const http = accountHttp.as(household.appuser);
      const billsOf = async () => ((await http.get('/v1/account/transaction')).body as { transactions: { recurringSeries: null | { displayName: string } }[] }).transactions.map((row) => row.recurringSeries?.displayName);

      const edit = await http.patch(`/v1/account/transaction/${latestKey}`).send({ description: 'Renamed', updatedAmount: -11 });
      expect(edit.status).toBe(200);
      expect(await billsOf()).toEqual(['Live stream', 'Live stream', 'Live stream']);

      // Its old name back, the same bill takes up a charge that comes later.
      expect((await http.patch(`/v1/account/transaction/${latestKey}`).send({ description: 'Live stream' })).status).toBe(200);
      const merchant = await em.findOneOrFail(TransactionMerchant, { name: 'Live stream' });
      await addTransaction(em, household, { amount: -12, date: daysFromToday(-5), merchant, status: 'BOOKED' });
      await detectRecurringCandidatesForTenant(household.tenant.tenantKey);
      expect(await billsOf()).toEqual(['Live stream', 'Live stream', 'Live stream', 'Live stream']);
    });
  });
});
