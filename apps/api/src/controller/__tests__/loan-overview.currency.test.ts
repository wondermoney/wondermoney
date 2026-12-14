import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { LoanAllocationSource, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { getLoanOverview } from '../loan';

const DAY = 24 * 60 * 60 * 1000;

/*
 * The loan overview totals the user's loans in the user's currency: a loan in another currency is
 * converted at the latest rate published on or before today, and one with no rate is left out and
 * counted.
 */
describe('loan overview currencies', () => {
  const db = useTestDatabase();

  async function overview(household: Household) {
    let body: Record<string, unknown> | undefined;
    const res = { json: (payload: Record<string, unknown>) => { body = payload; return res; } } as unknown as Response;
    await getLoanOverview({ headers: {}, params: {}, query: {}, user: household.appuser } as unknown as Request, res);
    return body?.['overview'];
  }

  async function seed(withRates = true) {
    const em = db.em();
    const household = await seedHousehold(em);
    const currency = async (code: string, num: string) => (await em.findOne(Currency, { code })) ?? em.create(Currency, { code, num }, { partial: true });
    const gbp = await currency('GBP', '826');
    const usd = await currency('USD', '840');
    const loan = (name: string, loanCurrency: Currency, principal: number, payment: number, includeInNetWorth = true) =>
      em.create(Loan, { currencyKey: loanCurrency, includeInNetWorth, name, openingBalanceDate: new Date('2026-01-01'), openingPrincipalBalance: principal, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, regularPaymentAmount: payment, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    const rate = (from: Currency, to: Currency, value: number, date: Date) => em.create(ExchangeRate, { date, fromCurrency: from, rate: value, toCurrency: to }, { partial: true });
    const now = Date.now();
    if (withRates) {
      rate(gbp, household.currency, 1.1, new Date(now - 30 * DAY));
      rate(gbp, household.currency, 1.15, new Date(now - 2 * DAY));
      // Published for a later day: not a rate for today.
      rate(gbp, household.currency, 2, new Date(now + 5 * DAY));
    }
    await em.flush();
    return { em, gbp, household, loan, usd };
  }

  it('converts a loan in another currency at the latest rate before summing', async () => {
    const { em, gbp, household, loan } = await seed();
    loan('Car', household.currency, 10_000, 300);
    loan('UK card', gbp, 2_000, 100);
    await em.flush();

    await expect(overview(household)).resolves.toMatchObject({ currency: 'EUR', monthlyRepaymentTotal: 415, netWorthImpact: -12_300, totalOutstandingDebt: 12_300, unconvertedLoanCount: 0 });
  });

  it('leaves out and counts a loan whose currency has no rate', async () => {
    const { em, household, loan, usd } = await seed();
    loan('Car', household.currency, 10_000, 300);
    loan('US loan', usd, 5_000, 200);
    await em.flush();

    await expect(overview(household)).resolves.toMatchObject({ currency: 'EUR', monthlyRepaymentTotal: 300, netWorthImpact: -10_000, totalOutstandingDebt: 10_000, unconvertedLoanCount: 1 });
  });

  it('converts interest and fees at the effective payment date before summing', async () => {
    const { em, gbp, household, loan } = await seed(false);
    const foreign = loan('UK loan', gbp, 2_000, 100);
    const now = new Date();
    const posted = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    em.create(ExchangeRate, { date: posted, fromCurrency: gbp, rate: 1.25, toCurrency: household.currency }, { partial: true });
    em.create(ExchangeRate, { date: new Date(posted.getTime() - DAY), fromCurrency: gbp, rate: 2, toCurrency: household.currency }, { partial: true });
    await em.flush();
    const transaction = await addTransaction(em, household, { amount: -125, date: posted, status: 'BOOKED' });
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL,
      feeAmount: 2,
      interestAmount: 8,
      linkedByAppuserKey: household.appuser,
      loanKey: foreign,
      paymentDate: new Date(posted.getTime() - DAY),
      principalAmount: 90,
      tenantKey: household.tenant,
      totalPaymentAmount: 100,
      transactionKey: transaction,
    }, { partial: true });
    await em.flush();

    await expect(overview(household)).resolves.toMatchObject({ interestFeesThisMonth: 12.5, repaymentsNeedingReviewCount: 0 });
  });

  it('keeps a converted loan left out of net worth out of the net-worth impact only', async () => {
    const { em, gbp, household, loan } = await seed();
    loan('Car', household.currency, 10_000, 300);
    loan('UK card', gbp, 2_000, 100, false);
    await em.flush();

    await expect(overview(household)).resolves.toMatchObject({ monthlyRepaymentTotal: 415, netWorthImpact: -10_000, totalOutstandingDebt: 12_300 });
  });

  it('excludes closed and paid-off loans from overview totals', async () => {
    const { em, household, loan } = await seed();
    loan('Active car', household.currency, 10_000, 300);
    const closed = loan('Closed loan', household.currency, 5_000, 200);
    closed.status = LoanStatus.CLOSED;
    const paidOff = loan('Paid off loan', household.currency, 8_000, 250);
    paidOff.status = LoanStatus.PAID_OFF;
    await em.flush();

    await expect(overview(household)).resolves.toMatchObject({
      monthlyRepaymentTotal: 300,
      netWorthImpact: -10_000,
      totalOutstandingDebt: 10_000,
      unconvertedLoanCount: 0,
    });
  });
});
