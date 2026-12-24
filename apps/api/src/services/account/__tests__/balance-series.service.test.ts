import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold, type TransactionInput } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus } from '@entity/Transaction';
import { type BalanceSeries, type BalanceSeriesRequest, type ChainWindow, getBalanceSeries, loadChainDays } from '@service/account/balance-series.service';
import { NotFoundError } from '@utils/errors';

/*
 * The balance charts' daily series (`GET /v1/account/balance-series` and one account's). It is what
 * the web and mobile charts drew from every row of the period, now summed on the server: each
 * account at the running balance of its last booked row by the end of each day (pending rows are
 * not in the chain, hidden rows are), before its first row at the balance it opened the period
 * with, an account with no row at its balance throughout, and today at the balance the accounts
 * list shows, so the line ends on the Total balance header.
 */
describe('the daily balance series', () => {
  const db = useTestDatabase();
  const NOW = new Date('2026-12-14T12:00:00.000Z');

  /** A household whose seeded account is out of the way: every test adds the accounts it sums. */
  async function household(em: EntityManager): Promise<Household> {
    const seeded = await seedHousehold(em);
    await em.getConnection().execute('update "account" set "deleted_at" = now() where "account_key" = ?', [seeded.account.accountKey]);
    return seeded;
  }

  async function account(em: EntityManager, owner: Household, balance: null | number, input: { currency?: Currency; isPrivate?: boolean; owner?: Appuser } = {}): Promise<Account> {
    return addAccount(em, owner, { appuserCurrencyBalance: balance ?? undefined, balance: balance ?? 100, ...input });
  }

  /** A booked row (unless the input says otherwise) with its running balance. */
  async function row(em: EntityManager, owner: Household, on: Account, amount: number, balance: null | number, date: string, input: Partial<TransactionInput> = {}) {
    return addTransaction(em, owner, { account: on, amount, appuserCurrencyBalance: balance ?? undefined, date: new Date(date), status: 'BOOKED', ...input });
  }

  function series(viewer: Appuser | Household, request: Partial<BalanceSeriesRequest> & { tenant?: Household }): Promise<BalanceSeries> {
    const appuser = 'appuser' in viewer ? viewer.appuser : viewer;
    const tenant = request.tenant ?? ('tenant' in viewer ? viewer : undefined);
    if (!tenant) throw new Error('A tenant is needed');
    return getBalanceSeries(db.em(), {
      now: NOW,
      scope: 'all-accounts',
      tenantKey: tenant.tenant.tenantKey,
      timeZone: 'UTC',
      viewerAppuserKey: appuser.appuserKey,
      ...request,
    });
  }

  const balances = (result: BalanceSeries) => result.points.map((point) => point.balance);
  const on = (result: BalanceSeries, date: string) => result.points.find((point) => point.date === date);

  describe('as the charts drew it', () => {
    it('shows a known zero foreign balance throughout the period without an exchange rate', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, owner, { currency: usd });
      await account(em, owner, 0, { currency: usd, owner: partner });

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([0, 0, 0]);
      expect(result.completeness).toMatchObject({ isComplete: true, unconvertedAccounts: 0 });
    });

    it('counts each account at the latest row on or before each day', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 150);
      await row(em, owner, current, 50, 150, '2026-12-13T10:00:00.000Z');
      await row(em, owner, current, 100, 100, '2026-12-12T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.points).toEqual([
        { balance: 100, dailyAmount: 100, date: '2026-12-12' },
        { balance: 150, dailyAmount: 50, date: '2026-12-13' },
        { balance: 150, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: true, partialDays: false, unconvertedAccounts: 0, unconvertedCurrencies: [] });
    });

    it('opens the period with every account at its balance before its first row in it', async () => {
      const em = db.em();
      const owner = await household(em);
      const first = await account(em, owner, 300);
      const second = await account(em, owner, 450);
      await account(em, owner, 75);
      await row(em, owner, first, 100, 300, '2026-12-03T10:00:00.000Z');
      await row(em, owner, second, -50, 450, '2026-12-10T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-01T00:00:00.000Z') });

      // 200 before the first account's row, 500 before the second's, and 75 that never moved.
      expect(on(result, '2026-12-01')?.balance).toBe(775);
      expect(on(result, '2026-12-03')?.balance).toBe(875);
      expect(on(result, '2026-12-09')?.balance).toBe(875);
      expect(on(result, '2026-12-10')?.balance).toBe(825);
      expect(result.points.at(-1)).toEqual({ balance: 825, dailyAmount: 0, date: '2026-12-14' });
    });

    it('counts an account with no row in the period at its balance on every day', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 1149);
      const savings = await account(em, owner, 10_000);
      await row(em, owner, current, -51, 1149, '2026-11-20T10:00:00.000Z');
      // Savings last moved before the period.
      await row(em, owner, savings, 500, 10_000, '2026-01-15T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-11-01T00:00:00.000Z') });

      expect(result.points).toHaveLength(44);
      expect(result.points[0]).toEqual({ balance: 11_200, dailyAmount: 0, date: '2026-11-01' });
      expect(on(result, '2026-11-19')?.balance).toBe(11_200);
      expect(on(result, '2026-11-20')).toEqual({ balance: 11_149, dailyAmount: 51, date: '2026-11-20' });
      expect(result.points.at(-1)?.balance).toBe(11_149);
    });

    it('is a flat line at the accounts\' balances when nothing moved in the period', async () => {
      const em = db.em();
      const owner = await household(em);
      await account(em, owner, 10_000);
      await account(em, owner, -250.5);

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([9749.5, 9749.5, 9749.5]);
    });

    it('draws nothing when no account can be counted', async () => {
      const em = db.em();
      const owner = await household(em);

      expect((await series(owner, { fromDate: new Date('2026-12-01T00:00:00.000Z') })).points).toEqual([]);

      await account(em, owner, null, { currency: await currencyFor(em, 'USD') });
      expect((await series(owner, { fromDate: new Date('2026-12-01T00:00:00.000Z') })).points).toEqual([]);
    });

    it('starts at the first row\'s day without a period start (All time)', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 80);
      await row(em, owner, current, 100, 100, '2026-12-10T10:00:00.000Z');
      await row(em, owner, current, -20, 80, '2026-12-12T10:00:00.000Z');

      const result = await series(owner, {});

      expect(result.points.map((point) => [point.date, point.balance])).toEqual([
        ['2026-12-10', 100],
        ['2026-12-11', 100],
        ['2026-12-12', 80],
        ['2026-12-13', 80],
        ['2026-12-14', 80],
      ]);
    });
  });

  describe('which rows move the line', () => {
    it('leaves a pending row out: it has no running balance', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 2000);
      await row(em, owner, current, -50, 2000, '2026-12-10T10:00:00.000Z');
      await row(em, owner, current, -30, null, '2026-12-13T10:00:00.000Z', { status: 'PENDING' });

      const result = await series(owner, { fromDate: new Date('2026-12-09T00:00:00.000Z') });

      expect(balances(result)).toEqual([2050, 2000, 2000, 2000, 2000, 2000]);
      expect(on(result, '2026-12-13')?.dailyAmount).toBe(0);
    });

    it('counts an account whose only row is pending at its balance', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 2000);
      await row(em, owner, current, -30, null, '2026-12-13T10:00:00.000Z', { status: 'PENDING' });

      const result = await series(owner, { fromDate: new Date('2026-12-13T00:00:00.000Z') });

      expect(balances(result)).toEqual([2000, 2000]);
    });

    it('moves on a hidden row: hiding it does not mean the money did not move', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 900);
      await row(em, owner, current, -100, 900, '2026-12-13T10:00:00.000Z', { hidden: true });

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([1000, 900, 900]);
    });

    it('leaves deleted and expired rows out', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 1000);
      const deleted = await row(em, owner, current, -400, 600, '2026-12-13T10:00:00.000Z');
      await em.getConnection().execute('update "transaction" set "deleted_at" = now() where "transaction_key" = ?', [deleted.transactionKey]);
      await row(em, owner, current, -300, 700, '2026-12-13T11:00:00.000Z', { status: 'EXPIRED' });

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([1000, 1000, 1000]);
    });

    it('reads a row stored before amounts were converted at its settlement amount, as the chain does', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 940);
      const legacy = await row(em, owner, current, -60, 940, '2026-12-13T10:00:00.000Z');
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = null where "transaction_key" = ?', [legacy.transactionKey]);

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.points.map((point) => [point.balance, point.dailyAmount])).toEqual([[1000, 0], [940, 60], [940, 0]]);
    });

    it('leaves an account out only of the days before a row no rate converted, and names its currency', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      await account(em, owner, 500);
      // A dollar account whose row predates the first dollar rate: its amount is missing for good.
      const dollars = await account(em, owner, 940, { currency: usd });
      const missing = await row(em, owner, dollars, -60, null, '2026-12-13T10:00:00.000Z', { currency: usd });
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = ? where "transaction_key" = ?', [FxStatus.MISSING, missing.transactionKey]);

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([500, 1440, 1440]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('reports incomplete when a row with no converted amount falls on the period\'s first day', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const dollars = await account(em, owner, 940, { currency: usd });
      const missing = await row(em, owner, dollars, -60, null, '2026-12-12T10:00:00.000Z', { currency: usd });
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = ? where "transaction_key" = ?', [FxStatus.MISSING, missing.transactionKey]);

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('marks a broken FX chain incomplete rather than drawing it flat and jumping at today', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      await account(em, owner, 500);
      // A USD account whose stored owner-currency balance was nulled by a broken FX chain, while
      // today's rate converts its USD balance for today.
      const broken = await account(em, owner, null, { currency: usd });
      await em.getConnection().execute('update "account" set "balance" = 1000, "appuser_currency_balance" = null, "fx_status" = ? where "account_key" = ?', [FxStatus.MISSING, broken.accountKey]);
      const missing = await row(em, owner, broken, -50, null, '2026-12-13T10:00:00.000Z', { currency: usd });
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "appuser_currency_balance" = null, "fx_status" = ? where "transaction_key" = ?', [FxStatus.MISSING, missing.transactionKey]);
      em.create(ExchangeRate, { date: new Date('2026-12-01T00:00:00.000Z'), fromCurrency: usd, rate: 0.9, toCurrency: owner.currency }, { partial: true });
      await em.flush();

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      // Today includes 1000 USD * 0.9 = 900 EUR (+ 500 EUR); earlier days leave the broken account out.
      expect(balances(result)).toEqual([500, 500, 1400]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('never reads a foreign account\'s balance as owner currency when its stored owner balance is null', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      await account(em, owner, 500);
      const unstamped = await account(em, owner, null, { currency: usd });
      await em.getConnection().execute('update "account" set "balance" = 1000, "appuser_currency_balance" = null, "fx_status" = null where "account_key" = ?', [unstamped.accountKey]);
      em.create(ExchangeRate, { date: new Date('2026-12-01T00:00:00.000Z'), fromCurrency: usd, rate: 0.9, toCurrency: owner.currency }, { partial: true });
      await em.flush();

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([500, 500, 1400]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('draws a month in full when the row no rate converted is older than it', async () => {
      const em = db.em();
      const owner = await household(em);
      await account(em, owner, 500);
      const current = await account(em, owner, 700);
      const old = await row(em, owner, current, -100, null, '2026-10-01T10:00:00.000Z');
      await row(em, owner, current, -200, 700, '2026-12-13T10:00:00.000Z');
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "appuser_currency_balance" = null, "fx_status" = ? where "transaction_key" = ?', [FxStatus.MISSING, old.transactionKey]);

      const month = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(month)).toEqual([1400, 1200, 1200]);
      expect(month.completeness.isComplete).toBe(true);
    });

    it('takes the balance before the period from the last row before it', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 700);
      await row(em, owner, current, 1000, 1000, '2026-11-01T10:00:00.000Z');
      await row(em, owner, current, -300, 700, '2026-12-13T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(balances(result)).toEqual([1000, 700, 700]);
    });
  });

  describe('today', () => {
    it('counts back from the balance the accounts list shows, so it ends there', async () => {
      const em = db.em();
      const owner = await household(em);
      // Its rows' stored balances say 1000; the list says 1020.
      const current = await account(em, owner, 1020);
      await row(em, owner, current, -50, 1000, '2026-12-12T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-11T00:00:00.000Z') });

      expect(balances(result)).toEqual([1070, 1020, 1020, 1020]);
    });

    it('ends on the period\'s own last day when it ended before today', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 1000);
      await row(em, owner, current, -50, 1000, '2026-12-01T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-11-29T00:00:00.000Z'), toDate: new Date('2026-12-02T23:59:59.999Z') });

      expect(result.points.map((point) => [point.date, point.balance])).toEqual([
        ['2026-11-29', 1050],
        ['2026-11-30', 1050],
        ['2026-12-01', 1000],
        ['2026-12-02', 1000],
      ]);
    });

    it('never runs past today', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 80);
      await row(em, owner, current, 100, 100, '2026-12-13T10:00:00.000Z');
      await row(em, owner, current, -20, 80, '2027-01-05T10:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-13T00:00:00.000Z'), toDate: new Date('2027-02-01T00:00:00.000Z') });

      expect(result.points.map((point) => point.date)).toEqual(['2026-12-13', '2026-12-14']);
      expect(result.points.at(-1)?.balance).toBe(80);
    });
  });

  describe('the viewer\'s calendar', () => {
    async function lateEvening() {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 70);
      // 23:30 UTC on 12 December: 18:30 on the 12th in New York, 08:30 on the 13th in Tokyo.
      await row(em, owner, current, -30, 70, '2026-12-12T23:30:00.000Z');
      return owner;
    }

    it('puts a row with a time on the day it fell on where the viewer is', async () => {
      const owner = await lateEvening();
      const from = { fromDate: new Date('2026-12-11T12:00:00.000Z') };

      const newYork = await series(owner, { ...from, timeZone: 'America/New_York' });
      const tokyo = await series(owner, { ...from, timeZone: 'Asia/Tokyo' });

      expect(on(newYork, '2026-12-12')?.dailyAmount).toBe(30);
      expect(on(tokyo, '2026-12-12')?.dailyAmount).toBe(0);
      expect(on(tokyo, '2026-12-13')?.dailyAmount).toBe(30);
    });

    it('names the days on the viewer\'s calendar, from the period start to today there', async () => {
      const em = db.em();
      const owner = await household(em);
      await account(em, owner, 10);

      // 12:00 UTC on the 14th is already the 15th at 01:00 in Auckland.
      const auckland = await series(owner, { fromDate: new Date('2026-12-12T11:00:00.000Z'), timeZone: 'Pacific/Auckland' });

      expect(auckland.points.map((point) => point.date)).toEqual(['2026-12-13', '2026-12-14', '2026-12-15']);
    });

    // A timed row late on the 9th in New York sorts after the 10th's date-only booking in the
    // chain, so the stored balance after it already includes that booking.
    it('adds each day\'s rows west of UTC even where the chain\'s order disagrees with the calendar', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 850);
      await row(em, owner, current, -100, 900, '2026-12-10T00:00:00.000Z');
      await row(em, owner, current, -50, 850, '2026-12-10T02:00:00.000Z');

      const newYork = await series(owner, { fromDate: new Date('2026-12-08T05:00:00.000Z'), timeZone: 'America/New_York' });

      expect(newYork.points.map((point) => [point.date, point.balance, point.dailyAmount])).toEqual([
        ['2026-12-08', 1000, 0],
        ['2026-12-09', 950, 50],
        ['2026-12-10', 850, 100],
        ['2026-12-11', 850, 0],
        ['2026-12-12', 850, 0],
        ['2026-12-13', 850, 0],
        ['2026-12-14', 850, 0],
      ]);
    });

    it('opens on the same balance west of UTC when the late row is before the period', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 850);
      await row(em, owner, current, -100, 900, '2026-12-10T00:00:00.000Z');
      await row(em, owner, current, -50, 850, '2026-12-10T02:00:00.000Z');

      const newYork = await series(owner, { fromDate: new Date('2026-12-10T05:00:00.000Z'), timeZone: 'America/New_York' });

      expect(newYork.points[0]).toEqual({ balance: 850, dailyAmount: 100, date: '2026-12-10' });
    });

    it('keeps a date-only booking on its own date west of UTC', async () => {
      const em = db.em();
      const owner = await household(em);
      const current = await account(em, owner, 60);
      await row(em, owner, current, -40, 60, '2026-12-13T00:00:00.000Z');

      const newYork = await series(owner, { fromDate: new Date('2026-12-12T05:00:00.000Z'), timeZone: 'America/New_York' });

      expect(newYork.points.map((point) => [point.date, point.balance])).toEqual([
        ['2026-12-12', 100],
        ['2026-12-13', 60],
        ['2026-12-14', 60],
      ]);
    });
  });

  describe('currencies', () => {
    async function addRate(em: EntityManager, from: Currency, to: Currency, rate: number, date: string) {
      em.create(ExchangeRate, { date: new Date(date), fromCurrency: from, rate, toCurrency: to }, { partial: true });
      await em.flush();
    }

    it('leaves out an account no rate converts, and says so', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      await account(em, owner, 500);
      await account(em, owner, null, { currency: usd });

      const result = await series(owner, { fromDate: new Date('2026-12-13T00:00:00.000Z') });

      expect(balances(result)).toEqual([500, 500]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: false, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('converts another member\'s balances into the viewer\'s currency at each day\'s rate', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, owner, { currency: usd });
      // The partner's own books, in dollars.
      const checking = await account(em, owner, 1000, { currency: usd, owner: partner });
      await row(em, owner, checking, -100, 1000, '2026-12-13T10:00:00.000Z', { appuser: partner, currency: usd });
      await addRate(em, usd, owner.currency, 0.8, '2026-12-01T00:00:00.000Z');
      await addRate(em, usd, owner.currency, 0.9, '2026-12-13T00:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.currencyCode).toBe('EUR');
      // 1100 USD at 0.8, 1000 USD at 0.9, then the account's 1000 USD at today's 0.9.
      expect(result.points).toEqual([
        { balance: 880, dailyAmount: 0, date: '2026-12-12' },
        { balance: 900, dailyAmount: 90, date: '2026-12-13' },
        { balance: 900, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness.isComplete).toBe(true);
    });

    it('converts the owner\'s balances into another member\'s currency', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, owner, { currency: usd });
      const ownerChecking = await account(em, owner, 1000);
      await row(em, owner, ownerChecking, -100, 1000, '2026-12-13T10:00:00.000Z');
      await account(em, owner, 500, { currency: usd, owner: partner });
      await addRate(em, owner.currency, usd, 1.2, '2026-12-01T00:00:00.000Z');
      await addRate(em, owner.currency, usd, 1.25, '2026-12-13T00:00:00.000Z');

      const result = await series(partner, { fromDate: new Date('2026-12-12T00:00:00.000Z'), tenant: owner });

      expect(result.currencyCode).toBe('USD');
      // 1100 EUR * 1.2 + 500 USD = 1820; 1000 EUR * 1.25 + 500 USD = 1750; today = 1750.
      expect(result.points).toEqual([
        { balance: 1820, dailyAmount: 0, date: '2026-12-12' },
        { balance: 1750, dailyAmount: 125, date: '2026-12-13' },
        { balance: 1750, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toEqual({ currencyCode: 'USD', isComplete: true, partialDays: false, unconvertedAccounts: 0, unconvertedCurrencies: [] });
    });

    it('drops an account with a missing historical rate only on the days it affects, keeping today', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, owner, { currency: usd });
      await account(em, owner, 500);
      const checking = await account(em, owner, 1000, { currency: usd, owner: partner });
      await row(em, owner, checking, -100, 1000, '2026-12-13T10:00:00.000Z', { appuser: partner, currency: usd });
      // Rate starts on the 13th: the 12th has no USD -> EUR rate, while the 13th and today do.
      await addRate(em, usd, owner.currency, 0.9, '2026-12-13T00:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.points).toEqual([
        { balance: 500, dailyAmount: 0, date: '2026-12-12' },
        { balance: 1400, dailyAmount: 90, date: '2026-12-13' },
        { balance: 1400, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] });
    });

    it('does not chart zero for a day with no convertible account balances', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const partner = await addPartner(em, owner, { currency: usd });
      const checking = await account(em, owner, 1000, { currency: usd, owner: partner });
      await row(em, owner, checking, -100, 1000, '2026-12-13T10:00:00.000Z', { appuser: partner, currency: usd });
      await addRate(em, usd, owner.currency, 0.9, '2026-12-13T00:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });
      expect(result.points).toEqual([
        { balance: 900, dailyAmount: 90, date: '2026-12-13' },
        { balance: 900, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toMatchObject({ isComplete: false, partialDays: true });
    });

    it('treats an ownerless account with rows as being in its own currency', async () => {
      const em = db.em();
      const owner = await household(em);
      const ownerless = await account(em, owner, 1000);
      await row(em, owner, ownerless, -100, 1000, '2026-12-13T10:00:00.000Z');
      await em.getConnection().execute('update "account" set "account_owner_appuser_key" = null, "appuser_currency_balance" = null where "account_key" = ?', [ownerless.accountKey]);
      await em.getConnection().execute('update "transaction" set "appuser_settlement_amount" = null, "fx_status" = ? where "account_key" = ?', [FxStatus.MISSING, ownerless.accountKey]);

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.points).toEqual([
        { balance: 1100, dailyAmount: 0, date: '2026-12-12' },
        { balance: 1000, dailyAmount: 100, date: '2026-12-13' },
        { balance: 1000, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: true, partialDays: false, unconvertedAccounts: 0, unconvertedCurrencies: [] });
    });

    it('converts an ownerless foreign account from its own currency into the viewer\'s', async () => {
      const em = db.em();
      const owner = await household(em);
      const usd = await currencyFor(em, 'USD');
      const ownerless = await account(em, owner, 1000, { currency: usd });
      await row(em, owner, ownerless, -100, 1000, '2026-12-13T10:00:00.000Z', { currency: usd });
      await em.getConnection().execute('update "account" set "account_owner_appuser_key" = null, "appuser_currency_balance" = null where "account_key" = ?', [ownerless.accountKey]);
      await addRate(em, usd, owner.currency, 0.8, '2026-12-01T00:00:00.000Z');
      await addRate(em, usd, owner.currency, 0.9, '2026-12-13T00:00:00.000Z');

      const result = await series(owner, { fromDate: new Date('2026-12-12T00:00:00.000Z') });

      expect(result.points).toEqual([
        { balance: 880, dailyAmount: 0, date: '2026-12-12' },
        { balance: 900, dailyAmount: 90, date: '2026-12-13' },
        { balance: 900, dailyAmount: 0, date: '2026-12-14' },
      ]);
      expect(result.completeness).toEqual({ currencyCode: 'EUR', isComplete: true, partialDays: false, unconvertedAccounts: 0, unconvertedCurrencies: [] });
    });
  });

  describe('privacy', () => {
    async function households() {
      const em = db.em();
      const owner = await household(em);
      const partner = await addPartner(em, owner);
      const shared = await account(em, owner, 100);
      await row(em, owner, shared, 100, 100, '2026-12-13T10:00:00.000Z');
      const hidden = await account(em, owner, 7000, { isPrivate: true });
      await row(em, owner, hidden, 7000, 7000, '2026-12-13T10:00:00.000Z');
      const neighbour = await household(em);
      const theirs = await account(em, neighbour, 90_000);
      await row(em, neighbour, theirs, 90_000, 90_000, '2026-12-13T10:00:00.000Z');
      return { hidden, neighbour, owner, partner, shared, theirs };
    }
    const fromDate = new Date('2026-12-13T00:00:00.000Z');

    it('shows a member none of another member\'s private account', async () => {
      const { owner, partner } = await households();

      const result = await series(partner, { fromDate, tenant: owner });

      expect(result.points).toEqual([
        { balance: 100, dailyAmount: 100, date: '2026-12-13' },
        { balance: 100, dailyAmount: 0, date: '2026-12-14' },
      ]);
    });

    it('counts the private account for its owner and for a member it is shared with', async () => {
      const { hidden, owner, partner } = await households();
      expect(balances(await series(owner, { fromDate }))).toEqual([7100, 7100]);

      await addShare(db.em(), owner, hidden, partner);
      expect(balances(await series(partner, { fromDate, tenant: owner }))).toEqual([7100, 7100]);
    });

    it('never counts another household, even when its accounts are asked for by key', async () => {
      const { hidden, owner, partner, shared, theirs } = await households();

      const result = await series(partner, { accountKeys: [shared.accountKey, hidden.accountKey, theirs.accountKey], fromDate, tenant: owner });

      expect(balances(result)).toEqual([100, 100]);
    });

    it('never adds a row of another household, even one stored against a visible account', async () => {
      const { neighbour, owner, shared } = await households();
      const before = await series(owner, { fromDate, scope: { accountKey: shared.accountKey } });

      const stray = await row(db.em(), owner, shared, -40, 60, '2026-12-13T12:00:00.000Z');
      await db.em().getConnection().execute('update "transaction" set "tenant_key" = ? where "transaction_key" = ?', [neighbour.tenant.tenantKey, stray.transactionKey]);

      expect(await series(owner, { fromDate, scope: { accountKey: shared.accountKey } })).toEqual(before);
    });

    it('reads no rows of an account the viewer cannot see or of another household', async () => {
      const { hidden, owner, partner, theirs } = await households();
      const window = (accountKeys: number[], viewer: Appuser): ChainWindow => ({ accountKeys, tenantKey: owner.tenant.tenantKey, timeZone: 'UTC', viewerAppuserKey: viewer.appuserKey });

      for (const asked of [window([hidden.accountKey], partner), window([theirs.accountKey], owner.appuser), { ...window([hidden.accountKey], partner), firstDay: '2026-12-01' }]) {
        expect(await loadChainDays(db.em(), asked)).toEqual([]);
      }
      // The owner sees their own private account; nobody sees a deleted one.
      expect(await loadChainDays(db.em(), window([hidden.accountKey], owner.appuser))).toHaveLength(1);
      await db.em().getConnection().execute('update "account" set "deleted_at" = now() where "account_key" = ?', [hidden.accountKey]);
      expect(await loadChainDays(db.em(), window([hidden.accountKey], owner.appuser))).toEqual([]);
    });

    it('answers not found for one account the viewer cannot see', async () => {
      const { hidden, owner, partner, theirs } = await households();

      await expect(series(partner, { fromDate, scope: { accountKey: hidden.accountKey }, tenant: owner })).rejects.toBeInstanceOf(NotFoundError);
      await expect(series(owner, { fromDate, scope: { accountKey: theirs.accountKey } })).rejects.toBeInstanceOf(NotFoundError);
    });

    it('draws one account alone', async () => {
      const { owner, shared } = await households();

      const result = await series(owner, { fromDate, scope: { accountKey: shared.accountKey } });

      expect(balances(result)).toEqual([100, 100]);
    });
  });
});
