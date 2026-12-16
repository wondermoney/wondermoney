import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { LoanAdjustmentType, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { getNetWorthHistoryReport } from '@service/reports/netWorthHistory.service';

import { NetWorthService } from '../net-worth.service';

/*
 * A loan in another currency is converted at the rate in force on each history point, as accounts
 * are, and counts only while it is open and owes something. A paid-off one leaves the history
 * complete, and the report and the home chart keep every month.
 */
describe('net worth history with a loan in another currency', () => {
  const db = useTestDatabase();

  const now = new Date();
  const monthsAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const endOfMonthAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 0)).toISOString().slice(0, 10);

  async function household(em: EntityManager): Promise<Household> {
    const seeded = await seedHousehold(em);
    // The account counts 1000 EUR at every point, so a point's total is never trivially zero.
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 1000, "opening_balance" = 1000, "opening_balance_date" = ? where "account_key" = ?',
      [monthsAgo(48), monthsAgo(48), seeded.account.accountKey],
    );
    return seeded;
  }

  async function paidOffUsdLoan(em: EntityManager, seeded: Household, input: { openedMonthsAgo: number; paidOffMonthsAgo: number }) {
    const usd = await currencyFor(em, 'USD');
    const loan = em.create(Loan, {
      currencyKey: usd,
      includeInNetWorth: true,
      name: 'USD car loan',
      openingBalanceDate: monthsAgo(input.openedMonthsAgo),
      openingPrincipalBalance: 10_000,
      ownerAppuserKey: seeded.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status: LoanStatus.PAID_OFF,
      tenantKey: seeded.tenant,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    em.create(LoanAdjustment, {
      amount: 10_000,
      createdByAppuserKey: seeded.appuser,
      effectiveDate: monthsAgo(input.paidOffMonthsAgo),
      loanKey: loan,
      tenantKey: seeded.tenant,
      type: LoanAdjustmentType.PRINCIPAL_DECREASE,
    }, { partial: true });
    await em.flush();
    return usd;
  }

  it('keeps every point complete with an old paid-off loan and no exchange rate for it', async () => {
    const em = db.em();
    const seeded = await household(em);
    await paidOffUsdLoan(em, seeded, { openedMonthsAgo: 36, paidOffMonthsAgo: 24 });

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });

    expect(history.readiness).toBe('ready');
    for (const point of history.points) expect(point).toMatchObject({ isComplete: true, loansTotal: 0, totalNetWorth: 1000 });
  });

  it('converts the loan at the rate in force on each date while it was open, and counts nothing after it was paid off', async () => {
    const em = db.em();
    const seeded = await household(em);
    const usd = await paidOffUsdLoan(em, seeded, { openedMonthsAgo: 8, paidOffMonthsAgo: 2 });
    em.create(ExchangeRate, { date: monthsAgo(9), fromCurrency: usd, rate: 0.8, toCurrency: seeded.currency }, { partial: true });
    em.create(ExchangeRate, { date: monthsAgo(4), fromCurrency: usd, rate: 0.9, toCurrency: seeded.currency }, { partial: true });
    await em.flush();

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });
    const loansOn = (date: string) => history.points.find((point) => point.date === date)?.loansTotal;

    for (const point of history.points) expect(point.isComplete).toBe(true);
    expect(loansOn(endOfMonthAgo(9))).toBe(0);
    expect(loansOn(endOfMonthAgo(8))).toBe(8000);
    expect(loansOn(endOfMonthAgo(5))).toBe(8000);
    expect(loansOn(endOfMonthAgo(4))).toBe(9000);
    expect(loansOn(endOfMonthAgo(3))).toBe(9000);
    expect(loansOn(endOfMonthAgo(2))).toBe(0);
    expect(history.points.at(-1)).toMatchObject({ loansTotal: 0, totalNetWorth: 1000 });
  });

  it('gives the home chart and the report a row for every month', async () => {
    const em = db.em();
    const seeded = await household(em);
    const usd = await paidOffUsdLoan(em, seeded, { openedMonthsAgo: 8, paidOffMonthsAgo: 2 });
    em.create(ExchangeRate, { date: monthsAgo(9), fromCurrency: usd, rate: 0.8, toCurrency: seeded.currency }, { partial: true });
    await em.flush();

    const { data: rows } = await getNetWorthHistoryReport({ filters: {}, tenant: seeded.tenant, user: seeded.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);

    expect(rows).toHaveLength(12);
    expect(rows.find((row) => row.date.startsWith(monthsAgo(5).toISOString().slice(0, 7)))).toMatchObject({ breakdown: { liabilities: 8000 }, netWorth: -7000 });
  });
});
