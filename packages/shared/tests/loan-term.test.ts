import { describe, expect, it } from 'vitest';

import { loanMaturityDate, loanTerm, type LoanProjectionState, type LoanTermInput, monthsUntil } from '../lib/loan-term';

const now = new Date('2026-11-05T10:00:00.000Z');
// EUR 742.18 a month at 3.6% takes 382 months to clear EUR 168,382.33, but the contract
// matures on 2052-01-01, 302 months away.
const mortgage = { status: 'ACTIVE', openingBalanceDate: '2022-01-01', maturityDate: '2052-01-01T00:00:00.000Z', termMonths: 360, remainingTermMonthsEstimated: 382, outstandingPrincipal: 168_382.33, regularPaymentAmount: 742.18, annualInterestRateBps: 360 };

describe('loanMaturityDate', () => {
  it('counts whole months from the start and clamps to the last calendar day', () => {
    expect(loanMaturityDate('2028-01-31', 1)).toBe('2028-02-29');
    expect(loanMaturityDate('2026-01-31T00:00:00.000Z', 1)).toBe('2026-02-28');
    expect(loanMaturityDate('2026-11-15', 3)).toBe('2027-02-15');
  });

  it('omits a maturity while the opening date or term is incomplete', () => {
    for (const term of [undefined, null, 0, -1, 1.5, 1201]) expect(loanMaturityDate('2026-02-28', term)).toBeUndefined();
    for (const date of ['', '2026-02-29', '2026-02', 'soon']) expect(loanMaturityDate(date, 1)).toBeUndefined();
  });
});

describe('monthsUntil', () => {
  it('counts the payments left to maturity, never fewer than none', () => {
    expect(monthsUntil('2052-01-01T00:00:00.000Z', now)).toBe(302);
    expect(monthsUntil('2026-12-05', now)).toBe(1);
    expect(monthsUntil('2026-12-06', now)).toBe(2);
    expect(monthsUntil('2020-01-01', now)).toBe(0);
  });

  it('is null for a date that cannot be read', () => {
    expect(monthsUntil('soon', now)).toBeNull();
  });
});

const beyond = (loan: Partial<LoanTermInput>, projection: LoanProjectionState = 'unavailable') =>
  loanTerm({ ...mortgage, ...loan }, projection, now).payoffBeyondContractMonths;

