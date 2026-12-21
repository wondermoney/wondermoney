import { describe, expect, it, vi } from 'vitest';

vi.mock('../../app.js', () => ({ DI: { em: {} } }));

import { assertAllocationWithinTransactionAmount, assertPrincipalWithinOutstanding, buildLoanUpdatePatch, validateMergedLoanUpdate } from '@controller/loan';
import type { Loan } from '@entity/Loan';

import { createLoanRatePeriodSchema, createLoanSchema, linkLoanRepaymentSchema, repaymentCandidatesSchema, updateLoanSchema } from '../loan';

describe('loan validators', () => {
  it('creates valid data', () => {
    const result = createLoanSchema.parse({
      body: {
        currencyKey: '1',
        name: 'Mortgage',
        openingBalanceDate: '2026-01-01',
        openingPrincipalBalance: '100000',
        originalPrincipal: '120000',
        rateType: 'FIXED',
        type: 'MORTGAGE',
      },
    });

    expect(result.body.includeInNetWorth).toBe(true);
  });

  it.each(['yes', '0', ''])('rejects ambiguous includeInNetWorth text %j', (includeInNetWorth) => {
    expect(updateLoanSchema.safeParse({ body: { includeInNetWorth }, params: { loanId: 1 } }).success).toBe(false);
    expect(updateLoanSchema.parse({ body: { includeInNetWorth: 'FALSE' }, params: { loanId: 1 } }).body.includeInNetWorth).toBe(false);
  });

  it('compares opening and maturity dates as stored calendar days', () => {
    const result = updateLoanSchema.safeParse({
      body: { maturityDate: '2026-01-01T23:00:00Z', openingBalanceDate: '2026-01-01T01:00:00Z' },
      params: { loanId: 1 },
    });

    expect(result.success).toBe(false);
  });

  it('rejects originalPrincipal lower than openingPrincipalBalance', () => {
    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          name: 'Loan',
          openingBalanceDate: '2026-01-01',
          openingPrincipalBalance: '100000',
          originalPrincipal: '90000',
          type: 'OTHER',
        },
      }),
    ).toThrow();
  });

  it('rejects invalid annualInterestRateBps', () => {
    expect(() =>
      createLoanSchema.parse({
        body: {
          annualInterestRateBps: '10001',
          currencyKey: '1',
          name: 'Loan',
          openingBalanceDate: '2026-01-01',
          openingPrincipalBalance: '100000',
          type: 'OTHER',
        },
      }),
    ).toThrow();
  });

  it('rejects maturityDate before or equal openingBalanceDate', () => {
    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          maturityDate: '2026-01-01',
          name: 'Loan',
          openingBalanceDate: '2026-01-01',
          openingPrincipalBalance: '100000',
          type: 'OTHER',
        },
      }),
    ).toThrow();
  });

  it('caps termMonths at 1200 on create and update', () => {
    const valid = createLoanSchema.parse({
      body: {
        currencyKey: '1',
        name: 'Century Loan',
        openingBalanceDate: '2026-01-01',
        openingPrincipalBalance: '100000',
        termMonths: 1200,
        type: 'MORTGAGE',
      },
    });
    expect(valid.body.termMonths).toBe(1200);

    for (const termMonths of [0, -1, 1201, 1_000_000, 1e9, Number.MAX_SAFE_INTEGER]) {
      expect(() =>
        createLoanSchema.parse({
          body: {
            currencyKey: '1',
            name: 'Unbounded Loan',
            openingBalanceDate: '2026-01-01',
            openingPrincipalBalance: '100000',
            termMonths,
            type: 'MORTGAGE',
          },
        }),
      ).toThrow();

      expect(() =>
        updateLoanSchema.parse({
          body: { termMonths },
          params: { loanId: '1' },
        }),
      ).toThrow();
    }
  });

  it('rejects firstPaymentDate or schedule horizon outside sane year bounds', () => {
    // Valid: 2100-02-01 + 1199 months = 2200-01-01
    expect(
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          firstPaymentDate: '2100-02-01',
          name: 'Long Future Loan',
          openingBalanceDate: '2100-01-01',
          openingPrincipalBalance: '100000',
          termMonths: 1200,
          type: 'MORTGAGE',
        },
      }).body.termMonths,
    ).toBe(1200);

    // Invalid: runs past 2200
    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          firstPaymentDate: '2150-01-01',
          name: 'Past Horizon Loan',
          openingBalanceDate: '2149-12-01',
          openingPrincipalBalance: '100000',
          termMonths: 1200,
          type: 'MORTGAGE',
        },
      }),
    ).toThrow();

    // Invalid: derived firstPaymentDate from openingBalanceDate runs past 2200
    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          name: 'Derived Past Horizon Loan',
          openingBalanceDate: '2150-01-01',
          openingPrincipalBalance: '100000',
          termMonths: 1200,
          type: 'MORTGAGE',
        },
      }),
    ).toThrow();

    // Invalid: extreme year
    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          firstPaymentDate: '2201-01-01',
          name: 'Far Future Loan',
          openingBalanceDate: '2026-01-01',
          openingPrincipalBalance: '100000',
          type: 'MORTGAGE',
        },
      }),
    ).toThrow();

    expect(() =>
      createLoanSchema.parse({
        body: {
          currencyKey: '1',
          firstPaymentDate: '1899-12-31',
          name: 'Pre-1900 Loan',
          openingBalanceDate: '2026-01-01',
          openingPrincipalBalance: '100000',
          type: 'MORTGAGE',
        },
      }),
    ).toThrow();
  });

  it('rejects merged partial updates whose schedule runs past the horizon', () => {
    const loan = {
      firstPaymentDate: new Date('2150-01-01T00:00:00.000Z'),
      openingBalanceDate: new Date('2149-12-01T00:00:00.000Z'),
      openingPrincipalBalance: 100_000,
      originalPrincipal: 120_000,
      termMonths: 12,
    } as unknown as Loan;
    expect(() => { validateMergedLoanUpdate(loan, { termMonths: 1200 }); }).toThrow();
  });

  it('validates loan id params', () => {
    expect(() => updateLoanSchema.parse({ body: {}, params: { loanId: 'abc' } })).toThrow();
  });

  it('rejects merged partial updates that violate principal invariant', () => {
    const loan = {
      openingBalanceDate: new Date('2026-01-01'),
      openingPrincipalBalance: 100_000,
      originalPrincipal: 120_000,
    } as unknown as Loan;
    expect(() => { validateMergedLoanUpdate(loan, { openingPrincipalBalance: 130_000 }); }).toThrow();
  });

  it('rejects merged partial updates that violate maturity invariant', () => {
    const loan = {
      openingBalanceDate: new Date('2026-01-01'),
      openingPrincipalBalance: 100_000,
      originalPrincipal: 120_000,
    } as unknown as Loan;
    expect(() => { validateMergedLoanUpdate(loan, { maturityDate: new Date('2025-12-31') }); }).toThrow();
  });

  it('keeps an omitted net-worth setting out of a name-only update', () => {
    const { body } = updateLoanSchema.parse({ body: { name: 'Updated' }, params: { loanId: 1 } });
    expect(buildLoanUpdatePatch(body)).toEqual({ name: 'Updated' });
  });

  it('builds update patch without undefined keys', () => {
    expect(
      buildLoanUpdatePatch({
        includeInNetWorth: false,
        name: 'Updated',
        notes: undefined,
        regularPaymentAmount: 250,
      }),
    ).toEqual({ includeInNetWorth: false, name: 'Updated', regularPaymentAmount: 250 });
  });

  it('accepts a valid repayment link body', () => {
    expect(
      linkLoanRepaymentSchema.parse({
        body: { feeAmount: 0, interestAmount: 25, principalAmount: 75, totalPaymentAmount: 100 },
        params: { loanId: 1 },
        query: { transactionKey: 10 },
      }),
    ).toBeTruthy();
  });

  it('rejects repayment link bodies with mismatched allocations', () => {
    expect(() =>
      linkLoanRepaymentSchema.parse({
        body: { feeAmount: 0, interestAmount: 25, principalAmount: 75, totalPaymentAmount: 101 },
        params: { loanId: 1 },
        query: { transactionKey: 10 },
      }),
    ).toThrow();
  });

  it('rejects allocations over transaction amount', () => {
    expect(() =>
      { assertAllocationWithinTransactionAmount(101, 100); },
    ).toThrow();
  });

  it('rejects principal above outstanding cap', () => {
    expect(() => { assertPrincipalWithinOutstanding(101, 100); }).toThrow();
  });
});

