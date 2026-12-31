import { describe, expect, it } from 'vitest';

import { loanTerm, monthsUntil } from '../lib/loan-term';

const now = new Date('2026-11-05T10:00:00.000Z');
// EUR 742.18 a month at 3.6% takes 382 months to clear EUR 168,382.33, but the contract
// matures on 2052-01-01, 302 months away.
const mortgage = { status: 'ACTIVE', maturityDate: '2052-01-01T00:00:00.000Z', termMonths: 360, remainingTermMonthsEstimated: 382 };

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

describe('loanTerm', () => {
  it('shows the contract term and flags a payoff estimate that runs past it', () => {
    expect(loanTerm(mortgage, now)).toEqual({ remainingTerm: { months: 302, basis: 'contract' }, payoffBeyondContractMonths: 382 });
  });

  it('does not flag an estimate that clears the loan by maturity', () => {
    for (const remainingTermMonthsEstimated of [290, 302])
      expect(loanTerm({ ...mortgage, remainingTermMonthsEstimated }, now)).toEqual({ remainingTerm: { months: 302, basis: 'contract' }, payoffBeyondContractMonths: null });
  });

  it('uses the estimate without a maturity date, unless it exceeds the original term', () => {
    const undated = { ...mortgage, maturityDate: null };
    expect(loanTerm({ ...undated, remainingTermMonthsEstimated: 300 }, now)).toEqual({ remainingTerm: { months: 300, basis: 'estimate' }, payoffBeyondContractMonths: null });
    expect(loanTerm(undated, now)).toEqual({ remainingTerm: null, payoffBeyondContractMonths: 382 });
    expect(loanTerm({ ...undated, termMonths: null }, now)).toEqual({ remainingTerm: { months: 382, basis: 'estimate' }, payoffBeyondContractMonths: null });
  });

  it('says nothing about a loan with no maturity date and no estimate', () => {
    expect(loanTerm({ status: 'ACTIVE' }, now)).toEqual({ remainingTerm: null, payoffBeyondContractMonths: null });
  });

  it('shows zero months left after a loan is paid off early', () => {
    expect(loanTerm({ ...mortgage, status: 'PAID_OFF' }, now)).toEqual({ remainingTerm: { months: 0, basis: 'estimate' }, payoffBeyondContractMonths: null });
  });
});
