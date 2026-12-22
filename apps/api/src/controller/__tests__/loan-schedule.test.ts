import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import loanRoutes from '@route/loan';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/*
 * A loan belongs to one household, and its schedule is the contract's rows.
 * Another household asking for it gets the same 404 as for a loan that does
 * not exist; a linked repayment marks the row whose period contains it.
 */
describe('GET /v1/loan/:loanId/schedule', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/loan', loanRoutes);

  it.each([LoanAmortizationMethod.FRENCH, LoanAmortizationMethod.CONSTANT_PRINCIPAL])('keeps the payment day after a clipped first instalment for %s', async (amortizationMethod) => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household, { amortizationMethod, firstPaymentDate: day('2026-02-28'), paymentDayOfMonth: 31 });
    const response = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`).expect(200);

    expect(response.body.schedule.rows.map(({ date }: { date: string }) => date.slice(0, 10))).toEqual([
      '2026-02-28', '2026-03-31', '2026-04-30',
    ]);
  });

  async function addLoan(
    household: Household,
    overrides: Partial<{
      amortizationMethod: LoanAmortizationMethod;
      annualInterestRateBps: number;
      firstPaymentDate: Date;
      openingPrincipalBalance: number;
      originalPrincipal: number;
      paymentDayOfMonth: number;
      termMonths: number;
    }> = {},
  ) {
    const em = db.em();
    const loan = em.create(Loan, {
      amortizationMethod: overrides.amortizationMethod ?? LoanAmortizationMethod.FRENCH,
      annualInterestRateBps: 'annualInterestRateBps' in overrides ? overrides.annualInterestRateBps : 0,
      currencyKey: household.currency,
      firstPaymentDate: overrides.firstPaymentDate ?? day('2026-01-15'),
      name: 'Car loan',
      openingBalanceDate: day('2026-01-01'),
      openingPrincipalBalance: overrides.openingPrincipalBalance ?? 1_000,
      originalPrincipal: overrides.originalPrincipal,
      ownerAppuserKey: household.appuser,
      paymentDayOfMonth: overrides.paymentDayOfMonth,
      paymentFrequency: LoanPaymentFrequency.MONTHLY,
      rateType: LoanRateType.FIXED,
      status: LoanStatus.ACTIVE,
      tenantKey: household.tenant,
      termMonths: 'termMonths' in overrides ? overrides.termMonths : 3,
      type: LoanType.AUTO_LOAN,
    }, { partial: true });
    await em.flush();
    return loan;
  }

  it("returns 404 for another household's loan", async () => {
    const ours = await seedHousehold(db.em());
    const theirs = await seedHousehold(db.em());
    const theirLoan = await addLoan(theirs);

    const response = await http.as(ours.appuser).get(`/v1/loan/${theirLoan.loanKey}/schedule`);

    expect(response.status).toBe(404);
  });

  it('builds a schedule and payoff projection from a dated rate that covers the first accrual period', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household, { annualInterestRateBps: undefined, firstPaymentDate: day('2026-02-15') });
    const client = http.as(household.appuser);
    await client.post(`/v1/loan/${loan.loanKey}/rate-periods`).send({ annualInterestRateBps: 1200, effectiveDate: '2026-01-15' }).expect(201);
    const schedule = await client.get(`/v1/loan/${loan.loanKey}/schedule`).expect(200);
    expect(schedule.body.schedule.rows[0]).toMatchObject({ interest: 10 });
    const projection = await client.get(`/v1/loan/${loan.loanKey}/projection`).expect(200);
    expect(projection.body.projection.paysOff).toBe(true);
  });

  it('does not backdate a rate that starts after the first accrual period begins', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household, { annualInterestRateBps: undefined, firstPaymentDate: day('2026-02-15') });
    const client = http.as(household.appuser);
    await client.post(`/v1/loan/${loan.loanKey}/rate-periods`).send({ annualInterestRateBps: 1200, effectiveDate: '2026-01-16' }).expect(201);
    for (const resource of ['schedule', 'projection']) {
      const response = await client.get(`/v1/loan/${loan.loanKey}/${resource}`).expect(422);
      expect(response.body.details).toMatchObject({ reason: 'MISSING_INTEREST_RATE' });
    }
  });

  it('returns the contract rows and totals for the household\'s own loan', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household);

    const response = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`);

    expect(response.status).toBe(200);
    expect(response.body.schedule).toMatchObject({
      totalInterest: 0,
      totalPaid: 1_000,
    });
    expect(response.body.schedule.rows).toHaveLength(3);
    expect(response.body.schedule.rows[0]).toMatchObject({
      date: '2026-01-15T00:00:00.000Z',
      endingBalance: 666.67,
      interest: 0,
      number: 1,
      paid: false,
      payment: 333.33,
      principal: 333.33,
    });
    expect(response.body.schedule.rows[2]).toMatchObject({
      endingBalance: 0,
      number: 3,
      payment: 333.34,
      principal: 333.34,
    });
  });

  it('marks the row whose period contains a linked repayment', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household);
    const em = db.em();
    const transaction = await addTransaction(em, household, { amount: -333.33, date: day('2026-01-20'), status: 'BOOKED' });
    em.create(LoanRepaymentLink, {
      allocationSource: LoanAllocationSource.MANUAL,
      feeAmount: 0,
      interestAmount: 0,
      linkedByAppuserKey: household.appuser,
      loanKey: loan,
      paymentDate: day('2026-01-20'),
      principalAmount: 333.33,
      tenantKey: household.tenant,
      totalPaymentAmount: 333.33,
      transactionKey: transaction,
    }, { partial: true });
    await em.flush();

    const response = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`);

    expect(response.status).toBe(200);
    expect(response.body.schedule.rows.map((row: { paid: boolean }) => row.paid)).toEqual([true, false, false]);

    await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { settlementAmount: -100 });
    const afterSettlement = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`).expect(200);
    expect(afterSettlement.body.schedule.rows.map((row: { paid: boolean }) => row.paid)).toEqual([false, false, false]);
  });

  it('preserves the contractual day when the last instalment falls in a short month', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const loan = await addLoan(household, { firstPaymentDate: day('2026-01-31'), termMonths: 2 });
    const transaction = await addTransaction(em, household, { amount: -500, date: day('2026-03-30'), status: 'BOOKED' });
    const api = http.as(household.appuser);
    const path = `/v1/loan/${loan.loanKey}`;
    await api.post(`${path}/repayments/link?transactionKey=${transaction.transactionKey}`)
      .send({ feeAmount: 0, interestAmount: 0, principalAmount: 500, totalPaymentAmount: 500 })
      .expect(201);

    const response = await api.get(`${path}/schedule`).expect(200);
    expect(response.body.schedule.rows.map((row: { paid: boolean }) => row.paid)).toEqual([false, true]);
  });

  it('returns 422 with a reason when the loan lacks the rate a schedule needs', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household, { annualInterestRateBps: undefined });

    const response = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'loan_schedule_unavailable',
      details: { reason: 'MISSING_INTEREST_RATE' },
    });
  });

  it('returns 422 when the loan lacks a term', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household, { termMonths: undefined });

    const response = await http.as(household.appuser).get(`/v1/loan/${loan.loanKey}/schedule`);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'loan_schedule_unavailable', details: { reason: 'MISSING_TERM' } });
  });

  it('rejects creating or updating a loan with termMonths above 1200', async () => {
    const household = await seedHousehold(db.em());
    const loan = await addLoan(household);

    const createResponse = await http.as(household.appuser).post('/v1/loan').send({
      annualInterestRateBps: 500,
      currencyKey: household.currency.currencyKey,
      name: 'Oversized loan',
      openingBalanceDate: '2026-01-01',
      openingPrincipalBalance: 10_000,
      termMonths: 1_000_000,
      type: 'OTHER',
    });
    expect(createResponse.status).toBe(400);

    const updateResponse = await http.as(household.appuser).patch(`/v1/loan/${loan.loanKey}`).send({
      termMonths: 1_201,
    });
    expect(updateResponse.status).toBe(400);
  });

  it('returns 422 instead of hanging or 500ing when a stored loan has an out-of-range term or horizon', async () => {
    const household = await seedHousehold(db.em());
    const oversized = await addLoan(household, { annualInterestRateBps: 500, termMonths: 1_000_000 });
    const zeroTerm = await addLoan(household, { termMonths: 0 });
    const pastHorizon = await addLoan(household, { firstPaymentDate: day('2150-01-15'), termMonths: 1_200 });

    const oversizedRes = await http.as(household.appuser).get(`/v1/loan/${oversized.loanKey}/schedule`);
    expect(oversizedRes.status).toBe(422);
    expect(oversizedRes.body).toMatchObject({ code: 'loan_schedule_unavailable', details: { reason: 'TERM_OUT_OF_RANGE' } });

    const zeroRes = await http.as(household.appuser).get(`/v1/loan/${zeroTerm.loanKey}/schedule`);
    expect(zeroRes.status).toBe(422);
    expect(zeroRes.body).toMatchObject({ code: 'loan_schedule_unavailable', details: { reason: 'TERM_OUT_OF_RANGE' } });

    const horizonRes = await http.as(household.appuser).get(`/v1/loan/${pastHorizon.loanKey}/schedule`);
    expect(horizonRes.status).toBe(422);
    expect(horizonRes.body).toMatchObject({ code: 'loan_schedule_unavailable', details: { reason: 'TERM_OUT_OF_RANGE' } });
  });
});