describe('loan rate changes', () => {
  it('validates the entered rate instead of converting blank or non-decimal values', () => {
    const parse = (annualInterestRateBps: unknown) => createLoanRatePeriodSchema.safeParse({
      body: { annualInterestRateBps, effectiveDate: '2026-01-01' },
      params: { loanId: 4 },
    });
    for (const value of ['', ' ', true, null, '0x10']) {
      expect(parse(value).success).toBe(false);
    }
    expect(parse('250').data?.body.annualInterestRateBps).toBe(250);
    expect(parse(0).data?.body.annualInterestRateBps).toBe(0);
  });
});

describe('loan repayment candidate date filter', () => {
  const parse = (query: unknown) => repaymentCandidatesSchema.safeParse({ params: { loanId: 7 }, query });

  it('rejects nonexistent days and inverted ranges before searching', () => {
    expect(parse({ startDate: '2026-02-31' }).error?.issues[0]?.path).toEqual(['query', 'startDate']);
    expect(parse({ endDate: '2026-02-14', startDate: '2026-02-15' }).error?.issues[0]?.path).toEqual(['query', 'endDate']);
    expect(parse({ endDate: '2024-02-29T23:59:59Z', startDate: '2024-02-29' }).data?.query.startDate).toEqual(new Date('2024-02-29'));
  });

  it('includes the whole end day when given a date, and preserves a precise end time', () => {
    expect(parse({ endDate: '2026-03-04', startDate: '2026-03-04' }).data?.query.endDate)
      .toEqual(new Date('2026-03-04T23:59:59.999Z'));
    expect(parse({ endDate: '2026-03-04T14:00:00+02:00' }).data?.query.endDate)
      .toEqual(new Date('2026-03-04T12:00:00.000Z'));
  });

  it('does not turn a malformed account or amount filter into a different search', () => {
    for (const field of ['accountKey', 'amount'] as const) {
      for (const value of [true, ['2'], '0x10', '1e3']) {
        expect(parse({ [field]: value }).error?.issues[0]?.path).toEqual(['query', field]);
      }
    }
    expect(parse({ accountKey: '2', amount: '12.50' }).data?.query).toMatchObject({ accountKey: 2, amount: 12.5 });
  });
});

describe('loan schedules', () => {
  it('rejects payment days and terms coerced from non-decimal inputs', () => {
    const body = { currencyKey: 1, name: 'Mortgage', openingBalanceDate: '2026-01-01', openingPrincipalBalance: 100000, type: 'MORTGAGE' };
    for (const patch of [{ paymentDayOfMonth: true }, { paymentDayOfMonth: '0x10' }, { termMonths: [12] }, { termMonths: '0x0C' }]) {
      expect(createLoanSchema.safeParse({ body: { ...body, ...patch } }).success).toBe(false);
      expect(updateLoanSchema.safeParse({ body: patch, params: { loanId: 7 } }).success).toBe(false);
    }
    expect(createLoanSchema.parse({ body: { ...body, paymentDayOfMonth: '25', termMonths: '12' } }).body).toMatchObject({ paymentDayOfMonth: 25, termMonths: 12 });
  });
});
