import { describe, expect, it } from 'vitest';

import { addAccount, addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Loan } from '@entity/Loan';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { parseMemberFilter } from '@service/household/member-attribution';
import { LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { getNetWorthHistoryReport } from '@service/reports/netWorthHistory.service';

import { NetWorthService } from '../net-worth.service';

/*
 * A past point counts what it can value and is marked incomplete when something it counts has no
 * known value, as today's does. It has no total only when nothing it counts is known.
 */
describe('net worth history of a household known only in part', () => {
  const db = useTestDatabase();

  const now = new Date();
  const monthsAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const endOfMonthAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 0));
  const isoDate = (date: Date) => date.toISOString().slice(0, 10);

  async function open(account: Account, balance: null | number, openedMonthsAgo = 6) {
    await db.em().getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = ?, "opening_balance" = ?, "opening_balance_date" = ? where "account_key" = ?',
      [monthsAgo(6), balance, balance, balance === null ? null : monthsAgo(openedMonthsAgo), account.accountKey],
    );
  }

  async function household(balance: null | number = 3000): Promise<Household> {
    const seeded = await seedHousehold(db.em());
    await open(seeded.account, balance);
    return seeded;
  }

  /** A portfolio with one snapshot per listed month end; `null` is a day on which nothing held had a value. */
  async function addPortfolio(seeded: Household, closes: Record<number, null | number>, owner: Appuser = seeded.appuser) {
    const em = db.em();
    const portfolio = em.create(Portfolio, { currencyKey: seeded.currency, name: 'Shares', portfolioOwnerAppuserKey: owner, tenantKey: seeded.tenant }, { partial: true });
    await em.flush();
    for (const [months, value] of Object.entries(closes)) {
      em.create(PortfolioSnapshot, { appuserCurrencyKey: seeded.currency, appuserCurrencyTotalValue: value, currencyKey: seeded.currency, portfolioKey: portfolio, snapshotDate: endOfMonthAgo(Number(months)), totalValue: value }, { partial: true });
    }
    await em.flush();
    await em.getConnection().execute('update "portfolio" set "created_at" = ? where "portfolio_key" = ?', [monthsAgo(3), portfolio.portfolioKey]);
  }

  async function historyOf(seeded: Household, options: Parameters<NetWorthService['getNetWorthHistory']>[1] = {}) {
    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 5, ...options });
    return { at: (months: number) => history.points.find((point) => point.date === isoDate(endOfMonthAgo(months))), ...history };
  }

  it('counts the accounts, marked incomplete, while a portfolio has no known value', async () => {
    const seeded = await household();
    await addPortfolio(seeded, { 1: 20_000, 2: null, 3: null });

    const { at } = await historyOf(seeded);

    expect(at(4)).toMatchObject({ isComplete: true, totalNetWorth: 3000 });
    expect(at(3)).toMatchObject({ accountsTotal: 3000, isComplete: false, portfoliosTotal: null, totalNetWorth: 3000 });
    expect(at(2)).toMatchObject({ accountsTotal: 3000, isComplete: false, portfoliosTotal: null, totalNetWorth: 3000 });
    expect(at(1)).toMatchObject({ isComplete: true, portfoliosTotal: 20_000, totalNetWorth: 23_000 });
  });

  it('counts the known portfolio beside one with no value', async () => {
    const seeded = await household();
    await addPortfolio(seeded, { 2: null });
    await addPortfolio(seeded, { 2: 500 });

    expect((await historyOf(seeded)).at(2)).toMatchObject({ isComplete: false, portfoliosTotal: 500, totalNetWorth: 3500 });
  });

  it('counts the known account beside one with no balance yet', async () => {
    const seeded = await household();
    await open(await addAccount(db.em(), seeded, { balance: 700, name: 'New' }), 700, 1);

    const { at } = await historyOf(seeded);

    expect(at(2)).toMatchObject({ accountsTotal: 3000, isComplete: false, totalNetWorth: 3000 });
    expect(at(1)).toMatchObject({ accountsTotal: 3700, isComplete: true, totalNetWorth: 3700 });
  });

  it('leaves out a loan it cannot convert, as today\'s figure does', async () => {
    const seeded = await household();
    const em = db.em();
    const loan = async (code: string, openingPrincipalBalance: number) => em.create(Loan, {
      currencyKey: await currencyFor(em, code), includeInNetWorth: true, name: code, openingBalanceDate: monthsAgo(6), openingPrincipalBalance, ownerAppuserKey: seeded.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: seeded.tenant, type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await loan('JPY', 900_000);
    await loan('EUR', 1000);
    await em.flush();

    const { at, points } = await historyOf(seeded);

    expect(at(2)).toMatchObject({ isComplete: false, loansTotal: 1000, totalNetWorth: 2000 });
    expect(points.at(-1)).toMatchObject({ isComplete: false, loansTotal: 1000, totalNetWorth: 2000 });
  });

  describe('totals of loans and of assets in the report', () => {
    const reportOf = async (seeded: Household) => {
      const { data } = await getNetWorthHistoryReport({ filters: { fromDate: monthsAgo(3).toISOString() }, tenant: seeded.tenant, user: seeded.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
      return data.map(({ breakdown, isComplete, netWorth }) => ({ ...breakdown, isComplete, netWorth }));
    };
    const addLoan = async (seeded: Household, code: string, openingPrincipalBalance: number) => {
      const em = db.em();
      em.create(Loan, {
        currencyKey: await currencyFor(em, code), includeInNetWorth: true, name: code, openingBalanceDate: monthsAgo(6), openingPrincipalBalance, ownerAppuserKey: seeded.appuser,
        paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: seeded.tenant, type: LoanType.AUTO_LOAN,
      }, { partial: true });
      await em.flush();
    };
    /** The account cannot be valued at any point, today included. */
    const makeUnknown = async ({ account }: Household) => {
      const jpy = await currencyFor(db.em(), 'JPY');
      await db.em().getConnection().execute('update "account" set "currency_key" = ?, "appuser_currency_balance" = null, "opening_balance" = null, "opening_balance_date" = null, "fx_status" = ? where "account_key" = ?', [jpy.currencyKey, 'missing', account.accountKey]);
    };

    it('leaves loans of which none can be converted unknown, today included', async () => {
      const seeded = await household();
      await addLoan(seeded, 'JPY', 900_000);

      expect(await reportOf(seeded)).toEqual(Array(4).fill({ assets: 3000, isComplete: false, liabilities: null, netWorth: 3000 }));
      const { points } = await historyOf(seeded);
      expect(points.map((point) => point.loansTotal)).toEqual(points.map(() => null));
    });

    it('leaves assets of which none has a known value unknown, beside a known loan', async () => {
      const seeded = await household();
      await makeUnknown(seeded);
      await addLoan(seeded, 'EUR', 1000);

      expect(await reportOf(seeded)).toEqual(Array(4).fill({ assets: null, isComplete: false, liabilities: 1000, netWorth: -1000 }));
    });

    it('keeps a zero that is really zero: no loans, and an account at zero beside an unknown one', async () => {
      const seeded = await household(0);
      const second = await addAccount(db.em(), seeded, { balance: 1000, name: 'Yen' });
      await open(second, null);
      await makeUnknown({ ...seeded, account: second });

      expect(await reportOf(seeded)).toEqual(Array(4).fill({ assets: 0, isComplete: false, liabilities: 0, netWorth: 0 }));
    });
  });

  it('has no total where nothing counted is known, today included', async () => {
    const seeded = await household();
    await db.em().getConnection().execute('update "account" set "deleted_at" = now() where "account_key" = ?', [seeded.account.accountKey]);
    const em = db.em();
    const jpy = await currencyFor(em, 'JPY');
    const account = await addAccount(em, seeded, { balance: 1000, currency: jpy, name: 'Yen' });
    await open(account, null);
    await em.getConnection().execute('update "account" set "fx_status" = ? where "account_key" = ?', ['missing', account.accountKey]);

    const { points, readiness } = await historyOf(seeded);

    for (const point of points) expect(point).toMatchObject({ isComplete: false, totalNetWorth: null });
    expect(readiness).toBe('empty');
    const report = await getNetWorthHistoryReport({ filters: {}, tenant: seeded.tenant, user: seeded.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
    expect(report.data).toEqual([]);
  });

  it('marks the months in the report, and keeps every month', async () => {
    const seeded = await household();
    await addPortfolio(seeded, { 2: null, 3: null });

    const { data } = await getNetWorthHistoryReport({ filters: { fromDate: monthsAgo(5).toISOString() }, tenant: seeded.tenant, user: seeded.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);

    // The portfolio counts from three months ago, and holds nothing today: its live value is a known zero.
    expect(data.map((row) => [row.netWorth, row.isComplete])).toEqual([[3000, true], [3000, true], [3000, false], [3000, false], [3000, false], [3000, true]]);
  });

  it('marks only the member whose part is not all known', async () => {
    const seeded = await household();
    const partner = await addPartner(db.em(), seeded);
    await addPortfolio(seeded, { 2: null }, partner);

    const of = async (member: Appuser) => (await historyOf(seeded, { members: parseMemberFilter([String(member.appuserKey)]) })).at(2);

    await expect(of(seeded.appuser)).resolves.toMatchObject({ isComplete: true, totalNetWorth: 3000 });
    await expect(of(partner)).resolves.toMatchObject({ isComplete: false, totalNetWorth: null });
  });
});
