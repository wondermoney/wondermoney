import { Big } from 'big.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addCategory, addPartner, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { ExchangeRateOverride } from '@entity/ExchangeRateOverride';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { FxStatus } from '@entity/Transaction';
import accountRoutes from '@route/account';
import goalRoutes from '@route/goal';
import netWorthRoutes from '@route/net-worth';
import reportRoutes from '@route/reports';
import exchangeRateRefreshService from '@service/market-data/exchange-rate-refresh.service';

/*
 * A household whose members keep their books in different currencies: the owner in EUR, the
 * partner in USD. Every total either converts each member's amounts into the viewer's currency
 * first, or reports itself incomplete. It never adds a dollar to a euro.
 *
 * Rates: 1 EUR = 1.25 USD and 1 USD = 0.8 EUR, published before any transaction.
 *
 *   Owner (EUR):   account 1000 EUR, salary +2000 EUR, groceries -100 EUR
 *   Partner (USD): account  500 USD, salary +1100 USD, groceries -220 USD
 */
describe('a household with members in two currencies', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);
  const netWorth = tenantHttp('/v1/net-worth', netWorthRoutes);
  const reports = tenantHttp('/v1/reports', reportRoutes);
  const goals = tenantHttp('/v1/goal', goalRoutes);

  const now = new Date();
  // The tests work out "today" and "last month" from `now`, and the API reads the clock again. The
  // clock stays at noon on `now`'s UTC day, so a run that crosses midnight cannot put them on
  // different days.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59));
  const inMonth = (day: number) => new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), day, 12));
  const period = `fromDate=${monthStart.toISOString()}&toDate=${monthEnd.toISOString()}&timezone=UTC`;

  async function addRate(em: EntityManager, from: Currency, to: Currency, rate: number, date: Date) {
    em.create(ExchangeRate, { date, fromCurrency: from, rate, toCurrency: to }, { partial: true });
    await em.flush();
  }

  async function mixedHousehold(partnerCurrencyCode = 'USD', withRates = true) {
    const em = db.em();
    const household = await seedHousehold(em);
    const eur = household.currency;
    const foreign = await currencyFor(em, partnerCurrencyCode);
    household.account.appuserCurrencyBalance = 1000;
    await em.flush();
    const partner = await addPartner(em, household, { currency: foreign });
    const partnerAccount = await addAccount(em, household, { appuserCurrencyBalance: 500, balance: 500, currency: foreign, name: 'Checking', owner: partner });
    if (withRates) {
      await addRate(em, eur, foreign, 1.25, new Date(monthStart.getTime() - 3 * 86_400_000));
      await addRate(em, foreign, eur, 0.8, new Date(monthStart.getTime() - 3 * 86_400_000));
    }
    const salary = await addCategory(em, household, 'Salary');
    const groceries = await addCategory(em, household, 'Groceries');

    await addTransaction(em, household, { amount: 2000, category: salary, date: inMonth(2), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -100, category: groceries, date: inMonth(5), status: 'BOOKED' });
    await addTransaction(em, household, { account: partnerAccount, amount: 1100, appuser: partner, category: salary, currency: foreign, date: inMonth(3), status: 'BOOKED' });
    await addTransaction(em, household, { account: partnerAccount, amount: -220, appuser: partner, category: groceries, currency: foreign, date: inMonth(6), status: 'BOOKED' });
    return { groceries, household, partner, partnerAccount };
  }

  describe('net worth', () => {
    it('converts the partner\'s dollars for the euro owner', async () => {
      const { household } = await mixedHousehold();

      const response = await netWorth.as(household.appuser).get('/v1/net-worth');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ assets: { accounts: 1400 }, currencyCode: 'EUR', totalNetWorth: 1400, unsupportedCurrencies: { accounts: 0 } });
    });

    it('converts the owner\'s euros for the dollar partner', async () => {
      const { partner } = await mixedHousehold();

      const response = await netWorth.as(partner).get('/v1/net-worth');

      expect(response.body).toMatchObject({ assets: { accounts: 1750 }, currencyCode: 'USD', totalNetWorth: 1750, unsupportedCurrencies: { accounts: 0 } });
    });

    it('converts each member\'s running balance at every history point', async () => {
      const { household, partner, partnerAccount } = await mixedHousehold();
      const em = db.em();
      const aYearAgo = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1));
      await em.getConnection().execute('update "account" set "created_at" = ? where "tenant_key" = ?', [aYearAgo, household.tenant.tenantKey]);
      await addTransaction(em, household, { amount: -1, appuserCurrencyBalance: 1000, date: inMonth(10), status: 'BOOKED' });
      await addTransaction(em, household, { account: partnerAccount, amount: -1, appuser: partner, appuserCurrencyBalance: 500, currency: partnerAccount.currencyKey, date: inMonth(10), status: 'BOOKED' });
      const lastMonthEnd = monthEnd.toISOString().slice(0, 10);

      const owner = await netWorth.as(household.appuser).get('/v1/net-worth/history?months=2');
      const member = await netWorth.as(partner).get('/v1/net-worth/history?months=2');

      expect(owner.body.points.find((point: { date: string }) => point.date === lastMonthEnd)).toMatchObject({ accountsTotal: 1400, isComplete: true });
      expect(member.body.points.find((point: { date: string }) => point.date === lastMonthEnd)).toMatchObject({ accountsTotal: 1750, isComplete: true });
    });

    it('leaves out an account it cannot convert and reports the total as incomplete', async () => {
      const { household } = await mixedHousehold('JPY', false);

      const response = await netWorth.as(household.appuser).get('/v1/net-worth');

      expect(response.body).toMatchObject({ assets: { accounts: 1000 }, totalNetWorth: 1000, unsupportedCurrencies: { accounts: 1 } });
    });

    it('counts a zloty account for the dollar partner once the ECB rates are refreshed', async () => {
      const { household, partner } = await mixedHousehold('USD', false);
      const em = db.em();
      await addAccount(em, household, { appuserCurrencyBalance: 100, balance: 400, currency: await currencyFor(em, 'PLN'), name: 'Konto' });
      const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
      const ecbXml = `<Cube><Cube time='${yesterday}'><Cube currency='USD' rate='1.25'/><Cube currency='PLN' rate='4'/></Cube></Cube>`;
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve(ecbXml) }));
      try {
        await exchangeRateRefreshService.refreshExchangeRates();
      } finally {
        vi.unstubAllGlobals();
      }

      const response = await netWorth.as(partner).get('/v1/net-worth');

      // 1000 EUR at 1.25, 500 USD, and 400 PLN at the cross rate 1.25 / 4.
      expect(response.body).toMatchObject({ assets: { accounts: 1875 }, currencyCode: 'USD', totalNetWorth: 1875, unsupportedCurrencies: { accounts: 0 } });
    });
  });

  describe('cash flow', () => {
    it('totals both members in euros for the owner', async () => {
      const { household } = await mixedHousehold();

      const response = await reports.as(household.appuser).get(`/v1/reports/cashflow?${period}`);

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([expect.objectContaining({ expenses: 276, income: 2880, net: 2604 })]);
      expect(response.body.completeness).toEqual({ currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 });
    });

    it('totals both members in dollars for the partner', async () => {
      const { partner } = await mixedHousehold();

      const response = await reports.as(partner).get(`/v1/reports/cashflow?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ expenses: 345, income: 3600, net: 3255 })]);
      expect(response.body.completeness).toEqual({ currencyCode: 'USD', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 });
    });

    it('leaves out what it cannot convert and says how much', async () => {
      const { household } = await mixedHousehold('JPY', false);

      const response = await reports.as(household.appuser).get(`/v1/reports/cashflow?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ expenses: 100, income: 2000 })]);
      expect(response.body.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['JPY'], unconvertedTransactions: 2 });
    });
  });

  describe('spending by category', () => {
    it('adds both members\' groceries in euros for the owner', async () => {
      const { groceries, household } = await mixedHousehold();

      const response = await reports.as(household.appuser).get(`/v1/reports/spending-by-category?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ categoryKey: String(groceries.categoryKey), totalAmount: 276, transactionCount: 2 })]);
      expect(response.body.completeness.isComplete).toBe(true);
    });

    it('adds both members\' groceries in dollars for the partner', async () => {
      const { groceries, partner } = await mixedHousehold();

      const response = await reports.as(partner).get(`/v1/reports/spending-by-category?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ categoryKey: String(groceries.categoryKey), totalAmount: 345, transactionCount: 2 })]);
      expect(response.body.completeness.isComplete).toBe(true);
    });

    it('leaves out what it cannot convert and says how much', async () => {
      const { household } = await mixedHousehold('JPY', false);

      const response = await reports.as(household.appuser).get(`/v1/reports/spending-by-category?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ totalAmount: 100, transactionCount: 1 })]);
      expect(response.body.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['JPY'], unconvertedTransactions: 1 });
    });
  });

  describe('money available to assign to goals', () => {
    it('is counted in each viewer\'s own currency', async () => {
      const { household, partner } = await mixedHousehold();

      const owner = await goals.as(household.appuser).get('/v1/goal/available-to-assign');
      const member = await goals.as(partner).get('/v1/goal/available-to-assign');

      expect(owner.body).toMatchObject({ availableToAssign: 1400, isComplete: true });
      expect(member.body).toMatchObject({ availableToAssign: 1750, isComplete: true });
    });

    it('is a converted amount in whole cents, never more than there is', async () => {
      const { household, partner, partnerAccount } = await mixedHousehold();
      await db.em().getConnection().execute('update "account" set "balance" = 128.9585, "appuser_currency_balance" = 128.9585 where "account_key" = ?', [partnerAccount.accountKey]);

      // 1000 + 128.9585 x 0.8 = 1103.1668 EUR, and 1000 x 1.25 + 128.9585 = 1378.9585 USD.
      expect((await goals.as(household.appuser).get('/v1/goal/available-to-assign')).body).toMatchObject({ availableToAssign: 1103.16 });
      expect((await goals.as(partner).get('/v1/goal/available-to-assign')).body).toMatchObject({ availableToAssign: 1378.95 });
    });

    // The feed stores euros per dollar as one over the published dollars per euro, so a balance rarely
    // converts to exactly the cents it is worth: 1,120 USD at 1.12 is 999.999999999999936 EUR.
    it('offers and accepts in full a balance worth whole cents, whatever the rate', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, household, { currency: usd });
      const account = await addAccount(em, household, { balance: 1120, currency: usd, name: 'Checking', owner: partner });
      await addRate(em, usd, household.currency, 1, monthStart);
      const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Trip', status: GoalStatus.ACTIVE, targetAmount: 1_000_000, tenantKey: household.tenant, type: GoalType.SAVE_UP }, { partial: true });
      await em.flush();
      const execute = (sql: string, params: unknown[]) => em.getConnection().execute(sql, params);
      await execute('update "account" set "balance" = 0, "appuser_currency_balance" = 0 where "account_key" <> ?', [account.accountKey]);
      const api = goals.as(household.appuser);
      const refused: unknown[] = [];

      // Whole tens of euros at rates of three decimals, so that the dollar balance is whole cents too.
      const cases = [[1000, 1.12], ...Array.from({ length: 40 }, (_, index) => [10 * (index * 97 + 1), Number((0.71 + index * 0.0213).toFixed(3))])];
      for (const [euros, dollarsPerEuro] of cases as [number, number][]) {
        await execute('update "exchange_rate" set "rate" = ?', [1 / dollarsPerEuro]);
        await execute('update "account" set "balance" = ? where "account_key" = ?', [new Big(euros).times(dollarsPerEuro).toFixed(2), account.accountKey]);
        const { availableToAssign } = (await api.get('/v1/goal/available-to-assign')).body;
        const { status } = await api.post(`/v1/goal/${goal.goalKey}/assign`).send({ amount: euros });
        if (availableToAssign !== euros || status !== 200) refused.push({ availableToAssign, dollarsPerEuro, euros, status });
        await execute('delete from "goal_activity"', []);
      }

      expect(refused).toEqual([]);
    });

    it('leaves out an account it cannot convert and says so', async () => {
      const { household } = await mixedHousehold('JPY', false);

      const response = await goals.as(household.appuser).get('/v1/goal/available-to-assign');

      expect(response.body).toEqual({ availableToAssign: 1000, currency: 'EUR', exchangeRateMissing: true, heldInBudget: null, isComplete: false, unconvertedAccounts: 1 });
    });

    it('does not present money as available when an existing goal assignment has no conversion rate', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      household.account.appuserCurrencyBalance = 1000;
      household.account.balance = 1000;
      const yen = await currencyFor(em, 'JPY');
      const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: yen, name: 'Holiday', status: GoalStatus.ACTIVE, targetAmount: 100_000, tenantKey: household.tenant, type: GoalType.SAVE_UP }, { partial: true });
      const assignment = em.create(GoalActivity, { amount: 75_000, appuserKey: household.appuser, currencyKey: yen, goalKey: goal, tenantKey: household.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
      await em.flush();
      const api = goals.as(household.appuser);

      const read = () => api.get('/v1/goal/available-to-assign').expect(200);
      expect((await read()).body).toMatchObject({ availableToAssign: 0, isComplete: false });

      em.create(GoalActivity, { amount: assignment.amount, appuserKey: household.appuser, currencyKey: yen, goalKey: goal, tenantKey: household.tenant, type: GoalActivityType.MOVED_OUT }, { partial: true });
      await em.flush();
      expect((await read()).body).toMatchObject({ availableToAssign: 1000, isComplete: true });
    });
  });

  it('reports account metrics in the viewer currency, including a partner’s foreign flows', async () => {
    const { household, partner, partnerAccount } = await mixedHousehold();
    const ownerApi = accounts.as(household.appuser);
    const partnerApi = accounts.as(partner);
    const ownerMetrics = await ownerApi.get(`/v1/account/metrics?${period}`).expect(200);
    const partnerMetrics = await partnerApi.get(`/v1/account/metrics?${period}`).expect(200);

    expect(ownerMetrics.body.metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountKey: partnerAccount.accountKey, currencyCode: 'EUR', inflowCurrentPeriod: 880, outflowCurrentPeriod: 176 }),
    ]));
    expect(partnerMetrics.body.metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountKey: household.account.accountKey, currencyCode: 'USD', inflowCurrentPeriod: 2500, outflowCurrentPeriod: 125 }),
    ]));
    const detail = await ownerApi.get(`/v1/account/${partnerAccount.accountKey}/metrics`).query({ fromDate: monthStart.toISOString(), timezone: 'UTC' }).expect(200);
    expect(detail.body.metrics).toMatchObject([{ accountKey: partnerAccount.accountKey, currencyCode: 'EUR', inflowCurrentPeriod: 880, outflowCurrentPeriod: 176 }]);
  });

  it('identifies foreign account activity left out of the metrics for lack of an exchange rate', async () => {
    const { household, partnerAccount } = await mixedHousehold('JPY', false);
    const response = await accounts.as(household.appuser).get(`/v1/account/metrics?${period}`).expect(200);
    expect(response.body.completeness).toMatchObject({ isComplete: false, unconvertedCurrencies: ['JPY'], unconvertedTransactions: 2 });
    expect(response.body.metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountKey: partnerAccount.accountKey, currencyCode: 'EUR', inflowCurrentPeriod: 0, outflowCurrentPeriod: 0, transactionCountCurrentPeriod: 2 }),
    ]));
  });

  describe('a row stored with no converted amount (no rate when it was written)', () => {
    async function withMissingRow() {
      const em = db.em();
      const household = await seedHousehold(em);
      household.account.appuserCurrencyBalance = 1000;
      await em.flush();
      const yen = await currencyFor(em, 'JPY');
      const tokyo = await addAccount(em, household, { balance: 50_000, currency: yen, name: 'Tokyo' });
      tokyo.appuserCurrencyBalance = null;
      tokyo.fxStatus = FxStatus.MISSING;
      await addTransaction(em, household, { amount: -100, date: inMonth(5), status: 'BOOKED' });
      const ramen = await addTransaction(em, household, { account: tokyo, amount: -10_000, date: inMonth(6), status: 'BOOKED' });
      ramen.appuserSettlementAmount = null;
      ramen.fxStatus = FxStatus.MISSING;
      ramen.settlementCurrencyKey = yen;
      await em.flush();
      return household;
    }

    it('is left out of cash flow and counted, never added at the foreign amount', async () => {
      const household = await withMissingRow();

      const response = await reports.as(household.appuser).get(`/v1/reports/cashflow?${period}`);

      expect(response.body.data).toEqual([expect.objectContaining({ expenses: 100 })]);
      expect(response.body.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['JPY'], unconvertedTransactions: 1 });
    });

    it('leaves its account out of net worth and marks the total incomplete', async () => {
      const household = await withMissingRow();

      const response = await netWorth.as(household.appuser).get('/v1/net-worth');

      expect(response.body).toMatchObject({ assets: { accounts: 1000 }, isComplete: false, unsupportedCurrencies: { accounts: 1 } });
    });
  });

  describe('accounts total balance and balance series', () => {
    it('gives each member the same total in GET /v1/account and today\'s point of GET /v1/account/balance-series, in their own currency', async () => {
      const { household, partner } = await mixedHousehold();
      const from = new Date(Date.now() - 2 * 86_400_000).toISOString();

      const [ownerAccounts, ownerSeries, partnerAccounts, partnerSeries] = await Promise.all([
        accounts.as(household.appuser).get('/v1/account'),
        accounts.as(household.appuser).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
        accounts.as(partner).get('/v1/account'),
        accounts.as(partner).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
      ]);

      expect(ownerAccounts.status).toBe(200);
      expect(ownerAccounts.body).toMatchObject({
        completeness: { currencyCode: 'EUR', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
        currencyCode: 'EUR',
        totalBalance: 1400,
      });
      expect(ownerSeries.body.currencyCode).toBe('EUR');
      expect(ownerSeries.body.points.at(-1)?.balance).toBe(ownerAccounts.body.totalBalance);

      expect(partnerAccounts.status).toBe(200);
      expect(partnerAccounts.body).toMatchObject({
        completeness: { currencyCode: 'USD', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
        currencyCode: 'USD',
        totalBalance: 1750,
      });
      expect(partnerSeries.body.currencyCode).toBe('USD');
      expect(partnerSeries.body.points.at(-1)?.balance).toBe(partnerAccounts.body.totalBalance);
    });

    it('reports the same partial total and completeness when an account cannot be converted', async () => {
      const { household } = await mixedHousehold('JPY', false);
      const from = new Date(Date.now() - 2 * 86_400_000).toISOString();

      const [list, series] = await Promise.all([
        accounts.as(household.appuser).get('/v1/account'),
        accounts.as(household.appuser).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
      ]);

      expect(list.body).toMatchObject({
        completeness: { currencyCode: 'EUR', isComplete: false, unconvertedAccounts: 1, unconvertedCurrencies: ['JPY'] },
        currencyCode: 'EUR',
        totalBalance: 1000,
      });
      expect(series.body.points.at(-1)?.balance).toBe(list.body.totalBalance);
      expect(series.body.completeness).toEqual({
        currencyCode: 'EUR',
        isComplete: false,
        partialDays: false,
        unconvertedAccounts: 1,
        unconvertedCurrencies: ['JPY'],
      });
    });

    it('uses the household\'s exchange rate overrides for both the header total and the series', async () => {
      const { household, partner } = await mixedHousehold('USD', false);
      const em = db.em();
      const usd = await currencyFor(em, 'USD');
      em.create(ExchangeRateOverride, {
        date: new Date(Date.now() - 7 * 86_400_000),
        fromCurrency: household.currency,
        rate: 1.5,
        tenantKey: household.tenant,
        toCurrency: usd,
      }, { partial: true });
      await em.flush();
      const from = new Date(Date.now() - 2 * 86_400_000).toISOString();

      const [list, series] = await Promise.all([
        accounts.as(partner).get('/v1/account'),
        accounts.as(partner).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
      ]);

      // 1000 EUR * 1.5 override + 500 USD = 2000 USD.
      expect(list.body).toMatchObject({ currencyCode: 'USD', totalBalance: 2000 });
      expect(series.body.points.at(-1)?.balance).toBe(2000);
    });

    it('leaves an account out of the chart only before its first rate, while the header and today count it', async () => {
      const { household, partner } = await mixedHousehold('USD', false);
      const em = db.em();
      const usd = await currencyFor(em, 'USD');
      const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const yesterday = new Date(today.getTime() - 86_400_000);
      // The first rates either way are yesterday's: the day before has none.
      await addRate(em, household.currency, usd, 1.25, yesterday);
      await addRate(em, usd, household.currency, 0.8, yesterday);
      const from = new Date(today.getTime() - 2 * 86_400_000).toISOString();

      const [ownerList, ownerSeries, partnerList, partnerSeries] = await Promise.all([
        accounts.as(household.appuser).get('/v1/account'),
        accounts.as(household.appuser).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
        accounts.as(partner).get('/v1/account'),
        accounts.as(partner).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
      ]);

      // The owner: the partner's 500 USD at 0.8 from yesterday on, left out the day before.
      expect(ownerSeries.body.points.map((point: { balance: number }) => point.balance)).toEqual([1000, 1400, 1400]);
      expect(ownerList.body).toMatchObject({ completeness: { isComplete: true, unconvertedAccounts: 0 }, currencyCode: 'EUR', totalBalance: 1400 });
      expect(ownerSeries.body.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });

      // The partner: the owner's 1000 EUR at 1.25 from yesterday on, left out the day before.
      expect(partnerSeries.body.points.map((point: { balance: number }) => point.balance)).toEqual([500, 1750, 1750]);
      expect(partnerList.body).toMatchObject({ completeness: { isComplete: true, unconvertedAccounts: 0 }, currencyCode: 'USD', totalBalance: 1750 });
      expect(partnerSeries.body.completeness).toEqual({ currencyCode: 'USD', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['EUR'] });
    });

    it('counts an account without an owner in its own currency, in the header and on today\'s point', async () => {
      const { household, partner } = await mixedHousehold();
      const em = db.em();
      // An account whose owner was deleted (`on delete set null`), in the household's euros, still
      // holding a conversion into that owner's currency that nothing may read any more.
      const orphan = await addAccount(em, household, { appuserCurrencyBalance: 300, balance: 300, name: 'Left behind' });
      await em.getConnection().execute('update "account" set "account_owner_appuser_key" = null, "appuser_currency_balance" = 999 where "account_key" = ?', [orphan.accountKey]);
      const from = new Date(Date.now() - 2 * 86_400_000).toISOString();

      const [ownerList, ownerSeries, partnerList, partnerSeries] = await Promise.all([
        accounts.as(household.appuser).get('/v1/account'),
        accounts.as(household.appuser).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
        accounts.as(partner).get('/v1/account'),
        accounts.as(partner).get(`/v1/account/balance-series?fromDate=${from}&timezone=UTC`),
      ]);

      expect(ownerList.status).toBe(200);
      expect(ownerList.body).toMatchObject({
        completeness: { currencyCode: 'EUR', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
        currencyCode: 'EUR',
        totalBalance: 1700,
      });
      expect(ownerList.body.accounts).toContainEqual(expect.objectContaining({
        accountKey: orphan.accountKey,
        accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
        appuserCurrencyBalance: 300,
        fxStatus: 'exact',
      }));
      expect(ownerSeries.body.points.at(-1)?.balance).toBe(1700);
      expect(ownerSeries.body.completeness.isComplete).toBe(true);

      // 1000 EUR + 300 EUR at 1.25, and 500 USD.
      expect(partnerList.status).toBe(200);
      expect(partnerList.body).toMatchObject({ completeness: { isComplete: true }, currencyCode: 'USD', totalBalance: 2125 });
      expect(partnerSeries.body.points.at(-1)?.balance).toBe(2125);
      expect(partnerSeries.body.completeness.isComplete).toBe(true);
    });
  });
});