describe('loanTerm', () => {
  it('shows the contract term and flags a payoff estimate that runs past it', () => {
    expect(loanTerm(mortgage, 'unavailable', now)).toEqual({
      remainingTerm: { months: 302, basis: 'contract' },
      payoffBeyondContractMonths: 382,
      paymentBelowInterest: false,
    });
    expect(beyond({ remainingTermMonthsEstimated: 290 })).toBeNull();
  });

  // Rounding of the instalment adds a month to a healthy loan; a payment not linked yet, another.
  it.each([
    [0, null],
    [1, null],
    [2, null],
    [3, 305],
  ])('with an estimate %i months past the contract, warns of %s', (late, months) => {
    expect(beyond({ remainingTermMonthsEstimated: 302 + late })).toBe(months);
  });

  it('counts the term from the opening date when the loan has no maturity date', () => {
    // Created on the phone, which stores no maturity: 60 of its 360 months have passed.
    const undated = { ...mortgage, maturityDate: null, openingBalanceDate: '2021-12-10T00:00:00.000Z', remainingTermMonthsEstimated: 326 };
    const december = new Date('2026-12-31T10:00:00.000Z');
    expect(loanTerm(undated, 'unavailable', december)).toMatchObject({ remainingTerm: { months: 300, basis: 'contract' }, payoffBeyondContractMonths: 326 });
    expect(loanTerm({ ...undated, remainingTermMonthsEstimated: 302 }, 'unavailable', december)).toMatchObject({ remainingTerm: { months: 300, basis: 'contract' }, payoffBeyondContractMonths: null });
  });

  it('ends a term that began on the 31st on the last day of a shorter month', () => {
    // 31 January 2026 and 13 months: 28 February 2027, as the API's schedule has it.
    const loan = { ...mortgage, maturityDate: null, openingBalanceDate: '2026-01-31', termMonths: 13 };
    expect(loanTerm(loan, 'unavailable', new Date('2027-02-01T00:00:00.000Z')).remainingTerm).toEqual({ months: 1, basis: 'contract' });
    expect(loanTerm(loan, 'unavailable', new Date('2027-02-28T00:00:00.000Z')).remainingTerm).toEqual({ months: 0, basis: 'contract' });
  });

  it('uses the estimate, and has nothing to compare it with, without a maturity date or a term', () => {
    expect(loanTerm({ ...mortgage, maturityDate: null, termMonths: null }, 'unavailable', now)).toEqual({
      remainingTerm: { months: 382, basis: 'estimate' },
      payoffBeyondContractMonths: null,
      paymentBelowInterest: false,
    });
    expect(loanTerm({ status: 'ACTIVE' }, 'unavailable', now)).toEqual({ remainingTerm: null, payoffBeyondContractMonths: null, paymentBelowInterest: false });
  });

  it('says when the payment does not cover the interest', () => {
    // EUR 463.96 against EUR 463.96(5) of monthly interest; one cent more clears it in 3488 months.
    const loan = { ...mortgage, outstandingPrincipal: 142_030, annualInterestRateBps: 392, regularPaymentAmount: 463.96, remainingTermMonthsEstimated: null };
    const below = (extra: Partial<LoanTermInput>, projection: LoanProjectionState = 'unavailable') => loanTerm({ ...loan, ...extra }, projection, now).paymentBelowInterest;
    expect(below({})).toBe(true);
    expect(below({}, { aheadOrBehindMonths: null })).toBe(true);
    expect(loanTerm({ ...loan, regularPaymentAmount: 463.97, remainingTermMonthsEstimated: 3488 }, 'unavailable', now)).toMatchObject({ payoffBeyondContractMonths: 3488, paymentBelowInterest: false });
    // Without one of the figures nothing is known about the payment.
    for (const missing of [{ regularPaymentAmount: null }, { regularPaymentAmount: 0 }, { annualInterestRateBps: null }, { outstandingPrincipal: 0 }])
      expect(below(missing)).toBe(false);
    expect(below({ status: 'CLOSED' })).toBe(false);
    expect(below({}, 'loading')).toBe(false);
  });

  it('warns only about an active loan', () => {
    expect(loanTerm({ ...mortgage, status: 'CLOSED' }, 'unavailable', now)).toEqual({
      remainingTerm: { months: 302, basis: 'contract' },
      payoffBeyondContractMonths: null,
      paymentBelowInterest: false,
    });
    expect(loanTerm({ ...mortgage, status: 'PAID_OFF' }, 'unavailable', now)).toEqual({
      remainingTerm: { months: 0, basis: 'estimate' },
      payoffBeyondContractMonths: null,
      paymentBelowInterest: false,
    });
  });

  it('waits for the projection, which knows the rate changes ahead, and lets it withdraw the warning', () => {
    expect(beyond({}, 'loading')).toBeNull();
    expect(beyond({}, { aheadOrBehindMonths: 0 })).toBeNull();
    expect(beyond({}, { aheadOrBehindMonths: -2 })).toBeNull();
    expect(beyond({}, { aheadOrBehindMonths: -3 })).toBe(382);
    expect(beyond({}, { aheadOrBehindMonths: null })).toBe(382);
    const belowInterest = { ...mortgage, regularPaymentAmount: 400, remainingTermMonthsEstimated: null };
    expect(loanTerm(belowInterest, { aheadOrBehindMonths: 0 }, now).paymentBelowInterest).toBe(false);
  });
});
