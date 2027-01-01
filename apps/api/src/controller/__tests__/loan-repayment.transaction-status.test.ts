import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addMerchant, addTransaction, currencyFor, type Household, seedHousehold, type StatusName } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Loan } from '@entity/Loan';
import { LoanAdjustment } from '@entity/LoanAdjustment';
import { Transaction } from '@entity/Transaction';
import { LoanAdjustmentType, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { linkLoanRepayment, listLoanRepaymentCandidates } from '../loan';

async function call(handler: (req: Request, res: Response) => Promise<unknown>, household: Household, request: { body?: unknown; params: Record<string, string>; query?: Record<string, string> }) {
  const result: { body?: Record<string, unknown>; status?: number } = {};
  const res = mockRes({
    json: (payload: Record<string, unknown>) => { result.body = payload; return res; },
    sendStatus: (status: number) => { result.status = status; return res; },
    status: (status: number) => { result.status = status; return res; },
  });
  await handler(mockReq({ body: request.body ?? {}, headers: {}, params: request.params, query: request.query ?? {}, tenant: household.tenant, user: household.appuser }), res);
  return result;
}

/* A rejected or cancelled payment (EXPIRED) never repaid anything, so it is no repayment candidate. */
describe('loan repayments and transaction status', () => {
  const db = useTestDatabase();

  async function seedLoanAndPayments(regularPaymentAmount?: number) {
    const em = db.em();
    const household = await seedHousehold(em);
    const loan = em.create(Loan, { currencyKey: household.currency, name: 'Car', openingBalanceDate: new Date('2026-01-01'), openingPrincipalBalance: 5000, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, regularPaymentAmount, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.AUTO_LOAN }, { partial: true });
    await em.flush();
    const keys = {} as Record<'none' | StatusName, number>;
    for (const [index, status] of (['BOOKED', 'PENDING', 'EXPIRED', null] as const).entries()) {
      keys[status ?? 'none'] = (await addTransaction(em, household, { amount: -200, date: new Date(Date.UTC(2026, 6, 1 + index)), status })).transactionKey;
    }
    return { household, keys, loan };
  }

  it('offers eligible payments with their account and currency, excluding expired ones', async () => {
    const { household, keys, loan } = await seedLoanAndPayments(200);

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) } });

    const offered = (body?.['candidates'] as { transaction: { transactionKey: number } }[]).map((candidate) => candidate.transaction.transactionKey);
    expect(offered.sort()).toEqual([keys.BOOKED, keys.PENDING, keys.none].sort());
    expect(body?.['candidates']).toEqual(expect.arrayContaining([
      expect.objectContaining({
        confidence: 'MEDIUM',
        transaction: expect.objectContaining({
          accountName: household.account.accountName,
          currencyCode: household.currency.code,
          transactionKey: keys.BOOKED,
        }),
      }),
    ]));
  });

  it('offers a payment on an account stored with a blank name with no account name', async () => {
    const { household, loan } = await seedLoanAndPayments();
    const blank = await addAccount(db.em(), household, { name: '   ' });
    const payment = await addTransaction(db.em(), household, { account: blank, amount: -200, date: new Date(Date.UTC(2026, 6, 10)), status: 'BOOKED' });

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) } });

    const offered = (body?.['candidates'] as { transaction: { accountName: null | string; transactionKey: number } }[]).find((candidate) => candidate.transaction.transactionKey === payment.transactionKey);
    expect(offered?.transaction.accountName).toBeNull();
  });

  it('uses the stated monthly payment as amount evidence for candidates in the loan currency', async () => {
    const { household, keys, loan } = await seedLoanAndPayments(200);
    const unrelated = await addTransaction(db.em(), household, { amount: -875, date: new Date('2026-07-12T00:00:00Z'), status: 'BOOKED' });

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) } });

    expect(body?.['candidates']).toEqual(expect.arrayContaining([
      expect.objectContaining({ confidence: 'MEDIUM', reasons: ['amount_match'], transaction: expect.objectContaining({ transactionKey: keys.BOOKED }) }),
      expect.objectContaining({ confidence: 'LOW', reasons: ['amount_mismatch'], transaction: expect.objectContaining({ transactionKey: unrelated.transactionKey }) }),
    ]));
  });

  it('keeps amount evidence neutral when the loan has no stated payment', async () => {
    const { household, keys, loan } = await seedLoanAndPayments();

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) } });

    expect(body?.['candidates']).toContainEqual(expect.objectContaining({
      candidateScore: 0,
      confidence: 'LOW',
      reasons: [],
      transaction: expect.objectContaining({ transactionKey: keys.BOOKED }),
    }));
  });

  it('uses the settlement currency when displaying and comparing a payment amount', async () => {
    const { household, loan } = await seedLoanAndPayments(200);
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    const dollarAccount = await addAccount(em, household, { currency: usd });
    const date = new Date('2026-07-12');
    const dollarPayment = await addTransaction(em, household, { amount: -200, currency: usd, date, status: 'BOOKED' });
    const euroPayment = await addTransaction(em, household, { account: dollarAccount, amount: -200, date, status: 'BOOKED' });

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) }, query: { includeUnpriced: 'true' } });

    expect(body?.['candidates']).toEqual(expect.arrayContaining([
      expect.objectContaining({ candidateScore: 0, confidence: 'LOW', reasons: [], transaction: expect.objectContaining({ currencyCode: 'USD', transactionKey: dollarPayment.transactionKey }) }),
      expect.objectContaining({ candidateScore: 60, confidence: 'MEDIUM', reasons: ['amount_match'], transaction: expect.objectContaining({ currencyCode: 'EUR', transactionKey: euroPayment.transactionKey }) }),
    ]));
  });

  it('searches descriptions and merchant names with literal, case-insensitive terms', async () => {
    const { household, loan } = await seedLoanAndPayments();
    const em = db.em();
    const merchant = await addMerchant(em, household, 'Bank% Loan');
    const date = new Date('2026-07-12');
    const named = await addTransaction(em, household, { amount: -200, date, status: 'BOOKED' });
    const paid = await addTransaction(em, household, { amount: -200, date, merchant, status: 'BOOKED' });
    const unrelated = await addTransaction(em, household, { amount: -200, date, status: 'BOOKED' });
    const expired = await addTransaction(em, household, { amount: -200, date, status: 'EXPIRED' });
    await em.nativeUpdate(Transaction, { transactionKey: named.transactionKey }, { description: 'Market_loan\\Sep' });
    await em.nativeUpdate(Transaction, { transactionKey: paid.transactionKey }, { description: 'Direct debit' });
    await em.nativeUpdate(Transaction, { transactionKey: unrelated.transactionKey }, { description: 'MarketXloan and Bank fees' });
    await em.nativeUpdate(Transaction, { transactionKey: expired.transactionKey }, { description: 'Market_loan' });
    const matchingKeys = async (search: string) => {
      const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) }, query: { search } });
      return (body?.['candidates'] as { transaction: { transactionKey: number } }[]).map(({ transaction }) => transaction.transactionKey);
    };

    expect(await matchingKeys(' MARKET_ ')).toEqual([named.transactionKey]);
    expect(await matchingKeys('bank%')).toEqual([paid.transactionKey]);
    expect(await matchingKeys('\\SEP')).toEqual([named.transactionKey]);
    expect(await matchingKeys('no transaction has this text')).toEqual([]);
  });

  it('refuses to link an expired payment as a repayment', async () => {
    const { household, keys, loan } = await seedLoanAndPayments();

    const result = await call(linkLoanRepayment, household, { body: { feeAmount: 0, interestAmount: 0, principalAmount: 200, totalPaymentAmount: 200 }, params: { loanId: String(loan.loanKey) }, query: { transactionKey: String(keys.EXPIRED) } });

    expect(result.status).toBe(404);
  });

  it('estimates each repayment using the loan balance on its payment date', async () => {
    const { household, keys, loan } = await seedLoanAndPayments();
    const em = db.em();
    await em.nativeUpdate(Loan, { loanKey: loan.loanKey }, { annualInterestRateBps: 1200 });
    em.create(LoanAdjustment, {
      amount: 1000,
      createdByAppuserKey: household.appuser,
      effectiveDate: new Date('2026-07-02'),
      loanKey: loan,
      tenantKey: household.tenant,
      type: LoanAdjustmentType.BALANCE_CORRECTION,
    }, { partial: true });
    await em.flush();

    const { body } = await call(listLoanRepaymentCandidates, household, { params: { loanId: String(loan.loanKey) } });

    expect(body?.['candidates']).toEqual(expect.arrayContaining([
      expect.objectContaining({
        outstandingPrincipal: 5000,
        suggestedAllocation: expect.objectContaining({ interestAmount: 50, principalAmount: 150 }),
        transaction: expect.objectContaining({ transactionKey: keys.BOOKED }),
      }),
      expect.objectContaining({
        outstandingPrincipal: 1000,
        suggestedAllocation: expect.objectContaining({ interestAmount: 10, principalAmount: 190 }),
        transaction: expect.objectContaining({ transactionKey: keys.PENDING }),
      }),
    ]));
  });
});
