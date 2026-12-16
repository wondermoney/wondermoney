import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { singleMemberFilter } from '@service/household/member-attribution';
import { LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { getNetWorthHistoryReport } from '@service/reports/netWorthHistory.service';

import { NetWorthService } from '../net-worth.service';

/*
 * A closed or paid-off loan has no date it was closed. Its history is what was recorded: it counts
 * at its balance from opening through its last recorded repayment or adjustment, and nothing after.
 * One with nothing recorded counts nothing. An active loan counts at its balance from opening on.
 */
describe('net worth history with closed and paid-off loans', () => {
  const db = useTestDatabase();

  const now = new Date();
  const monthsAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const endOfMonthAgo = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 0)).toISOString().slice(0, 10);
  const isoDate = (date: Date) => date.toISOString().slice(0, 10);

  async function household(em: EntityManager): Promise<Household> {
    const seeded = await seedHousehold(em);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 1000, "opening_balance" = 1000, "opening_balance_date" = ? where "account_key" = ?',
      [monthsAgo(48), monthsAgo(48), seeded.account.accountKey],
    );
    return seeded;
  }

  function addLoan(em: EntityManager, seeded: Household, input: { currency: Currency; openedMonthsAgo: number; status: LoanStatus }) {
    return em.create(Loan, {
      currencyKey: input.currency,
      includeInNetWorth: true,
      name: 'Car loan',
      openingBalanceDate: monthsAgo(input.openedMonthsAgo),
      openingPrincipalBalance: 10_000,
      ownerAppuserKey: seeded.appuser,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status: input.status,
      tenantKey: seeded.tenant,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
  }

  async function repay(em: EntityManager, seeded: Household, loan: Loan, input: { amount: number; date: Date }) {
    const transaction = await addTransaction(em, seeded, { amount: -input.amount, appuserCurrencyBalance: 1000, date: input.date, status: 'BOOKED' });
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL,
      feeAmount: 0,
      interestAmount: 0,
      linkedByAppuserKey: seeded.appuser,
      loanKey: loan,
      paymentDate: input.date,
      principalAmount: input.amount,
      tenantKey: seeded.tenant,
      totalPaymentAmount: input.amount,
      transactionKey: transaction,
    }, { partial: true });
    await em.flush();
  }

  it('counts nothing for a loan in another currency marked paid off with nothing recorded, and no rate for it', async () => {
    const em = db.em();
    const seeded = await household(em);
    addLoan(em, seeded, { currency: await currencyFor(em, 'USD'), openedMonthsAgo: 36, status: LoanStatus.PAID_OFF });
    await em.flush();

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });

    for (const point of history.points) expect(point).toMatchObject({ isComplete: true, loansTotal: 0, totalNetWorth: 1000 });
    const { data: rows } = await getNetWorthHistoryReport({ filters: {}, tenant: seeded.tenant, user: seeded.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
    expect(rows).toHaveLength(12);
  });

  it('keeps the payoff curve of a loan repaid with recorded repayments', async () => {
    const em = db.em();
    const seeded = await household(em);
    const loan = addLoan(em, seeded, { currency: seeded.currency, openedMonthsAgo: 8, status: LoanStatus.PAID_OFF });
    await em.flush();
    await repay(em, seeded, loan, { amount: 4000, date: monthsAgo(6) });
    await repay(em, seeded, loan, { amount: 6000, date: monthsAgo(3) });

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });
    const loansOn = (date: string) => history.points.find((point) => point.date === date)?.loansTotal;

    for (const point of history.points) expect(point.isComplete).toBe(true);
    expect(loansOn(endOfMonthAgo(9))).toBe(0);
    expect(loansOn(endOfMonthAgo(7))).toBe(10_000);
    expect(loansOn(endOfMonthAgo(6))).toBe(6000);
    expect(loansOn(endOfMonthAgo(4))).toBe(6000);
    expect(loansOn(isoDate(monthsAgo(3)))).toBe(0);
    expect(loansOn(endOfMonthAgo(1))).toBe(0);
  });

  it('counts a closed loan through its last recorded repayment and nothing after, converted on each date', async () => {
    const em = db.em();
    const seeded = await household(em);
    const usd = await currencyFor(em, 'USD');
    em.create(ExchangeRate, { date: monthsAgo(10), fromCurrency: usd, rate: 0.8, toCurrency: seeded.currency }, { partial: true });
    em.create(ExchangeRate, { date: monthsAgo(5), fromCurrency: usd, rate: 0.9, toCurrency: seeded.currency }, { partial: true });
    const loan = addLoan(em, seeded, { currency: usd, openedMonthsAgo: 8, status: LoanStatus.CLOSED });
    await em.flush();
    await repay(em, seeded, loan, { amount: 4000, date: monthsAgo(4) });

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });
    const loansOn = (date: string) => history.points.find((point) => point.date === date)?.loansTotal;

    for (const point of history.points) expect(point.isComplete).toBe(true);
    expect(loansOn(endOfMonthAgo(7))).toBe(8000);
    expect(loansOn(endOfMonthAgo(5))).toBe(9000);
    expect(loansOn(isoDate(monthsAgo(4)))).toBe(5400);
    expect(loansOn(endOfMonthAgo(4))).toBe(0);
    expect(history.points.at(-1)?.loansTotal).toBe(0);
  });

  it('counts an active loan at its balance from opening on, with nothing recorded', async () => {
    const em = db.em();
    const seeded = await household(em);
    const usd = await currencyFor(em, 'USD');
    em.create(ExchangeRate, { date: monthsAgo(10), fromCurrency: usd, rate: 0.8, toCurrency: seeded.currency }, { partial: true });
    addLoan(em, seeded, { currency: usd, openedMonthsAgo: 8, status: LoanStatus.ACTIVE });
    await em.flush();

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });
    const loansOn = (date: string) => history.points.find((point) => point.date === date)?.loansTotal;

    expect(loansOn(endOfMonthAgo(9))).toBe(0);
    for (const months of [8, 5, 1]) expect(loansOn(endOfMonthAgo(months))).toBe(8000);
    expect(history.points.at(-1)).toMatchObject({ isComplete: true, loansTotal: 8000 });
  });

  it('counts a reopened loan as an active one again, after its last recorded repayment too', async () => {
    const em = db.em();
    const seeded = await household(em);
    const loan = addLoan(em, seeded, { currency: seeded.currency, openedMonthsAgo: 8, status: LoanStatus.CLOSED });
    await em.flush();
    await repay(em, seeded, loan, { amount: 4000, date: monthsAgo(4) });
    loan.status = LoanStatus.ACTIVE;
    await em.flush();

    const history = await new NetWorthService().getNetWorthHistory(seeded.appuser, { months: 12 });
    const loansOn = (date: string) => history.points.find((point) => point.date === date)?.loansTotal;

    expect(loansOn(endOfMonthAgo(5))).toBe(10_000);
    expect(loansOn(endOfMonthAgo(4))).toBe(6000);
    expect(loansOn(endOfMonthAgo(1))).toBe(6000);
    expect(history.points.at(-1)).toMatchObject({ isComplete: true, loansTotal: 6000 });
  });

  it('leaves the viewer\'s closed loan out of another member\'s history', async () => {
    const em = db.em();
    const seeded = await household(em);
    const partner = await addPartner(em, seeded);
    const loan = addLoan(em, seeded, { currency: seeded.currency, openedMonthsAgo: 8, status: LoanStatus.CLOSED });
    await em.flush();
    await repay(em, seeded, loan, { amount: 4000, date: monthsAgo(2) });
    const service = new NetWorthService();

    const theirs = await service.getNetWorthHistory(seeded.appuser, { members: singleMemberFilter(partner.appuserKey), months: 12 });
    const mine = await service.getNetWorthHistory(seeded.appuser, { members: singleMemberFilter(seeded.appuser.appuserKey), months: 12 });

    for (const point of theirs.points) expect(point.loansTotal).toBe(0);
    expect(mine.points.find((point) => point.date === endOfMonthAgo(4))?.loansTotal).toBe(10_000);
  });
});
